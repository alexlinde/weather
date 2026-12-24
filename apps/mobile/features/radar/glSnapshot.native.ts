/**
 * Picture of an expo-gl frame as a PNG file. The view's own framebuffer is
 * multisampled, which `glReadPixels` (behind `takeSnapshotAsync`) cannot read:
 * the frame is resolved into a temporary single-sample framebuffer first.
 */
import * as FileSystem from 'expo-file-system/legacy';
import { GLView, type ExpoWebGLRenderingContext } from 'expo-gl';
import { Vector2, type WebGLRenderer } from 'three';

export interface FrameSnapshot {
  uri: string;
  /** Delete the file. */
  dispose: () => void;
}

export async function snapshotFrame(
  gl: ExpoWebGLRenderingContext,
  renderer: WebGLRenderer,
  render: () => void,
): Promise<FrameSnapshot> {
  render();
  // The renderer's size, not `gl.drawingBufferWidth`: that one keeps the size the view was created with.
  const { x: width, y: height } = renderer.getDrawingBufferSize(new Vector2());

  const framebuffer = gl.createFramebuffer();
  const color = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, color);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height);
  gl.bindRenderbuffer(gl.RENDERBUFFER, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
  gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  // Back to the view's framebuffer, as three.js left it.
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.endFrameEXP();

  try {
    const shot = await GLView.takeSnapshotAsync(gl, {
      framebuffer: framebuffer ?? undefined,
      rect: { x: 0, y: 0, width, height },
      format: 'png',
    });
    const uri = shot.localUri;
    return { uri, dispose: () => void FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined) };
  } finally {
    gl.deleteFramebuffer(framebuffer);
    gl.deleteRenderbuffer(color);
  }
}
