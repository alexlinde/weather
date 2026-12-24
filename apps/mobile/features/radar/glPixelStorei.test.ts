import { describe, expect, it, jest } from '@jest/globals';

import { quietPixelStorei } from './glPixelStorei';

describe('quietPixelStorei', () => {
  it('forwards only UNPACK_FLIP_Y_WEBGL and UNPACK_ALIGNMENT, on the context', () => {
    const calls: unknown[][] = [];
    // As in expo-gl: the method lives on the prototype and reads the context from `this`.
    const proto = {
      pixelStorei(this: unknown, pname: number, param: number | boolean) {
        calls.push([this, pname, param]);
      },
    };
    const gl = Object.create(proto) as typeof proto;
    quietPixelStorei(gl);
    gl.pixelStorei(37440, true); // UNPACK_FLIP_Y_WEBGL
    gl.pixelStorei(37441, false); // UNPACK_PREMULTIPLY_ALPHA_WEBGL
    gl.pixelStorei(3317, 1); // UNPACK_ALIGNMENT
    gl.pixelStorei(37443, 0); // UNPACK_COLORSPACE_CONVERSION_WEBGL
    gl.pixelStorei(3314, 256); // UNPACK_ROW_LENGTH
    expect(calls).toEqual([
      [gl, 37440, true],
      [gl, 3317, 1],
    ]);
  });

  it('matches what the installed expo-gl implements', () => {
    // No Node types in this project.
    const { readFileSync } = jest.requireActual<{ readFileSync: (path: string, encoding: string) => string }>('fs');
    const pkg = (require as unknown as { resolve: (id: string) => string }).resolve('expo-gl/package.json');
    const src = readFileSync(pkg.replace('package.json', 'common/EXWebGLMethods.cpp'), 'utf8');
    const body = src.slice(src.indexOf('NATIVE_METHOD(pixelStorei)'), src.indexOf('SIMPLE_NATIVE_METHOD(polygonOffset'));
    expect([...body.matchAll(/case (\w+):/g)].map((m) => m[1]).sort()).toEqual(['GL_UNPACK_ALIGNMENT', 'GL_UNPACK_FLIP_Y_WEBGL']);
  });
});
