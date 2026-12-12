/**
 * Web GL host: a WebGL2 <canvas> backing a three.js renderer. Native resolves
 * GLHost.native.tsx (expo-gl) instead.
 */
import { useEffect, useRef } from 'react';
import * as THREE from 'three';

import type { GLHostProps } from './glHostTypes';

export function GLHost({
  onCreated,
  onResize,
  onWheelZoom,
  wheelMode = 'zoom',
  onWheelPassThrough,
  onHover,
  onHoverEnd,
  onRightDrag,
  style,
}: GLHostProps) {
  const onRightDragRef = useRef(onRightDrag);
  onRightDragRef.current = onRightDrag;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onCreatedRef = useRef(onCreated);
  const onResizeRef = useRef(onResize);
  const onWheelZoomRef = useRef(onWheelZoom);
  onCreatedRef.current = onCreated;
  onResizeRef.current = onResize;
  onWheelZoomRef.current = onWheelZoom;
  const wheelModeRef = useRef(wheelMode);
  wheelModeRef.current = wheelMode;
  const onWheelPassThroughRef = useRef(onWheelPassThrough);
  onWheelPassThroughRef.current = onWheelPassThrough;
  const onHoverRef = useRef(onHover);
  const onHoverEndRef = useRef(onHoverEnd);
  onHoverRef.current = onHover;
  onHoverEndRef.current = onHoverEnd;

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      preserveDrawingBuffer: false,
    });
    if (!gl) {
      // eslint-disable-next-line no-console
      console.error('WebGL2 is not available in this browser.');
      return;
    }

    const renderer = new THREE.WebGLRenderer({
      canvas,
      context: gl,
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
    });

    const rect = container.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    onCreatedRef.current({
      renderer,
      width: rect.width,
      height: rect.height,
      pixelRatio: dpr,
      endFrame: () => {},
    });

    const ro = new ResizeObserver(() => {
      const r = container.getBoundingClientRect();
      onResizeRef.current?.(r.width, r.height, window.devicePixelRatio || 1);
    });
    ro.observe(container);

    // Mouse wheel / trackpad zoom (replaces MapLibre scroll-zoom). Trackpad
    // pinch arrives as a wheel event with ctrlKey set and small deltas, so it
    // gets a larger factor than a discrete mouse wheel notch.
    const onWheel = (e: WheelEvent) => {
      if (wheelModeRef.current === 'page' && !e.ctrlKey && !e.metaKey) {
        // Let the page scroll; the map only zooms with ctrl/cmd or a pinch.
        onWheelPassThroughRef.current?.();
        return;
      }
      e.preventDefault();
      const r = container.getBoundingClientRect();
      const focalX = e.clientX - r.left;
      const focalY = e.clientY - r.top;
      const factor = e.ctrlKey ? 0.01 : 0.0025;
      const dZoom = -e.deltaY * factor;
      onWheelZoomRef.current?.(focalX, focalY, dZoom);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    // Right-button drag rotates / tilts the radar screen map: no context menu.
    const onContextMenu = (e: MouseEvent) => e.preventDefault();
    canvas.addEventListener('contextmenu', onContextMenu);

    // Right-button drag (radar screen: rotate / tilt). RNGH's map gesture only takes the left button.
    let right: { id: number; x: number; y: number } | null = null;
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 2 || !onRightDragRef.current) return;
      right = { id: e.pointerId, x: e.clientX, y: e.clientY };
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // capture is best effort
      }
    };
    const onRightMove = (e: PointerEvent) => {
      if (!right || e.pointerId !== right.id) return;
      const dx = e.clientX - right.x;
      const dy = e.clientY - right.y;
      right.x = e.clientX;
      right.y = e.clientY;
      if (dx !== 0 || dy !== 0) onRightDragRef.current?.(dx, dy);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (right && e.pointerId === right.id) right = null;
    };
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onRightMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);

    // Mouse hover (readout bar). Touch/pen pointers are ignored.
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons !== 0) {
        if (e.buttons !== 0) onHoverEndRef.current?.();
        return;
      }
      const r = container.getBoundingClientRect();
      onHoverRef.current?.(e.clientX - r.left, e.clientY - r.top);
    };
    const onPointerLeave = () => onHoverEndRef.current?.();
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerleave', onPointerLeave);

    return () => {
      ro.disconnect();
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onRightMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      renderer.dispose();
      // Free the WebGL context now rather than at GC: browsers cap live
      // contexts (~16), and every /radar visit creates one.
      try {
        renderer.forceContextLoss();
      } catch {
        // already lost
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={containerRef}
      style={{ position: 'relative', width: '100%', height: '100%', ...(style as object) }}
    >
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
    </div>
  );
}
