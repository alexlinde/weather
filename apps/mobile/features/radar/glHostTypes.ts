import type { StyleProp, ViewStyle } from 'react-native';

import type { GLHostContext } from './RadarController';

export interface GLHostProps {
  onCreated: (ctx: GLHostContext) => void;
  onResize?: (width: number, height: number, pixelRatio: number) => void;
  /** Web-only: mouse wheel / trackpad zoom. `focalX/Y` are canvas-relative px. */
  onWheelZoom?: (focalX: number, focalY: number, dZoom: number) => void;
  /**
   * Web-only wheel behavior. `zoom` (default): every wheel event zooms the map.
   * `page`: a plain wheel scrolls the page (the map sits in a scroll view); only
   * ctrl/cmd + wheel and trackpad pinch (which arrives with ctrlKey) zoom.
   */
  wheelMode?: 'zoom' | 'page';
  /** Web-only, `page` mode: a plain wheel passed through to the page (show a hint). */
  onWheelPassThrough?: () => void;
  /** Web-only: right-button drag step (px since the previous move); rotate / tilt on the radar screen. */
  onRightDrag?: (dx: number, dy: number) => void;
  /** Web-only: mouse hover over the canvas (canvas-relative px); null when it leaves. */
  onHover?: (x: number, y: number) => void;
  onHoverEnd?: () => void;
  style?: StyleProp<ViewStyle>;
}
