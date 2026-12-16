import { BufferGeometry, Float32BufferAttribute, Uint32BufferAttribute } from "three";
import { LOGO_SHAPES, type LogoLayer, type LogoShape } from "./logo-shapes";

/**
 * Turns the flat logo into a solid: each layer is rasterized onto one shared grid,
 * inflated by its distance from the outline, and meshed with marching squares, so the
 * outline of the mesh follows the traced shape and the surface swells towards the
 * middle of each stroke.
 */

const MARGIN = 4;

export type Grid = {
  /** Icon coordinates of node (0, 0). */
  x0: number;
  y0: number;
  /** Icon pixels per cell. Smaller is smoother and heavier. */
  cell: number;
  cols: number;
  rows: number;
};

export type Surface = {
  /** x, y in icon pixels (y down); z in icon pixels towards the viewer. */
  positions: number[];
  /** Height above the base, 0 at the outline and 1 at the thickest point of the layer. */
  thickness: number[];
  indices: number[];
};

const parseRing = (ring: string): number[] => ring.split(" ").map(Number);

export function gridFor(shapes: LogoShape[], cell: number): Grid {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const shape of shapes) {
    const ring = parseRing(shape.outer);
    for (let i = 0; i < ring.length; i += 2) {
      minX = Math.min(minX, ring[i]);
      maxX = Math.max(maxX, ring[i]);
      minY = Math.min(minY, ring[i + 1]);
      maxY = Math.max(maxY, ring[i + 1]);
    }
  }
  const x0 = Math.floor(minX) - MARGIN;
  const y0 = Math.floor(minY) - MARGIN;
  return {
    x0,
    y0,
    cell,
    cols: Math.ceil((maxX + MARGIN - x0) / cell) + 1,
    rows: Math.ceil((maxY + MARGIN - y0) / cell) + 1,
  };
}

/** Coverage of the shapes at each grid node, 0..1, anti-aliased by the canvas. */
export function rasterize(shapes: LogoShape[], grid: Grid): Float32Array {
  const canvas = document.createElement("canvas");
  canvas.width = grid.cols;
  canvas.height = grid.rows;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2D canvas is not available");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, grid.cols, grid.rows);
  // node (i, j) is the centre of canvas pixel (i, j)
  ctx.setTransform(
    1 / grid.cell,
    0,
    0,
    1 / grid.cell,
    0.5 - grid.x0 / grid.cell,
    0.5 - grid.y0 / grid.cell,
  );
  const path = new Path2D();
  for (const shape of shapes) {
    for (const ring of [shape.outer, ...shape.holes]) {
      const p = parseRing(ring);
      path.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) path.lineTo(p[i], p[i + 1]);
      path.closePath();
    }
  }
  ctx.fillStyle = "#fff";
  ctx.fill(path, "evenodd");
  const { data } = ctx.getImageData(0, 0, grid.cols, grid.rows);
  const field = new Float32Array(grid.cols * grid.rows);
  for (let i = 0; i < field.length; i++) field[i] = data[i * 4] / 255;
  return field;
}

// ---- Euclidean distance transform (Felzenszwalb & Huttenlocher) ----

function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array) {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/** For each node inside the shape, the distance in icon pixels to the outline. 0 outside. */
export function distanceInside(field: Float32Array, grid: Grid): Float32Array {
  const { cols: w, rows: h } = grid;
  const g = new Float64Array(w * h);
  for (let i = 0; i < g.length; i++) g[i] = field[i] > 0.5 ? 1e20 : 0;
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = g[y * w + x];
    edt1d(f, h, d, v, z);
    for (let y = 0; y < h; y++) g[y * w + x] = d[y];
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = g[y * w + x];
    edt1d(f, w, d, v, z);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      // the outline lies about half a cell short of the nearest outside node
      out[i] = field[i] > 0.5 ? Math.max(0.05, Math.sqrt(d[x]) - 0.5) * grid.cell : 0;
    }
  }
  return out;
}

/**
 * Nearest-segment queries against the traced outline. The raster distance above is
 * off by up to half a cell, which shows as ripples along slanted strokes; near the
 * outline we replace it with the true distance to the polygon.
 */
export function outlineDistance(shapes: LogoShape[], bucket = 8) {
  const segs: number[] = [];
  for (const shape of shapes) {
    for (const ring of [shape.outer, ...shape.holes]) {
      const p = parseRing(ring);
      for (let i = 0; i < p.length; i += 2) {
        const j = (i + 2) % p.length;
        segs.push(p[i], p[i + 1], p[j], p[j + 1]);
      }
    }
  }
  const buckets = new Map<number, number[]>();
  const key = (bx: number, by: number) => bx * 4096 + by;
  for (let s = 0; s < segs.length; s += 4) {
    const bx0 = Math.floor(Math.min(segs[s], segs[s + 2]) / bucket);
    const bx1 = Math.floor(Math.max(segs[s], segs[s + 2]) / bucket);
    const by0 = Math.floor(Math.min(segs[s + 1], segs[s + 3]) / bucket);
    const by1 = Math.floor(Math.max(segs[s + 1], segs[s + 3]) / bucket);
    for (let bx = bx0; bx <= bx1; bx++) {
      for (let by = by0; by <= by1; by++) {
        const k = key(bx, by);
        const list = buckets.get(k);
        if (list) list.push(s);
        else buckets.set(k, [s]);
      }
    }
  }
  /**
   * Distance from (x, y) to the outline, or `radius` if it is farther than that. The
   * nearest point on the outline is left in `nearest.point`.
   */
  const point: [number, number] = [0, 0];
  const nearest = (x: number, y: number, radius: number) => {
    let best = radius * radius;
    point[0] = x;
    point[1] = y;
    const bx0 = Math.floor((x - radius) / bucket);
    const bx1 = Math.floor((x + radius) / bucket);
    const by0 = Math.floor((y - radius) / bucket);
    const by1 = Math.floor((y + radius) / bucket);
    for (let bx = bx0; bx <= bx1; bx++) {
      for (let by = by0; by <= by1; by++) {
        const list = buckets.get(key(bx, by));
        if (!list) continue;
        for (const s of list) {
          const ax = segs[s];
          const ay = segs[s + 1];
          const dx = segs[s + 2] - ax;
          const dy = segs[s + 3] - ay;
          const len2 = dx * dx + dy * dy;
          const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
          const ex = ax + t * dx - x;
          const ey = ay + t * dy - y;
          const d2 = ex * ex + ey * ey;
          if (d2 < best) {
            best = d2;
            point[0] = x + ex;
            point[1] = y + ey;
          }
        }
      }
    }
    return Math.sqrt(best);
  };
  return Object.assign(nearest, { point });
}

/** Exact distances for the nodes within `band` icon pixels of the outline. */
export function refineDistance(
  dist: Float32Array,
  nearest: ReturnType<typeof outlineDistance>,
  grid: Grid,
  band = 12,
) {
  for (let i = 0; i < dist.length; i++) {
    const d = dist[i];
    if (d <= 0 || d >= band) continue;
    const x = grid.x0 + (i % grid.cols) * grid.cell;
    const y = grid.y0 + Math.floor(i / grid.cols) * grid.cell;
    dist[i] = Math.max(0.02, nearest(x, y, d + 1.5 * grid.cell));
  }
  return dist;
}

/** Softens the crease along the middle of each stroke. Nodes outside stay 0. `values` is used as scratch. */
export function smoothInside(
  values: Float32Array,
  field: Float32Array,
  grid: Grid,
  passes: number,
) {
  const { cols: w, rows: h } = grid;
  let src: Float32Array = values;
  let dst: Float32Array = new Float32Array(values.length);
  for (let p = 0; p < passes; p++) {
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (field[i] <= 0.5) {
          dst[i] = 0;
          continue;
        }
        dst[i] =
          0.25 * src[i] +
          0.125 * (src[i - 1] + src[i + 1] + src[i - w] + src[i + w]) +
          0.0625 * (src[i - w - 1] + src[i - w + 1] + src[i + w - 1] + src[i + w + 1]);
      }
    }
    [src, dst] = [dst, src];
  }
  return src;
}

/** Value at a point between nodes. */
export function sample(values: Float32Array, grid: Grid, x: number, y: number): number {
  const gx = (x - grid.x0) / grid.cell;
  const gy = (y - grid.y0) / grid.cell;
  const i = Math.max(0, Math.min(grid.cols - 2, Math.floor(gx)));
  const j = Math.max(0, Math.min(grid.rows - 2, Math.floor(gy)));
  const tx = Math.max(0, Math.min(1, gx - i));
  const ty = Math.max(0, Math.min(1, gy - j));
  const k = j * grid.cols + i;
  const a = values[k] * (1 - tx) + values[k + 1] * tx;
  const b = values[k + grid.cols] * (1 - tx) + values[k + grid.cols + 1] * tx;
  return a * (1 - ty) + b * ty;
}

/**
 * Meshes the inside of `field` (> 0.5) as a height field. Nodes take `height`, the
 * points where the outline crosses a cell edge take 0, and every vertex is lifted by
 * `base(x, y)`. Faces point to +z once y is flipped to point up.
 */
export function meshSurface(
  field: Float32Array,
  height: Float32Array,
  grid: Grid,
  base: (x: number, y: number) => number,
  outline?: ReturnType<typeof outlineDistance>,
): Surface {
  const { cols: w, rows: h, x0, y0, cell } = grid;
  const positions: number[] = [];
  const thickness: number[] = [];
  const indices: number[] = [];
  let maxHeight = 0;
  for (let i = 0; i < height.length; i++) maxHeight = Math.max(maxHeight, height[i]);
  const inv = maxHeight > 0 ? 1 / maxHeight : 0;

  const nodeIndex = new Int32Array(w * h).fill(-1);
  const hEdge = new Int32Array(w * h).fill(-1); // (x, y)-(x+1, y)
  const vEdge = new Int32Array(w * h).fill(-1); // (x, y)-(x, y+1)

  const push = (x: number, y: number, hgt: number) => {
    positions.push(x, y, base(x, y) + hgt);
    thickness.push(hgt * inv);
    return positions.length / 3 - 1;
  };
  const node = (i: number, j: number) => {
    const k = j * w + i;
    if (nodeIndex[k] < 0) nodeIndex[k] = push(x0 + i * cell, y0 + j * cell, height[k]);
    return nodeIndex[k];
  };
  const crossing = (table: Int32Array, i: number, j: number, i2: number, j2: number) => {
    const k = j * w + i;
    if (table[k] < 0) {
      const fa = field[k];
      const fb = field[j2 * w + i2];
      const t = Math.max(0, Math.min(1, (0.5 - fa) / (fb - fa)));
      let x = x0 + (i + t * (i2 - i)) * cell;
      let y = y0 + (j + t * (j2 - j)) * cell;
      // put the vertex exactly on the traced outline, so the rim is as smooth as the trace
      if (outline && outline(x, y, cell) < cell) [x, y] = outline.point;
      table[k] = push(x, y, 0);
    }
    return table[k];
  };
  const fan = (poly: number[]) => {
    for (let n = 1; n < poly.length - 1; n++) indices.push(poly[0], poly[n], poly[n + 1]);
  };

  for (let j = 0; j < h - 1; j++) {
    for (let i = 0; i < w - 1; i++) {
      const a = field[j * w + i] > 0.5; // top left
      const b = field[j * w + i + 1] > 0.5; // top right
      const c = field[(j + 1) * w + i + 1] > 0.5; // bottom right
      const d = field[(j + 1) * w + i] > 0.5; // bottom left
      if (!a && !b && !c && !d) continue;
      const L = () => crossing(vEdge, i, j, i, j + 1);
      const B = () => crossing(hEdge, i, j + 1, i + 1, j + 1);
      const R = () => crossing(vEdge, i + 1, j, i + 1, j + 1);
      const T = () => crossing(hEdge, i, j, i + 1, j);
      // saddles: two opposite corners inside
      if (a && c && !b && !d) {
        if (
          (field[j * w + i] +
            field[j * w + i + 1] +
            field[(j + 1) * w + i + 1] +
            field[(j + 1) * w + i]) /
            4 >
          0.5
        ) {
          fan([node(i, j), L(), B(), node(i + 1, j + 1), R(), T()]);
        } else {
          fan([node(i, j), L(), T()]);
          fan([node(i + 1, j + 1), R(), B()]);
        }
        continue;
      }
      if (b && d && !a && !c) {
        if (
          (field[j * w + i] +
            field[j * w + i + 1] +
            field[(j + 1) * w + i + 1] +
            field[(j + 1) * w + i]) /
            4 >
          0.5
        ) {
          fan([L(), node(i, j + 1), B(), R(), node(i + 1, j), T()]);
        } else {
          fan([L(), node(i, j + 1), B()]);
          fan([R(), node(i + 1, j), T()]);
        }
        continue;
      }
      // walk the cell a -> d -> c -> b: counter-clockwise once y points up
      const poly: number[] = [];
      if (a) poly.push(node(i, j));
      if (a !== d) poly.push(L());
      if (d) poly.push(node(i, j + 1));
      if (d !== c) poly.push(B());
      if (c) poly.push(node(i + 1, j + 1));
      if (c !== b) poly.push(R());
      if (b) poly.push(node(i + 1, j));
      if (b !== a) poly.push(T());
      fan(poly);
    }
  }
  return { positions, thickness, indices };
}

export type Placement = {
  /** Icon x that becomes world x = 0. */
  centerX: number;
  /** Icon y that becomes world y = 0 (the ground). */
  groundY: number;
  /** Metres per icon pixel. */
  scale: number;
  /** Depth exaggeration of z. */
  depth: number;
};

/**
 * World-space geometry of a surface. `mirror` adds the back face (z flipped), and
 * `weld` shares the outline between the two so that the solid is closed.
 */
export function toGeometry(
  surface: Surface,
  placement: Placement,
  options: { mirror: boolean; weld: boolean },
) {
  const { positions, thickness, indices } = surface;
  const count = positions.length / 3;
  const { centerX, groundY, scale, depth } = placement;
  const pos: number[] = [];
  const thick: number[] = [];
  for (let v = 0; v < count; v++) {
    pos.push(
      (positions[v * 3] - centerX) * scale,
      (groundY - positions[v * 3 + 1]) * scale,
      positions[v * 3 + 2] * scale * depth,
    );
    thick.push(thickness[v]);
  }
  const index = [...indices];
  if (options.mirror) {
    const back = new Int32Array(count);
    for (let v = 0; v < count; v++) {
      const onOutline = options.weld && thickness[v] === 0 && Math.abs(positions[v * 3 + 2]) < 1e-6;
      if (onOutline) {
        back[v] = v;
        continue;
      }
      back[v] = pos.length / 3;
      pos.push(pos[v * 3], pos[v * 3 + 1], -pos[v * 3 + 2]);
      thick.push(thickness[v]);
    }
    for (let t = 0; t < indices.length; t += 3)
      index.push(back[indices[t]], back[indices[t + 2]], back[indices[t + 1]]);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(pos, 3));
  geometry.setAttribute("thickness", new Float32BufferAttribute(thick, 1));
  geometry.setIndex(new Uint32BufferAttribute(index, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export type ReliefProfile = {
  /** Height in icon pixels for a distance (icon pixels) from the outline. */
  profile: (d: number) => number;
  /** Smoothing passes over the height field. */
  smooth: number;
};

export type Relief = Record<LogoLayer, BufferGeometry>;

const slab = (radius: number, height: number) => (d: number) => {
  const t = Math.min(d / radius, 1);
  return height * Math.sqrt(1 - (1 - t) * (1 - t));
};

const PROFILES: Record<LogoLayer, ReliefProfile> = {
  // a slab with a rounded edge; thin strokes become round rods
  backing: { profile: slab(3.2, 3.6), smooth: 1 },
  // pillows: the wider the flame, the more it swells
  orange: { profile: (d) => 2.3 * Math.sqrt(d) * (1 + 0.012 * d), smooth: 2 },
  red: { profile: (d) => 2.3 * Math.sqrt(d) * (1 + 0.012 * d), smooth: 2 },
  maroon: { profile: (d) => 2.1 * Math.sqrt(d), smooth: 2 },
  // round tubes for the lettering
  white: {
    profile: (d) => (d < 2.6 ? Math.sqrt(d * (5.2 - d)) : 2.6 + 0.35 * (d - 2.6)) * 1.05,
    smooth: 1,
  },
};

/** Builds every layer of the logo as a solid. `cell` is the mesh resolution in icon pixels. */
export function buildRelief(placement: Placement, cell = 1): Relief {
  const grid = gridFor(LOGO_SHAPES.backing, cell);
  const heights = (layer: LogoLayer) => {
    const field = rasterize(LOGO_SHAPES[layer], grid);
    const outline = outlineDistance(LOGO_SHAPES[layer]);
    const dist = refineDistance(distanceInside(field, grid), outline, grid);
    const { profile, smooth } = PROFILES[layer];
    const h = new Float32Array(dist.length);
    for (let i = 0; i < h.length; i++) h[i] = dist[i] > 0 ? profile(dist[i]) : 0;
    return { field, outline, height: smoothInside(h, field, grid, smooth) };
  };

  const backing = heights("backing");
  const backingTop = (x: number, y: number) => sample(backing.height, grid, x, y);
  const result = {} as Relief;
  result.backing = toGeometry(
    meshSurface(backing.field, backing.height, grid, () => 0, backing.outline),
    placement,
    {
      mirror: true,
      weld: true,
    },
  );
  for (const layer of ["orange", "red", "maroon", "white"] as const) {
    const { field, outline, height } = heights(layer);
    // a hair above the backing so the two never fight over the same depth
    const surface = meshSurface(field, height, grid, (x, y) => backingTop(x, y) + 0.08, outline);
    result[layer] = toGeometry(surface, placement, { mirror: layer !== "white", weld: false });
  }
  return result;
}

/** A coarse, closed copy of the whole silhouette, for casting shadows cheaply. */
export function buildSilhouette(placement: Placement, cell = 3): BufferGeometry {
  const grid = gridFor(LOGO_SHAPES.backing, cell);
  const field = rasterize(LOGO_SHAPES.backing, grid);
  const dist = distanceInside(field, grid);
  const height = new Float32Array(dist.length);
  for (let i = 0; i < height.length; i++) height[i] = dist[i] > 0 ? Math.min(6, 1 + dist[i]) : 0;
  return toGeometry(
    meshSurface(field, height, grid, () => 0),
    placement,
    { mirror: true, weld: true },
  );
}
