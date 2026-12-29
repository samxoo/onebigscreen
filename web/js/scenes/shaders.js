/**
 * Compiles a pair of shaders. `at` finds their uniforms by name.
 *
 * @param {WebGL2RenderingContext} gl
 * @returns {{ id: WebGLProgram, at: (name: string) => WebGLUniformLocation | null }}
 */
export function program(gl, vertex, fragment) {
  const id = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(id, shader);
  }
  gl.linkProgram(id);
  if (!gl.getProgramParameter(id, gl.LINK_STATUS) && !gl.isContextLost()) {
    const logs = gl.getAttachedShaders(id).map((shader) => gl.getShaderInfoLog(shader));
    throw new Error(`Shader: ${gl.getProgramInfoLog(id)} ${logs.join(' ')}`);
  }
  const places = new Map();
  const at = (name) => {
    if (!places.has(name)) places.set(name, gl.getUniformLocation(id, name));
    return places.get(name);
  };
  return { id, at };
}
