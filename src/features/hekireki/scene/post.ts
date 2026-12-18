import { Vector2 } from "three";

/**
 * The camera, not the scene: a jolt when thunder cracks close by, a little fringing
 * towards the corners, the glare of a flash, vignette and grain. Runs on the linear
 * HDR image, before tone mapping.
 */
export const FinishShader = {
  name: "HekirekiFinish",
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uAspect: { value: 1 },
    /** Offset of the whole frame (uv), for the jolt of thunder. */
    uShake: { value: new Vector2() },
    /** Light from lightning, as `StormLight.flash`. */
    uFlash: { value: 0 },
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
    uniform float uAspect;
    uniform vec2 uShake;
    uniform float uFlash;
    varying vec2 vUv;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

    void main() {
      vec2 uv = vUv + uShake;
      vec2 c = uv - 0.5;
      float r2 = dot(c * vec2(uAspect, 1.0), c * vec2(uAspect, 1.0)) / max(uAspect * uAspect, 1.0);
      vec2 fringe = c * r2 * 0.014;
      vec3 colour = vec3(
        texture2D(tDiffuse, uv + fringe).r,
        texture2D(tDiffuse, uv).g,
        texture2D(tDiffuse, uv - fringe).b
      );
      // a flash veils the whole frame a little, as glare in the lens
      colour += vec3(0.58, 0.66, 1.0) * uFlash * 0.012;
      colour *= mix(1.0, smoothstep(0.95, 0.1, sqrt(r2) * 1.3), 0.72);
      float grain = hash(vUv * 1371.0 + fract(uTime * 7.31) * 97.0) - 0.5;
      colour *= 1.0 + grain * 0.07;
      gl_FragColor = vec4(max(colour, 0.0), 1.0);
    }
  `,
};
