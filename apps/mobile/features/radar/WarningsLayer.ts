/**
 * WarningsLayer — NWS warning polygons drawn in the scene's Mercator space,
 * above the radar meshes (the pin and readout are RN views above the canvas).
 *
 * Three draw calls for all warnings together, rebuilt only when the data
 * changes: a faint fill (earcut-triangulated), a dark halo and the colored
 * outline. Outlines are screen-constant width: each segment is a quad whose
 * corners are extruded in the vertex shader after projection, in device
 * pixels, and trimmed against the near plane so pitched views stay correct.
 * Pan / zoom / pitch only change the projection matrix: no per-frame JS work.
 */
import * as THREE from 'three';

import { alertColor, sortByPriority, type WarningPolygon } from '../alerts/alerts.utils';
import { lngLatToMercator } from './mercator';

/** Outline width in CSS px (tornado warnings slightly wider). */
export const WARNING_LINE_CSS_PX = 2.5;
const TORNADO_LINE_CSS_PX = 3;
const HALO_EXTRA_CSS_PX = 2;
const FILL_ALPHA = 0.14;
/** Default halo (dark scheme); RadarScene.setTheme overrides it per scheme. */
const HALO_RGBA: [number, number, number, number] = [0, 0, 0, 0.55];

/** Above radar meshes (renderOrder 1). */
const ORDER_FILL = 5;
const ORDER_HALO = 6;
const ORDER_LINE = 7;

const LINE_VERT = `
  uniform vec2 u_resolution;   // drawing buffer size, device px
  uniform float u_pixelRatio;
  uniform float u_extraPx;     // added to every width (CSS px): the halo
  attribute vec2 a_end;        // other endpoint (Mercator)
  attribute vec2 a_corner;     // x: 0 = start, 1 = end; y: side (-1 / +1)
  attribute vec4 a_color;
  attribute float a_width;     // CSS px
  varying vec4 v_color;

  void main() {
    vec4 c0 = projectionMatrix * vec4(position.xy, 0.0, 1.0);
    vec4 c1 = projectionMatrix * vec4(a_end, 0.0, 1.0);
    // Trim the segment to the near plane (z >= -w) so endpoints behind the
    // camera don't flip the extrusion direction.
    float d0 = c0.z + c0.w;
    float d1 = c1.z + c1.w;
    if (d0 < 0.0 && d1 < 0.0) {
      gl_Position = vec4(0.0, 0.0, 2.0, 1.0); // fully clipped
      v_color = vec4(0.0);
      return;
    }
    if (d0 < 0.0) c0 = mix(c0, c1, d0 / (d0 - d1));
    if (d1 < 0.0) c1 = mix(c1, c0, d1 / (d1 - d0));

    vec2 s0 = c0.xy / c0.w * u_resolution;
    vec2 s1 = c1.xy / c1.w * u_resolution;
    vec2 dir = s1 - s0;
    float len = length(dir);
    dir = len > 1e-6 ? dir / len : vec2(1.0, 0.0);
    vec2 nrm = vec2(-dir.y, dir.x);

    float hw = 0.5 * (a_width + u_extraPx) * u_pixelRatio;
    // Square caps (extend by half the width) close the gaps at polygon corners.
    vec2 offPx = nrm * a_corner.y * hw + dir * (a_corner.x * 2.0 - 1.0) * hw;
    vec4 c = a_corner.x < 0.5 ? c0 : c1;
    // NDC spans 2 units over u_resolution px.
    gl_Position = vec4(c.xy + offPx * 2.0 / u_resolution * c.w, c.z, c.w);
    v_color = a_color;
  }
`;

const LINE_FRAG = `
  precision mediump float;
  uniform vec4 u_override;     // a > 0: draw everything in this color (halo)
  varying vec4 v_color;
  void main() {
    gl_FragColor = u_override.a > 0.0 ? u_override : v_color;
  }
`;

const FILL_VERT = `
  attribute vec4 a_color;
  varying vec4 v_color;
  void main() {
    v_color = a_color;
    gl_Position = projectionMatrix * vec4(position, 1.0);
  }
`;

const FILL_FRAG = `
  precision mediump float;
  varying vec4 v_color;
  void main() { gl_FragColor = v_color; }
`;

/**
 * "#RRGGBB" to 0..1 components, as written (no THREE.Color: it converts to
 * linear, and these custom shaders write gl_FragColor without conversion).
 */
function rgba(hex: string, alpha: number): [number, number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, alpha];
}

/** Ring without the closing duplicate point. */
function openRing(ring: number[][]): number[][] {
  if (ring.length > 1) {
    const a = ring[0];
    const b = ring[ring.length - 1];
    if (a[0] === b[0] && a[1] === b[1]) return ring.slice(0, -1);
  }
  return ring;
}

export interface WarningGeometry {
  fill: THREE.BufferGeometry;
  lines: THREE.BufferGeometry;
}

/**
 * Build the fill and outline geometry for a set of warnings (exported for
 * tests). Warnings are ordered least important first so tornado warnings draw
 * on top.
 */
export function buildWarningGeometry(warnings: readonly WarningPolygon[]): WarningGeometry {
  const ordered = sortByPriority(warnings).reverse();

  const fillPos: number[] = [];
  const fillCol: number[] = [];
  const fillIdx: number[] = [];

  const linePos: number[] = [];
  const lineEnd: number[] = [];
  const lineCorner: number[] = [];
  const lineCol: number[] = [];
  const lineWidth: number[] = [];
  const lineIdx: number[] = [];

  for (const w of ordered) {
    const hex = alertColor(w.event, w.severity);
    const fc = rgba(hex, FILL_ALPHA);
    const lc = rgba(hex, 1);
    const width = w.event === 'Tornado Warning' ? TORNADO_LINE_CSS_PX : WARNING_LINE_CSS_PX;

    for (const polygon of w.polygons) {
      const rings = polygon.map(openRing).filter((r) => r.length >= 3);
      if (rings.length === 0) continue;

      // Fill: triangulate in lon/lat (well-conditioned numbers), then place
      // the vertices in Mercator.
      const contour = rings[0].map((p) => new THREE.Vector2(p[0], p[1]));
      const holes = rings.slice(1).map((r) => r.map((p) => new THREE.Vector2(p[0], p[1])));
      // triangulateShape may reverse the arrays in place (winding); the face
      // indices refer to contour + holes as they are afterwards.
      const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
      const base = fillPos.length / 3;
      for (const r of [contour, ...holes]) {
        for (const p of r) {
          const m = lngLatToMercator(p.x, p.y);
          fillPos.push(m.x, m.y, 0);
          fillCol.push(...fc);
        }
      }
      for (const t of tris) fillIdx.push(base + t[0], base + t[1], base + t[2]);

      // Outline: one quad per segment, every ring (holes included).
      for (const r of rings) {
        const merc = r.map((p) => lngLatToMercator(p[0], p[1]));
        for (let i = 0; i < merc.length; i++) {
          const a = merc[i];
          const b = merc[(i + 1) % merc.length];
          const v = linePos.length / 3;
          for (const [t, side] of [
            [0, -1],
            [0, 1],
            [1, -1],
            [1, 1],
          ]) {
            linePos.push(a.x, a.y, 0);
            lineEnd.push(b.x, b.y);
            lineCorner.push(t, side);
            lineCol.push(...lc);
            lineWidth.push(width);
          }
          lineIdx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
        }
      }
    }
  }

  const fill = new THREE.BufferGeometry();
  fill.setAttribute('position', new THREE.Float32BufferAttribute(fillPos, 3));
  fill.setAttribute('a_color', new THREE.Float32BufferAttribute(fillCol, 4));
  fill.setIndex(fillIdx);

  const lines = new THREE.BufferGeometry();
  lines.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
  lines.setAttribute('a_end', new THREE.Float32BufferAttribute(lineEnd, 2));
  lines.setAttribute('a_corner', new THREE.Float32BufferAttribute(lineCorner, 2));
  lines.setAttribute('a_color', new THREE.Float32BufferAttribute(lineCol, 4));
  lines.setAttribute('a_width', new THREE.Float32BufferAttribute(lineWidth, 1));
  lines.setIndex(lineIdx);

  return { fill, lines };
}

/** Identity of a warning set for change detection (id + end time). */
function signature(warnings: readonly WarningPolygon[]): string {
  return warnings.map((w) => `${w.id}|${w.expires ?? ''}|${w.ends ?? ''}`).join(';');
}

export class WarningsLayer {
  private _scene: THREE.Scene;
  private _fill: THREE.Mesh;
  private _halo: THREE.Mesh;
  private _line: THREE.Mesh;
  private _lineUniforms: Record<string, THREE.IUniform>;
  private _haloUniforms: Record<string, THREE.IUniform>;
  private _sig = '';

  constructor(scene: THREE.Scene) {
    this._scene = scene;
    const resolution = new THREE.Vector2(1, 1);
    const pixelRatio = { value: 1 };
    this._lineUniforms = {
      u_resolution: { value: resolution },
      u_pixelRatio: pixelRatio,
      u_extraPx: { value: 0 },
      u_override: { value: new THREE.Vector4(0, 0, 0, 0) },
    };
    this._haloUniforms = {
      u_resolution: { value: resolution },
      u_pixelRatio: pixelRatio,
      u_extraPx: { value: HALO_EXTRA_CSS_PX },
      u_override: { value: new THREE.Vector4(...HALO_RGBA) },
    };

    const empty = buildWarningGeometry([]);
    const common = {
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    } as const;
    this._fill = this._mesh(
      empty.fill,
      new THREE.ShaderMaterial({ ...common, vertexShader: FILL_VERT, fragmentShader: FILL_FRAG }),
      ORDER_FILL,
    );
    this._halo = this._mesh(
      empty.lines,
      new THREE.ShaderMaterial({
        ...common,
        vertexShader: LINE_VERT,
        fragmentShader: LINE_FRAG,
        uniforms: this._haloUniforms,
      }),
      ORDER_HALO,
    );
    this._line = this._mesh(
      empty.lines,
      new THREE.ShaderMaterial({
        ...common,
        vertexShader: LINE_VERT,
        fragmentShader: LINE_FRAG,
        uniforms: this._lineUniforms,
      }),
      ORDER_LINE,
    );
  }

  private _mesh(geo: THREE.BufferGeometry, mat: THREE.ShaderMaterial, order: number): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    mesh.visible = false;
    this._scene.add(mesh);
    return mesh;
  }

  /** Drawing-buffer size in device px and the device pixel ratio. */
  setViewport(widthPx: number, heightPx: number, pixelRatio: number): void {
    (this._lineUniforms.u_resolution.value as THREE.Vector2).set(Math.max(1, widthPx), Math.max(1, heightPx));
    this._lineUniforms.u_pixelRatio.value = pixelRatio;
  }

  /** Halo color under the outlines (0..1 components, as written). */
  setHaloColor(rgba: readonly [number, number, number, number]): void {
    (this._haloUniforms.u_override.value as THREE.Vector4).set(rgba[0], rgba[1], rgba[2], rgba[3]);
  }

  /** Replace the drawn warnings. Returns true when the geometry changed. */
  setWarnings(warnings: readonly WarningPolygon[]): boolean {
    const sig = signature(warnings);
    if (sig === this._sig) return false;
    this._sig = sig;
    const { fill, lines } = buildWarningGeometry(warnings);
    this._fill.geometry.dispose();
    this._line.geometry.dispose(); // shared with the halo
    this._fill.geometry = fill;
    this._line.geometry = lines;
    this._halo.geometry = lines;
    const visible = warnings.length > 0;
    this._fill.visible = visible;
    this._halo.visible = visible;
    this._line.visible = visible;
    return true;
  }

  dispose(): void {
    for (const m of [this._fill, this._halo, this._line]) {
      this._scene.remove(m);
      (m.material as THREE.Material).dispose();
    }
    this._fill.geometry.dispose();
    this._line.geometry.dispose();
  }
}
