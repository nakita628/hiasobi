import {
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Matrix4,
  Mesh,
  Quaternion,
  Shape,
  Vector3,
  Vector4,
  type BufferGeometry,
  type Material,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { ArcAnchors } from "./lightning";
import { facesOf, pyramid } from "./polyhedron";

/**
 * The emblem as a monument standing on the hill. The icon's yellow triangle is the
 * drawing of a pyramid of four triangular faces, after Prisma's: here it is that
 * pyramid, made of steel plate, painted, and standing on its base, with a panel of
 * black granite set into each of its three sides, so that it shows the icon from
 * wherever it is seen. Floodlights on the ground light each side, and a round concrete
 * footing carries it. The icon's blue bolts are not built: they are the lightning that
 * goes up from its top in the storm, as it does from tall things (see `Storm` in
 * ./lightning).
 */

/** The concrete footing: the height of its top, how deep it goes and how far it runs past the pyramid's corners (metres). */
const FOOTING = { top: 0.1, bottom: -0.3, margin: 0.45 };
/** The name of the footing's mesh in the emblem's group. */
export const FOOTING_NAME = "footing";

/**
 * The pyramid: the side of its base, its height, and how far it is turned (radians).
 * Unturned, one corner points straight at the front, so that two sides face the front
 * either side of the edge that runs down from the top, as the icon draws them, and the
 * third looks straight back.
 */
const PYRAMID = { side: 2.5, height: 3.0, turn: 0 };
/**
 * How round its edges and corners are (metres): hardly at all, as welded steel plate's
 * are once the welds are ground, enough to catch the light along them and no more.
 */
const ROUNDING = { edge: 0.022, corner: 0.022 };
/**
 * The dark triangle in each side, the side's own triangle shrunk towards its middle by
 * `scale`, as the icon draws it; the rounding of its corners, its depth and its lip.
 */
const WINDOW = { scale: 0.64, radius: 0.04, depth: 0.04, lip: 0.008 };
/** The pyramid's sides, as the faces opposite its corners: all but its base. */
const SIDES = [1, 2, 3];

/**
 * The floodlights, one for each side: how far out from the middle of the side it
 * stands, and its beam's half-angle, which takes in the side and little else.
 */
const FLOOD = { out: 3.4, angle: 0.45 };

export type EmblemMaterials = {
  /** The pyramid's painted steel, given its faces (as `Pyramid.planes`). */
  pyramid: (planes: Vector4[]) => Material;
  /** The panels in its dark triangles. */
  window: Material;
  /** The floodlights' spikes. */
  steel: Material;
  concrete: Material;
  /** The floodlights' housings, and the glass they shine through. */
  lamp: Material;
  lens: Material;
};

export type Floodlight = {
  /** Where its glass is, and the point it is aimed at (emblem space). */
  at: Vector3;
  aim: Vector3;
  /** Half the angle of its beam (radians), and how far the beam runs before it reaches what it lights. */
  angle: number;
  reach: number;
};

export type Emblem = {
  group: Group;
  /** The tip of its top, where lightning goes up from (emblem space). */
  apex: Vector3;
  /** Its corners on the footing, where current runs to ground (emblem space). */
  feet: Vector3[];
  anchors: ArcAnchors;
  /** Spheres (centre, radius) roughly filling its lower parts, which shade the ground. */
  occluders: Vector4[];
  floods: Floodlight[];
  /** The height of the top of the footing at (x, z), or -Infinity off it (emblem space). */
  footing: (x: number, z: number) => number;
};

const UP = new Vector3(0, 1, 0);

/** A cylinder of `radius` from `a` to `b`, as geometry in place. */
function rod(a: Vector3, b: Vector3, radius: number, sides = 16, top = radius): BufferGeometry {
  const geometry = new CylinderGeometry(top, radius, a.distanceTo(b), sides);
  return geometry.applyMatrix4(
    new Matrix4().compose(
      a.clone().lerp(b, 0.5),
      new Quaternion().setFromUnitVectors(UP, b.clone().sub(a).normalize()),
      new Vector3(1, 1, 1),
    ),
  );
}

/** Builds the emblem. Its origin is on the ground under the middle of the pyramid. */
export function createEmblem(materials: EmblemMaterials): Emblem {
  const group = new Group();
  const anchors: ArcAnchors = {
    outline: [],
    outward: [],
    across: [],
    rings: [],
    oneSided: [],
    feet: [],
  };
  const occluders: Vector4[] = [];
  const steel: BufferGeometry[] = [];
  const add = (geometry: BufferGeometry, material: Material, shadow = true) => {
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  // ------------------------------------------------------------ the pyramid

  // its top, then the corners of its base: back right, front, back left. These are where
  // its faces would meet if they met sharp: rounding takes the points off, the top's most,
  // being the sharpest, so they are drawn bigger by as much as it loses there, and what is
  // left stands as tall as `PYRAMID.height`
  const base = FOOTING.top - 0.008;
  // how far up the sides' normals lean
  const inward = PYRAMID.side / (2 * Math.sqrt(3));
  const lean = inward / Math.hypot(inward, PYRAMID.height);
  const grow = 1 + (ROUNDING.corner * (1 / lean - 1)) / PYRAMID.height;
  const reach = (grow * PYRAMID.side) / Math.sqrt(3);
  const corner = (k: number) => {
    const a = PYRAMID.turn + (k * Math.PI * 2) / 3;
    return new Vector3(reach * Math.sin(a), base, reach * Math.cos(a));
  };
  const corners = [
    new Vector3(0, base + grow * PYRAMID.height, 0),
    corner(1),
    corner(0),
    corner(2),
  ];
  const { faces } = facesOf(corners);
  const normalOf = (plane: Vector4) => new Vector3(plane.x, plane.y, plane.z);
  const windows = SIDES.map((f) => {
    const points = faces[f].map((i) => corners[i]);
    const middle = points[0].clone().add(points[1]).add(points[2]).divideScalar(3);
    return points.map((p) => middle.clone().lerp(p, WINDOW.scale));
  });
  const solid = pyramid(
    corners,
    ROUNDING,
    SIDES.map((opposite, i) => ({ opposite, corners: windows[i], ...WINDOW })),
  );
  add(solid.body, materials.pyramid(solid.planes));
  add(solid.floor, materials.window);
  const { tips, ridges } = solid;

  // lightning crawls along its edges, over the faces either side
  solid.faces.forEach((face, f) => {
    const n = normalOf(solid.planes[f]);
    const start = anchors.outline.length;
    for (let e = 0; e < 3; e++) {
      const a = face[e];
      const b = face[(e + 1) % 3];
      const ridge = ridges.find(({ corners: ends }) => ends.includes(a) && ends.includes(b));
      if (!ridge) continue;
      // along the crest of the edge, from corner a's end to corner b's
      const [from, to] = ridge.corners[0] === a ? [ridge.from, ridge.to] : [ridge.to, ridge.from];
      const count = Math.max(2, Math.round(from.distanceTo(to) / 0.05));
      for (let k = 0; k < count; k++) {
        anchors.outline.push(
          from
            .clone()
            .lerp(to, k / count)
            .addScaledVector(ridge.out, ridge.radius),
        );
        anchors.outward.push(ridge.out.clone());
        anchors.across.push(n.clone().multiplyScalar(0.045));
      }
    }
    anchors.rings.push([start, anchors.outline.length]);
    anchors.oneSided.push(true);
  });
  // and jumps to the footing from its corners, from the outside of each, low down
  for (const k of [1, 2, 3]) {
    const { centre, radius } = tips[k];
    const out = new Vector3(centre.x, 0, centre.z).normalize();
    anchors.feet.push(centre.clone().addScaledVector(out, radius));
  }

  // the shade it casts on the ground: its heart, and a little way in from each base corner
  occluders.push(new Vector4(solid.heart.x, solid.heart.y, solid.heart.z, solid.inradius));
  for (const k of [1, 2, 3]) {
    const p = solid.heart.clone().lerp(corners[k], 0.55);
    occluders.push(new Vector4(p.x, p.y, p.z, solid.inradius * 0.6));
  }

  const apex = tips[0].centre.clone().add(new Vector3(0, tips[0].radius, 0));

  // ------------------------------------------------------------ the footing

  // a round slab of concrete under it, cast a little wider than its corners
  const radius =
    Math.max(
      ...[1, 2, 3].map((k) => Math.hypot(tips[k].centre.x, tips[k].centre.z) + tips[k].radius),
    ) + FOOTING.margin;
  const chamfer = 0.02;
  const disc = new Shape().absarc(0, 0, radius - chamfer, 0, Math.PI * 2, false);
  const slabGeometry = new ExtrudeGeometry(disc, {
    depth: FOOTING.top - FOOTING.bottom - 2 * chamfer,
    bevelEnabled: true,
    bevelThickness: chamfer,
    bevelSize: chamfer,
    bevelSegments: 2,
    curveSegments: 48,
  })
    .rotateX(-Math.PI / 2)
    .translate(0, FOOTING.bottom + chamfer, 0);
  add(slabGeometry, materials.concrete, false).name = FOOTING_NAME;
  const footing = (x: number, z: number) => (Math.hypot(x, z) < radius ? FOOTING.top : -Infinity);

  // ------------------------------------------------------------ floodlights

  const floods: Floodlight[] = SIDES.map((f) => {
    const [a, b, c] = solid.faces[f].map((i) => corners[i]);
    const middle = a.clone().add(b).add(c).divideScalar(3);
    const n = normalOf(solid.planes[f]);
    const out = new Vector3(n.x, 0, n.z).normalize();
    const at = middle.clone().addScaledVector(out, FLOOD.out);
    at.y = Math.max(0, footing(at.x, at.z)) + 0.16;
    // aimed a little above the middle of the side, so the beam reaches up to the top
    const aim = middle.clone().setY(middle.y + 0.2);
    return { at, aim, angle: FLOOD.angle, reach: at.distanceTo(aim) };
  });
  for (const { at, aim } of floods) {
    const direction = aim.clone().sub(at).normalize();
    const behind = at.clone().addScaledVector(direction, -0.26);
    const ground = Math.max(0, footing(at.x, at.z));
    add(rod(behind, at.clone().addScaledVector(direction, -0.01), 0.085, 20), materials.lamp);
    // a hood over the glass, and the glass
    add(
      rod(
        at.clone().addScaledVector(direction, -0.012),
        at.clone().addScaledVector(direction, 0.05),
        0.092,
        20,
      ),
      materials.lamp,
    );
    add(rod(at.clone().addScaledVector(direction, -0.014), at, 0.074, 20), materials.lens, false);
    // on a spike into the ground
    const pivot = at.clone().addScaledVector(direction, -0.13);
    steel.push(rod(new Vector3(pivot.x, ground - 0.05, pivot.z), pivot, 0.016, 8));
  }

  add(mergeGeometries(steel), materials.steel);

  return {
    group,
    apex,
    feet: anchors.feet,
    anchors,
    occluders,
    floods,
    footing,
  };
}
