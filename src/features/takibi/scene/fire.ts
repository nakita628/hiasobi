import {
  AdditiveBlending,
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NormalBlending,
  RGBAFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
} from "three";
import { ImprovedNoise } from "three/addons/math/ImprovedNoise.js";
import { FIRE_RAMP, NOISE } from "./glsl";
import type { SharedUniforms } from "./materials";
import { random } from "./random";

/** Brightness of the fire over time: slow breathing, quick flutter, around 1. */
export function createFlicker() {
  const noise = new ImprovedNoise();
  return (t: number) =>
    1 +
    0.36 * noise.noise(t * 2.1, 0.3, 0.7) +
    0.2 * noise.noise(t * 6.3, 1.3, 0.2) +
    0.1 * noise.noise(t * 15.7, 2.1, 1.7);
}

/** A quad from (-0.5, 0) to (0.5, 1), drawn once per instance. */
function instancedQuad(count: number) {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute(
    "position",
    new Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.instanceCount = count;
  return geometry;
}

// ---------------------------------------------------------------- flames

const FLAME_VERTEX = /* glsl */ `
uniform float uTime;
attribute vec3 aCentre;
attribute vec3 aSize; // width, height, seed
varying vec2 vUv;
varying float vSeed;
void main() {
  vec3 toCamera = cameraPosition - aCentre;
  toCamera.y = 0.0;
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), normalize(toCamera)));
  float lean = sin(uTime * 1.3 + aSize.z * 10.0) * 0.04 + sin(uTime * 3.1 + aSize.z * 4.0) * 0.015;
  vec3 world = aCentre + right * position.x * aSize.x + vec3(lean * position.y * position.y, position.y * aSize.y, 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  vUv = vec2(position.x + 0.5, position.y);
  vSeed = aSize.z;
}
`;

const FLAME_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uFlicker;
varying vec2 vUv;
varying float vSeed;
${NOISE}
${FIRE_RAMP}
void main() {
  float h = vUv.y;
  float x = vUv.x - 0.5;
  float t = uTime;
  vec3 seed = vec3(vSeed * 3.7, vSeed * 1.3, vSeed * 2.1);
  // the flame bends and wobbles more the higher it reaches
  x += fbm3(vec3(h * 1.2 - t * 0.9, t * 0.3, 0.0) + seed) * 0.2 * h * h;
  x += snoise(vec3(x * 4.0, h * 3.0 - t * 3.2, 1.0) + seed) * 0.06 * h;
  // envelope: round at the base, drawn out to a point
  float w = 0.34 * pow(max(1.0 - h, 0.0), 0.8) * smoothstep(-0.08, 0.2, h);
  float d = abs(x) / max(w, 1e-3);
  // turbulence eats into it, more towards the top, and tears off licks
  float n = fbm3(vec3(x * 5.0, h * 4.2 - t * 3.4, t * 0.4) + seed);
  float edge = 1.0 - d + n * (0.25 + 0.75 * h) - h * 0.2;
  float density = smoothstep(0.0, 0.35, edge) * smoothstep(0.0, 0.08, h);
  float core = smoothstep(0.25, 1.0, edge);
  float temperature = density * mix(0.42, 1.0, core) * (1.05 - 0.62 * h);
  vec3 colour = fireRamp(temperature) * (0.55 + 1.7 * temperature * temperature);
  gl_FragColor = vec4(colour * density * (0.8 + 0.2 * uFlicker), 1.0);
}
`;

type FlameSpec = [x: number, y: number, z: number, width: number, height: number];

/** Real flames licking up between the logs, in front of and behind the logo. */
const FLAMES: FlameSpec[] = [
  [0.02, 0.04, 0.1, 0.36, 0.7],
  [-0.09, 0.04, 0.04, 0.3, 0.56],
  [0.1, 0.04, -0.05, 0.32, 0.62],
  [0.02, 0.05, -0.12, 0.34, 0.74],
  [0.15, 0.05, 0.12, 0.24, 0.4],
  [-0.15, 0.06, 0.11, 0.22, 0.36],
  [0.22, 0.08, 0.0, 0.18, 0.3],
  [-0.22, 0.07, -0.04, 0.18, 0.28],
  [-0.05, 0.08, 0.2, 0.2, 0.32],
];

export function createFlames(shared: SharedUniforms) {
  const geometry = instancedQuad(FLAMES.length);
  const rand = random(5);
  geometry.setAttribute(
    "aCentre",
    new InstancedBufferAttribute(new Float32Array(FLAMES.flatMap(([x, y, z]) => [x, y, z])), 3),
  );
  geometry.setAttribute(
    "aSize",
    new InstancedBufferAttribute(
      new Float32Array(FLAMES.flatMap(([, , , w, h]) => [w, h, rand() * 10])),
      3,
    ),
  );
  const material = new ShaderMaterial({
    vertexShader: FLAME_VERTEX,
    fragmentShader: FLAME_FRAGMENT,
    uniforms: { ...shared },
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
    transparent: true,
  });
  const flames = new Mesh(geometry, material);
  flames.frustumCulled = false;
  flames.renderOrder = 2;
  return flames;
}

// ---------------------------------------------------------------- sparks

const SPARK_VERTEX = /* glsl */ `
uniform float uTime;
uniform vec2 uResolution;
uniform float uPixelRatio;
attribute vec4 aSeed;
varying float vAcross;
varying float vAlong;
varying float vFade;
varying vec3 vColour;

vec3 sparkAt(float age, vec4 s) {
  float angle = s.z * 6.2831853;
  float radius = sqrt(s.w) * 0.3;
  vec3 p = vec3(cos(angle) * radius, 0.12 + 0.12 * s.x, sin(angle) * radius);
  float speed = mix(0.75, 2.0, fract(s.x * 7.13));
  p.y += speed * age - 0.14 * age * age;
  float w1 = 1.7 + 2.3 * fract(s.y * 3.7);
  float w2 = 1.1 + 1.9 * fract(s.z * 5.3);
  p.x += (sin(age * w1 + s.y * 31.0) * 0.17 + cos(age * w2 * 1.7 + s.w * 17.0) * 0.07) * age;
  p.z += (cos(age * w2 + s.z * 23.0) * 0.13 + sin(age * w1 * 1.3 + s.x * 11.0) * 0.05) * age;
  p.x += 0.08 * age * age;
  return p;
}

void main() {
  float life = mix(0.9, 3.6, aSeed.x * aSeed.x);
  float age = mod(uTime + aSeed.y * 37.0, life);
  float k = age / life;
  vec4 head = projectionMatrix * viewMatrix * vec4(sparkAt(age, aSeed), 1.0);
  vec4 tail = projectionMatrix * viewMatrix * vec4(sparkAt(max(age - 0.035, 0.0), aSeed), 1.0);
  vec2 half_ = uResolution * 0.5;
  vec2 sh = head.xy / head.w * half_;
  vec2 st = tail.xy / tail.w * half_;
  vec2 d = sh - st;
  float len = length(d);
  vec2 dir = len > 0.001 ? d / len : vec2(0.0, 1.0);
  vec2 normal = vec2(-dir.y, dir.x);
  float width = mix(1.0, 2.2, fract(aSeed.z * 17.0)) * uPixelRatio * (1.0 - 0.4 * k);
  float along = position.y;
  vec2 px = mix(st, sh, along) + dir * (along * 2.0 - 1.0) * width + normal * position.x * 2.0 * width;
  vec4 clip = mix(tail, head, along);
  gl_Position = vec4(px / half_ * clip.w, clip.z, clip.w);
  vAcross = position.x * 2.0;
  vAlong = along;
  float twinkle = 0.6 + 0.4 * sin(uTime * (16.0 + 26.0 * fract(aSeed.w * 9.1)) + aSeed.x * 40.0);
  // most of the time a spark is not there at all: the fire spits them out now and then
  float cycle = floor((uTime + aSeed.y * 37.0) / life);
  float alive = step(0.62, fract(sin((cycle + aSeed.w * 91.0) * 12.9898) * 43758.5453));
  vFade = smoothstep(0.0, 0.05, k) * (1.0 - smoothstep(0.5, 1.0, k)) * twinkle * alive;
  vColour = mix(vec3(1.0, 0.62, 0.24), vec3(1.0, 0.18, 0.03), smoothstep(0.0, 0.75, k)) * 14.0;
}
`;

const SPARK_FRAGMENT = /* glsl */ `
varying float vAcross;
varying float vAlong;
varying float vFade;
varying vec3 vColour;
void main() {
  float across = 1.0 - clamp(abs(vAcross), 0.0, 1.0);
  float glow = across * across * mix(0.3, 1.0, vAlong);
  gl_FragColor = vec4(vColour * glow * vFade, 1.0);
}
`;

export function createSparks(shared: SharedUniforms, count: number) {
  const geometry = instancedQuad(count);
  const rand = random(23);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = rand();
  geometry.setAttribute("aSeed", new InstancedBufferAttribute(seeds, 4));
  const uniforms = {
    uTime: shared.uTime,
    uResolution: { value: new Vector2(1, 1) },
    uPixelRatio: { value: 1 },
  };
  const material = new ShaderMaterial({
    vertexShader: SPARK_VERTEX,
    fragmentShader: SPARK_FRAGMENT,
    uniforms,
    blending: AdditiveBlending,
    depthWrite: false,
    transparent: true,
    // the streak turns with its motion, so either face may be towards the camera
    side: DoubleSide,
  });
  const sparks = new Mesh(geometry, material);
  sparks.frustumCulled = false;
  sparks.renderOrder = 3;
  return {
    sparks,
    setResolution: (w: number, h: number, ratio: number) => {
      uniforms.uResolution.value.set(w, h);
      uniforms.uPixelRatio.value = ratio;
    },
  };
}

// ---------------------------------------------------------------- smoke

/** A soft, lumpy puff of smoke, made once on the CPU. */
function smokeTexture() {
  const size = 128;
  const noise = new ImprovedNoise();
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size - 0.5;
      const v = y / size - 0.5;
      const r = Math.sqrt(u * u + v * v) * 2;
      let n = 0;
      let amp = 0.5;
      let f = 3;
      for (let o = 0; o < 5; o++) {
        n += amp * noise.noise(u * f + 11, v * f + 7, o * 3.1);
        amp *= 0.5;
        f *= 2;
      }
      const falloff = Math.max(0, 1 - r);
      const a = Math.max(0, Math.min(1, falloff * falloff * (0.55 + 1.3 * n)));
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(a * 255);
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

const SMOKE_VERTEX = /* glsl */ `
uniform float uTime;
attribute vec4 aSeed;
varying vec2 vUv;
varying float vAlpha;
varying float vHeight;
void main() {
  float life = 10.0 + 6.0 * aSeed.x;
  float age = mod(uTime + aSeed.y * 60.0, life);
  float k = age / life;
  vec3 c = vec3((aSeed.z - 0.5) * 0.35, 0.7, -0.22 - aSeed.w * 0.45);
  c.y += age * mix(0.26, 0.4, aSeed.z);
  c.x += sin(age * 0.45 + aSeed.x * 6.0) * 0.3 * k + 0.11 * age;
  c.z -= 0.04 * age;
  float size = mix(0.45, 2.6, k) * mix(0.8, 1.25, aSeed.w);
  float angle = aSeed.y * 6.2831853 + age * (aSeed.x - 0.5) * 0.4;
  vec2 corner = vec2(position.x, position.y - 0.5);
  corner = mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * corner;
  vec4 view = viewMatrix * vec4(c, 1.0);
  view.xy += corner * size;
  gl_Position = projectionMatrix * view;
  vUv = vec2(position.x + 0.5, position.y);
  vAlpha = smoothstep(0.0, 0.18, k) * (1.0 - smoothstep(0.4, 1.0, k));
  vHeight = c.y;
}
`;

const SMOKE_FRAGMENT = /* glsl */ `
uniform sampler2D uMap;
uniform float uFlicker;
uniform float uOpacity;
varying vec2 vUv;
varying float vAlpha;
varying float vHeight;
void main() {
  float a = texture2D(uMap, vUv).a * vAlpha * uOpacity;
  // lit orange from below by the fire, grey higher up
  float lit = (1.0 - smoothstep(0.7, 2.6, vHeight)) * uFlicker;
  vec3 colour = mix(vec3(0.035, 0.034, 0.036), vec3(0.32, 0.1, 0.03), lit);
  gl_FragColor = vec4(colour, a);
}
`;

export function createSmoke(shared: SharedUniforms, count: number) {
  const geometry = instancedQuad(count);
  const rand = random(29);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = rand();
  geometry.setAttribute("aSeed", new InstancedBufferAttribute(seeds, 4));
  const map = smokeTexture();
  const material = new ShaderMaterial({
    vertexShader: SMOKE_VERTEX,
    fragmentShader: SMOKE_FRAGMENT,
    uniforms: { ...shared, uMap: { value: map }, uOpacity: { value: 0.22 } },
    blending: NormalBlending,
    depthWrite: false,
    transparent: true,
    side: DoubleSide,
  });
  const smoke = new Mesh(geometry, material);
  smoke.frustumCulled = false;
  smoke.renderOrder = 1;
  return { smoke, map };
}
