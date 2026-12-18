import {
  AdditiveBlending,
  Color,
  DataTexture,
  DoubleSide,
  InstancedBufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NormalBlending,
  RGBAFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector3,
  Vector4,
} from "three";
import { ImprovedNoise } from "three/addons/math/ImprovedNoise.js";
import { instancedQuad, type ScreenUniforms } from "./lightning";
import type { SharedUniforms } from "./materials";
import { random } from "./random";

function seeds(count: number, seed: number) {
  const rand = random(seed);
  const data = new Float32Array(count * 4);
  for (let i = 0; i < data.length; i++) data[i] = rand();
  return new InstancedBufferAttribute(data, 4);
}

/**
 * Light that falls on rain and mist: the glow of the pyramid's own lightning, the
 * floodlights' beams (cut off a little past what they light, which stands in their way)
 * and the lightning in the storm.
 */
const LIT = /* glsl */ `
uniform vec3 uLampAt[LAMPS];
uniform vec3 uLampColour[LAMPS];
uniform vec4 uFloodAt[FLOODS];
uniform vec4 uFloodAlong[FLOODS];
uniform vec3 uFloodColour;
uniform float uFlash;
vec3 litBy(vec3 p) {
  vec3 glow = vec3(0.0);
  for (int i = 0; i < LAMPS; i++) {
    vec3 to = p - uLampAt[i];
    glow += uLampColour[i] * 0.6 / (1.0 + dot(to, to) * 0.6);
  }
  float flood = 0.0;
  for (int i = 0; i < FLOODS; i++) {
    vec3 to = p - uFloodAt[i].xyz;
    float d = length(to);
    float cosine = dot(to, uFloodAlong[i].xyz) / max(d, 1e-3);
    float inBeam = smoothstep(uFloodAlong[i].w - 0.05, uFloodAlong[i].w + 0.03, cosine);
    flood += inBeam * (1.0 - smoothstep(0.85, 1.05, d / uFloodAt[i].w)) / (0.25 + d * d);
  }
  return glow + uFloodColour * flood + vec3(0.58, 0.66, 1.0) * uFlash * 0.4;
}
`;

// ---------------------------------------------------------------- rain

const RAIN_VERTEX = /* glsl */ `
uniform float uTime;
uniform vec2 uResolution;
uniform float uPixelRatio;
uniform vec3 uCentre;
attribute vec4 aSeed;
varying float vAcross;
varying float vAlong;
varying vec3 vColour;
${LIT}

const float TOP = 9.0;
const float RADIUS = 7.5;
const vec2 WIND = vec2(1.2, 0.5);

void main() {
  float speed = mix(7.5, 10.0, aSeed.z);
  float y = TOP - mod(uTime * speed + aSeed.w * TOP * 7.0, TOP) - 0.3;
  vec2 xz = uCentre.xz + (aSeed.xy - 0.5) * 2.0 * RADIUS + WIND * (y / speed);
  vec3 head = vec3(xz.x, y, xz.y);
  // the streak a drop draws while the shutter is open
  vec3 tail = head + vec3(WIND.x, speed, WIND.y) * 0.022;
  vec4 h = projectionMatrix * viewMatrix * vec4(head, 1.0);
  vec4 t = projectionMatrix * viewMatrix * vec4(tail, 1.0);
  vec2 half_ = uResolution * 0.5;
  vec2 sh = h.xy / h.w * half_;
  vec2 st = t.xy / t.w * half_;
  vec2 d = sh - st;
  float len = length(d);
  vec2 dir = len > 0.001 ? d / len : vec2(0.0, 1.0);
  vec2 normal = vec2(-dir.y, dir.x);
  float width = 0.65 * uPixelRatio;
  float along = position.y;
  vec2 px = mix(st, sh, along) + dir * (along * 2.0 - 1.0) * width + normal * position.x * 2.0 * width;
  vec4 clip = mix(t, h, along);
  gl_Position = vec4(px / half_ * clip.w, clip.z, clip.w);
  vAcross = position.x * 2.0;
  vAlong = along;
  float edge = 1.0 - smoothstep(0.8, 1.0, length(aSeed.xy - 0.5) * 2.0);
  float above = smoothstep(-0.25, 0.1, y);
  float near = smoothstep(0.5, 1.8, distance(head, cameraPosition));
  float shown = (h.w < 0.05 || t.w < 0.05) ? 0.0 : edge * above * near;
  vColour = (vec3(0.014, 0.016, 0.021) + litBy(head) * 0.5) * shown * mix(0.6, 1.0, aSeed.z);
}
`;

const STREAK_FRAGMENT = /* glsl */ `
varying float vAcross;
varying float vAlong;
varying vec3 vColour;
void main() {
  float across = 1.0 - clamp(abs(vAcross), 0.0, 1.0);
  gl_FragColor = vec4(vColour * across * mix(0.25, 1.0, vAlong), 1.0);
}
`;

export type WeatherUniforms = {
  uCentre: { value: Vector3 };
  /** The light of the pyramid's own lightning (see `LampUniforms` in ./materials). */
  uLampAt: { value: Vector3[] };
  uLampColour: { value: Color[] };
  /** Each floodlight: where it is and how far its beam reaches (xyz, w). */
  uFloodAt: { value: Vector4[] };
  /** Which way it points and the cosine of its beam's half-angle (xyz, w). */
  uFloodAlong: { value: Vector4[] };
  uFloodColour: { value: Color };
};

/** The defines the shaders lit by `LIT` need. */
const litDefines = (weather: WeatherUniforms) => ({
  LAMPS: weather.uLampAt.value.length,
  FLOODS: weather.uFloodAt.value.length,
});

/** Rain falling through a box around the hilltop, slanted by the wind. */
export function createRain(
  shared: SharedUniforms,
  screen: ScreenUniforms,
  weather: WeatherUniforms,
  count: number,
) {
  const geometry = instancedQuad(count);
  geometry.setAttribute("aSeed", seeds(count, 71));
  const material = new ShaderMaterial({
    vertexShader: RAIN_VERTEX,
    fragmentShader: STREAK_FRAGMENT,
    uniforms: { ...shared, ...screen, ...weather },
    defines: litDefines(weather),
    blending: AdditiveBlending,
    depthWrite: false,
    transparent: true,
    side: DoubleSide,
  });
  const rain = new Mesh(geometry, material);
  rain.frustumCulled = false;
  rain.renderOrder = 2;
  return rain;
}

// ---------------------------------------------------------------- splashes

const SPLASH_VERTEX = /* glsl */ `
uniform float uTime;
uniform vec3 uCentre;
uniform float uPlateau;
attribute vec4 aSeed;
varying vec2 vUv;
varying float vAge;
varying float vSeed;
varying vec3 vColour;
${LIT}
void main() {
  float life = 0.3;
  float t = uTime + aSeed.x * 17.0;
  float cycle = floor(t / life);
  vAge = fract(t / life);
  // a new spot every time
  vec2 h = fract(sin(vec2(cycle * 12.9898 + aSeed.y * 78.233, cycle * 39.346 + aSeed.z * 11.135)) * 43758.5453);
  float r = sqrt(h.x) * (uPlateau - 0.5);
  float a = h.y * 6.2831853;
  vec3 c = vec3(cos(a) * r, 0.0, sin(a) * r);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  float size = 0.1;
  vec3 world = c + right * position.x * size + vec3(0.0, position.y * size * 0.7, 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  vUv = position.xy;
  vSeed = aSeed.w;
  vColour = (vec3(0.03, 0.034, 0.045) + litBy(c + vec3(0.0, 0.05, 0.0))) * 1.6;
}
`;

const SPLASH_FRAGMENT = /* glsl */ `
varying vec2 vUv;
varying float vAge;
varying float vSeed;
varying vec3 vColour;
void main() {
  // a crown of droplets, thrown up and out
  float a = 0.0;
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float side = (fi - 2.5) / 2.5;
    float speed = 0.75 + 0.5 * fract(sin(fi * 7.13 + vSeed * 13.7) * 4375.5);
    vec2 p = vec2(side * 0.42 * vAge * speed, (1.7 * vAge - 2.6 * vAge * vAge) * speed + 0.04);
    vec2 q = vUv - p;
    a += exp(-dot(q, q) * 3500.0);
  }
  // and a flat ring where it hit
  float ring = exp(-pow(length(vec2(vUv.x, (vUv.y - 0.03) * 5.0)) - vAge * 0.45, 2.0) * 700.0);
  gl_FragColor = vec4(vColour * (a + ring * 0.5) * (1.0 - vAge), 1.0);
}
`;

/** Raindrops bursting on the hilltop. */
export function createSplashes(
  shared: SharedUniforms,
  weather: WeatherUniforms,
  plateau: number,
  count: number,
) {
  const geometry = instancedQuad(count);
  geometry.setAttribute("aSeed", seeds(count, 73));
  const material = new ShaderMaterial({
    vertexShader: SPLASH_VERTEX,
    fragmentShader: SPLASH_FRAGMENT,
    uniforms: { ...shared, ...weather, uPlateau: { value: plateau } },
    defines: litDefines(weather),
    blending: AdditiveBlending,
    depthWrite: false,
    transparent: true,
    side: DoubleSide,
  });
  const splashes = new Mesh(geometry, material);
  splashes.frustumCulled = false;
  splashes.renderOrder = 2;
  return splashes;
}

// ---------------------------------------------------------------- mist

/** A soft, lumpy puff, made once on the CPU. */
function puffTexture() {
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

const MIST_VERTEX = /* glsl */ `
uniform float uTime;
attribute vec4 aSeed;
varying vec2 vUv;
varying float vAlpha;
varying vec3 vColour;
${LIT}
void main() {
  float life = 18.0 + 10.0 * aSeed.x;
  float age = mod(uTime + aSeed.y * 40.0, life);
  float k = age / life;
  float a = aSeed.z * 6.2831853;
  float r = 2.2 + aSeed.w * 7.0;
  vec3 c = vec3(cos(a) * r, 0.2 + 0.8 * aSeed.x, sin(a) * r);
  // drifting with the wind across the hilltop
  c.xz += vec2(0.35, 0.15) * (age - life * 0.5);
  float size = mix(2.4, 4.2, aSeed.w);
  float angle = aSeed.y * 6.2831853 + age * (aSeed.x - 0.5) * 0.05;
  vec2 corner = vec2(position.x, position.y - 0.5);
  corner = mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * corner;
  vec4 view = viewMatrix * vec4(c, 1.0);
  view.xy += corner * size;
  gl_Position = projectionMatrix * view;
  vUv = vec2(position.x + 0.5, position.y);
  vAlpha = smoothstep(0.0, 0.2, k) * (1.0 - smoothstep(0.7, 1.0, k));
  vColour = vec3(0.022, 0.025, 0.032) + litBy(c) * 0.35;
}
`;

const MIST_FRAGMENT = /* glsl */ `
uniform sampler2D uMap;
uniform float uOpacity;
varying vec2 vUv;
varying float vAlpha;
varying vec3 vColour;
void main() {
  gl_FragColor = vec4(vColour, texture2D(uMap, vUv).a * vAlpha * uOpacity);
}
`;

/** Low cloud drifting over the hilltop, lit by the emblem, its floodlights and the lightning. */
export function createMist(shared: SharedUniforms, weather: WeatherUniforms, count: number) {
  const geometry = instancedQuad(count);
  geometry.setAttribute("aSeed", seeds(count, 79));
  const map = puffTexture();
  const material = new ShaderMaterial({
    vertexShader: MIST_VERTEX,
    fragmentShader: MIST_FRAGMENT,
    uniforms: { ...shared, ...weather, uMap: { value: map }, uOpacity: { value: 0.16 } },
    defines: litDefines(weather),
    blending: NormalBlending,
    depthWrite: false,
    transparent: true,
    side: DoubleSide,
  });
  const mist = new Mesh(geometry, material);
  mist.frustumCulled = false;
  mist.renderOrder = 1;
  return mist;
}
