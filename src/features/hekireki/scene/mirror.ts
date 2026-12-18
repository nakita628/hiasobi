import {
  Color,
  DataTexture,
  DepthTexture,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  PerspectiveCamera,
  Plane,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type IUniform,
  type Object3D,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from "three";

/**
 * The wet ground mirrors what stands on the hill: the monument, the floodlights and the
 * lightning. Each frame they are drawn as the camera mirrored in the ground would see
 * them, which is what a puddle shows, and the wet surfaces read that picture where their
 * own reflected view rays meet what they see: sharp where the water is glassy and what
 * it mirrors close, blurred where the rock is rough or the thing far off.
 */

/** The layer of the things the ground mirrors, besides the default one: see `mirrored`. */
export const MIRRORED_LAYER = 1;

/** The height of the ground, where it mirrors (metres). */
const LEVEL = 0;

/** The picture's size against the screen's: it is blurred more often than not. */
const SCALE = 0.5;

export type MirrorUniforms = {
  /** What the ground mirrors, in linear light: black where there is nothing. */
  uMirror: IUniform<Texture>;
  uMirrorDepth: IUniform<Texture>;
  /** World space to the picture's clip space, and back. */
  uMirrorMatrix: IUniform<Matrix4>;
  uMirrorInverse: IUniform<Matrix4>;
  /** The picture's size (texels), and the number of its smallest mipmap level. */
  uMirrorSize: IUniform<Vector2>;
  uMirrorLevels: IUniform<number>;
};

export type Mirror = {
  uniforms: MirrorUniforms;
  /** The picture, drawn by `render`. */
  target: WebGLRenderTarget;
  /** Draws what the ground mirrors as `camera` sees it: each frame, before the scene. */
  render: (renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) => void;
  /** Sizes the picture for a drawing buffer of this size. */
  setSize: (width: number, height: number) => void;
  dispose: () => void;
};

/** Marks `object`, and all that is in it, as something the wet ground mirrors. */
export function mirrored(object: Object3D) {
  object.traverse((child) => child.layers.enable(MIRRORED_LAYER));
}

export function createMirror(): Mirror {
  const depthTexture = new DepthTexture(1, 1);
  const target = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    generateMipmaps: true,
    minFilter: LinearMipmapLinearFilter,
    magFilter: LinearFilter,
    depthTexture,
  });
  const uniforms: MirrorUniforms = {
    uMirror: { value: target.texture },
    uMirrorDepth: { value: depthTexture },
    uMirrorMatrix: { value: new Matrix4() },
    uMirrorInverse: { value: new Matrix4() },
    uMirrorSize: { value: new Vector2(1, 1) },
    uMirrorLevels: { value: 0 },
  };

  // the camera mirrored in the ground: not a mirror image itself, which would turn every
  // face inside out, but turned upside down to look up at the world from below it
  const eye = new PerspectiveCamera();
  eye.layers.set(MIRRORED_LAYER);
  const from = new Vector3();
  const ahead = new Vector3();
  const turn = new Matrix4();
  const ground = new Plane();
  const clip = new Vector4();
  const corner = new Vector4();
  const clearColour = new Color();
  // what a wet surface in the picture itself would see of it while it is drawn, since it
  // could not read it then: nothing (black, and nothing near). None is drawn in it now (see
  // where the footing is left out, in ./index), but one would otherwise stop the drawing
  const blank = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  const far = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  blank.needsUpdate = true;
  far.needsUpdate = true;

  const render = (renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) => {
    camera.updateMatrixWorld();
    from.setFromMatrixPosition(camera.matrixWorld);
    turn.extractRotation(camera.matrixWorld);
    ahead.set(0, 0, -1).applyMatrix4(turn).add(from);
    eye.position.set(from.x, 2 * LEVEL - from.y, from.z);
    eye.up.set(0, 1, 0).applyMatrix4(turn);
    eye.up.y = -eye.up.y;
    eye.lookAt(ahead.x, 2 * LEVEL - ahead.y, ahead.z);
    eye.near = camera.near;
    eye.far = camera.far;
    eye.updateMatrixWorld();
    eye.projectionMatrix.copy(camera.projectionMatrix);

    // move its near plane onto the ground, so nothing under it is drawn (Lengyel's
    // oblique near plane)
    ground.set(new Vector3(0, 1, 0), -LEVEL).applyMatrix4(eye.matrixWorldInverse);
    clip.set(ground.normal.x, ground.normal.y, ground.normal.z, ground.constant);
    const m = eye.projectionMatrix.elements;
    corner.set(
      (Math.sign(clip.x) + m[8]) / m[0],
      (Math.sign(clip.y) + m[9]) / m[5],
      -1,
      (1 + m[10]) / m[14],
    );
    clip.multiplyScalar(2 / clip.dot(corner));
    m[2] = clip.x;
    m[6] = clip.y;
    m[10] = clip.z + 1;
    m[14] = clip.w;
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();

    uniforms.uMirrorMatrix.value.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse);
    uniforms.uMirrorInverse.value.copy(uniforms.uMirrorMatrix.value).invert();

    // nothing behind what it mirrors: the wet surfaces mirror the sky themselves
    const background = scene.background;
    const before = renderer.getRenderTarget();
    const clearAlpha = renderer.getClearAlpha();
    renderer.getClearColor(clearColour);
    scene.background = null;
    uniforms.uMirror.value = blank;
    uniforms.uMirrorDepth.value = far;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, eye);
    renderer.setRenderTarget(before);
    renderer.setClearColor(clearColour, clearAlpha);
    uniforms.uMirror.value = target.texture;
    uniforms.uMirrorDepth.value = depthTexture;
    scene.background = background;
  };

  return {
    uniforms,
    target,
    render,
    setSize: (width, height) => {
      const w = Math.max(1, Math.round(width * SCALE));
      const h = Math.max(1, Math.round(height * SCALE));
      target.setSize(w, h);
      uniforms.uMirrorSize.value.set(w, h);
      uniforms.uMirrorLevels.value = Math.floor(Math.log2(Math.max(w, h)));
    },
    dispose: () => {
      depthTexture.dispose();
      target.dispose();
      blank.dispose();
      far.dispose();
    },
  };
}

/** The wet surfaces' side of it: `hkMirror`, the light of what they mirror. */
export const MIRROR_HEAD = /* glsl */ `
  uniform sampler2D uMirror;
  uniform sampler2D uMirrorDepth;
  uniform mat4 uMirrorMatrix;
  uniform mat4 uMirrorInverse;
  uniform vec2 uMirrorSize;
  uniform float uMirrorLevels;

  /** Where world point p is in the mirrored picture (uv), and whether it is ahead of it (z > 0). */
  vec3 hkMirrorAt(vec3 p) {
    vec4 c = uMirrorMatrix * vec4(p, 1.0);
    return vec3(c.xy / c.w * 0.5 + 0.5, c.w);
  }

  /**
   * The light of what stands on the hill, seen in a surface at world position p with
   * view-space normal n, to add to \`totalEmissiveRadiance\`.
   */
  vec3 hkMirror(vec3 p, vec3 n, float roughness) {
    vec3 wn = normalize((vec4(n, 0.0) * viewMatrix).xyz);
    vec3 v = normalize(p - cameraPosition);
    vec3 r = reflect(v, wn);
    // only what is above it can be seen in it
    if (r.y <= 0.0) return vec3(0.0);
    float nv = clamp(dot(-v, wn), 0.0, 1.0);
    // how far the reflected ray goes before it meets something: guess, then ask the
    // picture's depth what is there (for a point on the ground, any guess finds it)
    vec3 guess = hkMirrorAt(p + r * 2.0);
    if (guess.z <= 0.0) return vec3(0.0);
    float depth = texture(uMirrorDepth, guess.xy).r;
    vec4 hit = uMirrorInverse * vec4(vec3(guess.xy, depth) * 2.0 - 1.0, 1.0);
    float along = depth < 1.0 ? clamp(distance(hit.xyz / hit.w, p), 0.02, 60.0) : 30.0;
    vec3 seen = p + r * along;
    vec3 at = hkMirrorAt(seen);
    if (at.z <= 0.0) return vec3(0.0);
    // a rough surface spreads the reflection over a cone, and seen at a grazing angle
    // stretches it out towards the viewer, the long glow under a light on a wet road:
    // blur the picture to match, more upright than across (in metres where it is seen)
    float spread = min(max(roughness * roughness, 0.002) * along * 2.0, 0.35);
    float stretch = min(spread * min(1.0 / max(nv, 0.05), 6.0), 1.2);
    float blur = max(spread, stretch / 3.0);
    vec2 up = hkMirrorAt(seen + vec3(0.0, 1.0, 0.0)).xy - at.xy;
    float lod = clamp(log2(max(1.0, blur * length(up * uMirrorSize))), 0.0, uMirrorLevels);
    vec3 light = vec3(0.0);
    float total = 0.0;
    for (int i = 0; i < 7; i++) {
      float k = float(i) / 3.0 - 1.0;
      float w = exp(-k * k * 2.0);
      light += textureLod(uMirror, at.xy + up * (k * stretch), lod).rgb * w;
      total += w;
    }
    // one bad texel must not spread through the frame
    if (any(isnan(light)) || any(isinf(light))) return vec3(0.0);
    // the picture knows nothing past its edges
    vec2 inside = smoothstep(vec2(0.0), vec2(0.03), at.xy) * smoothstep(vec2(1.0), vec2(0.97), at.xy);
    float fresnel = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
    return light / total * inside.x * inside.y * fresnel;
  }
`;
