import { Vector2 } from "three";

/**
 * Flat outlines in the plane of a part of the emblem. A ring keeps the solid on its
 * left: it runs counter-clockwise around the outside of a shape and clockwise around a
 * hole in it, with y pointing up.
 */

/** A point of a dense outline, and the outward normal of the solid's side there. */
export type OutlinePoint = { p: Vector2; n: Vector2 };

export type Outline = OutlinePoint[];

/** The smallest convex ring around `points`, counter-clockwise, without points in line. */
export function convexHull(points: Vector2[]): Vector2[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const turn = (o: Vector2, a: Vector2, b: Vector2) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (from: Vector2[]) => {
    const chain: Vector2[] = [];
    for (const p of from) {
      while (chain.length >= 2 && turn(chain[chain.length - 2], chain[chain.length - 1], p) <= 0) {
        chain.pop();
      }
      chain.push(p);
    }
    // its last point starts the other half
    chain.pop();
    return chain;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

/** Right of a unit direction: out of the solid, for a ring that keeps it on the left. */
const outwardOf = (d: Vector2) => new Vector2(d.y, -d.x);

/** Unit outward normals of the edges arriving at and leaving corner `i`. */
function edgeNormals(ring: Vector2[], i: number): [Vector2, Vector2] {
  const n = ring.length;
  const v = ring[i];
  const a = outwardOf(
    v
      .clone()
      .sub(ring[(i + n - 1) % n])
      .normalize(),
  );
  const b = outwardOf(ring[(i + 1) % n].clone().sub(v).normalize());
  return [a, b];
}

/**
 * A sharp polygon with every edge moved out of the solid by `distance` (into it, if
 * negative), the corners mitred.
 */
export function offsetPolygon(ring: Vector2[], distance: number): Vector2[] {
  return ring.map((p, i) => {
    const [a, b] = edgeNormals(ring, i);
    const mitre = distance / (1 + a.dot(b));
    return p.clone().addScaledVector(a.add(b), mitre);
  });
}

/**
 * A sharp polygon with its corners rounded: convex ones to radius `convex`, concave ones
 * to `concave`. A radius shrinks where the edges are too short for it. Every corner gets
 * the same points whatever its radius (at 0 they all sit on the corner, their normals
 * still turning), so outlines of one polygon at different radii can be joined.
 */
export function roundCorners(
  ring: Vector2[],
  convex: number,
  concave: number,
  step = Math.PI / 18,
): Outline {
  const n = ring.length;
  const out: Outline = [];
  const origin = new Vector2();
  for (let i = 0; i < n; i++) {
    const prev = ring[(i + n - 1) % n];
    const v = ring[i];
    const next = ring[(i + 1) % n];
    const lengthIn = v.distanceTo(prev);
    const lengthOut = next.distanceTo(v);
    const d1 = v.clone().sub(prev).divideScalar(lengthIn);
    const d2 = next.clone().sub(v).divideScalar(lengthOut);
    const n1 = outwardOf(d1);
    // > 0: the outline turns left here, round the outside of the solid
    const turn = Math.atan2(d1.x * d2.y - d1.y * d2.x, d1.dot(d2));
    const half = Math.tan(Math.abs(turn) / 2);
    const t = Math.max(
      0,
      Math.min((turn > 0 ? convex : concave) * half, 0.45 * lengthIn, 0.45 * lengthOut),
    );
    const r = half > 1e-6 ? t / half : 0;
    const a = v.clone().addScaledVector(d1, -t);
    // the centre is inside the solid at a convex corner, outside it at a concave one
    const c = a.clone().addScaledVector(n1, turn > 0 ? -r : r);
    const count = Math.max(1, Math.ceil(Math.abs(turn) / step));
    for (let k = 0; k <= count; k++) {
      const angle = (turn * k) / count;
      out.push({
        p: a.clone().sub(c).rotateAround(origin, angle).add(c),
        n: n1.clone().rotateAround(origin, angle),
      });
    }
  }
  return out;
}
