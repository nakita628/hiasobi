import { BufferGeometry, Float32BufferAttribute } from "three";

/**
 * Gathers the vertices and triangles of a solid. Normals are given with the vertices,
 * worked out from the shape rather than the triangles, so roundings shade smoothly
 * however few rows they have; each triangle is turned to face the way its normals do.
 */
export class Builder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly indices: number[] = [];

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number) {
    const length = Math.hypot(nx, ny, nz) || 1;
    this.positions.push(x, y, z);
    this.normals.push(nx / length, ny / length, nz / length);
    return this.positions.length / 3 - 1;
  }

  triangle(a: number, b: number, c: number) {
    const { positions: p, normals: n } = this;
    const ux = p[b * 3] - p[a * 3];
    const uy = p[b * 3 + 1] - p[a * 3 + 1];
    const uz = p[b * 3 + 2] - p[a * 3 + 2];
    const vx = p[c * 3] - p[a * 3];
    const vy = p[c * 3 + 1] - p[a * 3 + 1];
    const vz = p[c * 3 + 2] - p[a * 3 + 2];
    const gx = uy * vz - uz * vy;
    const gy = uz * vx - ux * vz;
    const gz = ux * vy - uy * vx;
    // nothing to draw where a rounding has closed up to a point
    if (gx * gx + gy * gy + gz * gz < 1e-18) return;
    const facing =
      gx * (n[a * 3] + n[b * 3] + n[c * 3]) +
      gy * (n[a * 3 + 1] + n[b * 3 + 1] + n[c * 3 + 1]) +
      gz * (n[a * 3 + 2] + n[b * 3 + 2] + n[c * 3 + 2]);
    if (facing < 0) this.indices.push(a, c, b);
    else this.indices.push(a, b, c);
  }

  geometry() {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(this.normals, 3));
    geometry.setIndex(this.indices);
    geometry.computeBoundingSphere();
    return geometry;
  }
}
