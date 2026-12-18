import {
  AdditiveBlending,
  Color,
  CustomBlending,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  MaxEquation,
  Mesh,
  OneFactor,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  Vector3,
  type Camera,
  type IUniform,
  type Object3D,
  type Vector4,
} from "three";
import type { GroundUniforms } from "./environment";
import type { SharedUniforms } from "./materials";
import { random } from "./random";

type Rand = () => number;

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** A quad from (-0.5, 0) to (0.5, 1), drawn once per instance. */
export function instancedQuad(count: number) {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute(
    "position",
    new Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.instanceCount = count;
  return geometry;
}

// ---------------------------------------------------------------- channels

/** The segments of a discharge, packed for the GPU. */
export type Channel = {
  /** Start and end of each segment, xyz. */
  a: Float32Array;
  b: Float32Array;
  /**
   * Per segment: width and brightness relative to the main channel, when it lights as
   * the leader makes its way (0 where it sets off, 1 where it arrives), and 1 on a fork.
   */
  info: Float32Array;
  count: number;
  capacity: number;
};

const createChannel = (capacity: number): Channel => ({
  a: new Float32Array(capacity * 3),
  b: new Float32Array(capacity * 3),
  info: new Float32Array(capacity * 4),
  count: 0,
  capacity,
});

function pushSegment(
  channel: Channel,
  p: Vector3,
  q: Vector3,
  width: number,
  brightness: number,
  order: number,
  fork: number,
) {
  if (channel.count >= channel.capacity) return;
  const i = channel.count++;
  channel.a.set([p.x, p.y, p.z], i * 3);
  channel.b.set([q.x, q.y, q.z], i * 3);
  channel.info.set([width, brightness, order, fork], i * 4);
}

const scratch = { dir: new Vector3(), perp: new Vector3(), tmp: new Vector3() };

/** Splits each segment of `points` (that `where` allows) at a point pushed sideways by about `amp` of its length. */
function kink(
  rand: Rand,
  points: Vector3[],
  amp: number,
  where?: (a: Vector3, b: Vector3) => boolean,
): Vector3[] {
  const { dir, perp, tmp } = scratch;
  const next = [points[0]];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (where && !where(a, b)) {
      next.push(b);
      continue;
    }
    dir.subVectors(b, a);
    const length = dir.length();
    dir.divideScalar(Math.max(length, 1e-6));
    tmp.set(rand() - 0.5, rand() - 0.5, rand() - 0.5);
    perp.crossVectors(dir, tmp).normalize();
    const mid = new Vector3().lerpVectors(a, b, 0.5 + (rand() - 0.5) * 0.3);
    // never quite straight: lightning turns at every step
    const push = (rand() < 0.5 ? -1 : 1) * (0.35 + 0.65 * rand()) * amp * length;
    mid.addScaledVector(perp, push);
    next.push(mid, b);
  }
  return next;
}

/** More kinks, finer still, within `radius` of `near`: where the viewer sees it close up. */
export type Detail = { near: Vector3; radius: number; levels: number };

/**
 * A path from `from` to `to` that kinks at every scale, as lightning does: each
 * segment is split at a point pushed sideways by about `roughness` of its length,
 * `levels` times over.
 */
export function jagged(
  rand: Rand,
  from: Vector3,
  to: Vector3,
  levels: number,
  roughness: number,
  detail?: Detail,
): Vector3[] {
  let points = [from.clone(), to.clone()];
  let amp = roughness;
  for (let level = 0; level < levels; level++) {
    points = kink(rand, points, amp);
    amp *= 0.97;
  }
  if (detail) {
    const r2 = detail.radius * detail.radius;
    const close = (a: Vector3, b: Vector3) =>
      a.distanceToSquared(detail.near) < r2 || b.distanceToSquared(detail.near) < r2;
    for (let level = 0; level < detail.levels; level++) {
      points = kink(rand, points, amp, close);
      amp *= 0.97;
    }
  }
  return points;
}

/** Running length along a path, from 0 at its first point. */
function arcLengths(points: Vector3[]) {
  const out = [0];
  for (let i = 1; i < points.length; i++)
    out.push(out[i - 1] + points[i].distanceTo(points[i - 1]));
  return out;
}

/** What a fork needs to know of the channel it leaves. */
type Trunk = {
  rand: Rand;
  channel: Channel;
  /** Length of the main channel, which orders every segment. */
  total: number;
  /** Whether the channel climbs from the ground to the cloud, rather than coming down. */
  up: boolean;
  /** No fork of a channel coming down reaches below this height. */
  floor: number;
};

/** A fork leaving `path` at its point `i`, `length` long, and `then` forks off it in turn. */
function fork(
  trunk: Trunk,
  path: Vector3[],
  lengths: number[],
  i: number,
  length: number,
  brightness: number,
  width: number,
  levels: number,
  then: number,
) {
  const { rand, channel, total } = trunk;
  const p = path[i];
  const ahead = path[Math.min(path.length - 1, i + 4)]
    .clone()
    .sub(path[Math.max(0, i - 4)])
    .normalize();
  const side = new Vector3(rand() - 0.5, 0, rand() - 0.5).cross(ahead).normalize();
  const angle = 0.35 + rand() * 0.7;
  const dir = ahead.multiplyScalar(Math.cos(angle)).addScaledVector(side, Math.sin(angle));
  // a fork goes the way its channel does: down towards the ground, or up into the cloud
  if (trunk.up) dir.y = Math.max(dir.y, 0.3);
  else dir.y = Math.min(dir.y, -0.25);
  dir.normalize();
  // never into the ground
  const reach = trunk.up ? length : Math.min(length, (p.y - trunk.floor) / -dir.y);
  if (reach < 0.3) return;
  const end = p.clone().addScaledVector(dir, reach);
  const branch = jagged(rand, p, end, levels, 0.24);
  const along = arcLengths(branch);
  const branchTotal = along[along.length - 1];
  const order0 = lengths[i] / total;
  for (let k = 0; k < branch.length - 1; k++) {
    const s = along[k] / branchTotal;
    pushSegment(
      channel,
      branch[k],
      branch[k + 1],
      width * (1 - 0.5 * s),
      brightness * (1 - 0.75 * s),
      order0 + along[k] / total,
      1,
    );
  }
  for (let n = 0; n < then; n++) {
    const j = Math.max(1, Math.floor((0.15 + rand() * 0.6) * (branch.length - 2)));
    const left = branchTotal - along[j];
    const sub = along.map((l) => l + lengths[i]);
    fork(
      trunk,
      branch,
      sub,
      j,
      left * (0.3 + rand() * 0.4),
      brightness * 0.55,
      width * 0.7,
      levels - 1,
      0,
    );
  }
}

export type BoltShape = {
  /** Forks off the upper part of the channel, each with a fork of its own. */
  forks: number;
  /** Short forks near the bottom, that die out in the air beside the strike. */
  lowForks: number;
  /** No fork reaches below this height. */
  floor: number;
  detail?: Omit<Detail, "near">;
};

/** A lightning bolt from `top`, in the cloud, to `bottom`, where it strikes, with forks. */
export function boltChannel(
  rand: Rand,
  top: Vector3,
  bottom: Vector3,
  channel: Channel,
  shape: BoltShape,
): number {
  channel.count = 0;
  const detail = shape.detail && { ...shape.detail, near: bottom };
  const main = jagged(rand, top, bottom, 8, 0.22, detail);
  const along = arcLengths(main);
  const total = along[along.length - 1];
  for (let i = 0; i < main.length - 1; i++) {
    const order = along[i] / total;
    // it comes out of the cloud: fade in over the first stretch
    const emerge = Math.min(1, order / 0.07);
    pushSegment(channel, main[i], main[i + 1], 1, emerge, order, 0);
  }
  const trunk: Trunk = { rand, channel, total, up: false, floor: shape.floor };
  for (let n = 0; n < shape.forks; n++) {
    // forks leave all along the channel, more of them high up
    const t = 0.04 + rand() ** 1.3 * 0.86;
    const i = Math.max(1, Math.floor(t * (main.length - 2)));
    const remaining = total - along[i];
    fork(trunk, main, along, i, remaining * (0.12 + rand() * 0.3), 0.5, 0.6, 6, 1);
  }
  for (let n = 0; n < shape.lowForks; n++) {
    // and a few close to where it lands, cut short
    const remaining = 1.2 + rand() * 6;
    const i = along.findIndex((l) => total - l < remaining);
    if (i < 1) continue;
    fork(trunk, main, along, i, remaining * (0.35 + rand() * 0.5), 0.6, 0.55, 5, 0);
  }
  return total;
}

export type UpwardShape = {
  /** The zigzag it sets off in: how many legs, and about how long each is (metres). */
  legs: number;
  leg: number;
  /** Forks off it as it climbs, most of them high up, and short ones close to where it starts. */
  forks: number;
  lowForks: number;
  detail?: Omit<Detail, "near">;
};

/**
 * Lightning going up: a leader climbing from `from`, the top of something tall, to `to`
 * in the cloud. It sets off in a zigzag of sharp legs, each a long stretch leaning off
 * its heading and a short jog back across it, as the icon draws its bolts; beyond, it
 * kinks at every scale as any lightning does, and forks branch off it upwards and
 * outwards, the way a tree grows. Returns its length.
 */
export function upwardChannel(
  rand: Rand,
  from: Vector3,
  to: Vector3,
  channel: Channel,
  shape: UpwardShape,
): number {
  channel.count = 0;
  const heading = to.clone().sub(from).normalize();
  // square to the heading, upright: the zigzag shows broadside to whoever sees the
  // channel climb away across their view
  const lateral = new Vector3(0, 1, 0).addScaledVector(heading, -heading.y).normalize();
  const lean = rand() < 0.5 ? -1 : 1;
  const turns = [from.clone()];
  for (let k = 0; k < shape.legs; k++) {
    const length = shape.leg * (0.75 + rand() * 0.5);
    const out = turns[turns.length - 1]
      .clone()
      .addScaledVector(heading, length)
      .addScaledVector(lateral, lean * length * (0.22 + rand() * 0.2));
    const back = out
      .clone()
      .addScaledVector(heading, length * 0.15)
      .addScaledVector(lateral, -lean * length * (0.45 + rand() * 0.25));
    turns.push(out, back);
  }
  turns.push(to.clone());
  const detail = shape.detail && { ...shape.detail, near: from };
  const main = [from.clone()];
  for (let i = 0; i < turns.length - 1; i++) {
    const last = i === turns.length - 2;
    const stretch = jagged(rand, turns[i], turns[i + 1], last ? 8 : 4, last ? 0.2 : 0.12, detail);
    main.push(...stretch.slice(1));
  }
  const along = arcLengths(main);
  const total = along[along.length - 1];
  for (let i = 0; i < main.length - 1; i++) {
    const order = along[i] / total;
    // it goes up into the cloud: fade out over the last stretch
    const fade = Math.min(1, (1 - order) / 0.07);
    pushSegment(channel, main[i], main[i + 1], 1, fade, order, 0);
  }
  const trunk: Trunk = { rand, channel, total, up: true, floor: -Infinity };
  for (let n = 0; n < shape.forks; n++) {
    // more of them the higher it climbs
    const t = 0.1 + rand() ** 0.6 * 0.8;
    const i = Math.max(1, Math.floor(t * (main.length - 2)));
    const remaining = total - along[i];
    fork(trunk, main, along, i, remaining * (0.1 + rand() * 0.25), 0.5, 0.6, 6, 1);
  }
  for (let n = 0; n < shape.lowForks; n++) {
    // and a few short ones close to the top of the pyramid, in view
    const i = along.findIndex((l) => l > 0.8 + rand() * 3);
    if (i < 1) continue;
    fork(trunk, main, along, i, 0.5 + rand() * 1.2, 0.5, 0.5, 4, 0);
  }
  return total;
}

// ---------------------------------------------------------------- drawing

const CHANNEL_VERTEX = /* glsl */ `
uniform vec2 uResolution;
uniform float uPixelRatio;
uniform float uWidth;
uniform float uMinWidth;
attribute vec3 aA;
attribute vec3 aB;
attribute vec4 aInfo;
varying vec2 vLocal;
varying float vLength;
varying float vHalf;
varying vec4 vInfo;
void main() {
  vec4 ca = projectionMatrix * viewMatrix * vec4(aA, 1.0);
  vec4 cb = projectionMatrix * viewMatrix * vec4(aB, 1.0);
  vInfo = aInfo;
  if (ca.w < 0.05 || cb.w < 0.05) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 half_ = uResolution * 0.5;
  vec2 sa = ca.xy / ca.w * half_;
  vec2 sb = cb.xy / cb.w * half_;
  vec2 d = sb - sa;
  float len = length(d);
  vec2 dir = len > 1e-4 ? d / len : vec2(0.0, 1.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  // the width of the glow in the world, in pixels at this distance, but never too thin to see
  float depth = 0.5 * (ca.w + cb.w);
  float halfPx = max(uWidth * aInfo.x * projectionMatrix[1][1] * half_.y / depth, uMinWidth * uPixelRatio);
  float along = position.y;
  vec2 px = mix(sa, sb, along) + dir * (along * 2.0 - 1.0) * halfPx + nrm * position.x * 2.0 * halfPx;
  vec4 clip = mix(ca, cb, along);
  gl_Position = vec4(px / half_ * clip.w, clip.z, clip.w);
  vLocal = vec2(position.x * 2.0 * halfPx, along * (len + 2.0 * halfPx) - halfPx);
  vLength = len;
  vHalf = halfPx;
}
`;

const CHANNEL_FRAGMENT = /* glsl */ `
uniform float uReveal;
uniform float uTip;
uniform float uIntensity;
uniform float uForks;
uniform vec3 uCore;
uniform vec3 uGlow;
varying vec2 vLocal;
varying float vLength;
varying float vHalf;
varying vec4 vInfo;
void main() {
  // distance to the segment, as a capsule with round ends so the joints stay smooth
  float y = clamp(vLocal.y, 0.0, vLength);
  float r = length(vec2(vLocal.x, vLocal.y - y)) / vHalf;
  if (r > 1.0) discard;
  float core = exp(-r * r * 60.0);
  float halo = exp(-r * r * 5.0) * (1.0 - r) * 0.7;
  float shown = step(vInfo.z, uReveal);
  // the tip of the leader burns brighter while it feels its way
  float tip = uReveal < 1.0 ? smoothstep(uReveal - uTip, uReveal, vInfo.z) : 0.0;
  float b = vInfo.y * mix(1.0, uForks, vInfo.w) * (uIntensity + tip * 0.6);
  gl_FragColor = vec4((uCore * core + uGlow * halo) * b * shown, 1.0);
}
`;

export type ChannelUniforms = {
  uReveal: IUniform<number>;
  /** How much of the channel (from 0 to 1, as `uReveal`) the bright tip of its leader takes up. */
  uTip: IUniform<number>;
  uIntensity: IUniform<number>;
  uForks: IUniform<number>;
  uWidth: IUniform<number>;
};

/** Screen size, shared by everything drawn as screen-space strokes. */
export type ScreenUniforms = {
  uResolution: IUniform<Vector2>;
  uPixelRatio: IUniform<number>;
};

export const createScreenUniforms = (): ScreenUniforms => ({
  uResolution: { value: new Vector2(1, 1) },
  uPixelRatio: { value: 1 },
});

/** The colours of a glowing stroke: its white-hot core, and the glow around it (linear, HDR). */
type StrokeColours = { core: Color; glow: Color };

const LIGHTNING: StrokeColours = {
  core: new Color(1, 1, 1).multiplyScalar(14),
  glow: new Color(0.32, 0.42, 1).multiplyScalar(3),
};

/** A mesh that draws a `Channel` as glowing strokes. */
function channelMesh(
  capacity: number,
  screen: ScreenUniforms,
  minWidth: number,
  colours: StrokeColours = LIGHTNING,
) {
  const channel = createChannel(capacity);
  const geometry = instancedQuad(0);
  const aA = new InstancedBufferAttribute(channel.a, 3);
  const aB = new InstancedBufferAttribute(channel.b, 3);
  const aInfo = new InstancedBufferAttribute(channel.info, 4);
  for (const attribute of [aA, aB, aInfo]) attribute.setUsage(DynamicDrawUsage);
  geometry.setAttribute("aA", aA);
  geometry.setAttribute("aB", aB);
  geometry.setAttribute("aInfo", aInfo);
  const uniforms: ChannelUniforms = {
    uReveal: { value: 1 },
    uTip: { value: 0.06 },
    uIntensity: { value: 0 },
    uForks: { value: 1 },
    uWidth: { value: 0.2 },
  };
  const material = new ShaderMaterial({
    vertexShader: CHANNEL_VERTEX,
    fragmentShader: CHANNEL_FRAGMENT,
    uniforms: {
      ...screen,
      ...uniforms,
      uMinWidth: { value: minWidth },
      uCore: { value: colours.core },
      uGlow: { value: colours.glow },
    },
    // brightest wins, so overlapping joints and forks never add up to beads of light
    blending: CustomBlending,
    blendEquation: MaxEquation,
    blendSrc: OneFactor,
    blendDst: OneFactor,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.visible = false;
  const upload = () => {
    geometry.instanceCount = channel.count;
    for (const attribute of [aA, aB, aInfo]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, channel.count * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  };
  return { mesh, channel, uniforms, upload };
}

// ---------------------------------------------------------------- the storm

type StrikeKind = "near" | "far";

type Strike = {
  kind: StrikeKind;
  start: number;
  /** How long the leader takes to come down. */
  leader: number;
  /** Fraction of the channel (from the top) the leader covers in the first half of its time. */
  high: number;
  /** Return strokes: when (from `start`) and how bright. */
  strokes: { at: number; peak: number }[];
  end: number;
  bolt: ReturnType<typeof channelMesh>;
  top: Vector3;
  bottom: Vector3;
  /** Light it throws on the hill at its peak. */
  light: number;
  /** Brightness of the channel itself. */
  glow: number;
  landed: boolean;
};

/**
 * Lightning going up from the top of the pyramid: leaders climbing from it to the
 * cloud, then the current that flows once they are there, surging now and then.
 */
type Upward = {
  start: number;
  /** How long the leaders take to climb to the cloud. */
  leader: number;
  /** Fraction of each channel (from the bottom) the leaders cover in the first `LOW_SHARE` of that time. */
  low: number;
  /** Surges of current once they are there: when (from then) and how bright. */
  surges: { at: number; peak: number }[];
  /** How long current keeps flowing after the last surge. */
  hold: number;
  end: number;
  connected: boolean;
  /** Where the channels end, up in the cloud, between the two. */
  top: Vector3;
};

export type StormOptions = {
  shared: SharedUniforms;
  screen: ScreenUniforms;
  sky: { boltSky: Vector4; sheet: Vector4 };
  ground: GroundUniforms;
  /** The tip of the pyramid's top, where lightning goes up from (world space). */
  apex: Vector3;
  /** Height of the ground at (x, z). */
  groundAt: (x: number, z: number) => number;
  reducedMotion: boolean;
  /** Called the moment lightning going up from the pyramid reaches the cloud, and current flows. */
  onConnect?: (time: number) => void;
};

export type StormLight = {
  /** Light from lightning on the hill, now: 0 between flashes, about 1 for one from the pyramid. */
  flash: number;
  /** Unit vector from the hill towards the lightning lighting it. */
  direction: Vector3;
  /** A point low on that lightning, where a point light would sit. */
  position: Vector3;
  /** 1 when the light comes from lightning on the pyramid itself, less from farther away. */
  nearness: number;
};

const LIGHT: Record<StrikeKind, number> = { near: 0.55, far: 0.16 };
const GLOW: Record<StrikeKind, number> = { near: 0.85, far: 0.55 };
const WIDTH: Record<StrikeKind, number> = { near: 0.26, far: 0.6 };
const THUNDER: Record<StrikeKind, number> = { near: 0.45, far: 0.06 };

/**
 * Lightning going up from the pyramid: the light it throws on the hill at its height,
 * the width of its glow (metres), and its colours, a deeper blue than lightning far off
 * as the icon's bolts are.
 */
const UPWARD = {
  light: 0.9,
  width: 0.15,
  colours: {
    core: new Color(0.72, 0.86, 1).multiplyScalar(11),
    glow: new Color(0.1, 0.36, 1).multiplyScalar(4.2),
  },
};

/**
 * St Elmo's fire at the pyramid's top: how strong it is between flashes, just before
 * one, and how long (seconds) it takes to gather.
 */
const CORONA = { idle: 0.07, before: 0.9, gather: 2.2 };

/**
 * Share of their time lightning going up from the pyramid takes over its first few
 * metres, the ones in view: the rest, out of sight in the cloud, goes by quickly.
 */
const LOW_SHARE = 0.6;

/** Segments one bolt can have, forks and all. */
const BOLT_CAPACITY = 1600;

const UP = new Vector3(0, 1, 0);

/**
 * The storm. Now and then lightning comes down out on the hills and the clouds light
 * up; and every so often lightning goes up from the top of the pyramid, as it does from
 * tall things in a winter storm. St Elmo's fire gathers at its top, a flash in the cloud
 * sets it off, and two channels climb away from it to the cloud, out to the left and
 * right of the view, as the icon's bolts do; then the current flows, surging, and dies.
 */
export class Storm {
  readonly group: Object3D[] = [];
  readonly light: StormLight = {
    flash: 0,
    direction: new Vector3(0, 1, 0),
    position: new Vector3(0, 10, 0),
    nearness: 0,
  };
  /** When the last lightning reached the ground or the cloud, and how hard its thunder hits the hill. */
  readonly thunder = { time: -10, strength: 0 };
  /**
   * The pyramid's own lightning, now: how strong St Elmo's fire is at its top (0..1), and
   * the light of the channels going up from it (0..1) and where that light comes from.
   */
  readonly upward = { corona: CORONA.idle, light: 0, at: new Vector3() };
  private readonly rand = random(97);
  private readonly bolts: ReturnType<typeof channelMesh>[];
  private readonly climbing: ReturnType<typeof channelMesh>[];
  private readonly strikes: Strike[] = [];
  private next = 6;
  private sheetNext = 4.5;
  private sheet: { start: number; pulses: { at: number; peak: number }[]; dir: Vector3 } | null =
    null;
  private rise: Upward | null = null;
  /** When lightning next goes up from the pyramid: the first soon after the page opens. */
  private riseNext = 2.8;
  private charge = 0;
  private groundStart = -Infinity;
  private readonly tmp = new Vector3();

  constructor(private readonly options: StormOptions) {
    this.bolts = [0, 1].map(() => channelMesh(BOLT_CAPACITY, options.screen, 1.2));
    this.climbing = [0, 1].map(() =>
      channelMesh(BOLT_CAPACITY, options.screen, 1.2, UPWARD.colours),
    );
    for (const bolt of [...this.bolts, ...this.climbing]) this.group.push(bolt.mesh);
  }

  /** Sends lightning up from the pyramid `after` seconds from now, St Elmo's fire first (for trying things out). */
  goUp(time: number, after = 1.5) {
    if (!this.rise) this.riseNext = time + after;
  }

  update(time: number, delta: number, camera: Camera) {
    const { options } = this;
    if (time >= this.next) {
      this.begin(time, this.rand() < 0.45 ? "near" : "far", camera);
      const mean = options.reducedMotion ? 9 : 4.6;
      this.next = time + (options.reducedMotion ? 6 : 2.4) - Math.log(1 - this.rand()) * mean;
    }

    // lightning hidden in the clouds, flickering on its own
    if (!this.sheet && time >= this.sheetNext) {
      const az = this.rand() * Math.PI * 2;
      const el = 0.12 + this.rand() * 0.5;
      const pulses = [{ at: 0, peak: 0.5 + this.rand() * 0.6 }];
      if (!options.reducedMotion) {
        for (let k = 0; k < Math.floor(this.rand() * 3); k++) {
          pulses.push({
            at: pulses[pulses.length - 1].at + 0.12 + this.rand() * 0.25,
            peak: 0.3 + this.rand() * 0.6,
          });
        }
      }
      this.sheet = {
        start: time,
        pulses,
        dir: new Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)),
      };
    }

    // the pyramid's own lightning: this may set off a flash in the cloud above
    const climbing = this.climb(time, camera);

    let sheetLight = 0;
    if (this.sheet) {
      const local = time - this.sheet.start;
      for (const p of this.sheet.pulses) {
        const dt = local - p.at;
        if (dt < 0) continue;
        // a soft rise and a slow fade: cloud flashes glow rather than snap
        sheetLight = Math.max(sheetLight, p.peak * Math.min(1, dt / 0.05) * Math.exp(-dt / 0.3));
      }
      const last = this.sheet.pulses[this.sheet.pulses.length - 1].at;
      options.sky.sheet.set(this.sheet.dir.x, this.sheet.dir.y, this.sheet.dir.z, sheetLight * 1.6);
      if (local > last + 1.5) {
        this.sheet = null;
        this.sheetNext = time + 2 + this.rand() * 6;
        options.sky.sheet.w = 0;
      }
    }

    // the strikes in progress
    let flash = 0;
    let brightest: Strike | null = null;
    let skyGlow = 0;
    for (let n = this.strikes.length - 1; n >= 0; n--) {
      const s = this.strikes[n];
      const local = time - s.start;
      if (local > s.end) {
        s.bolt.mesh.visible = false;
        this.strikes.splice(n, 1);
        continue;
      }
      let channel = 0;
      let light = 0;
      let forks = 1;
      if (local < s.leader) {
        channel = 0.16;
        light = 0.02;
      } else {
        if (!s.landed) {
          s.landed = true;
          this.thunder.time = time;
          this.thunder.strength = THUNDER[s.kind];
        }
        for (const k of s.strokes) {
          const dt = local - k.at;
          if (dt < 0) continue;
          // the channel snaps on and off with each stroke; the light it throws fades
          // slowly, so the whole scene never strobes
          const snap = options.reducedMotion ? Math.exp(-dt / 0.35) : Math.exp(-dt / 0.045);
          channel = Math.max(channel, k.peak * snap);
          light = Math.max(
            light,
            k.peak * Math.min(1, dt / 0.02) * Math.exp(-dt / (options.reducedMotion ? 0.5 : 0.26)),
          );
        }
        // current keeps flowing faintly between the strokes
        const last = s.strokes[s.strokes.length - 1].at;
        if (local < last + 0.1) channel = Math.max(channel, 0.1);
        forks = Math.exp(-(local - s.leader) / 0.09);
      }
      const k = Math.min(1, local / s.leader);
      s.bolt.uniforms.uReveal.value =
        k < 0.5 ? s.high * k * 2 : s.high + (1 - s.high) * (k - 0.5) * 2;
      s.bolt.uniforms.uIntensity.value = channel * s.glow;
      s.bolt.uniforms.uForks.value = forks;
      const thrown = light * s.light;
      if (thrown > flash) {
        flash = thrown;
        brightest = s;
      }
      skyGlow = Math.max(skyGlow, light * (s.kind === "far" ? 1.2 : 2.2));
    }

    const { direction, position } = this.light;
    const rise = this.rise;
    if (rise && climbing > flash) {
      flash = climbing;
      position.copy(this.upward.at);
      this.light.nearness = 1;
      skyGlow = Math.max(skyGlow, this.upward.light * 2.2);
      const top = this.tmp.copy(rise.top).normalize();
      options.sky.boltSky.set(top.x, top.y, top.z, skyGlow);
    } else if (brightest) {
      position.copy(brightest.bottom).lerp(brightest.top, 0.12);
      this.light.nearness = brightest.kind === "near" ? 0.5 : 0.1;
      const top = this.tmp.copy(brightest.top).normalize();
      options.sky.boltSky.set(top.x, top.y, top.z, skyGlow);
    } else {
      options.sky.boltSky.w = 0;
    }
    direction.copy(position).normalize();
    this.light.flash = flash + sheetLight * 0.12;

    // the pyramid's charge drains away; the ground carries the current off
    this.charge *= Math.exp(-delta / 1.5);
    options.shared.uCharge.value = this.charge;
    options.shared.uFlash.value = this.light.flash;
    const ground = options.ground;
    const run = time - this.groundStart;
    ground.uGroundSurge.value = run < 0 ? 1.3 : Math.min(1.3, run / 0.28);
    // the light of the surge dies quickly and completely
    ground.uGroundGlow.value =
      run < 0 ? 0 : Math.exp(-((run / 0.4) ** 2)) * Math.min(1, run / 0.02);
  }

  /**
   * St Elmo's fire at the pyramid's top, and lightning going up from it, now: sets
   * `upward`, and returns the light it throws on the hill.
   */
  private climb(time: number, camera: Camera | null): number {
    const { options, upward } = this;
    if (!this.rise && time >= this.riseNext) this.setOff(time, camera);
    const rise = this.rise;
    if (!rise) {
      // St Elmo's fire gathers as the next one nears
      const gather = options.reducedMotion ? CORONA.gather * 1.4 : CORONA.gather;
      const near = smoothstep(gather, 0, this.riseNext - time);
      upward.corona = CORONA.idle + (CORONA.before - CORONA.idle) * near ** 1.6;
      upward.light = 0;
      return 0;
    }
    const local = time - rise.start;
    if (local > rise.end) {
      for (const bolt of this.climbing) bolt.mesh.visible = false;
      this.rise = null;
      const mean = options.reducedMotion ? 10 : 7;
      this.riseNext = time + (options.reducedMotion ? 16 : 8) - Math.log(1 - this.rand()) * mean;
      upward.corona = CORONA.idle;
      upward.light = 0;
      return 0;
    }
    let channel = 0;
    let light = 0;
    let forks = 1;
    let corona = 1;
    if (local < rise.leader) {
      // the leaders climb, faint and flickering, their tips brightest
      channel = 0.07 + 0.05 * this.rand();
      light = 0.03;
    } else {
      if (!rise.connected) {
        rise.connected = true;
        this.thunder.time = time;
        this.thunder.strength = 1;
        this.charge = 1;
        this.groundStart = time + 0.05;
        options.onConnect?.(time);
      }
      const since = local - rise.leader;
      for (const k of rise.surges) {
        const dt = since - k.at;
        if (dt < 0) continue;
        // as with a strike: the channels snap bright with each surge, while the light
        // they throw fades slowly
        const snap = options.reducedMotion ? Math.exp(-dt / 0.35) : Math.exp(-dt / 0.05);
        channel = Math.max(channel, k.peak * snap);
        light = Math.max(
          light,
          k.peak * Math.min(1, dt / 0.02) * Math.exp(-dt / (options.reducedMotion ? 0.5 : 0.28)),
        );
      }
      // between the surges a steady current keeps the channels alight, then dies away
      const last = rise.surges[rise.surges.length - 1].at;
      const flowing = Math.exp(-Math.max(0, since - last - rise.hold) / 0.12);
      channel = Math.max(channel, 0.3 * flowing);
      light = Math.max(light, 0.2 * flowing);
      // the forks that never reached the cloud go out first
      forks = 0.35 + 0.65 * Math.exp(-since / 0.25);
      // the charge is spent, and St Elmo's fire goes out with it
      corona = CORONA.idle + (1 - CORONA.idle) * Math.exp(-since / 0.45);
    }
    const k = Math.min(1, local / rise.leader);
    const reveal =
      k < LOW_SHARE
        ? (rise.low * k) / LOW_SHARE
        : rise.low + ((1 - rise.low) * (k - LOW_SHARE)) / (1 - LOW_SHARE);
    for (const bolt of this.climbing) {
      bolt.uniforms.uReveal.value = reveal;
      bolt.uniforms.uIntensity.value = channel;
      bolt.uniforms.uForks.value = forks;
    }
    upward.corona = corona;
    upward.light = light;
    return light * UPWARD.light;
  }

  /** Lightning sets off up from the pyramid now. */
  private setOff(time: number, camera: Camera | null) {
    const { rand, options } = this;
    const { apex } = options;
    // across the view: whoever is watching sees the two climb away to the left and right
    const ahead = new Vector3(0, 0, -1);
    if (camera) camera.getWorldDirection(ahead);
    ahead.y = 0;
    if (ahead.lengthSq() < 1e-6) ahead.set(0, 0, -1);
    ahead.normalize();
    const across = new Vector3().crossVectors(ahead, UP);
    const top = new Vector3();
    let length = 0;
    this.climbing.forEach((bolt, i) => {
      // leaning out from the upright, as the icon's bolts do (a quarter to a third of
      // the way to level), and a little towards or away from the eye
      const lean = 0.42 + rand() * 0.24;
      const swing = (rand() - 0.5) * 0.5;
      const heading = new Vector3()
        .addScaledVector(across, (i === 0 ? -1 : 1) * Math.sin(lean))
        .addScaledVector(ahead, swing * Math.sin(lean))
        .addScaledVector(UP, Math.cos(lean))
        .normalize();
      const to = apex.clone().addScaledVector(heading, (52 + rand() * 14) / heading.y);
      const climb = upwardChannel(rand, apex, to, bolt.channel, {
        legs: 3,
        leg: 0.95,
        forks: 7,
        lowForks: 1 + Math.floor(rand() * 2),
        detail: { radius: 6, levels: 2 },
      });
      length = Math.max(length, climb);
      bolt.upload();
      bolt.uniforms.uWidth.value = UPWARD.width;
      // the last metre and a half of a leader burns bright, the rest of it faint
      bolt.uniforms.uTip.value = Math.min(0.06, 1.5 / climb);
      bolt.uniforms.uReveal.value = 0;
      bolt.uniforms.uIntensity.value = 0;
      bolt.mesh.visible = true;
      top.addScaledVector(to, 0.5);
    });
    // their light comes from a little way up, between the two
    this.upward.at.copy(apex).addScaledVector(UP, 2.2);
    // a flash in the cloud above sets it off
    this.sheet = {
      start: time,
      pulses: [{ at: 0, peak: 0.9 + rand() * 0.3 }],
      dir: top.clone().normalize(),
    };
    const surges = [{ at: 0, peak: 1 }];
    const extra = options.reducedMotion ? 0 : 1 + Math.floor(rand() * 3);
    for (let n = 0; n < extra; n++) {
      surges.push({
        at: surges[surges.length - 1].at + 0.07 + rand() * 0.14,
        peak: 0.45 + rand() * 0.5,
      });
    }
    const leader = options.reducedMotion ? 0.45 : 0.3 + rand() * 0.06;
    const hold = 0.12 + rand() * 0.2;
    this.rise = {
      start: time,
      leader,
      low: Math.min(0.5, 6 / Math.max(length, 1)),
      surges,
      hold,
      end: leader + surges[surges.length - 1].at + hold + 0.6,
      connected: false,
      top,
    };
  }

  private begin(time: number, kind: StrikeKind, camera: Camera | null) {
    const bolt = this.bolts.find((b) => !this.strikes.some((s) => s.bolt === b));
    if (!bolt) return;
    const { rand, options } = this;
    // somewhere the viewer can see: out beyond the pyramid, the way the camera looks
    let heading = rand() * Math.PI * 2;
    if (camera) {
      camera.getWorldDirection(this.tmp);
      heading = Math.atan2(this.tmp.z, this.tmp.x);
    }
    const az = heading + (rand() - 0.5) * (kind === "near" ? 1.7 : 2.4);
    const dist = kind === "near" ? 11 + rand() * 16 : 42 + rand() * 34;
    const x = Math.cos(az) * dist;
    const z = Math.sin(az) * dist;
    const bottom = new Vector3(x, options.groundAt(x, z), z);
    const spread = kind === "far" ? 30 : 22;
    const top = new Vector3(
      bottom.x + (rand() - 0.5) * spread,
      kind === "far" ? 46 + rand() * 14 : 56 + rand() * 14,
      bottom.z + (rand() - 0.5) * spread,
    );
    const length = boltChannel(rand, top, bottom, bolt.channel, {
      forks: kind === "far" ? 5 : 7,
      lowForks: kind === "near" ? 2 : 0,
      floor: bottom.y + 0.3,
      detail: kind === "near" ? { radius: 9, levels: 2 } : undefined,
    });
    bolt.upload();
    bolt.uniforms.uWidth.value = WIDTH[kind];
    bolt.uniforms.uReveal.value = 0;
    bolt.mesh.visible = true;
    const leader = 0.08 + rand() * 0.06;
    const strokes = [{ at: leader, peak: 1 }];
    const extra = options.reducedMotion ? 0 : Math.floor(rand() * 3.4);
    for (let k = 0; k < extra; k++) {
      strokes.push({
        at: strokes[strokes.length - 1].at + 0.06 + rand() * 0.13,
        peak: 0.45 + rand() * 0.45,
      });
    }
    this.strikes.push({
      kind,
      start: time,
      leader,
      // the last few metres, the ones close enough to see, take half the time
      high: 1 - Math.min(0.5, 8 / length),
      strokes,
      end: strokes[strokes.length - 1].at + (options.reducedMotion ? 1.2 : 0.5),
      bolt,
      top,
      bottom,
      light: LIGHT[kind],
      glow: GLOW[kind],
      landed: false,
    });
  }
}

// ---------------------------------------------------------------- arcs on the emblem

export type ArcAnchors = {
  /** Points along the edges around each face of the pyramid, in order, in its space (metres). */
  outline: Vector3[];
  /** Outward direction of the edge at each point. */
  outward: Vector3[];
  /** Which way, and about how far, an arc stands off the face at each point. */
  across: Vector3[];
  /** The points around each face, [start, end), so an arc stays on the face it starts on. */
  rings: [number, number][];
  /** For each ring, whether arcs keep to the side `across` points to (on a solid) or take either. */
  oneSided: boolean[];
  /** Where current runs into the ground (emblem space). */
  feet: Vector3[];
};

type ArcSlot = {
  alive: boolean;
  ground: boolean;
  until: number;
  next: number;
  brightness: number;
  from: Vector3;
  to: Vector3;
  bow: Vector3;
  first: number;
  count: number;
};

/**
 * Small arcs crawling over the pyramid's edges and jumping from its corners to the
 * footing, while the charge of lightning that went up from it is still in it.
 */
export class Arcs {
  readonly mesh: Mesh;
  private readonly lines: ReturnType<typeof channelMesh>;
  private readonly slots: ArcSlot[];
  private readonly rand = random(61);
  private readonly perArc = 16;
  private burstUntil = -1;
  private readonly world = { a: new Vector3(), b: new Vector3(), m: new Vector3() };

  constructor(
    screen: ScreenUniforms,
    private readonly anchors: ArcAnchors,
    private readonly groundAt: (x: number, z: number) => number,
    slots = 12,
  ) {
    this.lines = channelMesh(slots * this.perArc, screen, 0.8);
    this.lines.uniforms.uWidth.value = 0.012;
    this.lines.uniforms.uIntensity.value = 1;
    this.lines.mesh.visible = true;
    this.mesh = this.lines.mesh;
    this.slots = Array.from({ length: slots }, (_, i) => ({
      alive: false,
      ground: i < 3,
      until: 0,
      next: 0,
      brightness: 0,
      from: new Vector3(),
      to: new Vector3(),
      bow: new Vector3(),
      first: i * this.perArc,
      count: 0,
    }));
  }

  /** Every arc fires at once, hard, for a moment: lightning going up from the pyramid has just reached the cloud. */
  burst(time: number) {
    this.burstUntil = time + 0.6;
  }

  update(time: number, delta: number, emblem: Object3D, charge: number) {
    const { rand, lines } = this;
    const bursting = time < this.burstUntil;
    const channel = lines.channel;
    let dirty = false;
    for (const slot of this.slots) {
      if (slot.alive && time > slot.until) {
        slot.alive = false;
        slot.count = 0;
        dirty = true;
      }
      if (!slot.alive) {
        // only while charge is still in it
        const rate = bursting ? 40 : (slot.ground ? 5 : 9) * Math.max(0, charge - 0.12);
        if (rand() > rate * delta) continue;
        slot.alive = true;
        slot.until = time + (bursting ? 0.25 + rand() * 0.35 : 0.06 + rand() * 0.3);
        slot.next = 0;
        slot.brightness = bursting ? 1.6 : (0.35 + rand() * 0.5) * (0.6 + charge);
        this.place(slot, emblem);
      }
      if (time < slot.next) continue;
      // re-route: a new crooked path between nearly the same ends
      slot.next = time + 0.03 + rand() * 0.045;
      const { a, b, m } = this.world;
      a.copy(slot.from).addScaledVector(randomUnit(rand, m), 0.006);
      b.copy(slot.to).addScaledVector(randomUnit(rand, m), slot.ground ? 0.04 : 0.006);
      const mid = a
        .clone()
        .lerp(b, 0.5)
        .addScaledVector(slot.bow, 0.6 + rand() * 0.8);
      const path = [...jagged(rand, a, mid, 3, 0.28), ...jagged(rand, mid, b, 3, 0.28).slice(1)];
      const flicker = slot.brightness * (0.55 + 0.45 * rand());
      for (let k = 0; k < this.perArc; k++) {
        const i = slot.first + k;
        const p = path[Math.min(k, path.length - 2)];
        const q = path[Math.min(k + 1, path.length - 1)];
        channel.a.set([p.x, p.y, p.z], i * 3);
        channel.b.set([q.x, q.y, q.z], i * 3);
        channel.info.set([slot.ground ? 1.4 : 1, flicker, 0, 0], i * 4);
      }
      slot.count = this.perArc;
      dirty = true;
    }
    if (dirty) {
      // dead slots draw nothing: give them zero brightness
      for (const slot of this.slots) {
        if (slot.count > 0) continue;
        for (let k = 0; k < this.perArc; k++) channel.info[(slot.first + k) * 4 + 1] = 0;
      }
      channel.count = this.slots.length * this.perArc;
      lines.upload();
    }
  }

  private place(slot: ArcSlot, emblem: Object3D) {
    const { rand, anchors } = this;
    if (slot.ground) {
      const foot = anchors.feet[Math.floor(rand() * anchors.feet.length)];
      slot.from.copy(foot);
      emblem.localToWorld(slot.from);
      const x = slot.from.x + (rand() - 0.5) * 0.35;
      const z = slot.from.z + (rand() - 0.5) * 0.35;
      slot.to.set(x, this.groundAt(x, z), z);
      slot.bow.set((rand() - 0.5) * 0.1, 0, (rand() - 0.5) * 0.1);
      return;
    }
    const i = Math.floor(rand() * anchors.outline.length);
    const ring = anchors.rings.findIndex(([a, b]) => i >= a && i < b);
    const [start, end] = anchors.rings[ring] ?? [0, 1];
    const n = end - start;
    const j = start + ((i - start + 2 + Math.floor(rand() * 9)) % n);
    // over one face or the other, out to a little past it
    const face = anchors.oneSided[ring] || rand() < 0.5 ? 1 : -1;
    const k = face * (0.6 + rand() * 0.6);
    slot.from.copy(anchors.outline[i]).addScaledVector(anchors.across[i], k);
    slot.to.copy(anchors.outline[j]).addScaledVector(anchors.across[j], k * (0.5 + rand()));
    // the arc bows out, away from the edge it crawls along
    const span = slot.from.distanceTo(slot.to);
    slot.bow
      .copy(anchors.across[i])
      .normalize()
      .multiplyScalar(face * 0.15)
      .add(anchors.outward[i])
      .add(anchors.outward[j])
      .transformDirection(emblem.matrixWorld)
      .multiplyScalar(span * (0.15 + rand() * 0.25));
    emblem.localToWorld(slot.from);
    emblem.localToWorld(slot.to);
  }
}

function randomUnit(rand: Rand, out: Vector3) {
  return out.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
}

// ---------------------------------------------------------------- St Elmo's fire

/** The blue violet of St Elmo's fire (linear). */
export const CORONA_COLOUR = new Color(0.42, 0.4, 1.0);

const CORONA_VERTEX = /* glsl */ `
uniform vec3 uAt;
varying vec2 vM;
void main() {
  // metres from the tip: across, and up
  vM = position.xy;
  vec4 at = viewMatrix * vec4(uAt, 1.0);
  // a little nearer the eye than the tip, so the sides below it never cut into it
  at.xyz += normalize(-at.xyz) * 0.25;
  // standing up the way up is on screen, however the eye looks at it
  vec2 up = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xy;
  up = length(up) > 1e-3 ? normalize(up) : vec2(0.0, 1.0);
  at.xy += vec2(up.y, -up.x) * vM.x + up * vM.y;
  gl_Position = projectionMatrix * at;
}
`;

const CORONA_FRAGMENT = /* glsl */ `
uniform vec3 uColour;
uniform float uLevel;
uniform float uTime;
uniform float uFlicker;
varying vec2 vM;
void main() {
  float r2 = dot(vM, vM);
  // a glow hugging the tip
  float glow = exp(-r2 / 0.0012) + 0.1 * exp(-r2 / 0.03);
  // and a plume streaming up from it, flaring and licking sideways, taller the stronger it is
  float tall = 0.1 + 0.36 * uLevel;
  float up = clamp(vM.y / tall, 0.0, 1.0);
  float lick = uFlicker * 0.025 * up * sin(vM.y * 38.0 - uTime * 21.0 + 2.0 * sin(uTime * 7.3));
  float across = (vM.x - lick) / (0.022 + 0.07 * up);
  float plume = exp(-across * across) * smoothstep(-0.02, 0.03, vM.y) * pow(1.0 - up, 1.6);
  // in tongues, brighter and dimmer, running up it
  plume *= 1.0 - uFlicker * 0.45 * (0.5 + 0.5 * sin(vM.y * 31.0 - uTime * 33.0 + 1.3 * sin(uTime * 11.0)));
  gl_FragColor = vec4(uColour * (glow + 0.5 * plume) * uLevel, 1.0);
}
`;

/**
 * St Elmo's fire at the top of the pyramid: in a storm, the air around a high point
 * glows a blue violet and throws off a brush of tiny sparks that flicker and hiss,
 * stronger the more charge is gathering there.
 */
export class Corona {
  readonly group = new Group();
  private readonly glow: ShaderMaterial;
  private readonly lines: ReturnType<typeof channelMesh>;
  private readonly rand = random(41);
  /** When each spark of the brush next jumps somewhere else. */
  private readonly brush: number[];
  private readonly perSpark = 8;
  private readonly tip: Vector3;
  private readonly end = new Vector3();

  constructor(
    screen: ScreenUniforms,
    tip: Vector3,
    private readonly reducedMotion: boolean,
    sparks = 12,
  ) {
    this.tip = tip.clone();
    this.glow = new ShaderMaterial({
      vertexShader: CORONA_VERTEX,
      fragmentShader: CORONA_FRAGMENT,
      uniforms: {
        uAt: { value: this.tip },
        uColour: { value: CORONA_COLOUR.clone().multiplyScalar(1.5) },
        uLevel: { value: 0 },
        uTime: { value: 0 },
        // the plume flickers too fast for reduced motion: then it stands still
        uFlicker: { value: reducedMotion ? 0 : 1 },
      },
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    // in metres from the tip: room for the plume above it, and the glow around it
    const glow = new Mesh(new PlaneGeometry(0.5, 0.75).translate(0, 0.22, 0), this.glow);
    glow.frustumCulled = false;
    glow.renderOrder = 4;
    this.lines = channelMesh(sparks * this.perSpark, screen, 0.7, {
      core: new Color(0.75, 0.7, 1).multiplyScalar(4),
      glow: CORONA_COLOUR.clone().multiplyScalar(1.6),
    });
    this.lines.uniforms.uWidth.value = 0.008;
    this.lines.uniforms.uIntensity.value = 1;
    // the brush flickers too fast for reduced motion: then only the glow shows
    this.lines.mesh.visible = !reducedMotion;
    this.group.add(glow, this.lines.mesh);
    this.brush = Array.from({ length: reducedMotion ? 0 : sparks }, () => 0);
  }

  /** `level`: how strong it is now, 0..1. */
  update(time: number, level: number) {
    const { rand, perSpark } = this;
    // it never holds quite still
    const waver = this.reducedMotion
      ? 1
      : 0.82 + 0.12 * Math.sin(time * 31) * Math.sin(time * 17.3) + 0.06 * Math.sin(time * 71.7);
    this.glow.uniforms.uLevel.value = level * waver;
    this.glow.uniforms.uTime.value = time;
    if (this.brush.length === 0) return;
    const channel = this.lines.channel;
    const alight = smoothstep(0.12, 0.45, level);
    let dirty = false;
    this.brush.forEach((next, s) => {
      if (time < next) return;
      this.brush[s] = time + 0.025 + rand() * 0.05;
      dirty = true;
      const first = s * perSpark;
      // only some of the brush is alight at once, more of it the stronger it is
      const brightness = rand() < 0.25 + 0.7 * alight ? alight * (0.4 + 0.6 * rand()) : 0;
      // out from the tip, fanning upwards: from a finger's breadth to a forearm's
      const lean = rand() ** 0.8 * 1.1;
      const turn = rand() * Math.PI * 2;
      const length = (0.06 + 0.34 * rand() ** 2) * (0.3 + 0.7 * level);
      this.end
        .set(Math.sin(lean) * Math.cos(turn), Math.cos(lean), Math.sin(lean) * Math.sin(turn))
        .multiplyScalar(length)
        .add(this.tip);
      const path = jagged(rand, this.tip, this.end, 3, 0.32);
      for (let k = 0; k < perSpark; k++) {
        const p = path[Math.min(k, path.length - 2)];
        const q = path[Math.min(k + 1, path.length - 1)];
        const along = k / perSpark;
        channel.a.set([p.x, p.y, p.z], (first + k) * 3);
        channel.b.set([q.x, q.y, q.z], (first + k) * 3);
        // thinning and fading towards its end
        channel.info.set([1 - 0.6 * along, brightness * (1 - 0.7 * along), 0, 0], (first + k) * 4);
      }
    });
    if (dirty) {
      channel.count = this.brush.length * perSpark;
      this.lines.upload();
    }
  }
}
