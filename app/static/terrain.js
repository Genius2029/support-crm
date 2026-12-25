// The survey map behind the pages: rock in two corners and the contour lines around it.
// Drawn by a fragment shader, so nothing is downloaded and the light can follow the pointer.
const VERTEX = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 size; uniform float time, scroll, rise, dim; uniform vec2 light;
out vec4 color;

vec2 hash(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453) * 2. - 1.;
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(dot(hash(i), f), dot(hash(i + vec2(1, 0)), f - vec2(1, 0)), u.x),
             mix(dot(hash(i + vec2(0, 1)), f - vec2(0, 1)), dot(hash(i + 1.), f - 1.), u.x), u.y);
}
float ridges(vec2 p) {
  float sum = 0., weight = .5, carry = 1.;
  p += .22 * vec2(noise(p * 2.1), noise(p * 2.1 + 7.));
  for (int i = 0; i < 8; i++) {
    float n = 1. - abs(noise(p)) * 2.1;
    n *= n * carry; carry = clamp(n * 1.9, .12, 1.);
    sum += n * weight; weight *= .6;
    p = mat2(1.64, 1.18, -1.18, 1.64) * p;
  }
  return sum;
}

void main() {
  vec2 px = gl_FragCoord.xy; px.y = size.y - px.y;
  float unit = min(size.x * .72, size.y) ;
  vec2 q = px / unit, far = size / unit;
  vec3 ground = vec3(.047, .031, .082);
  ground += (fract(sin(dot(floor(px), vec2(12.98, 78.23))) * 43758.5) - .5) * .012;

  // Altitude: high in the corners, falling towards the reading area.
  vec2 s = q + vec2(0., scroll * .12);
  float drift = time * .012;
  float swell = .30 * noise(s * 1.7 + drift) + .13 * noise(s * 3.6 - drift * 1.5);
  vec2 a = (q - vec2(-.04, -.10 - scroll * .30)) / vec2(.66, .56);
  vec2 b = (q - far - vec2(.05, .08 - rise * .16)) / vec2(.80 + rise * 1.1, .56 + rise * .10);
  float high = max(1. - length(a), 1. - length(b)) + swell;

  if (high < .02) { color = vec4(ground, 1.); return; }

  float steps = high * 24.;
  float line = abs(fract(steps) - .5) / fwidth(steps);
  float stroke = 1. - smoothstep(.1, .95, abs(line - .5 / fwidth(steps)));
  float major = step(mod(floor(steps + .5), 5.), .5);
  float broken = smoothstep(-.12, .05, noise(q * 7. + floor(steps + .5) * 3.));
  float shore = smoothstep(.02, .26, high) * (1. - smoothstep(.50, .62, high));
  vec3 c = ground + vec3(.72, .62, .95) * stroke * shore * mix(.20 * broken, .42, major);

  float rock = smoothstep(.36, .60, high + noise(q * 8.) * .14 + noise(q * 34.) * .10);
  if (rock > .003) {
    vec2 r = s * vec2(3.3, 4.3) + 3.; float e = .006;
    float h = ridges(r);
    vec2 slope = vec2(ridges(r + vec2(e, 0.)) - h, ridges(r + vec2(0., e)) - h) / e;
    vec3 normal = normalize(vec3(-slope * .30, 1.));
    vec3 sun = normalize(vec3(light.x, light.y, .55));
    float lit = pow(max(dot(normal, sun), 0.), 1.25);
    float grit = .78 + .44 * noise(q * 210.) + .3 * noise(q * 90.);
    float tone = lit * grit * mix(.05, .46, smoothstep(.22, .95, h));
    c = mix(c, ground * .8 + vec3(.84, .62, 1.32) * tone, rock);
  }
  color = vec4(mix(ground, c, dim), 1.);
}`;

export function terrain({ live = true, dim = 1 } = {}) {
  const canvas = document.createElement("canvas");
  canvas.className = "terrain";
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "low-power" });
  if (!gl) return;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error(gl.getProgramInfoLog(program));
    return;
  }
  document.body.prepend(canvas);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.bindAttribLocation(program, 0, "p");
  gl.vertexAttribPointer(gl.getAttribLocation(program, "p"), 2, gl.FLOAT, false, 0, 0);
  const at = Object.fromEntries(["size", "time", "scroll", "rise", "light", "dim"].map((n) => [n, gl.getUniformLocation(program, n)]));

  const moving = live && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const aim = { x: -0.55, y: -0.5 }, sun = { ...aim };
  let last = 0, scroll = 0;

  const draw = (now) => {
    const ratio = Math.min(devicePixelRatio || 1, 1.5);
    const width = Math.round(innerWidth * ratio), height = Math.round(innerHeight * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    }
    const room = document.documentElement.scrollHeight - innerHeight;
    const target = live ? scrollY / innerHeight : 0;
    scroll += (target - scroll) * (moving ? 0.14 : 1);
    sun.x += (aim.x - sun.x) * 0.05;
    sun.y += (aim.y - sun.y) * 0.05;
    const left = live && room > innerHeight ? Math.max(0, 1 - (room / innerHeight - scroll) / 0.9) : 0;
    gl.uniform2f(at.size, width, height);
    gl.uniform1f(at.time, now / 1000);
    gl.uniform1f(at.scroll, scroll);
    gl.uniform1f(at.rise, left * left * (3 - 2 * left));
    gl.uniform2f(at.light, sun.x, sun.y);
    gl.uniform1f(at.dim, dim);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  if (moving) {
    addEventListener("pointermove", (e) => {
      aim.x = (e.clientX / innerWidth - 0.5) * 1.7;
      aim.y = (e.clientY / innerHeight - 0.5) * 1.7;
    }, { passive: true });
    const frame = (now) => {
      requestAnimationFrame(frame);
      if (now - last < 30) return; // about 30 frames a second is plenty for a slow map
      last = now;
      draw(now);
    };
    requestAnimationFrame(frame);
  } else {
    draw(0);
    addEventListener("resize", () => draw(0));
    if (live) addEventListener("scroll", () => draw(0), { passive: true });
  }
}
