import { SPIN, TIME } from './config';

/** Where the car is at one moment. `h` is its heading: 0 points the nose along +Z, growing toward +X. */
export type CarPose = { x: number; z: number; h: number; steer: number };

const HZ = 240;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const smoothstep = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/**
 * The donut, worked out once up front. The car swings round a point just ahead of its nose, so the
 * fronts stay nearly still while the rears sweep a circle. The smoke and tyre marks are laid along the
 * same path, which is what lets any moment be drawn on its own.
 */
export function makePath() {
  // Heading: ease up to speed, hold it, then slow down for the onboard shot.
  const top = (SPIN.turns * 2 * Math.PI) / (TIME.cut - TIME.spinStart - SPIN.rampUp / 2);
  const n = Math.ceil(TIME.end * HZ) + 2;
  const heading = new Float32Array(n);
  let h = -0.62;
  for (let i = 0; i < n; i++) {
    const t = i / HZ;
    heading[i] = h;
    h += (top * smoothstep(TIME.spinStart, TIME.spinStart + SPIN.rampUp, t) * (t < TIME.cut ? 1 : SPIN.onboardSpeed)) / HZ;
  }
  const h0 = heading[0], h1 = heading[n - 1];

  const at = (t: number): CarPose => {
    const f = Math.min(n - 1.001, Math.max(0, t * HZ)), i = Math.floor(f);
    const a = heading[i] + (heading[i + 1] - heading[i]) * (f - i);
    // The pivot wanders with how far the car has turned, so it can't move while the car is parked.
    const turned = (a - h0) / (h1 - h0), w = SPIN.wander;
    const px = w * (Math.sin(turned * 7.3) * 0.6 + turned * 0.5), pz = w * (Math.sin(turned * 5.1) * 0.7 - turned * 0.6);
    const lx = SPIN.pivot.x + 0.16 * Math.sin(turned * 17), lz = SPIN.pivot.z + 0.24 * Math.sin(turned * 11.4);
    const c = Math.cos(a), s = Math.sin(a);
    return { x: px - (lx * c + lz * s), z: pz - (-lx * s + lz * c), h: a, steer: SPIN.steer * smoothstep(TIME.spinStart - 0.35, TIME.spinStart + 0.2, t) };
  };
  return { at };
}
export type Path = ReturnType<typeof makePath>;

/** A point in car space, on the ground plan, at a given pose. */
export function toWorld(p: CarPose, x: number, z: number): [number, number] {
  const c = Math.cos(p.h), s = Math.sin(p.h);
  return [p.x + x * c + z * s, p.z - x * s + z * c];
}
