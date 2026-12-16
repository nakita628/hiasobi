import {
  BufferGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Mesh,
  MeshPhysicalMaterial,
  Object3D,
  Quaternion,
  Vector3,
} from "three";
import { ImprovedNoise } from "three/addons/math/ImprovedNoise.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { patchMaterial, type SharedUniforms } from "./materials";
import { random } from "./random";

type LogSpec = {
  /** Direction from the centre, degrees from +x towards +z (the viewer). */
  angle: number;
  length: number;
  radius: number;
  /** Distance of the burnt end from the centre. */
  inner: number;
  /** Height of the burnt end above the ground, where it rests on the others. */
  lift: number;
  bend: number;
};

/** A star fire: logs pushed in from every side, as in the icon. */
const LOGS: LogSpec[] = [
  { angle: 196, length: 0.98, radius: 0.058, inner: 0.05, lift: 0.17, bend: 0.03 },
  { angle: 14, length: 0.92, radius: 0.052, inner: 0.04, lift: 0.12, bend: -0.02 },
  { angle: 146, length: 0.86, radius: 0.05, inner: 0.06, lift: 0.08, bend: 0.025 },
  { angle: 332, length: 0.9, radius: 0.055, inner: 0.07, lift: 0.2, bend: 0.02 },
  { angle: 102, length: 0.74, radius: 0.046, inner: 0.05, lift: 0.04, bend: -0.015 },
  { angle: 66, length: 0.72, radius: 0.044, inner: 0.07, lift: 0.07, bend: 0.02 },
  { angle: 258, length: 0.8, radius: 0.05, inner: 0.06, lift: 0.1, bend: -0.02 },
];

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * One log along +x, burnt end at x = 0. `aLog` is (position along the log 0..1, 1 on
 * the sawn face, seed, radius).
 */
function logGeometry(spec: LogSpec, seed: number, noise: ImprovedNoise) {
  const { length: L, radius: R, bend } = spec;
  const radial = 28;
  const along = 44;
  const tip = 5;
  const positions: number[] = [];
  const attrs: number[] = [];
  const indices: number[] = [];

  const centre = (t: number): [number, number] => [
    bend * Math.sin(Math.PI * t),
    bend * 0.6 * Math.sin(Math.PI * t * 1.3 + 0.4),
  ];
  const radiusAt = (t: number, a: number) => {
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const n1 = noise.noise(t * L * 5 + seed, ca * 0.9, sa * 0.9);
    const n2 = noise.noise(t * L * 19, ca * 2.5 + seed, sa * 2.5);
    // the fire has eaten into the inner end
    const burn = 0.62 + 0.38 * smoothstep(0, 0.3, t);
    const flare = 1 + 0.05 * smoothstep(0.75, 1, t);
    return R * burn * flare * (1 + 0.09 * n1 + 0.035 * n2);
  };

  // rings: a rounded charred tip (i < 0), then the body
  let rings = 0;
  for (let i = -tip; i <= along; i++) {
    const t = Math.max(0, i / along);
    const tipT = i < 0 ? -i / tip : 0;
    const x = i < 0 ? -tipT * R * 0.7 : t * L;
    const shrink = i < 0 ? Math.sqrt(Math.max(0, 1 - tipT * tipT)) : 1;
    const [cy, cz] = centre(t);
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const r = radiusAt(t, a) * shrink;
      positions.push(x, cy + r * Math.cos(a), cz + r * Math.sin(a));
      attrs.push(t, 0, seed, R);
    }
    rings++;
  }
  for (let i = 0; i < rings - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      const b = a + radial + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  // the sawn face at the outer end
  const capCentre = positions.length / 3;
  const [cy, cz] = centre(1);
  positions.push(L, cy, cz);
  attrs.push(1, 1, seed, R);
  for (let j = 0; j <= radial; j++) {
    const a = (j / radial) * Math.PI * 2;
    const r = radiusAt(1, a) * 0.985;
    positions.push(L + 0.002, cy + r * Math.cos(a), cz + r * Math.sin(a));
    attrs.push(1, 1, seed, R);
  }
  for (let j = 0; j < radial; j++) indices.push(capCentre, capCentre + 1 + j, capCentre + 2 + j);

  let geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("aLog", new Float32BufferAttribute(attrs, 4));
  geometry.setIndex(indices);
  // weld the seam and the collapsed tip so the normals are smooth across them
  geometry = mergeVertices(geometry, 1e-6);
  geometry.computeVertexNormals();
  return geometry;
}

export function logMaterial(shared: SharedUniforms) {
  return patchMaterial(
    new MeshPhysicalMaterial({ color: 0x3a2a1e, roughness: 0.9, metalness: 0 }),
    "tk-log",
    {
      uniforms: { ...shared },
      common: "varying vec4 vTkLog;",
      vertexHead: "attribute vec4 aLog;",
      vertex: "vTkLog = aLog;",
      fragmentHead: "uniform float uTime; uniform float uFlicker; float tkGlow;",
      color: /* glsl */ `
      vec3 lp = vTkObj + vTkLog.z * 3.17;
      float lt = vTkLog.x;
      float onFace = vTkLog.y;
      // bark: plates a little longer along the log, split by deep fissures
      float bark = fbm3(vec3(vTkObj.x * 7.0, vTkObj.y * 42.0, vTkObj.z * 42.0) + vTkLog.z);
      vec3 bc = cellular(vec3(vTkObj.x * 9.0, vTkObj.y * 34.0, vTkObj.z * 34.0) + vTkLog.z
        + 0.3 * vec3(0.0, snoise(vTkObj * 20.0), snoise(vTkObj * 20.0 + 3.0)));
      float fissure = 1.0 - smoothstep(0.0, 0.16, bc.y - bc.x);
      vec3 barkCol = mix(vec3(0.05, 0.036, 0.026), vec3(0.17, 0.13, 0.095), 0.5 + 0.5 * bark) * mix(0.75, 1.2, bc.z);
      barkCol *= 1.0 - 0.8 * fissure;
      // char: the inner end is burnt to alligator-skin charcoal
      float charAmt = smoothstep(0.6, 0.2, lt + 0.2 * bark + 0.1 * snoise(lp * 5.0));
      // alligator char: blocks a little longer along the grain, of uneven size
      vec3 cell = cellular(lp * vec3(22.0, 38.0, 38.0) + 0.35 * vec3(snoise(lp * 9.0), snoise(lp * 9.0 + 4.0), 0.0));
      float plate = smoothstep(0.0, 0.05 + 0.05 * cell.z, cell.y - cell.x);
      vec3 charCol = mix(vec3(0.01, 0.0095, 0.009), vec3(0.04, 0.038, 0.036), cell.z) * mix(0.35, 1.0, plate);
      vec3 logCol = mix(barkCol, charCol, charAmt);
      // pale ash settles on the burnt wood
      float ashAmt = charAmt * smoothstep(0.35, 0.85, 0.5 + 0.5 * snoise(lp * 14.0)) * 0.55;
      logCol = mix(logCol, vec3(0.2, 0.19, 0.18), ashAmt * plate);
      // the sawn face: growth rings, then bark at the rim
      float rr = length(vTkObj.yz);
      float rings = 0.5 + 0.5 * sin(rr * 330.0 + 4.0 * snoise(lp * 9.0));
      vec3 wood = mix(vec3(0.3, 0.2, 0.12), vec3(0.19, 0.12, 0.065), rings);
      wood = mix(wood, vec3(0.08, 0.05, 0.03), smoothstep(0.8, 0.95, rr / vTkLog.w));
      logCol = mix(logCol, wood, onFace);
      diffuseColor.rgb = logCol;
      float lHeight = (1.0 - onFace) * mix(0.002 * bark - 0.006 * fissure, 0.0025 * plate, charAmt) + onFace * 0.0003 * rings;
      // embers breathe in the cracks near the heart of the fire
      float heat = smoothstep(0.3, 0.02, lt + 0.08 * bark) * smoothstep(0.35, 0.6, 0.5 + 0.5 * snoise(lp * 7.0 + 2.0));
      float breath = 0.6 + 0.4 * snoise(vec3(lp * 6.0 + vec3(0.0, uTime * 0.7, 0.0)));
      tkGlow = heat * (1.0 - plate) * breath + smoothstep(0.08, 0.0, lt) * 0.35 * breath;
    `,
      roughness: "roughnessFactor = mix(0.92, 0.6, charAmt);",
      normal: "normal = tk_bump(-vViewPosition, normal, lHeight);",
      emissive: "totalEmissiveRadiance += vec3(1.0, 0.24, 0.03) * tkGlow * 4.0 * uFlicker;",
    },
  );
}

export function createLogs(shared: SharedUniforms) {
  const noise = new ImprovedNoise();
  const rand = random(3);
  const material = logMaterial(shared);
  const logs: Mesh[] = [];
  const xAxis = new Vector3(1, 0, 0);
  for (const spec of LOGS) {
    const geometry = logGeometry(spec, rand() * 50, noise);
    const a = (spec.angle * Math.PI) / 180;
    const dir = new Vector3(Math.cos(a), 0, Math.sin(a));
    const horizontal = Math.sqrt(spec.length * spec.length - spec.lift * spec.lift);
    const start = dir
      .clone()
      .multiplyScalar(spec.inner)
      .setY(spec.lift + spec.radius * 0.8);
    const end = dir
      .clone()
      .multiplyScalar(spec.inner + horizontal)
      .setY(spec.radius * 0.85);
    const axis = end.clone().sub(start).normalize();
    const log = new Mesh(geometry, material);
    log.position.copy(start);
    log.quaternion.setFromUnitVectors(xAxis, axis);
    log.quaternion.multiply(new Quaternion().setFromAxisAngle(xAxis, rand() * Math.PI * 2));
    log.castShadow = true;
    log.receiveShadow = true;
    logs.push(log);
  }
  return logs;
}

/** Glowing charcoal heaped under the logs. */
export function createCoals(shared: SharedUniforms) {
  const noise = new ImprovedNoise();
  const base = mergeVertices(new IcosahedronGeometry(1, 2));
  const pos = base.attributes.position;
  const v = new Vector3();
  for (let k = 0; k < pos.count; k++) {
    v.fromBufferAttribute(pos, k);
    v.multiplyScalar(
      1 +
        0.35 * noise.noise(v.x * 1.7, v.y * 1.7, v.z * 1.7) +
        0.12 * noise.noise(v.x * 4, v.y * 4, v.z * 4),
    );
    pos.setXYZ(k, v.x, v.y, v.z);
  }
  base.computeVertexNormals();
  const count = 46;
  const material = patchMaterial(
    new MeshPhysicalMaterial({ color: 0x0b0a09, roughness: 0.7, metalness: 0 }),
    "tk-coal",
    {
      uniforms: { ...shared },
      common: "varying float vTkSeed;",
      vertexHead: "attribute float aSeed;",
      vertex: "vTkSeed = aSeed;",
      fragmentHead: "uniform float uTime; uniform float uFlicker; float tkGlow;",
      color: /* glsl */ `
      vec3 cp = vTkObj * 3.2 + vTkSeed * 7.0;
      vec3 cc = cellular(cp);
      float crack = 1.0 - smoothstep(0.0, 0.09, cc.y - cc.x);
      diffuseColor.rgb = mix(vec3(0.03, 0.028, 0.027), vec3(0.11, 0.105, 0.1), smoothstep(0.4, 0.9, cc.z)) * (1.0 - crack * 0.7);
      float pulse = 0.55 + 0.45 * snoise(vec3(vTkSeed * 13.0, uTime * 0.6, 0.0));
      float centre = smoothstep(0.34, 0.0, length(vTkWorld.xz));
      tkGlow = (crack * 1.0 + smoothstep(0.55, 0.95, cc.z) * 0.25) * pulse * (0.35 + 0.65 * centre);
    `,
      normal: "normal = tk_bump(-vViewPosition, normal, -0.0012 * crack);",
      emissive: "totalEmissiveRadiance += vec3(1.0, 0.27, 0.035) * tkGlow * 5.0 * uFlicker;",
    },
  );
  const coals = new InstancedMesh(base, material, count);
  const seeds = new Float32Array(count);
  const rand = random(19);
  const dummy = new Object3D();
  for (let i = 0; i < count; i++) {
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * 0.3;
    const s = 0.018 + rand() * 0.03;
    dummy.position.set(Math.cos(a) * r, s * 0.35, Math.sin(a) * r);
    dummy.rotation.set(rand() * 6, rand() * 6, rand() * 6);
    dummy.scale.set(s * (1 + rand() * 0.5), s * 0.7, s);
    dummy.updateMatrix();
    coals.setMatrixAt(i, dummy.matrix);
    seeds[i] = rand();
  }
  base.setAttribute("aSeed", new InstancedBufferAttribute(seeds, 1));
  coals.receiveShadow = true;
  return coals;
}
