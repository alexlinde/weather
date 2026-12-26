/**
 * GLSL shaders for the radar layer — ported verbatim from frontend/radar-layer.js.
 *
 * The meshes use world-space mercator vertices and the projection matrix is
 * supplied by RadarCamera, so the shader math is unchanged from the web engine.
 */

import { NUM_BANDS } from './radar.utils';

// Shared colorize: dBZ-proportional alpha with opacity-shaped curve.
export const COLORIZE_GLSL = `
  uniform sampler2D u_colorRamp;
  uniform float u_opacity;
  uniform float u_dbzMin;
  uniform float u_dbzMax;

  vec4 colorize(float encoded) {
    if (encoded < 0.004) return vec4(0.0);
    float dbz = encoded * 127.5 - 30.0;
    if (dbz < u_dbzMin || dbz > u_dbzMax) return vec4(0.0);
    vec3 color = texture2D(u_colorRamp, vec2(encoded, 0.5)).rgb;
    if (dot(color, color) < 0.001) return vec4(0.0);
    float dLo = max(u_dbzMin, 5.0);
    float dHi = min(u_dbzMax, 70.0);
    float t = clamp((dbz - dLo) / (dHi - dLo), 0.0, 1.0);
    float alpha = pow(t, mix(1.5, 0.4, u_opacity));
    alpha *= smoothstep(dLo, dLo + 10.0, dbz);
    return vec4(color, alpha);
  }
`;

/**
 * Echo between the camera and the vertical slice standing in 3D is left out
 * (`SectionWall`). Positions are relative to end A, in line lengths (float
 * precision; the fraction along the line is then a plain dot product).
 */
const WALL_CUT_GLSL = `
  uniform vec3 u_cutCam;      // camera
  uniform vec4 u_cutLine;     // xy: direction A to B, z: height of the wall, w: 1 = there is one

  // How far along the ray from the camera to p the wall is hit (1 = at p, > 1 = beyond it); -1: not at all.
  float wallHit(vec3 p) {
    if (u_cutLine.w < 0.5) return -1.0;
    vec2 n = vec2(-u_cutLine.y, u_cutLine.x);
    float c = dot(u_cutCam.xy, n);
    float d = c - dot(p.xy, n);
    if (abs(d) < 1e-6) return -1.0;
    float s = c / d;
    vec3 hit = u_cutCam + s * (p - u_cutCam);
    float t = dot(hit.xy, u_cutLine.xy);
    return s > 0.0 && t >= 0.0 && t <= 1.0 && hit.z >= 0.0 && hit.z <= u_cutLine.z ? s : -1.0;
  }
`;

export const RADAR_VERT = `
  uniform vec3 u_cutOrigin;   // xy: end A, z: 1 / line length
  varying vec2 v_uv;
  varying vec3 v_rel;
  void main() {
    v_uv = uv;
    v_rel = vec3(position.xy - u_cutOrigin.xy, position.z) * u_cutOrigin.z;
    gl_Position = projectionMatrix * vec4(position, 1.0);
  }
`;

export const RADAR_FRAG = `
  precision highp float;

  uniform sampler2D u_tex0;
  uniform sampler2D u_tex1;
  uniform float u_timeMix;
  uniform int u_tiltIndex;

  uniform sampler2D u_motionTex;
  uniform float u_hasMotion;
  uniform float u_tileX;
  uniform float u_tileY;
  uniform float u_tileZ;
  uniform vec4  u_motionBounds;
  uniform float u_maxDispDeg;

  // Overview fallback (composite mode): low-res lat/lon rasters for frames A/B.
  // Bounds are outer edges (west, south, east, north) in degrees.
  uniform sampler2D u_ovTex0;
  uniform sampler2D u_ovTex1;
  uniform vec4  u_ovBounds0;
  uniform vec4  u_ovBounds1;
  // Bands held by u_tex0 / u_tex1 (atlas tiles only).
  uniform float u_bands0;
  uniform float u_bands1;
  uniform float u_useOverview;
  // Mercator rect (x0, y0, x1, y1) drawn by tile meshes; the full-CONUS
  // background mesh discards inside it so no area is drawn twice. x0 > x1 = off.
  uniform vec4  u_excludeRect;

  // Generic 2D product path (composite mode, non-reflectivity products):
  // u_productMode > 0.5 colors the sampled byte through a 256×1 RGBA LUT built
  // from the product registry (codec + ramp, or category colors). Reflectivity keeps
  // colorize(). Categorical products sample frame A only (interpolate "none") from
  // nearest-filtered textures, so the byte is always an exact code.
  uniform float u_productMode;
  uniform sampler2D u_productLut;

  varying vec2 v_uv;

  ${COLORIZE_GLSL}

  #define M_PI 3.14159265359

  // Tile uv → lon/lat. With u_tileZ = u_tileX = u_tileY = 0 the uv is world
  // mercator (background mesh).
  vec2 uvToLonLat(vec2 uv) {
    float n = pow(2.0, u_tileZ);
    float lon = (u_tileX + uv.x) / n * 360.0 - 180.0;
    float mercY = (u_tileY + 1.0 - uv.y) / n;
    float lat = atan(sinh(M_PI * (1.0 - 2.0 * mercY))) * 180.0 / M_PI;
    return vec2(lon, lat);
  }

  // The overview is a regular lat/lon grid, row-major north-first, unflipped.
  float sampleOverview(sampler2D tex, vec4 b, vec2 lonLat) {
    vec2 t = vec2((lonLat.x - b.x) / (b.z - b.x), (b.w - lonLat.y) / (b.w - b.y));
    if (t.x < 0.0 || t.x > 1.0 || t.y < 0.0 || t.y > 1.0) return 0.0;
    return texture2D(tex, t).r;
  }

  // band < 0: single-band composite tile (256×256); else a band of an atlas tile,
  // which holds only the bands up to its highest echo, in two columns when one is too tall for the GPU (atlasLayout).
  float sampleBand(sampler2D tex, float bands, vec2 uv, int band) {
    if (band < 0) return texture2D(tex, vec2(uv.x, 1.0 - uv.y)).r;
    float bandF = float(band);
    if (bandF >= bands) return 0.0;
    float halfTexel = 0.5 / 256.0;
    float cols = float(textureSize(tex, 0).x / 256);
    float rows = bands / cols;
    float col = floor(bandF / rows);
    float v = (bandF - col * rows + clamp(1.0 - uv.y, halfTexel, 1.0 - halfTexel)) / rows;
    return texture2D(tex, vec2((col + clamp(uv.x, halfTexel, 1.0 - halfTexel)) / cols, v)).r;
  }

  void getMotion(vec2 uv, out vec2 uvDisp, out float conf) {
    uvDisp = vec2(0.0);
    conf = 0.0;
    if (u_hasMotion < 0.5) return;

    float n = pow(2.0, u_tileZ);
    float lon = (u_tileX + uv.x) / n * 360.0 - 180.0;
    float mercY = (u_tileY + 1.0 - uv.y) / n;
    float latRad = atan(sinh(M_PI * (1.0 - 2.0 * mercY)));
    float lat = latRad * 180.0 / M_PI;

    vec2 mUV = vec2(
      (lon - u_motionBounds.x) / (u_motionBounds.z - u_motionBounds.x),
      (lat - u_motionBounds.y) / (u_motionBounds.w - u_motionBounds.y)
    );
    if (mUV.x < 0.0 || mUV.x > 1.0 || mUV.y < 0.0 || mUV.y > 1.0) return;

    vec3 mot = texture2D(u_motionTex, mUV).rgb;
    vec2 disp_deg = (mot.rg - 0.5) * 2.0 * u_maxDispDeg;
    conf = mot.b;

    float cosLat = max(cos(latRad), 0.01);
    uvDisp = vec2(
      disp_deg.x * n / 360.0,
      disp_deg.y * n / (360.0 * cosLat)
    );
  }

  float sampleInterp(vec2 uv, int band, vec2 uvDisp, float conf) {
    float alpha = u_timeMix;
    if (conf > 0.01) {
      vec2 uvA = clamp(uv - alpha * uvDisp, vec2(0.0), vec2(1.0));
      vec2 uvB = clamp(uv + (1.0 - alpha) * uvDisp, vec2(0.0), vec2(1.0));
      float advected = mix(sampleBand(u_tex0, u_bands0, uvA, band), sampleBand(u_tex1, u_bands1, uvB, band), alpha);
      float crossfade = mix(sampleBand(u_tex0, u_bands0, uv, band), sampleBand(u_tex1, u_bands1, uv, band), alpha);
      return mix(crossfade, advected, conf);
    }
    return mix(sampleBand(u_tex0, u_bands0, uv, band), sampleBand(u_tex1, u_bands1, uv, band), alpha);
  }

  // Same semi-Lagrangian advection as sampleInterp, on the overview rasters.
  float sampleOverviewInterp(vec2 uv, vec2 uvDisp, float conf) {
    float alpha = u_timeMix;
    float crossfade = mix(sampleOverview(u_ovTex0, u_ovBounds0, uvToLonLat(uv)),
                          sampleOverview(u_ovTex1, u_ovBounds1, uvToLonLat(uv)), alpha);
    if (conf > 0.01) {
      float advected = mix(
        sampleOverview(u_ovTex0, u_ovBounds0, uvToLonLat(uv - alpha * uvDisp)),
        sampleOverview(u_ovTex1, u_ovBounds1, uvToLonLat(uv + (1.0 - alpha) * uvDisp)),
        alpha);
      return mix(crossfade, advected, conf);
    }
    return crossfade;
  }

  // Strongest shown echo of the levels under a band (4 of them, spread evenly; no advection: it only sets a weight).
  float strongestBelow(vec2 uv, int band) {
    float best = 0.0;
    int last = -1;
    for (int i = 0; i < 4; i++) {
      int b = int(float(band) * (float(i) + 0.5) / 4.0);
      if (b == last || b >= band) continue;
      last = b;
      float e = mix(sampleBand(u_tex0, u_bands0, uv, b), sampleBand(u_tex1, u_bands1, uv, b), u_timeMix);
      if (e * 127.5 - 30.0 <= u_dbzMax) best = max(best, e);
    }
    return best;
  }

  varying vec3 v_rel;
  ${WALL_CUT_GLSL}

  void main() {
    if (u_tiltIndex >= 0 && wallHit(v_rel) > 1.0) discard;
    if (u_excludeRect.x <= u_excludeRect.z) {
      float n = pow(2.0, u_tileZ);
      vec2 m = vec2((u_tileX + v_uv.x) / n, (u_tileY + 1.0 - v_uv.y) / n);
      if (m.x >= u_excludeRect.x && m.x < u_excludeRect.z &&
          m.y >= u_excludeRect.y && m.y < u_excludeRect.w) discard;
    }

    vec2 uvDisp;
    float conf;
    getMotion(v_uv, uvDisp, conf);

    // Composite mode (u_tiltIndex < 0) samples the precomputed 33-level
    // composite tile — or the overview where that tile isn't loaded yet;
    // 3D mode samples its level's atlas band.
    float encoded = u_useOverview > 0.5
      ? sampleOverviewInterp(v_uv, uvDisp, conf)
      : sampleInterp(v_uv, u_tiltIndex, uvDisp, conf);

    if (u_productMode > 0.5) {
      // Exact LUT entry of the nearest byte (nearest-filtered LUT, texel
      // centre), so hard ramp steps stay hard. Alpha = LUT alpha × opacity.
      float idx = floor(encoded * 255.0 + 0.5);
      if (idx < 0.5) discard;
      vec4 pc = texture2D(u_productLut, vec2((idx + 0.5) / 256.0, 0.5));
      if (pc.a < 0.01) discard;
      float pa = pc.a * u_opacity;
      gl_FragColor = vec4(pc.rgb * pa, pa);
      return;
    }

    vec4 col = colorize(encoded);
    if (col.a < 0.01) discard;
    if (u_tiltIndex < 0) {
      col.a = min(1.0, col.a * (1.0 + col.a));
    } else {
      // 20 planes, but this alpha was tuned for 8: thin each one so the stack stays as see-through.
      col.a = 1.0 - pow(1.0 - min(1.0, col.a * 1.3), 0.32);
      // Weak echo over strong echo gives way (e-fold per 8 dBZ), or a storm's green top would hide its core.
      col.a *= exp(-max(0.0, strongestBelow(v_uv, u_tiltIndex) - encoded) * 127.5 / 8.0);
    }
    col.a *= u_opacity;
    gl_FragColor = vec4(col.rgb * col.a, col.a);
  }
`;

export const VOLUME_VERT = `
  uniform vec3 u_cameraPos;
  varying vec3 v_origin;
  varying vec3 v_direction;
  void main() {
    v_origin = u_cameraPos;
    v_direction = position - u_cameraPos;
    gl_Position = projectionMatrix * vec4(position, 1.0);
    gl_Position.z = 0.0; // no depth test: never lose the box's far side to the far plane
  }
`;

export const VOLUME_FRAG = `
  precision highp float;

  uniform sampler2D u_tex0;
  uniform sampler2D u_tex1;
  uniform float u_timeMix;
  uniform vec3  u_boxMin;
  uniform vec3  u_boxMax;
  uniform float u_steps;
  // Tiles of several zooms: u_pages has a cell per tile of the finest zoom in the set
  // (u_tileZoom), from u_tileOrigin: R = atlas column, G = zoom levels its tile is coarser, B > 0 = there is one.
  uniform sampler2D u_pages;
  uniform float u_tileZoom;
  uniform vec2  u_tileOrigin;
  uniform vec2  u_tileCount;
  uniform float u_numAtlasCols;
  // Rows per band in the packed texture.
  uniform float u_bandRows;
  // Level altitudes as fractions of the box top, one per band.
  uniform float u_levelFrac[${NUM_BANDS}];

  varying vec3 v_origin;
  varying vec3 v_direction;
  uniform vec3 u_cutOrigin;   // z: 1 / line length

  ${WALL_CUT_GLSL}
  ${COLORIZE_GLSL}

  float hash12(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
  }

  // Atlas column (x; < 0 = no tile) and position within the tile (yz) of a point.
  vec3 findTile(vec2 worldXY) {
    vec2 cell = worldXY * pow(2.0, u_tileZoom);
    vec3 page = texture2D(u_pages, (floor(cell) - u_tileOrigin + 0.5) / u_tileCount).rgb;
    if (page.b < 0.5) return vec3(-1.0, 0.0, 0.0);
    vec2 local = fract(cell / pow(2.0, floor(page.g * 255.0 + 0.5)));
    return vec3(floor(page.r * 255.0 + 0.5), local);
  }

  float sampleAtlasBand(sampler2D tex, float col, vec2 localUV, float band) {
    // Half a texel in from the edges: the neighbouring column can be anywhere on the map.
    float u = (col + clamp(localUV.x, 0.5 / 256.0, 1.0 - 0.5 / 256.0)) / u_numAtlasCols;
    float halfTexel = 0.5 / u_bandRows;
    float v = (band + clamp(localUV.y, halfTexel, 1.0 - halfTexel)) / ${NUM_BANDS}.0;
    return texture2D(tex, vec2(u, v)).r;
  }

  float sampleInterp(float col, vec2 localUV, float band) {
    return mix(sampleAtlasBand(u_tex0, col, localUV, band),
               sampleAtlasBand(u_tex1, col, localUV, band), u_timeMix);
  }

  // Fractional band index for a normalised altitude: piecewise-linear between
  // the real (non-uniform) level heights; below the lowest level uses band 0.
  float bandPosition(float h) {
    if (h <= u_levelFrac[0]) return 0.0;
    for (int i = 0; i < ${NUM_BANDS - 1}; i++) {
      float h0 = u_levelFrac[i];
      float h1 = u_levelFrac[i + 1];
      if (h <= h1) return float(i) + (h - h0) / max(h1 - h0, 1e-6);
    }
    return ${NUM_BANDS - 1}.0;
  }

  float sampleVolume(vec3 worldPos) {
    vec3 boxSize = u_boxMax - u_boxMin;
    vec3 tc = (worldPos - u_boxMin) / boxSize;
    if (any(lessThan(tc, vec3(0.0))) || any(greaterThan(tc, vec3(1.0)))) return 0.0;
    vec3 tile = findTile(worldPos.xy);
    if (tile.x < 0.0) return 0.0;
    float zSlice = bandPosition(tc.z);
    float lower = floor(zSlice);
    float upper = min(${NUM_BANDS - 1}.0, lower + 1.0);
    return mix(sampleInterp(tile.x, tile.yz, lower),
               sampleInterp(tile.x, tile.yz, upper), fract(zSlice));
  }

  void main() {
    vec3 rayDir = normalize(v_direction);
    vec3 invDir = 1.0 / rayDir;
    vec3 t1 = (u_boxMin - v_origin) * invDir;
    vec3 t2 = (u_boxMax - v_origin) * invDir;
    vec3 tSmall = min(t1, t2);
    vec3 tBig   = max(t1, t2);
    float tNear = max(max(tSmall.x, tSmall.y), tSmall.z);
    float tFar  = min(min(tBig.x, tBig.y), tBig.z);
    tNear = max(tNear, 0.0);
    // Start at the slice: the echo in front of it is cut away.
    float cut = wallHit(u_cutCam + v_direction * u_cutOrigin.z);
    if (cut > 0.0) tNear = max(tNear, cut * length(v_direction));
    if (tNear >= tFar) discard;

    float rayLen  = tFar - tNear;
    float stepLen = rayLen / u_steps;
    vec3  marchStep = rayDir * stepLen;
    vec3  pos = v_origin + rayDir * tNear;
    pos += marchStep * hash12(gl_FragCoord.xy);

    // Opacity adds up front to back; the color is weighted towards the strongest echo on the ray (e-fold per 5 dBZ),
    // or a storm's green top would hide its core.
    vec4 acc = vec4(0.0);
    float weights = 0.0;
    for (int i = 0; i < 64; i++) {
      if (float(i) >= u_steps) break;
      float val = sampleVolume(pos);
      vec4 col = colorize(val);
      if (col.a > 0.0) {
        col.a = min(1.0, col.a * 1.3);
        col.a = min(1.0, col.a * 12.0 / u_steps);
        float f = col.a * (1.0 - acc.a);
        float w = f * exp((val - 0.5) * 127.5 / 5.0);
        acc.rgb += w * col.rgb;
        acc.a   += f;
        weights += w;
      }
      pos += marchStep;
      if (acc.a >= 0.99) break;
    }

    if (acc.a < 0.01) discard;
    acc.rgb /= weights;
    acc.a *= u_opacity;
    gl_FragColor = vec4(acc.rgb * acc.a, acc.a);
  }
`;
