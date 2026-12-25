import { describe, expect, it } from '@jest/globals';
import * as THREE from 'three';

import { lngLatToMercator, metersToMercatorAlt } from './mercator';
import { M_PER_KFT, NO_COVERAGE, WALL_COLS, WALL_GROUND, WALL_ROWS, wallCells, type SectionTexels } from './radarSection.utils';
import { radarGLTheme } from './radarTheme';
import { SectionWall, type WallSection } from './SectionWall';

const LINE = { a: { lng: -121, lat: 38 }, b: { lng: -119, lat: 40 } };
const texels: SectionTexels = { data: Uint8Array.from([1, 100, 120, 0]), width: 2, height: 2, heightsM: [2000, 6000], lengthKm: 280 };
const section: WallSection = { line: LINE, texels, terrain: [1000, 0], topKft: 30, probe: null };

describe('wallCells', () => {
  const cells = wallCells(texels, [1000, 0], LINE, 30);
  /** Cell at a height (m) in the first / last column. */
  const at = (c: number, h: number) => cells[Math.floor((1 - h / (30 * M_PER_KFT)) * WALL_ROWS) * WALL_COLS + c];

  it('has the ground at the bottom, then the echo of each level, top row first', () => {
    expect(at(0, 300)).toBe(WALL_GROUND);
    expect(at(WALL_COLS - 1, 300)).not.toBe(WALL_GROUND);
    expect(at(0, 1800)).toBe(NO_COVERAGE);
    expect(at(0, 6000)).toBe(120);
    expect(at(WALL_COLS - 1, 2000)).toBe(100);
    expect(at(WALL_COLS - 1, 6000)).toBe(0);
  });

  it('has rows of whole 4-byte words (no unpack alignment on native)', () => {
    expect(WALL_COLS % 4).toBe(0);
  });
});

describe('SectionWall', () => {
  function build() {
    const scene = new THREE.Scene();
    const wall = new SectionWall(scene, null);
    wall.setTheme(radarGLTheme('dark'));
    wall.setViewport(200, 100, 2);
    return { scene, wall, mesh: scene.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> };
  }

  it('stands only in 3D with a slice, and only then cuts the storm open', () => {
    const { wall, mesh } = build();
    const cut = wall.cutUniforms.u_cutLine.value as THREE.Vector4;
    wall.set(section);
    expect([mesh.visible, cut.w]).toEqual([false, 0]);
    wall.setEnabled(true);
    expect([mesh.visible, cut.w]).toEqual([true, 1]);
    wall.set(null);
    expect([mesh.visible, cut.w]).toEqual([false, 0]);
  });

  it('stands on the line, as high as the panel at the vertical scale', () => {
    const { wall, mesh } = build();
    wall.setVerticalExaggeration(5);
    wall.set(section);
    const pos = mesh.geometry.getAttribute('position');
    const a = lngLatToMercator(-121, 38);
    const b = lngLatToMercator(-119, 40);
    expect(pos.getX(0)).toBeCloseTo(a.x, 6);
    expect(pos.getY(3)).toBeCloseTo(b.y, 6);
    expect(pos.getZ(0)).toBe(0);
    const top = metersToMercatorAlt(30 * M_PER_KFT * 5);
    expect(pos.getZ(3)).toBeCloseTo(top, 9);
    const cut = wall.cutUniforms.u_cutLine.value as THREE.Vector4;
    expect(Math.hypot(cut.x, cut.y)).toBeCloseTo(1, 9);
    expect(cut.z).toBeCloseTo(top / Math.hypot(b.x - a.x, b.y - a.y), 6);
  });

  it('shows the point being read, and the cells of a new frame', () => {
    const { wall, mesh } = build();
    const u = mesh.material.uniforms;
    wall.setEnabled(true);
    wall.set({ ...section, probe: { t: 0.5, heightM: 3000 } });
    wall.update(new THREE.Vector3(), new THREE.Matrix4());
    expect(u.u_probe.value.z).toBe(1);
    const before = (u.u_cells.value as THREE.DataTexture).version;
    wall.set(section);
    wall.update(new THREE.Vector3(), new THREE.Matrix4());
    expect(u.u_probe.value.z).toBe(0);
    expect((u.u_cells.value as THREE.DataTexture).version).toBe(before);
    wall.set({ ...section, texels: { ...texels } });
    expect((u.u_cells.value as THREE.DataTexture).version).toBe(before + 1);
  });

  it('stands empty while the slice of a frame loads, and fills no cells in 2D', () => {
    const { wall, mesh } = build();
    const tex = mesh.material.uniforms.u_cells.value as THREE.DataTexture;
    const v = tex.version;
    wall.set(section);
    wall.set({ ...section, line: { ...LINE } });
    expect(tex.version).toBe(v);
    wall.setEnabled(true);
    expect(tex.version).toBe(v + 1);
    // A dragged line only moves the wall until its own slice arrives.
    wall.set({ ...section, line: { ...LINE } });
    expect(tex.version).toBe(v + 1);
    wall.set({ ...section, texels: null });
    expect(mesh.visible).toBe(true);
    expect(new Set(tex.image.data as Uint8Array)).toEqual(new Set([0, WALL_GROUND]));
  });

  it('leaves nothing in the scene', () => {
    const { scene, wall } = build();
    wall.dispose();
    expect(scene.children).toHaveLength(0);
  });
});
