import * as THREE from 'three';

/** Signed distance to a shape: negative inside, in metres. */
export type Shape = (x: number, y: number, z: number) => number;
type P3 = readonly [number, number, number];

/** A limb from `a` to `b`, tapering from radius `ra` to `rb`. */
export function limb(a: P3, b: P3, ra: number, rb: number): Shape {
  const [ax, ay, az] = a, dx = b[0] - ax, dy = b[1] - ay, dz = b[2] - az, dd = dx * dx + dy * dy + dz * dz;
  return (x, y, z) => {
    const px = x - ax, py = y - ay, pz = z - az;
    const h = Math.min(1, Math.max(0, (px * dx + py * dy + pz * dz) / dd));
    return Math.hypot(px - dx * h, py - dy * h, pz - dz * h) - (ra + (rb - ra) * h);
  };
}

/** Joins shapes, rounding the crease between them over about `k` metres. */
export function blend(k: number, ...shapes: Shape[]): Shape {
  return (x, y, z) => {
    let d = shapes[0](x, y, z);
    for (let i = 1; i < shapes.length; i++) {
      const e = shapes[i](x, y, z), h = Math.max(k - Math.abs(d - e), 0) / k;
      d = Math.min(d, e) - h * h * k * 0.25;
    }
    return d;
  };
}

/**
 * Turns a shape into a mesh (surface nets): one vertex per cell the surface passes through, so it comes
 * out smooth and evenly spaced. Blocks well clear of the surface are skipped, which is most of them.
 */
export function sculpt(shape: Shape, min: P3, max: P3, cell: number) {
  const n = [0, 1, 2].map((i) => Math.ceil((max[i] - min[i]) / cell) + 1), [nx, ny, nz] = n;
  const field = new Float32Array(nx * ny * nz).fill(1);
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  const B = 6, reach = (B * cell * Math.sqrt(3)) / 2 + cell * 2;
  for (let k0 = 0; k0 < nz; k0 += B) for (let j0 = 0; j0 < ny; j0 += B) for (let i0 = 0; i0 < nx; i0 += B) {
    const mid = shape(min[0] + (i0 + B / 2) * cell, min[1] + (j0 + B / 2) * cell, min[2] + (k0 + B / 2) * cell);
    const skip = Math.abs(mid) > reach;
    for (let k = k0; k < Math.min(nz, k0 + B); k++) for (let j = j0; j < Math.min(ny, j0 + B); j++) for (let i = i0; i < Math.min(nx, i0 + B); i++)
      field[at(i, j, k)] = skip ? mid : shape(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell);
  }
  const pos: number[] = [], idx: number[] = [], vert = new Int32Array(nx * ny * nz).fill(-1);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let sx = 0, sy = 0, sz = 0, c = 0;
    for (let e = 0; e < 12; e++) { // the cell's edges: 4 along each axis
      const ax = e >> 2, u = e & 1, v = (e >> 1) & 1;
      const o = ax === 0 ? [0, u, v] : ax === 1 ? [u, 0, v] : [u, v, 0], q = [...o]; q[ax] = 1;
      const a = field[at(i + o[0], j + o[1], k + o[2])], b = field[at(i + q[0], j + q[1], k + q[2])];
      if (a < 0 === b < 0) continue;
      const t = a / (a - b);
      sx += o[0] + (q[0] - o[0]) * t; sy += o[1] + (q[1] - o[1]) * t; sz += o[2] + (q[2] - o[2]) * t; c++;
    }
    if (!c) continue;
    vert[at(i, j, k)] = pos.length / 3;
    pos.push(min[0] + (i + sx / c) * cell, min[1] + (j + sy / c) * cell, min[2] + (k + sz / c) * cell);
  }
  const step = [at(1, 0, 0), at(0, 1, 0), at(0, 0, 1)];
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) for (let ax = 0; ax < 3; ax++) {
    const o = at(i, j, k), a = field[o] < 0;
    if (a === field[o + step[ax]] < 0) continue;
    const u = step[(ax + 1) % 3], v = step[(ax + 2) % 3];
    const q = [vert[o], vert[o - u], vert[o - u - v], vert[o - v]];
    if (a) idx.push(q[0], q[1], q[2], q[0], q[2], q[3]); else idx.push(q[0], q[2], q[1], q[0], q[3], q[2]);
  }
  const nor = new Float32Array(pos.length), h = cell * 0.6;
  for (let i = 0; i < pos.length; i += 3) {
    const [x, y, z] = [pos[i], pos[i + 1], pos[i + 2]];
    const d = shape(x, y, z), gx = shape(x + h, y, z) - d, gy = shape(x, y + h, z) - d, gz = shape(x, y, z + h) - d;
    const l = Math.hypot(gx, gy, gz) || 1;
    nor[i] = gx / l; nor[i + 1] = gy / l; nor[i + 2] = gz / l;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/** The same mesh for the other side of the body (x flipped). */
export function mirrored(g: THREE.BufferGeometry) {
  const m = g.clone(), p = m.attributes.position, n = m.attributes.normal, ix = m.index!;
  for (let i = 0; i < p.count; i++) { p.setX(i, -p.getX(i)); n.setX(i, -n.getX(i)); }
  for (let i = 0; i < ix.count; i += 3) { const a = ix.getX(i); ix.setX(i, ix.getX(i + 1)); ix.setX(i + 1, a); }
  return m;
}
