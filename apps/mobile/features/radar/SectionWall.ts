/**
 * SectionWall — the vertical slice standing on its line in 3D / volume: the
 * same cells, height scale and ground as the panel (`radarSection.utils.ts`),
 * from the map (sea level) up, at the vertical scale of the storms.
 *
 * Drawn over everything else in the scene. The radar shaders leave out the echo
 * between the camera and the wall (`WALL_CUT_GLSL`, fed by `cutUniforms`), so
 * the storm is cut open there and what stands behind shows through the clear
 * parts. The map itself never covers the wall: ground points that project onto
 * it are behind it.
 */
import * as THREE from 'three';

import { palette } from '../../shared/theme/theme';
import { lngLatToMercator, metersToMercatorAlt } from './mercator';
import { hexToRgb01, SECTION_GROUND, type RadarGLTheme } from './radarTheme';
import type { SectionProbe } from './radarSection.store';
import { M_PER_KFT, sectionPoint, WALL_COLS, WALL_ROWS, wallCells, type SectionLine, type SectionTexels } from './radarSection.utils';

/** What the wall shows. */
export interface WallSection {
  line: SectionLine;
  /** Null while the frame's slice is not there (loading, none): the wall stands empty. */
  texels: SectionTexels | null;
  terrain: readonly number[] | null;
  /** Height of the wall: the panel's top. */
  topKft: number;
  probe: SectionProbe | null;
}

/** Above the warnings (5-7): those on the ground behind the wall. */
const ORDER_WALL = 8;
const PROBE_CSS_PX = 6;
/** Tint of the clear parts, so the wall reads as a surface. */
const GLASS_ALPHA = 0.4;

const WALL_VERT = `
  varying vec2 v_uv;
  void main() {
    v_uv = uv;
    gl_Position = projectionMatrix * vec4(position, 1.0);
  }
`;

const WALL_FRAG = `
  precision highp float;
  uniform sampler2D u_cells;     // row 0 on top; bytes as in wallCells
  uniform sampler2D u_colorRamp;
  uniform vec3 u_glass;
  uniform vec3 u_line;
  uniform vec3 u_ground;
  uniform vec3 u_edge;
  uniform float u_topKft;
  uniform float u_pixelRatio;
  uniform vec3 u_probe;          // drawing-buffer px, z > 0: shown
  varying vec2 v_uv;

  void main() {
    // Device px to the edges and to the nearest 10 kft line, from the screen derivatives.
    vec2 px = max(fwidth(v_uv), vec2(1e-6));
    float edge = min(min(v_uv.x, 1.0 - v_uv.x) / px.x, (1.0 - v_uv.y) / px.y);
    float tens = v_uv.y * u_topKft / 10.0;
    float tick = abs(fract(tens + 0.5) - 0.5) / max(fwidth(tens), 1e-6);

    float b = floor(texture2D(u_cells, vec2(v_uv.x, 1.0 - v_uv.y)).r * 255.0 + 0.5);
    vec4 c = vec4(u_glass, ${GLASS_ALPHA});
    if (tick < 0.5 * u_pixelRatio && tens > 0.5) c = vec4(mix(u_glass, u_line, 0.6), 0.6);
    if (b > 254.5) c = vec4(u_ground, 1.0);
    else if (b > 69.5) c = vec4(texture2D(u_colorRamp, vec2((b + 0.5) / 256.0, 0.5)).rgb, 1.0);
    else if (b > 0.5 && b < 1.5 && mod(gl_FragCoord.x + gl_FragCoord.y, 7.0 * u_pixelRatio) < u_pixelRatio) c = vec4(u_line, 0.9);
    if (edge < 1.25 * u_pixelRatio) c = vec4(u_edge, 1.0);

    if (u_probe.z > 0.0) {
      float d = distance(gl_FragCoord.xy, u_probe.xy) / u_pixelRatio;
      if (d < ${PROBE_CSS_PX}.0) c = vec4(d < ${PROBE_CSS_PX - 2}.0 ? u_line : u_edge, 1.0);
    }
    gl_FragColor = vec4(c.rgb * c.a, c.a);
  }
`;

export type CutUniforms = Record<'u_cutCam' | 'u_cutOrigin' | 'u_cutLine', THREE.IUniform>;

export class SectionWall {
  /** Shared by every 3D radar material (one object: setting it here sets it everywhere). */
  readonly cutUniforms: CutUniforms = {
    u_cutCam: { value: new THREE.Vector3() },
    u_cutOrigin: { value: new THREE.Vector3(0, 0, 1) },
    u_cutLine: { value: new THREE.Vector4(1, 0, 0, 0) },
  };
  private _scene: THREE.Scene;
  private _mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private _cells: THREE.DataTexture;
  private _section: WallSection | null = null;
  private _vertExag = 1;
  private _enabled = false;
  private _size = { w: 1, h: 1 };
  /** The cells in the texture are those of `_section`. */
  private _filled = false;
  private _cache = new WeakMap<SectionTexels, { terrain: readonly number[] | null; topKft: number; cells: Uint8Array<ArrayBuffer> }>();

  constructor(scene: THREE.Scene, colorRamp: THREE.Texture | null) {
    this._scene = scene;
    this._cells = new THREE.DataTexture(new Uint8Array(WALL_COLS * WALL_ROWS), WALL_COLS, WALL_ROWS, THREE.RedFormat, THREE.UnsignedByteType);
    this._cells.magFilter = THREE.NearestFilter;
    this._cells.minFilter = THREE.NearestFilter;
    this._cells.generateMipmaps = false;
    this._cells.needsUpdate = true;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
    geo.setIndex([0, 1, 2, 2, 1, 3]);
    this._mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        vertexShader: WALL_VERT,
        fragmentShader: WALL_FRAG,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        uniforms: {
          u_cells: { value: this._cells },
          u_colorRamp: { value: colorRamp },
          u_glass: { value: new THREE.Vector3() },
          u_line: { value: new THREE.Vector3() },
          u_ground: { value: new THREE.Vector3() },
          u_edge: { value: new THREE.Vector3() },
          u_topKft: { value: 30 },
          u_pixelRatio: { value: 1 },
          u_probe: { value: new THREE.Vector3() },
        },
      }),
    );
    this._mesh.matrixAutoUpdate = false;
    this._mesh.frustumCulled = false;
    this._mesh.renderOrder = ORDER_WALL;
    this._mesh.visible = false;
    scene.add(this._mesh);
  }

  setTheme({ scheme }: RadarGLTheme): void {
    const c = palette[scheme];
    const u = this._mesh.material.uniforms;
    (u.u_glass.value as THREE.Vector3).set(...hexToRgb01(c.bg));
    (u.u_line.value as THREE.Vector3).set(...hexToRgb01(c['text-1']));
    (u.u_ground.value as THREE.Vector3).set(...hexToRgb01(SECTION_GROUND[scheme]));
    (u.u_edge.value as THREE.Vector3).set(...hexToRgb01(c.accent));
  }

  /** Drawing-buffer size in device px and the device pixel ratio. */
  setViewport(widthPx: number, heightPx: number, pixelRatio: number): void {
    this._size = { w: Math.max(1, widthPx), h: Math.max(1, heightPx) };
    this._mesh.material.uniforms.u_pixelRatio.value = pixelRatio;
  }

  /** 3D / volume only: the flat map has no height to show it in. */
  setEnabled(on: boolean): void {
    this._enabled = on;
    this._sync();
  }

  setVerticalExaggeration(v: number): void {
    this._vertExag = v;
    this._place();
  }

  set(section: WallSection | null): void {
    const was = this._section;
    this._section = section;
    if (section) {
      const { texels, line, terrain, topKft } = section;
      // Not on a new line alone: its own texels follow while it is dragged.
      if (!was || was.texels !== texels || was.terrain !== terrain || was.topKft !== topKft) this._filled = false;
      if (!was || was.line !== line || was.topKft !== topKft) this._place();
    }
    this._sync();
  }

  /** Kept per slice while its frame is in the loop: playback shows each one again and again. */
  private _cellsOf({ texels, line, terrain, topKft }: WallSection): Uint8Array {
    const hit = texels && this._cache.get(texels);
    if (hit && hit.terrain === terrain && hit.topKft === topKft) return hit.cells;
    const cells = wallCells(texels, terrain, line, topKft);
    if (texels) this._cache.set(texels, { terrain, topKft, cells });
    return cells;
  }

  private _top(): number {
    return metersToMercatorAlt((this._section?.topKft ?? 0) * M_PER_KFT * this._vertExag);
  }

  private _place(): void {
    if (!this._section) return;
    const { line, topKft } = this._section;
    const a = lngLatToMercator(line.a.lng, line.a.lat);
    const b = lngLatToMercator(line.b.lng, line.b.lat);
    const top = this._top();
    const pos = this._mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    (pos.array as Float32Array).set([a.x, a.y, 0, b.x, b.y, 0, a.x, a.y, top, b.x, b.y, top]);
    pos.needsUpdate = true;
    this._mesh.material.uniforms.u_topKft.value = topKft;
    const len = Math.max(1e-9, Math.hypot(b.x - a.x, b.y - a.y));
    (this.cutUniforms.u_cutOrigin.value as THREE.Vector3).set(a.x, a.y, 1 / len);
    const cut = this.cutUniforms.u_cutLine.value as THREE.Vector4;
    cut.set((b.x - a.x) / len, (b.y - a.y) / len, top / len, cut.w);
  }

  private _sync(): void {
    const on = this._enabled && this._section !== null;
    if (on && !this._filled && this._section) {
      (this._cells.image.data as Uint8Array).set(this._cellsOf(this._section));
      this._cells.needsUpdate = true;
      this._filled = true;
    }
    this._mesh.visible = on;
    (this.cutUniforms.u_cutLine.value as THREE.Vector4).w = on ? 1 : 0;
  }

  /** Before each draw: where the camera and the point being read are. */
  update(camera: THREE.Vector3 | null, proj: THREE.Matrix4): void {
    if (!this._mesh.visible || !this._section) return;
    const origin = this.cutUniforms.u_cutOrigin.value as THREE.Vector3;
    if (camera) {
      (this.cutUniforms.u_cutCam.value as THREE.Vector3).set(
        (camera.x - origin.x) * origin.z,
        (camera.y - origin.y) * origin.z,
        camera.z * origin.z,
      );
    }
    const u = this._mesh.material.uniforms.u_probe.value as THREE.Vector3;
    const { probe, line } = this._section;
    if (!probe) {
      u.z = 0;
      return;
    }
    const { lng, lat } = sectionPoint(line, probe.t);
    const at = lngLatToMercator(lng, lat);
    const p = new THREE.Vector4(at.x, at.y, metersToMercatorAlt(probe.heightM * this._vertExag), 1).applyMatrix4(proj);
    u.set(((p.x / p.w + 1) / 2) * this._size.w, ((p.y / p.w + 1) / 2) * this._size.h, p.w > 0 ? 1 : 0);
  }

  dispose(): void {
    this._scene.remove(this._mesh);
    this._mesh.geometry.dispose();
    this._mesh.material.dispose();
    this._cells.dispose();
  }
}
