import { Matrix3, ShapeUtils, Vector2, Vector3, Vector4, type BufferGeometry } from "three";
import { ConvexHull } from "three/addons/math/ConvexHull.js";
import { convexHull, offsetPolygon, roundCorners } from "./outline";
import { Builder } from "./solid";

/**
 * A pyramid of four triangular faces, rounded as one made of steel would be: its edges
 * rounded over a little, and its corners, which would otherwise be sharp enough to
 * hurt, ground down round, each edge flaring into them over its last stretch. It is
 * the smallest convex shape around a ball at each corner, a thinner rod along each
 * edge, stopping short of the corners, and between the two balls growing from the
 * rod's size to the corner's, every one of them just touching the faces: so the faces
 * stay flat. Faces can have a triangle sunk into them, its lip rounded too, with the
 * floors separate.
 */

export type Rounding = {
  /** The radius its edges are rounded to (metres). */
  edge: number;
  /** The radius its corners are rounded to, bigger than the edges'. */
  corner: number;
};

/** A ball a corner of the pyramid is rounded around. */
export type Ball = { centre: Vector3; radius: number };

/** The rounding of an edge, where it is still thin: a rod from one point to another. */
export type Ridge = {
  from: Vector3;
  to: Vector3;
  radius: number;
  /** Out from the rod's middle to the crest of the edge, between the faces either side. */
  out: Vector3;
  /** The corners it runs between, from the first to the second. */
  corners: [number, number];
};

export type Pyramid = {
  /** The body, faces, edges, corners and the walls of the sunk triangles. */
  body: BufferGeometry;
  /** The floors of the sunk triangles. */
  floor: BufferGeometry;
  /** Each face as a plane: outward normal and offset, n · p = w on the face. */
  planes: Vector4[];
  /** The corners of each face, counter-clockwise seen from outside. */
  faces: [number, number, number][];
  /** The middle of the ball that just fits inside, and its radius. */
  heart: Vector3;
  inradius: number;
  /** The balls its corners are rounded around, one for each corner. */
  tips: Ball[];
  /** The rods its edges are rounded around, one for each edge. */
  ridges: Ridge[];
};

/** A triangle sunk into a face of the pyramid. */
export type Sunk = {
  /** The face it is in: the index of the corner not on that face. */
  opposite: number;
  /** Its sharp corners, on the face. */
  corners: Vector3[];
  /** The radius its corners are rounded to, how deep it goes, and the rounding of its lip. */
  radius: number;
  depth: number;
  lip: number;
};

/** The faces of a tetrahedron, each counter-clockwise from outside, with their planes. */
export function facesOf(corners: Vector3[]): {
  faces: [number, number, number][];
  planes: Vector4[];
} {
  const faces: [number, number, number][] = [];
  const planes: Vector4[] = [];
  for (let opposite = 0; opposite < 4; opposite++) {
    const [a, b, c] = [0, 1, 2, 3].filter((i) => i !== opposite);
    const n = corners[b].clone().sub(corners[a]).cross(corners[c].clone().sub(corners[a]));
    n.normalize();
    const outward = n.dot(corners[a].clone().sub(corners[opposite])) > 0;
    faces.push(outward ? [a, b, c] : [a, c, b]);
    if (!outward) n.negate();
    planes.push(new Vector4(n.x, n.y, n.z, n.dot(corners[a])));
  }
  return { faces, planes };
}

/** Where three planes meet, each moved out along its normal by `by`. */
function meet(planes: Vector4[], by: number): Vector3 {
  const m = new Matrix3().set(
    planes[0].x,
    planes[0].y,
    planes[0].z,
    planes[1].x,
    planes[1].y,
    planes[1].z,
    planes[2].x,
    planes[2].y,
    planes[2].z,
  );
  return new Vector3(planes[0].w + by, planes[1].w + by, planes[2].w + by).applyMatrix3(m.invert());
}

/** The corners of the tetrahedron whose faces are those of `corners` moved out by `by`. */
function grown(corners: Vector3[], by: number): Vector3[] {
  const { planes } = facesOf(corners);
  // face `i` is the one opposite corner `i`: a corner is on the other three
  return corners.map((_, i) =>
    meet(
      [0, 1, 2, 3].filter((f) => f !== i).map((f) => planes[f]),
      by,
    ),
  );
}

/** `count` directions spread evenly over the sphere. */
function spread(count: number): Vector3[] {
  const turn = Math.PI * (3 - Math.sqrt(5));
  return Array.from({ length: count }, (_, k) => {
    const y = 1 - (2 * (k + 0.5)) / count;
    const r = Math.sqrt(1 - y * y);
    return new Vector3(r * Math.cos(turn * k), y, r * Math.sin(turn * k));
  });
}

/**
 * Builds the pyramid with corners `corners`, the corners of the sharp one its faces
 * would make, rounded by `rounding`, with triangles sunk into its faces.
 */
export function pyramid(corners: Vector3[], rounding: Rounding, sunk: Sunk[]): Pyramid {
  const { faces, planes } = facesOf(corners);
  const normal = (f: number) => new Vector3(planes[f].x, planes[f].y, planes[f].z);
  // corner `i` is on every face but the one opposite it
  const facesAt = (i: number) => [0, 1, 2, 3].filter((f) => f !== i);

  // the balls the corners are rounded around, each just touching the three faces there
  const tips: Ball[] = grown(corners, -rounding.corner).map((centre) => ({
    centre,
    radius: rounding.corner,
  }));

  // the rods the edges are rounded around, each just touching the two faces either
  // side; each stops where it would stand out past its corner's ball, and as far again,
  // so the edge widens into the corner's rounding gradually
  const thin = grown(corners, -rounding.edge);
  const setback = (i: number, away: Vector3) => {
    const axis = facesAt(i)
      .reduce((sum, f) => sum.add(normal(f)), new Vector3())
      .normalize();
    const { centre, radius } = tips[i];
    const past = thin[i].dot(axis) + rounding.edge - (centre.dot(axis) + radius);
    return Math.max(0, past / -away.dot(axis)) * 2;
  };
  const ridges: Ridge[] = [];
  for (let i = 0; i < 4; i++) {
    for (let j = i + 1; j < 4; j++) {
      const [f1, f2] = facesAt(i).filter((f) => f !== j);
      const along = thin[j].clone().sub(thin[i]).normalize();
      ridges.push({
        from: thin[i].clone().addScaledVector(along, setback(i, along)),
        to: thin[j].clone().addScaledVector(along, -setback(j, along.clone().negate())),
        radius: rounding.edge,
        out: normal(f1).add(normal(f2)).normalize(),
        corners: [i, j],
      });
    }
  }

  // points over the surface of each ball and rod, each knowing its normal
  const points: Vector3[] = [];
  const normals = new Map<Vector3, Vector3>();
  const put = (centre: Vector3, radius: number, direction: Vector3) => {
    const p = centre.clone().addScaledVector(direction, radius);
    points.push(p);
    normals.set(p, direction.clone());
  };
  const everywhere = spread(1600);
  tips.forEach(({ centre, radius }, i) => {
    const around = facesAt(i).map(normal);
    // only the directions out of the corner (with some to spare) can end up outside
    const into = new Matrix3()
      .set(
        around[0].x,
        around[1].x,
        around[2].x,
        around[0].y,
        around[1].y,
        around[2].y,
        around[0].z,
        around[1].z,
        around[2].z,
      )
      .invert();
    for (const d of everywhere) {
      const k = d.clone().applyMatrix3(into);
      if (Math.min(k.x, k.y, k.z) > -0.2) put(centre, radius, d);
    }
    // and exactly where it touches each face, so the faces come out flat
    for (const n of around) put(centre, radius, n);
  });
  for (const { from, to, radius, out, corners: ends } of ridges) {
    const [f1, f2] = facesAt(ends[0]).filter((f) => f !== ends[1]);
    const n1 = normal(f1);
    const n2 = normal(f2);
    const along = to.clone().sub(from).normalize();
    const side = n2.clone().addScaledVector(n1, -n2.dot(n1)).normalize();
    const wide = Math.acos(Math.min(1, n1.dot(n2)));
    // directions around the edge, from one face's normal to the other's (and a little
    // past each), tilted along it by `tilt`
    const steps = 12;
    const ring = (centre: Vector3, r: number, tilt: number) => {
      for (let s = -2; s <= steps + 2; s++) {
        const turn = (s / steps) * wide;
        const d = n1
          .clone()
          .multiplyScalar(Math.cos(turn))
          .addScaledVector(side, Math.sin(turn))
          .multiplyScalar(Math.cos(tilt))
          .addScaledVector(along, Math.sin(tilt));
        put(centre, r, d);
      }
    };
    // a ball of radius r touching both faces has its middle this far in from the sharp
    // edge, along `out`, for each metre of r; and how far along the edge a point is
    const depth = 1 / out.dot(n1);
    const origin = corners[ends[0]];
    const at = (p: Vector3, r: number) =>
      p
        .clone()
        .addScaledVector(out, r * depth)
        .sub(origin)
        .dot(along);
    for (const [end, c, sign] of [
      [from, ends[0], -1],
      [to, ends[1], 1],
    ] as const) {
      // the rod's end, rings around it square to it (one exactly so, through the two
      // faces' normals, so its sides come out straight and true) and turning towards
      // the corner
      put(end, radius, along.clone().multiplyScalar(sign));
      const rows = 9;
      for (let r = 0; r < rows; r++) ring(end, radius, (r / rows) * (Math.PI / 2) * sign);
      // then balls growing from the rod's radius to the corner's, slowly at first, so
      // the edge widens smoothly into the corner's rounding
      const tip = tips[c];
      if (tip.radius <= radius) continue;
      const start = at(end, radius);
      const stop = at(tip.centre, tip.radius);
      const balls = 8;
      for (let k = 1; k < balls; k++) {
        const t = k / balls;
        const r = radius + (tip.radius - radius) * t * t;
        const centre = origin
          .clone()
          .addScaledVector(along, start + (stop - start) * t)
          .addScaledVector(out, -r * depth);
        for (const tilt of [0, 5, 10, 15, 20, 27, 35, 45]) {
          ring(centre, r, ((tilt * Math.PI) / 180) * sign);
        }
      }
    }
  }

  const hull = new ConvexHull().setFromPoints(points);
  const body = new Builder();
  const floor = new Builder();
  const ids = new Map<Vector3, number>();
  const id = (p: Vector3) => {
    let k = ids.get(p);
    if (k === undefined) {
      const n = normals.get(p) ?? new Vector3(0, 1, 0);
      k = body.vertex(p.x, p.y, p.z, n.x, n.y, n.z);
      ids.set(p, k);
    }
    return k;
  };
  const onFace = (p: Vector3, f: number) => Math.abs(normal(f).dot(p) - planes[f].w) < 1e-7;
  for (const face of hull.faces) {
    const loop: Vector3[] = [];
    let edge = face.edge;
    do {
      loop.push(edge.head().point);
      edge = edge.next;
    } while (edge !== face.edge);
    // the flats of the faces with triangles sunk into them are built with their holes
    if (sunk.some(({ opposite }) => loop.every((p) => onFace(p, opposite)))) continue;
    for (let k = 1; k < loop.length - 1; k++)
      body.triangle(id(loop[0]), id(loop[k]), id(loop[k + 1]));
  }
  for (const hole of sunk) {
    const f = hole.opposite;
    sinkInto(
      body,
      floor,
      points.filter((p) => onFace(p, f)),
      normal(f),
      hole,
    );
  }

  // the ball that just fits inside: each face weighted by its area
  let total = 0;
  const heart = new Vector3();
  faces.forEach((face, f) => {
    const [a, b, c] = face.map((i) => corners[i]);
    const area = b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
    // the corner off this face, weighted by the face's area
    heart.addScaledVector(corners[f], area);
    total += area;
  });
  heart.divideScalar(total);
  const inradius = planes[0].w - normal(0).dot(heart);

  return {
    body: body.geometry(),
    floor: floor.geometry(),
    planes,
    faces,
    heart,
    inradius,
    tips,
    ridges,
  };
}

/**
 * A face with a triangle sunk into it: the flat of the face around the hole, out to
 * `flat` (points on the face, whose outline it is), the lip rounding over into the
 * hole, its walls, and (into `floor`) its floor.
 */
function sinkInto(body: Builder, floor: Builder, flat: Vector3[], n: Vector3, sunk: Sunk) {
  // a flat frame on the face, seen from outside it
  const origin = flat[0];
  const u = sunk.corners[1].clone().sub(sunk.corners[0]).normalize();
  const v = n.clone().cross(u);
  const to2 = (p: Vector3) => {
    const d = p.clone().sub(origin);
    return new Vector2(d.dot(u), d.dot(v));
  };
  const to3 = (p: Vector2, down: number) =>
    origin.clone().addScaledVector(u, p.x).addScaledVector(v, p.y).addScaledVector(n, -down);
  const face2 = convexHull(flat.map(to2));
  let hole = sunk.corners.map(to2);
  if (ShapeUtils.isClockWise(hole)) hole.reverse();

  // keep the lip on the flat: pull the hole in where it would run onto the roundings
  const room = (ring: Vector2[]) => {
    let least = Infinity;
    for (const p of ring) {
      face2.forEach((a, i) => {
        const b = face2[(i + 1) % face2.length];
        const edge = b.clone().sub(a).normalize();
        // inside is to the left of each edge of a counter-clockwise outline
        least = Math.min(least, edge.x * (p.y - a.y) - edge.y * (p.x - a.x));
      });
    }
    return least;
  };
  const margin = sunk.lip + 0.006;
  for (let k = 0; k < 8; k++) {
    const short = margin - room(hole);
    if (short <= 0) break;
    hole = offsetPolygon(hole, -short - 0.001);
  }

  // rows from the face down over the lip and the wall: the hole grown by how far out the
  // lip has come at that row, its corners rounded wider to match
  const steps = 4;
  const rows: { ring: ReturnType<typeof roundCorners>; down: number; f: number }[] = [];
  for (let k = steps; k >= 0; k--) {
    const f = ((k / steps) * Math.PI) / 2;
    const out = sunk.lip * (1 - Math.cos(f));
    rows.push({
      ring: roundCorners(offsetPolygon(hole, out), sunk.radius + out, 0),
      down: sunk.lip * (1 - Math.sin(f)),
      f,
    });
  }
  rows.push({ ring: rows[rows.length - 1].ring, down: sunk.depth, f: 0 });

  const ids = rows.map(({ ring, down, f }) =>
    ring.map(({ p, n: out }) => {
      const at = to3(p, down);
      // over the lip the normal turns from the face's to the wall's, which faces into the hole
      const nx = -Math.cos(f) * out.x;
      const ny = -Math.cos(f) * out.y;
      const normal = u
        .clone()
        .multiplyScalar(nx)
        .addScaledVector(v, ny)
        .addScaledVector(n, Math.sin(f));
      return body.vertex(at.x, at.y, at.z, normal.x, normal.y, normal.z);
    }),
  );
  for (let r = 1; r < ids.length; r++) {
    const a = ids[r - 1];
    const b = ids[r];
    for (let i = 0; i < a.length; i++) {
      const j = (i + 1) % a.length;
      body.triangle(a[i], a[j], b[j]);
      body.triangle(a[i], b[j], b[i]);
    }
  }

  // the flat of the face, around the lip
  const lip = rows[0].ring.map(({ p }) => p);
  const flatIds = [...face2.map((p) => to3(p, 0)), ...lip.map((p) => to3(p, 0))].map((p) =>
    body.vertex(p.x, p.y, p.z, n.x, n.y, n.z),
  );
  for (const [a, b, c] of ShapeUtils.triangulateShape(
    face2.map((p) => p.clone()),
    [lip.map((p) => p.clone())],
  )) {
    body.triangle(flatIds[a], flatIds[b], flatIds[c]);
  }

  // the floor
  const bottom = rows[rows.length - 1].ring.map(({ p }) => p);
  const floorIds = bottom.map((p) => {
    const at = to3(p, sunk.depth);
    return floor.vertex(at.x, at.y, at.z, n.x, n.y, n.z);
  });
  for (const [a, b, c] of ShapeUtils.triangulateShape(
    bottom.map((p) => p.clone()),
    [],
  )) {
    floor.triangle(floorIds[a], floorIds[b], floorIds[c]);
  }
}
