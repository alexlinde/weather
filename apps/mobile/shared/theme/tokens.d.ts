export type ColorRole =
  | 'bg'
  | 'surface'
  | 'surface-2'
  | 'scrim'
  | 'border'
  | 'text-1'
  | 'text-2'
  | 'text-3'
  | 'accent'
  | 'on-accent'
  | 'precip'
  | 'danger'
  | 'warning';

export type ColorScheme = 'light' | 'dark';
export type Palette = Readonly<Record<ColorRole, string>>;
export type TypeRole = 'display' | 'title' | 'headline' | 'body' | 'label' | 'caption';

export const palette: Readonly<Record<ColorScheme, Palette>>;
export const typeScale: Readonly<Record<TypeRole, readonly [number, number]>>;
export const fonts: Readonly<{ tabularNums: string[] }>;
export function cssVariables(scheme: ColorScheme): Record<string, string>;
export function toChannels(value: string): string;
