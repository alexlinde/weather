import { describe, it, expect } from '@jest/globals';
import { ICON_CODE_MAP, moonIcon } from '../../features/weather/weather.utils';
import { SF_SYMBOLS } from './sfSymbols';

// No @types/node in this package: type the little of fs / path used here.
interface DirEntry {
  name: string;
  isDirectory(): boolean;
}
declare const require: (id: string) => unknown;
declare const __dirname: string;
const fs = require('fs') as {
  readdirSync(dir: string, opts: { withFileTypes: true }): DirEntry[];
  readFileSync(file: string, enc: 'utf8'): string;
};
const path = require('path') as {
  resolve(...p: string[]): string;
  join(...p: string[]): string;
  relative(a: string, b: string): string;
};

const ROOT = path.resolve(__dirname, '../..');
const SOURCE_DIRS = ['app', 'features', 'shared'];

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

const QUOTED = /['"]([a-z]+(?:-[a-z]+)*)['"]/g;

/** Quoted literals inside `<Icon name=...>`, `icon: '...'` and the `*_ICON` record maps. */
function scannedNames(): Map<string, string> {
  const found = new Map<string, string>();
  const add = (expr: string, file: string) => {
    for (const m of expr.matchAll(QUOTED)) found.set(m[1], file);
  };
  for (const dir of SOURCE_DIRS) {
    for (const file of sourceFiles(path.join(ROOT, dir))) {
      const src = fs.readFileSync(file, 'utf8');
      const rel = path.relative(ROOT, file);
      for (const m of src.matchAll(/<Icon\b[^>]*?\bname=(?:"([^"]+)"|\{([^}]*(?:\{[^}]*\}[^}]*)*)\})/gs)) {
        if (m[1]) found.set(m[1], rel);
        else add(m[2], rel);
      }
      for (const m of src.matchAll(/\bicon\??:\s*(['"][a-z-]+['"])/g)) add(m[1], rel);
      for (const m of src.matchAll(/\b[A-Z_]*ICON\b[^=\n]*=\s*\{([^}]*)\}/g)) add(m[1], rel);
    }
  }
  return found;
}

describe('SF Symbols mapping', () => {
  it('maps every icon name used in the app sources', () => {
    const used = scannedNames();
    expect(used.size).toBeGreaterThan(20);
    const missing = [...used].filter(([name]) => !(name in SF_SYMBOLS)).map(([n, f]) => `${n} (${f})`);
    expect(missing).toEqual([]);
  });

  it('maps every weather condition glyph', () => {
    const missing = [...new Set(Object.values(ICON_CODE_MAP))].filter((n) => !(n in SF_SYMBOLS));
    expect(missing).toEqual([]);
    expect('thermometer' in SF_SYMBOLS).toBe(true); // fallback for unknown codes
  });

  it('maps every moon phase glyph', () => {
    const phases = [
      'New Moon', 'Waxing Crescent', 'First Quarter', 'Waxing Gibbous', 'Full Moon',
      'Waning Gibbous', 'Last Quarter', 'Waning Crescent',
    ];
    for (const p of phases) expect(moonIcon(p) in SF_SYMBOLS).toBe(true);
  });
});
