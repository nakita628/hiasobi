import { Vector2 } from "three";

/**
 * The camera, not the scene: heat shimmer above the fire, a little fringing towards
 * the corners, vignette and grain. Runs on the linear HDR image, before tone mapping.
 */
export const FinishShader = {
  name: "TakibiFinish",
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    /** Screen position (0..1) of the base of the fire, and of a point 1 m above it. */
    uFireBase: { value: new Vector2(0.5, 0.2) },
    uFireTop: { value: new Vector2(0.5, 0.6) },
    uAspect: { value: 1 },
    uHaze: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec2 uFireBase;
    uniform vec2 uFireTop;
    uniform float uAspect;
    uniform float uHaze;
    varying vec2 vUv;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
    }

    void main() {
      vec2 uv = vUv;
      // heat haze: a column of rising, wobbling air above the flames
      vec2 axis = uFireTop - uFireBase;
      float metre = length(axis * vec2(uAspect, 1.0));
      vec2 rel = uv - uFireBase;
      float up = dot(rel * vec2(uAspect, 1.0), normalize(axis * vec2(uAspect, 1.0))) / max(metre, 1e-4);
      float side = abs(cross(vec3(normalize(axis * vec2(uAspect, 1.0)), 0.0), vec3(rel * vec2(uAspect, 1.0), 0.0)).z) / max(metre, 1e-4);
      float column = smoothstep(0.0, 0.25, up) * (1.0 - smoothstep(0.5, 1.6, up)) * (1.0 - smoothstep(0.12, 0.45 + 0.2 * up, side));
      vec2 q = vec2(side * 9.0, up * 7.0 - uTime * 2.2);
      vec2 wobble = vec2(vnoise(q) - 0.5, vnoise(q + 17.3) - 0.5);
      uv += wobble * column * uHaze * 0.0045 * metre;

      vec2 c = uv - 0.5;
      float r2 = dot(c * vec2(uAspect, 1.0), c * vec2(uAspect, 1.0)) / max(uAspect * uAspect, 1.0);
      vec2 fringe = c * r2 * 0.012;
      vec3 colour = vec3(
        texture2D(tDiffuse, uv + fringe).r,
        texture2D(tDiffuse, uv).g,
        texture2D(tDiffuse, uv - fringe).b
      );
      colour *= mix(1.0, smoothstep(0.95, 0.1, sqrt(r2) * 1.3), 0.75);
      float grain = hash(vUv * 1371.0 + fract(uTime * 7.31) * 97.0) - 0.5;
      colour *= 1.0 + grain * 0.06;
      gl_FragColor = vec4(max(colour, 0.0), 1.0);
    }
  `,
};
