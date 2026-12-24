/** The only parameters expo-gl's `pixelStorei` implements (`common/EXWebGLMethods.cpp`, 58.0). */
const UNPACK_ALIGNMENT = 0x0cf5;
const UNPACK_FLIP_Y_WEBGL = 0x9240;

/**
 * Drop `gl.pixelStorei` calls expo-gl ignores anyway: for any other parameter it
 * only logs "EXGL: gl.pixelStorei() doesn't support this parameter yet!", several
 * times per three.js texture upload. Shadows the prototype's method on this context.
 */
export function quietPixelStorei(gl: Pick<WebGL2RenderingContext, 'pixelStorei'>): void {
  const native = gl.pixelStorei;
  gl.pixelStorei = (pname, param) => {
    if (pname === UNPACK_ALIGNMENT || pname === UNPACK_FLIP_Y_WEBGL) native.call(gl as WebGL2RenderingContext, pname, param);
  };
}
