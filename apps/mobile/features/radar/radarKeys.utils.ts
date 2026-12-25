/**
 * Web keyboard shortcuts for the radar screen (pure mapping; `RadarScreen`
 * installs the listener):
 *   Space        play / pause
 *   ← / →        previous / next frame
 *   1–6          product by registry order (1 = Reflectivity)
 *   L            Layers panel
 *   Esc          close the Layers panel, then the vertical slice, else the radar screen
 */
export type RadarKeyAction =
  | { type: 'togglePlay' }
  | { type: 'step'; delta: -1 | 1 }
  | { type: 'product'; index: number }
  | { type: 'toggleLayers' }
  | { type: 'escape' };

export interface RadarKeyEvent {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  /** Tag name of the event target (shortcuts are ignored while typing). */
  targetTag?: string | null;
  targetEditable?: boolean;
}

const TYPING_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

export function radarKeyAction(e: RadarKeyEvent): RadarKeyAction | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if (e.targetEditable || (e.targetTag && TYPING_TAGS.has(e.targetTag.toUpperCase()))) return null;
  switch (e.key) {
    case ' ':
    case 'Spacebar':
      return { type: 'togglePlay' };
    case 'ArrowLeft':
      return { type: 'step', delta: -1 };
    case 'ArrowRight':
      return { type: 'step', delta: 1 };
    case 'l':
    case 'L':
      return { type: 'toggleLayers' };
    case 'Escape':
    case 'Esc':
      return { type: 'escape' };
    default:
      if (/^[1-6]$/.test(e.key)) return { type: 'product', index: Number(e.key) - 1 };
      return null;
  }
}
