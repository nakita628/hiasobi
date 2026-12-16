import {
  BackSide,
  DataTexture,
  FloatType,
  LinearFilter,
  RedFormat,
  RepeatWrapping,
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  IcosahedronGeometry,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  Object3D,
  PMREMGenerator,
  Quaternion,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type WebGLRenderer,
} from "three";
import { ImprovedNoise } from "three/addons/math/ImprovedNoise.js";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { NOISE } from "./glsl";
import { patchMaterial, type SharedUniforms } from "./materials";
import { random } from "./random";

/** Colour of the air at the horizon: the fog and the bottom of the sky meet here. */
export const HORIZON = new Color(0.012, 0.013, 0.022);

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
uniform vec3 uHorizon;
uniform float uStars;
varying vec3 vDir;
${NOISE}
void main() {
  vec3 dir = normalize(vDir);
  float h = dir.y;
  vec3 zenith = vec3(0.0015, 0.0022, 0.0065);
  vec3 col = mix(uHorizon, zenith, smoothstep(-0.02, 0.6, h));
  // the faint glow of a town far away, low on one side
  col += vec3(0.012, 0.007, 0.004) * exp(-abs(h) * 9.0) * smoothstep(-0.2, 0.9, dot(dir.xz, normalize(vec2(-0.8, -0.6))));
  // a thin veil of cloud, on a dome so it does not streak towards the horizon
  vec2 cloudUv = dir.xz / (h + 0.35) * 1.2;
  float cloud = smoothstep(0.15, 0.75, 0.5 + 0.5 * fbm3(vec3(cloudUv, uTime * 0.008)));
  col = mix(col, uHorizon * 1.35, cloud * 0.3 * smoothstep(0.08, 0.4, h));
  // stars: one candidate per cell of a sphere of cells
  if (uStars > 0.0) {
    vec3 p = dir * 260.0;
    vec3 cell = floor(p);
    float pick = tk_hash1(cell);
    if (pick > 0.9965) {
      vec3 centre = cell + 0.5 + (tk_hash3(cell) - 0.5) * 0.5;
      float d = length(p - centre);
      float twinkle = 0.65 + 0.35 * sin(uTime * (1.5 + 3.0 * fract(pick * 91.7)) + pick * 60.0);
      float size = 0.22 + 0.25 * fract(pick * 13.1);
      float star = exp(-d * d / (size * size)) * twinkle;
      vec3 tint = mix(vec3(0.75, 0.82, 1.0), vec3(1.0, 0.9, 0.75), fract(pick * 7.3));
      col += tint * star * 1.4 * smoothstep(0.03, 0.3, h) * (1.0 - cloud * 0.8);
    }
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createSky(shared: SharedUniforms, stars = true) {
  const material = new ShaderMaterial({
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    uniforms: {
      uTime: shared.uTime,
      uHorizon: { value: HORIZON },
      uStars: { value: stars ? 1 : 0 },
    },
    side: BackSide,
    depthWrite: false,
    fog: false,
  });
  const sky = new Mesh(new SphereGeometry(90, 48, 24), material);
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  return sky;
}

/**
 * The reflections: a night sky with a warm floor of firelight and a cold moon, baked
 * into an environment map once.
 */
export function createEnvironment(renderer: WebGLRenderer) {
  const envScene = new Scene();
  const material = new ShaderMaterial({
    side: BackSide,
    vertexShader:
      "varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = mix(vec3(0.02, 0.022, 0.035), vec3(0.004, 0.005, 0.012), smoothstep(0.0, 0.7, d.y));
        // firelit ground below
        col = mix(col, vec3(0.11, 0.035, 0.012), smoothstep(0.05, -0.5, d.y));
        // the moon: a broad soft highlight up and to the left, behind the viewer
        vec3 moon = normalize(vec3(-0.5, 0.65, 0.55));
        col += vec3(0.55, 0.62, 0.8) * pow(max(dot(d, moon), 0.0), 60.0) * 2.0;
        col += vec3(0.05, 0.06, 0.09) * pow(max(dot(d, moon), 0.0), 4.0);
        // a warm window of light, for a long highlight on the lacquer
        vec3 warm = normalize(vec3(0.7, 0.15, 0.7));
        col += vec3(0.9, 0.38, 0.12) * pow(max(dot(d, warm), 0.0), 30.0) * 0.8;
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

/** Soil, with ash and live embers around the fire. */
export function createGround(shared: SharedUniforms) {
  const material = patchMaterial(
    new MeshPhysicalMaterial({ color: 0x2a2018, roughness: 0.95, metalness: 0 }),
    "tk-ground",
    {
      uniforms: { ...shared },
      fragmentHead: "uniform float uTime; uniform float uFlicker; float tkHot; float tkEmbers;",
      color: /* glsl */ `
        vec2 gp = vTkWorld.xz;
        float gr = length(gp);
        float gN1 = fbm3(vec3(gp * 0.55, 0.0));
        float gN2 = fbm3(vec3(gp * 3.5, 1.7));
        float gN3 = snoise(vec3(gp * 24.0, 3.1));
        vec3 soil = mix(vec3(0.034, 0.026, 0.02), vec3(0.075, 0.062, 0.05), 0.5 + 0.5 * gN1);
        soil *= 0.75 + 0.35 * (0.5 + 0.5 * gN2);
        // scattered pebbles
        vec3 gCell = cellular(vec3(gp * 7.0 + 0.6 * gN1, 0.0));
        float pebble = smoothstep(0.26, 0.12, gCell.x) * step(0.86, gCell.z);
        soil = mix(soil, vec3(0.1, 0.092, 0.085) * (0.6 + 0.8 * fract(gCell.z * 17.0)), pebble);
        // ash, char and embers inside the ring of stones
        float ash = smoothstep(0.85, 0.3, gr + 0.14 * gN2);
        // crumbs of charcoal in the ash, small and uneven
        float flecks = smoothstep(0.72, 0.88, 0.5 + 0.5 * snoise(vec3(gp * 70.0, 5.3))) * smoothstep(-0.3, 0.5, gN2);
        vec3 ashCol = mix(vec3(0.09, 0.087, 0.084), vec3(0.15, 0.145, 0.14), 0.5 + 0.5 * gN2);
        ashCol *= 0.85 + 0.3 * (0.5 + 0.5 * gN3);
        ashCol = mix(ashCol, vec3(0.02, 0.019, 0.018), flecks);
        diffuseColor.rgb = mix(soil, ashCol, ash);
        tkHot = smoothstep(0.42, 0.04, gr + 0.1 * gN2);
        tkEmbers = smoothstep(0.62, 0.9, 0.5 + 0.5 * snoise(vec3(gp * 16.0, uTime * 0.25))) * (1.0 - flecks * 0.6);
        float gHeight = 0.0025 * gN2 + 0.0004 * gN3 + 0.004 * pebble * smoothstep(0.26, 0.0, gCell.x);
      `,
      roughness: "roughnessFactor = mix(0.96, 0.88, smoothstep(0.85, 0.3, gr));",
      normal: "normal = tk_bump(-vViewPosition, normal, gHeight);",
      emissive:
        "totalEmissiveRadiance += vec3(1.0, 0.22, 0.03) * tkHot * tkEmbers * 2.4 * uFlicker;",
    },
  );
  const ground = new Mesh(new CircleGeometry(45, 96), material);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  return ground;
}

/** The ring of stones around the fire, as one mesh. */
export function createStones(shared: SharedUniforms) {
  const noise = new ImprovedNoise();
  const rand = random(7);
  const parts: BufferGeometry[] = [];
  const count = 13;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.25;
    const radius = 0.98 + (rand() - 0.5) * 0.1;
    const seed = rand() * 100;
    const base = mergeVertices(new IcosahedronGeometry(1, 4));
    const pos = base.attributes.position;
    const v = new Vector3();
    // a few fracture planes give the flat faces of broken rock
    const cuts = Array.from({ length: 7 }, () => ({
      normal: new Vector3(rand() - 0.5, rand() * 0.8 - 0.2, rand() - 0.5).normalize(),
      offset: 0.5 + rand() * 0.25,
    }));
    for (let k = 0; k < pos.count; k++) {
      v.fromBufferAttribute(pos, k);
      const n1 = noise.noise(v.x * 1.1 + seed, v.y * 1.1, v.z * 1.1);
      const n2 = noise.noise(v.x * 3.3, v.y * 3.3 + seed, v.z * 3.3);
      v.multiplyScalar(1 + 0.3 * n1 + 0.08 * n2);
      for (const cut of cuts) {
        const over = v.dot(cut.normal) - cut.offset;
        if (over > 0) v.addScaledVector(cut.normal, -over * 0.92);
      }
      const n3 = noise.noise(v.x * 9.0 + seed, v.y * 9.0, v.z * 9.0 - seed);
      v.multiplyScalar(1 + 0.03 * n3);
      // a flatter underside, so it sits on the soil
      if (v.y < -0.35) v.y = -0.35 + (v.y + 0.35) * 0.25;
      pos.setXYZ(k, v.x, v.y, v.z);
    }
    const sx = 0.15 + rand() * 0.07;
    const sy = 0.09 + rand() * 0.05;
    const sz = 0.12 + rand() * 0.06;
    const m = new Matrix4().compose(
      new Vector3(Math.cos(angle) * radius, sy * 0.25, Math.sin(angle) * radius),
      new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -angle + (rand() - 0.5) * 0.6),
      new Vector3(sx, sy, sz),
    );
    base.applyMatrix4(m);
    parts.push(base);
  }
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  geometry.computeVertexNormals();
  const material = patchMaterial(
    new MeshPhysicalMaterial({ color: 0x6b655d, roughness: 0.85, metalness: 0 }),
    "tk-stone",
    {
      uniforms: { ...shared },
      fragmentHead: "uniform float uTime; uniform float uFlicker;",
      color: /* glsl */ `
        vec3 sp = vTkWorld * 9.0;
        float sN1 = fbm5(sp);
        float sN2 = snoise(vTkWorld * 45.0);
        vec3 rock = mix(vec3(0.07, 0.068, 0.065), vec3(0.19, 0.18, 0.168), 0.5 + 0.5 * sN1);
        rock *= 0.92 + 0.1 * sN2;
        // fine mineral speckle
        rock = mix(rock, vec3(0.42, 0.4, 0.38), smoothstep(0.82, 0.95, snoise(vTkWorld * 180.0)) * 0.35);
        // soot on the side that faces the fire, and on the base
        float sootFace = smoothstep(1.12, 0.82, length(vTkWorld.xz));
        float soot = clamp(sootFace * 0.85 + smoothstep(0.05, 0.0, vTkWorld.y) * 0.5, 0.0, 1.0);
        soot *= 0.75 + 0.25 * sN1;
        diffuseColor.rgb = mix(rock, vec3(0.018, 0.016, 0.015), soot);
        float sHeight = 0.0035 * sN1 + 0.00015 * sN2;
      `,
      roughness: "roughnessFactor = mix(0.82, 0.95, soot);",
      normal: "normal = tk_bump(-vViewPosition, normal, sHeight);",
    },
  );
  const stones = new Mesh(geometry, material);
  stones.castShadow = true;
  stones.receiveShadow = true;
  return stones;
}

/**
 * The canopy line of a ring of conifers: the height of the tallest tree at each of
 * `samples` directions around the clearing.
 */
function canopyHeights(radius: number, trees: number, seed: number, samples = 8192) {
  const rand = random(seed);
  const heights = new Float32Array(samples);
  for (let n = 0; n < trees; n++) {
    const centre = rand();
    const tall = 5 + rand() * 6;
    const halfWidth = (1.4 + rand() * 1.4) / (2 * Math.PI * radius);
    const tiers = 5 + Math.floor(rand() * 4);
    const phase = rand();
    const reach = Math.ceil(halfWidth * samples);
    const first = Math.round(centre * samples);
    for (let k = -reach; k <= reach; k++) {
      const i = (((first + k) % samples) + samples) % samples;
      const x = Math.abs(k) / samples / halfWidth; // 0 at the trunk, 1 at the widest branch
      if (x >= 1) continue;
      // tiers of drooping branches make the outline ragged
      const tier = (((1 - x) * tiers + phase) % 1) * 0.12;
      const h = tall * (1 - x) ** 1.1 * (1 - tier);
      if (h > heights[i]) heights[i] = h;
    }
  }
  const texture = new DataTexture(heights, samples, 1, RedFormat, FloatType);
  texture.wrapS = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** Conifers far away: two rings of jagged silhouettes drawn on cylinders around the clearing. */
export function createTreeLine() {
  const ring = (radius: number, trees: number, seed: number, haze: number) => {
    const heights = canopyHeights(radius, trees, seed);
    const material = new ShaderMaterial({
      side: BackSide,
      uniforms: {
        uHeights: { value: heights },
        uColour: { value: new Color(0.002, 0.003, 0.004).lerp(HORIZON, haze) },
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
        uniform sampler2D uHeights;
        uniform vec3 uColour;
        varying vec3 vWorld;
        void main() {
          float a = atan(vWorld.z, vWorld.x) / 6.2831853 + 0.5;
          if (vWorld.y > texture2D(uHeights, vec2(a, 0.5)).r + 0.4) discard;
          gl_FragColor = vec4(uColour, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    const mesh = new Mesh(
      new CylinderGeometry(radius, radius, 16, 180, 1, true).translate(0, 8, 0),
      material,
    );
    mesh.frustumCulled = false;
    return mesh;
  };
  const group = new Object3D();
  group.add(ring(30, 64, 11, 0.3), ring(42, 96, 12, 0.6));
  return group;
}
