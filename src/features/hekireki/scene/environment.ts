import {
  BackSide,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DataTexture,
  Float32BufferAttribute,
  IcosahedronGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  Object3D,
  PMREMGenerator,
  Quaternion,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  UnsignedByteType,
  Vector3,
  Vector4,
  type IUniform,
  type WebGLRenderer,
} from "three";
import { ImprovedNoise } from "three/addons/math/ImprovedNoise.js";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { NOISE } from "./glsl";
import { patchMaterial, type LampUniforms, type SharedUniforms } from "./materials";
import { MIRROR_HEAD, type MirrorUniforms } from "./mirror";
import { random } from "./random";

/** Colour of the air at the horizon: the fog and the bottom of the sky meet here. */
export const HORIZON = new Color(0.011, 0.013, 0.02);

/** Colour of the light a lightning bolt throws, linear. */
export const FLASH_COLOUR = new Color(0.62, 0.7, 1.0);

/** Radius of the flat hilltop the emblem stands on. */
export const PLATEAU = 6.5;

const terrainNoise = new ImprovedNoise();

/** Height of the ground at (x, z): a flat, rain-soaked hilltop that falls away into the dark. */
export function terrainHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const a = Math.atan2(z, x);
  const edge = PLATEAU + 1.4 * terrainNoise.noise(Math.cos(a) * 1.4, Math.sin(a) * 1.4, 0.5);
  const over = Math.max(0, r - edge);
  const ripple = 0.012 * terrainNoise.noise(x * 0.8, z * 0.8, 1.7);
  const crags = over * 0.18 * terrainNoise.noise(x * 0.13, z * 0.13, 3.1);
  return ripple - 0.07 * over ** 1.5 + crags;
}

// ---------------------------------------------------------------- sky

const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}
`;

const SKY_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uFlash;
uniform vec3 uHorizon;
uniform vec3 uFlashColour;
uniform vec4 uBoltSky;
uniform vec4 uSheet;
varying vec3 vDir;
${NOISE}

/** How much of the light of a flash in direction 'towards' reaches direction 'dir'. */
float glowFrom(vec3 dir, vec3 towards, float tight, float broad) {
  float c = max(dot(dir, normalize(towards)), 0.0);
  return pow(c, tight) + 0.22 * pow(c, broad);
}

void main() {
  vec3 dir = normalize(vDir);
  float h = dir.y;
  // the cloud deck, a ceiling seen in perspective, turning slowly about the hill
  vec2 uv = dir.xz / (max(h, 0.0) + 0.12);
  float swirl = uTime * 0.008 + 0.5 / (1.0 + dot(uv, uv) * 0.04);
  uv = mat2(cos(swirl), -sin(swirl), sin(swirl), cos(swirl)) * uv;
  vec3 q = vec3(uv * 0.3, uTime * 0.012);
  vec3 warp = vec3(fbm3(q + vec3(0.0, 0.0, 1.7)), fbm3(q + vec3(5.2, 1.3, 0.0)), 0.0);
  float dens = fbm5(q * 1.7 + warp * 1.1 + vec3(uTime * 0.01, 0.0, 0.0));
  float cloud = smoothstep(-0.4, 0.55, dens);
  // lumps catch light from below, the gaps between them stay dark
  float lumps = 0.5 + 0.5 * fbm3(vec3(uv * 1.1, 3.0 + uTime * 0.02));
  vec3 col = uHorizon * mix(0.4, 2.1, cloud) * mix(0.8, 1.2, lumps);
  col = mix(uHorizon, col, smoothstep(-0.02, 0.1, h));
  // lightning lights the clouds from inside: most where it is, through the thickest cloud
  float inside = (0.15 + 1.3 * cloud * lumps);
  col += uFlashColour * uBoltSky.w * glowFrom(dir, uBoltSky.xyz, 24.0, 3.0) * inside;
  col += uFlashColour * uSheet.w * glowFrom(dir, uSheet.xyz, 7.0, 1.5) * inside;
  col += uFlashColour * uFlash * 0.05 * (0.4 + cloud);
  // below the horizon the land hides it, but keep the haze there
  col = mix(col, uHorizon, smoothstep(0.0, -0.12, h));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** The storm overhead: a slowly turning deck of cloud that lightning lights from inside. */
export function createSky(shared: SharedUniforms) {
  const material = new ShaderMaterial({
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    uniforms: {
      uTime: shared.uTime,
      uFlash: shared.uFlash,
      uHorizon: { value: HORIZON },
      uFlashColour: { value: FLASH_COLOUR },
      // direction and brightness of the cloud the current bolt comes out of
      uBoltSky: { value: new Vector4(0, 1, 0, 0) },
      // direction and brightness of lightning hidden inside the clouds
      uSheet: { value: new Vector4(0, 1, 0, 0) },
    },
    side: BackSide,
    depthWrite: false,
    fog: false,
  });
  const sky = new Mesh(new SphereGeometry(90, 48, 24), material);
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  return {
    sky,
    boltSky: material.uniforms.uBoltSky.value as Vector4,
    sheet: material.uniforms.uSheet.value as Vector4,
  };
}

/** Bakes a sky, given as GLSL that sets `col` for the direction `d`, into an environment map. */
function bakeSky(renderer: WebGLRenderer, body: string) {
  const envScene = new Scene();
  const material = new ShaderMaterial({
    side: BackSide,
    vertexShader:
      "varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      ${NOISE}
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = vec3(0.0);
        ${body}
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new Mesh(new SphereGeometry(10, 48, 24), material));
  const pmrem = new PMREMGenerator(renderer);
  const target = pmrem.fromScene(envScene, 0.02);
  pmrem.dispose();
  material.dispose();
  return target;
}

/** The storm ceiling over dark wet land: what the ground and the rocks reflect. */
const STORM_SKY = /* glsl */ `
  col = mix(vec3(0.016, 0.018, 0.028), vec3(0.034, 0.038, 0.056), smoothstep(-0.05, 0.6, d.y));
  // the land below, wet and dark, warmed a little by the floodlit yellow
  col = mix(col, vec3(0.012, 0.0095, 0.006), smoothstep(0.02, -0.35, d.y));
  // the far edge of the storm: a long pale band low on the horizon
  vec3 band = normalize(vec3(-0.6, 0.1, -0.8));
  col += vec3(0.1, 0.11, 0.16) * pow(max(dot(d, band), 0.0), 14.0);
  // broad patches of cloud-light
  col += vec3(0.6, 0.66, 0.9) * pow(max(dot(d, normalize(vec3(-0.45, 0.6, 0.65))), 0.0), 36.0);
  col += vec3(0.1, 0.11, 0.16) * pow(max(dot(d, normalize(vec3(0.5, 0.8, 0.3))), 0.0), 5.0);
  col += vec3(0.3, 0.33, 0.48) * pow(max(dot(d, normalize(vec3(0.75, 0.3, -0.6))), 0.0), 20.0);
`;

/**
 * What the monument reflects: the same storm, with the breaks in the cloud where the
 * moon is behind it brighter and more ragged, so that its wet paint and glass have
 * something with a shape to them to reflect.
 */
const EMBLEM_SKY = /* glsl */ `
  ${STORM_SKY}
  float breaks = fbm3(d * 2.6 + vec3(0.0, 0.0, 1.3)) + 0.5 * fbm3(d * 7.0 + 4.0) * 0.5;
  float high = smoothstep(0.02, 0.45, d.y);
  col += vec3(0.32, 0.36, 0.5) * smoothstep(0.12, 0.55, breaks) * high;
  // the moon's glow through the thinnest of it
  col += vec3(0.7, 0.75, 0.95) * pow(max(dot(d, normalize(vec3(-0.5, 0.62, 0.6))), 0.0), 40.0)
    * smoothstep(0.0, 0.4, breaks + 0.2);
  // the glow low along the horizon
  col += vec3(0.16, 0.17, 0.23) * exp(-pow((d.y + 0.02) / 0.08, 2.0));
`;

/** The reflections of the land, the rocks and the sky, baked once. */
export const createEnvironment = (renderer: WebGLRenderer) => bakeSky(renderer, STORM_SKY);

/** The monument's own reflections, baked once. */
export const createEmblemEnvironment = (renderer: WebGLRenderer) => bakeSky(renderer, EMBLEM_SKY);

// ---------------------------------------------------------------- ground

/** World size (metres) of the square the burn mark under the emblem is drawn in. */
const SCORCH_SIZE = 7;

/**
 * A Lichtenberg figure, the branching scar lightning leaves in the ground, grown from
 * `roots` (world x, z) by random walks that fork as they go. Red is the channel, green
 * a soft halo around it, blue how far along the branches from its root (0..1).
 */
export function lichtenbergTexture(roots: [number, number][], size = 512) {
  const rand = random(41);
  const core = new Float32Array(size * size);
  const reach = new Float32Array(size * size).fill(1);
  const toPx = (v: number) => (v / SCORCH_SIZE + 0.5) * size;
  const stamp = (x: number, y: number, radius: number, along: number) => {
    const r = Math.ceil(radius + 1);
    const cx = Math.round(x);
    const cy = Math.round(y);
    for (let j = -r; j <= r; j++) {
      for (let i = -r; i <= r; i++) {
        const px = cx + i;
        const py = cy + j;
        if (px < 0 || py < 0 || px >= size || py >= size) continue;
        const d = Math.hypot(px - x, py - y);
        const v = Math.max(0, Math.min(1, radius + 0.5 - d));
        const k = py * size + px;
        if (v > 0) {
          core[k] = Math.max(core[k], v);
          reach[k] = Math.min(reach[k], along);
        }
      }
    }
  };
  type Branch = {
    x: number;
    y: number;
    angle: number;
    width: number;
    steps: number;
    along: number;
    gen: number;
  };
  const stack: Branch[] = [];
  const longest = size * 0.3;
  for (const [rx, rz] of roots) {
    const arms = 6;
    const turn = rand() * Math.PI * 2;
    for (let k = 0; k < arms; k++) {
      stack.push({
        x: toPx(rx),
        y: toPx(rz),
        angle: turn + (k / arms) * Math.PI * 2 + (rand() - 0.5) * 0.7,
        width: 2.4,
        steps: longest * (0.55 + rand() * 0.45),
        along: 0,
        gen: 0,
      });
    }
  }
  while (stack.length) {
    const b = stack.pop();
    if (!b) break;
    let { x, y, angle, width, along } = b;
    const heading = angle;
    for (let s = 0; s < b.steps; s++) {
      // wander, but keep heading away from the root
      angle += (rand() - 0.5) * 0.9;
      angle += (heading - angle) * 0.08;
      x += Math.cos(angle) * 1.2;
      y += Math.sin(angle) * 1.2;
      along += 1.2 / longest;
      stamp(x, y, width, Math.min(1, along));
      width = Math.max(0.55, width * 0.994);
      if (b.gen < 4 && rand() < 0.03 + 0.012 * b.gen) {
        const side = rand() < 0.5 ? -1 : 1;
        stack.push({
          x,
          y,
          angle: angle + side * (0.45 + rand() * 0.7),
          width: width * 0.7,
          steps: (b.steps - s) * (0.35 + rand() * 0.4),
          along,
          gen: b.gen + 1,
        });
      }
    }
  }
  // the halo: a few box blurs of the channels
  let halo = Float32Array.from(core);
  const tmp = new Float32Array(size * size);
  for (let pass = 0; pass < 3; pass++) {
    const r = 4;
    for (let y = 0; y < size; y++) {
      let acc = 0;
      for (let x = -r; x <= r; x++) acc += halo[y * size + Math.min(size - 1, Math.max(0, x))];
      for (let x = 0; x < size; x++) {
        tmp[y * size + x] = acc / (2 * r + 1);
        acc += halo[y * size + Math.min(size - 1, x + r + 1)] - halo[y * size + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < size; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[Math.min(size - 1, Math.max(0, y)) * size + x];
      for (let y = 0; y < size; y++) {
        halo[y * size + x] = acc / (2 * r + 1);
        acc += tmp[Math.min(size - 1, y + r + 1) * size + x] - tmp[Math.max(0, y - r) * size + x];
      }
    }
  }
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = Math.round(core[i] * 255);
    data[i * 4 + 1] = Math.round(Math.min(1, halo[i] * 2.2) * 255);
    data[i * 4 + 2] = Math.round(reach[i] * 255);
    data[i * 4 + 3] = 255;
  }
  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** A disc of rings, close together in the middle, for terrain that only needs detail near the hill. */
function terrainGeometry(radius: number, rings: number, segments: number) {
  const positions: number[] = [];
  const indices: number[] = [];
  positions.push(0, terrainHeight(0, 0), 0);
  for (let i = 1; i <= rings; i++) {
    const r = radius * (i / rings) ** 1.8;
    for (let j = 0; j < segments; j++) {
      const a = (j / segments) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      positions.push(x, terrainHeight(x, z), z);
    }
  }
  const at = (i: number, j: number) => (i === 0 ? 0 : 1 + (i - 1) * segments + (j % segments));
  for (let j = 0; j < segments; j++) indices.push(0, at(1, j + 1), at(1, j));
  for (let i = 1; i < rings; i++) {
    for (let j = 0; j < segments; j++) {
      const a = at(i, j);
      const b = at(i, j + 1);
      const c = at(i + 1, j + 1);
      const d = at(i + 1, j);
      indices.push(a, b, c, a, c, d);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export type GroundUniforms = {
  /** 0..1.3: how far the current of the monument's last lightning has run out over the ground, along the scar. */
  uGroundSurge: IUniform<number>;
  /** How bright that current is on the ground: 1 as it runs out, gone a moment later. */
  uGroundGlow: IUniform<number>;
};

/**
 * Wet rock with standing water on the hilltop, and the scar of past strikes under the
 * emblem. `roots` are where current from it runs into the ground (x, z); `occluders`
 * are spheres (centre, radius) roughly filling the emblem's lower parts, which shade the
 * ground under them from the sky; `lamps` are the light of its own lightning.
 */
export function createGround(
  shared: SharedUniforms,
  roots: [number, number][],
  occluders: Vector4[],
  lamps: LampUniforms,
  mirror: MirrorUniforms,
) {
  const lampCount = lamps.uLampAt.value.length;
  const scar = lichtenbergTexture(roots);
  const uniforms: GroundUniforms = {
    uGroundSurge: { value: 1.3 },
    uGroundGlow: { value: 0 },
  };
  const material = patchMaterial(
    // no clearcoat: it would reflect off the flat geometry and ignore the rain rings
    new MeshPhysicalMaterial({ color: 0x101010, roughness: 0.5, metalness: 0 }),
    "hk-ground",
    {
      uniforms: {
        ...shared,
        ...uniforms,
        ...mirror,
        uScar: { value: scar },
        uScarSize: { value: SCORCH_SIZE },
        uPlateau: { value: PLATEAU },
        uOccluders: { value: occluders },
        ...lamps,
      },
      fragmentHead: /* glsl */ `
        uniform float uTime; uniform float uCharge;
        uniform float uGroundSurge; uniform float uGroundGlow;
        uniform sampler2D uScar; uniform float uScarSize; uniform float uPlateau;
        uniform vec4 uOccluders[${occluders.length}];
        uniform vec3 uLampAt[${lampCount}];
        uniform vec3 uLampColour[${lampCount}];
        float hkPuddle; float hkScorch; vec4 hkScar;
        ${MIRROR_HEAD}

        /** Slope of the rain rings on standing water at p (metres): each cell has a drop at its own time. */
        vec2 hkRipples(vec2 p, float t) {
          vec2 slope = vec2(0.0);
          for (int layer = 0; layer < 2; layer++) {
            float fl = float(layer);
            vec2 q = p * (5.5 + fl * 2.9) + fl * 17.3;
            vec2 cell = floor(q);
            for (int j = -1; j <= 1; j++) {
              for (int i = -1; i <= 1; i++) {
                vec2 c = cell + vec2(float(i), float(j));
                vec3 h = hk_hash3(vec3(c, fl + 3.0));
                vec2 d = q - (c + 0.2 + 0.6 * h.xy);
                float dist = length(d);
                float life = fract(t * (0.7 + 0.6 * h.z) + h.z * 7.0);
                float x = dist - life * 1.1;
                float wave = sin(x * 26.0) * exp(-x * x * 55.0) * (1.0 - life) * (1.0 - life);
                slope += wave * d / max(dist, 1e-3);
              }
            }
          }
          return slope;
        }
      `,
      color: /* glsl */ `
        vec2 gp = vHkWorld.xz;
        float gr = length(gp);
        float gN1 = fbm3(vec3(gp * 0.45, 0.0));
        float gN2 = fbm3(vec3(gp * 2.6, 1.7));
        float gN3 = snoise(vec3(gp * 19.0, 3.1));
        // slabs of dark rock split by cracks, each a shade of its own, with grit and moss between
        vec3 slab = cellular(vec3(gp * 0.85 + 0.35 * vec2(gN1, gN2), 0.0));
        float crack = 1.0 - smoothstep(0.0, 0.07, slab.y - slab.x);
        vec3 rock = vec3(0.03, 0.03, 0.033) * (0.55 + 0.9 * slab.z) * (0.75 + 0.35 * (0.5 + 0.5 * gN2));
        float moss = smoothstep(0.15, 0.6, fbm3(vec3(gp * 1.2, 4.0)) + 0.4 * crack);
        rock = mix(rock, vec3(0.016, 0.02, 0.01) * (0.8 + 0.4 * gN3), moss * 0.7);
        vec3 gCell = cellular(vec3(gp * 6.0 + 0.6 * gN1, 0.0));
        float pebble = smoothstep(0.3, 0.12, gCell.x) * step(0.8, gCell.z) * (0.3 + 0.7 * moss);
        rock = mix(rock, vec3(0.075, 0.075, 0.08) * (0.6 + 0.8 * fract(gCell.z * 17.0)), pebble);
        rock *= 1.0 - 0.75 * crack;
        // standing water in the hollows of the flat top
        float onTop = smoothstep(uPlateau + 0.3, uPlateau - 1.6, gr);
        float gWater = fbm3(vec3(gp * 0.5, 7.3)) + 0.22 * gN2;
        hkPuddle = smoothstep(0.06, 0.16, gWater) * onTop;
        // the rock levels out a little before the water starts, so the edges stay soft
        float gFlat = smoothstep(-0.12, 0.12, gWater) * onTop;
        // burnt black under the emblem, around the scar
        hkScorch = smoothstep(2.3, 0.7, gr + 0.4 * gN2);
        rock = mix(rock, vec3(0.01, 0.0095, 0.0095) * (0.7 + 0.6 * (0.5 + 0.5 * gN3)), hkScorch * 0.85);
        vec2 scarUv = gp / uScarSize + 0.5;
        vec2 scarIn = step(vec2(0.0), scarUv) * step(scarUv, vec2(1.0));
        hkScar = texture2D(uScar, scarUv) * scarIn.x * scarIn.y;
        rock = mix(rock, vec3(0.006), hkScar.g * 0.8);
        // water darkens what it covers
        rock *= mix(1.0, 0.4, hkPuddle);
        // and the emblem keeps the sky off the ground right under it
        float gOpen = 1.0;
        for (int i = 0; i < ${occluders.length}; i++) {
          vec3 d = uOccluders[i].xyz - vHkWorld;
          float d2 = dot(d, d);
          float r = uOccluders[i].w;
          gOpen *= 1.0 - min(1.0, r * r / d2) * clamp(d.y * inversesqrt(d2), 0.0, 1.0);
        }
        diffuseColor.rgb = rock * gOpen;
        float gHeight = (0.0025 * gN2 + 0.0004 * gN3 * (0.5 + moss) - 0.006 * crack
          + 0.003 * pebble * smoothstep(0.3, 0.0, gCell.x)) * (1.0 - gFlat);
      `,
      roughness: /* glsl */ `
        // the slabs are slick with rain, the moss and the cracks are not
        float dry = clamp(moss * 0.8 + crack * 0.5, 0.0, 1.0);
        roughnessFactor = mix(mix(mix(0.28 + 0.1 * gN2, 0.75, dry), 0.3, hkScorch), 0.025, hkPuddle);
      `,
      normal: /* glsl */ `
        normal = hk_bump(-vViewPosition, normal, gHeight);
        if (hkPuddle > 0.01) {
          vec2 slope = hkRipples(gp, uTime);
          vec3 wet = normalize(vec3(-slope.x * 0.05, 1.0, -slope.y * 0.05));
          normal = normalize(mix(normal, normalize((viewMatrix * vec4(wet, 0.0)).xyz), hkPuddle));
        }
      `,
      emissive: /* glsl */ `
        // the strike runs out along the scar, flares, and leaves it hot
        float lit = smoothstep(uGroundSurge, uGroundSurge - 0.12, hkScar.b);
        float channel = hkScar.r * 2.6 + hkScar.g * 0.15;
        totalEmissiveRadiance += vec3(0.42, 0.68, 1.0) * channel * lit * (uGroundGlow * 2.0 + 0.01 * uCharge);
        // the emblem, glowing in the wet rock and sharp in the standing water
        totalEmissiveRadiance += hkMirror(vHkWorld, normal, roughnessFactor);
        // and the light it throws on the rock around it
        vec3 gUp = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
        vec3 gLamp = vec3(0.0);
        for (int i = 0; i < ${lampCount}; i++) {
          vec3 toLamp = uLampAt[i] - vHkWorld;
          float d2 = dot(toLamp, toLamp);
          gLamp += uLampColour[i] * max(dot(gUp, toLamp * inversesqrt(d2)), 0.0) / (d2 + 0.6);
        }
        totalEmissiveRadiance += diffuseColor.rgb * gLamp * 2.0;
      `,
    },
  );
  const ground = new Mesh(terrainGeometry(70, 96, 192), material);
  ground.receiveShadow = true;
  return { ground, uniforms, scar };
}

/** Broken basalt around the edge of the hilltop, as one mesh. */
export function createRocks(shared: SharedUniforms) {
  const noise = new ImprovedNoise();
  const rand = random(17);
  const parts: BufferGeometry[] = [];
  const count = 22;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.5;
    const radius = 7 + rand() * 6;
    const seed = rand() * 100;
    const base = mergeVertices(new IcosahedronGeometry(1, 4));
    const pos = base.attributes.position;
    const v = new Vector3();
    // fracture planes give the flat faces and hard edges of broken basalt
    const cuts = Array.from({ length: 9 }, () => ({
      normal: new Vector3(rand() - 0.5, rand() * 1.2 - 0.3, rand() - 0.5).normalize(),
      offset: 0.45 + rand() * 0.3,
    }));
    for (let k = 0; k < pos.count; k++) {
      v.fromBufferAttribute(pos, k);
      const n1 = noise.noise(v.x * 1.1 + seed, v.y * 1.1, v.z * 1.1);
      v.multiplyScalar(1 + 0.28 * n1);
      for (const cut of cuts) {
        const over = v.dot(cut.normal) - cut.offset;
        if (over > 0) v.addScaledVector(cut.normal, -over * 0.96);
      }
      const n3 = noise.noise(v.x * 8.0 + seed, v.y * 8.0, v.z * 8.0 - seed);
      v.multiplyScalar(1 + 0.025 * n3);
      if (v.y < -0.3) v.y = -0.3 + (v.y + 0.3) * 0.2;
      pos.setXYZ(k, v.x, v.y, v.z);
    }
    const tall = rand() < 0.3;
    const size = 0.25 + rand() * 0.5 * (radius / 8);
    const sx = size * (0.8 + rand() * 0.6);
    const sy = size * (tall ? 1.4 + rand() * 0.8 : 0.5 + rand() * 0.4);
    const sz = size * (0.7 + rand() * 0.5);
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const m = new Matrix4().compose(
      new Vector3(x, terrainHeight(x, z) + sy * 0.12, z),
      new Quaternion().setFromAxisAngle(
        new Vector3(rand() - 0.5, 4, rand() - 0.5).normalize(),
        rand() * Math.PI * 2,
      ),
      new Vector3(sx, sy, sz),
    );
    base.applyMatrix4(m);
    parts.push(base);
  }
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  geometry.computeVertexNormals();
  const material = patchMaterial(
    new MeshPhysicalMaterial({
      color: 0x2a2a2c,
      roughness: 0.5,
      metalness: 0,
      clearcoat: 0.25,
      clearcoatRoughness: 0.35,
    }),
    "hk-rock",
    {
      uniforms: { ...shared },
      fragmentHead: "uniform float uTime;",
      color: /* glsl */ `
        vec3 sp = vHkWorld * 7.0;
        float sN1 = fbm5(sp);
        float sN2 = snoise(vHkWorld * 40.0);
        vec3 rock = mix(vec3(0.03, 0.03, 0.032), vec3(0.085, 0.083, 0.082), 0.5 + 0.5 * sN1);
        rock *= 0.9 + 0.12 * sN2;
        // pale grains in the basalt
        rock = mix(rock, vec3(0.3, 0.3, 0.3), smoothstep(0.84, 0.96, snoise(vHkWorld * 160.0)) * 0.3);
        diffuseColor.rgb = rock;
        float sHeight = 0.003 * sN1 + 0.00012 * sN2;
        // rain runs down the faces: the tops are wetter
        float sWet = smoothstep(-0.2, 0.8, dot(normalize(vNormal), normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)));
      `,
      roughness: "roughnessFactor = mix(0.7, 0.3, sWet) + 0.1 * sN1;",
      normal: "normal = hk_bump(-vViewPosition, normal, sHeight);",
    },
  );
  const rocks = new Mesh(geometry, material);
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  return rocks;
}

/** A ring of mountain ridges far away, `samples` heights around the circle, as a texture. */
function ridgeline(seed: number, height: number, roughness: number, samples = 4096) {
  const noise = new ImprovedNoise();
  const data = new Uint8Array(samples * 4);
  for (let i = 0; i < samples; i++) {
    const a = (i / samples) * Math.PI * 2;
    let h = 0;
    let amp = 1;
    let freq = 1.6;
    let norm = 0;
    for (let o = 0; o < 6; o++) {
      // ridged noise: sharp crests, wide valleys
      const n = 1 - Math.abs(noise.noise(Math.cos(a) * freq, Math.sin(a) * freq, seed + o * 7.1));
      h += amp * n * n;
      norm += amp;
      amp *= roughness;
      freq *= 2.1;
    }
    const v = Math.max(0, Math.min(1, (h / norm) * 1.25 - 0.2));
    data[i * 4] = Math.round(v * 255);
    data[i * 4 + 3] = 255;
  }
  const texture = new DataTexture(data, samples, 1, RGBAFormat, UnsignedByteType);
  texture.wrapS = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return { texture, height };
}

/** Mountains far away: two rings of ridges drawn on cylinders, dark against the lit clouds. */
export function createMountains(shared: SharedUniforms) {
  const ring = (radius: number, seed: number, height: number, haze: number) => {
    const ridge = ridgeline(seed, height, 0.5);
    const material = new ShaderMaterial({
      side: BackSide,
      uniforms: {
        uRidge: { value: ridge.texture },
        uHeight: { value: height },
        uColour: { value: new Color(0.003, 0.0035, 0.005).lerp(HORIZON, haze) },
        uFlashColour: { value: FLASH_COLOUR },
        uFlash: shared.uFlash,
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uRidge;
        uniform float uHeight;
        uniform vec3 uColour;
        uniform vec3 uFlashColour;
        uniform float uFlash;
        varying vec3 vWorld;
        void main() {
          float a = atan(vWorld.z, vWorld.x) / 6.2831853 + 0.5;
          float top = texture2D(uRidge, vec2(a, 0.5)).r * uHeight - 4.0;
          if (vWorld.y > top) discard;
          // haze thickens towards the foot of the range
          float foot = smoothstep(top, top - 18.0, vWorld.y);
          vec3 colour = mix(uColour, uColour * 1.8 + uFlashColour * uFlash * 0.01, foot);
          gl_FragColor = vec4(colour, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    const mesh = new Mesh(new CylinderGeometry(radius, radius, 60, 256, 1, true), material);
    mesh.frustumCulled = false;
    return mesh;
  };
  const group = new Object3D();
  group.add(ring(78, 3.3, 26, 0.35), ring(86, 9.7, 38, 0.6));
  return group;
}
