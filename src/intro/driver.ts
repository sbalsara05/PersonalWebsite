import * as THREE from 'three';
import { makeMaterial } from '../look';
import { makeHelmet } from './helmet';
import { blend, limb, mirrored, sculpt, type Shape } from './sculpt';

// Measured from the model, in car space (metres; +X is the driver's left, +Z forward).
const GRIP = new THREE.Vector3(0.1235, 0.571, 0.482); // middle of the wheel's left grip
const HEAD = new THREE.Vector3(0, 0.7, 0.035);
const SHOULDER = new THREE.Vector3(0.165, 0.578, -0.012);
const UPPER = 0.27, FORE = 0.262; // arm bones: shoulder to elbow, elbow to cuff
// Which way the elbows point: tucked down, and
// staying down at full lock, so from the T-cam the helmet hides the arm and only the glove shows.
const REST = new THREE.Vector3(0.5, -0.85, -0.1), LOCK = [new THREE.Vector3(1, -0.5, 0), new THREE.Vector3(-0.35, -0.9, 0)];
const CUFF = new THREE.Vector3(0.03, -0.006, -0.112); // where the sleeve meets the glove, from the grip

const BIG = 1.16; // race gloves are bulky

/**
 * A gloved left hand closed round an upright grip at the origin: palm against the outside, fingers round the
 * far side, thumb resting on the near face. x = out from the wheel, z = away from the driver.
 */
function makeGlove() {
  const rows = [0.035, 0.0115, -0.0118, -0.034], long = [0.94, 1.04, 1, 0.84], thick = [0.0106, 0.0109, 0.0106, 0.0097];
  const fingers: Shape[] = [], palm: Shape[] = [];
  rows.forEach((y, i) => {
    const k = long[i], r = thick[i];
    const p = [[0.0335, y, 0.004], [0.0165 * k, y - 0.001, 0.0345 * k], [-0.0135 * k, y - 0.002, 0.034 * k], [-0.0285 * k, y - 0.003, 0.0135 * k]] as const;
    fingers.push(blend(0.0035, limb(p[0], p[1], r * 1.1, r), limb(p[1], p[2], r * 1.03, r * 0.96), limb(p[2], p[3], r * 0.98, r * 0.88)));
    palm.push(limb([0.026, y * 0.55 - 0.004, -0.076], [0.0335, y, 0.002], 0.0155, 0.0128));
  });
  const thumb = blend(0.006, limb([0.02, 0.012, -0.056], [0.008, 0.037, -0.031], 0.0155, 0.0128), limb([0.008, 0.037, -0.031], [-0.013, 0.0465, -0.0262], 0.0122, 0.0113), limb([-0.013, 0.0465, -0.0262], [-0.0335, 0.045, -0.0235], 0.0112, 0.0096));
  const hand = blend(0.009, blend(0.0016, ...fingers), blend(0.014, ...palm), thumb);
  const cuff = limb([0.0275, -0.005, -0.082], [CUFF.x, CUFF.y, CUFF.z - 0.012], 0.0262, 0.0295);
  const glove = blend(0.003, hand, cuff);
  const g = sculpt(glove, [-0.05, -0.066, -0.16], [0.07, 0.07, 0.056], 0.0031);
  // Flat-mapped from the back of the hand: across = along the grip, up = toward the fingers.
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { uv[i * 2] = 0.5 - p.getY(i) / 0.13; uv[i * 2 + 1] = (p.getZ(i) + 0.14) / 0.195; }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/** Pale race gloves with ink contour lines, a violet knuckle bar and cuff. */
function paintGlove() {
  const W = 512, H = 768, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d')!, Y = (z: number) => H * (1 - (z + 0.14) / 0.195); // z along the hand, metres
  g.fillStyle = '#cfcce0'; g.fillRect(0, 0, W, H);
  g.strokeStyle = '#1a1038'; g.lineWidth = 3.4; g.lineCap = 'round';
  const cx = W * 0.08, cy = Y(-0.095); // centred off the edge of the hand, so the lines sweep across it
  for (let k = 0; k < 17; k++) { // rings that wobble more the further out they go, like a map's contours
    const r = 40 + k * 36;
    g.beginPath();
    for (let i = 0; i <= 90; i++) {
      const a = (i / 90) * Math.PI * 2, w = r * (1 + 0.045 * Math.sin(a * 5 + k * 0.45) + 0.06 * Math.sin(a * 2 + 1.3 + k * 0.25));
      const x = cx + Math.cos(a) * w * 0.86, y = cy + Math.sin(a) * w * 1.18;
      if (i) g.lineTo(x, y); else g.moveTo(x, y);
    }
    g.stroke();
  }
  const bar = (z0: number, z1: number, fill: string) => { g.fillStyle = fill; g.fillRect(0, Y(z1), W, Y(z0) - Y(z1)); };
  bar(-0.001, 0.012, '#4a22c4'); // knuckles
  bar(-0.1, -0.09, '#0c0818'); bar(-0.122, -0.107, '#4a22c4'); bar(-0.2, -0.122, '#0c0818'); // strap, cuff, suit
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export function makeDriver() {
  const rims = { paint: { value: 0.4 }, cloth: { value: 0.42 } };
  const cloth = (tinted: boolean) => { // same edge light as the tyres, on race-suit fabric
    const m = makeMaterial(rims.cloth, true);
    m.setValues({ color: tinted ? '#cfcfd6' : '#120d22', map: tinted ? paintGlove() : null, roughness: tinted ? 0.62 : 0.78, clearcoat: 0, envMapIntensity: tinted ? 0.6 : 0.5 });
    return m;
  };
  // Drawn after the bodywork: where the fingers run under the cowl, the glass would show a second, shifted copy.
  const afterGlass = (m: THREE.Material) => { m.transparent = true; return m; };
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; return o; };
  const suit = cloth(false), gloves = afterGlass(cloth(true)), chrome = makeMaterial(rims.paint);
  chrome.setValues({ transmission: 0, thickness: 0, metalness: 1, roughness: 0.12, color: '#d9dae4', envMapIntensity: 1.1 });

  const body = new THREE.Group(), onWheel = new THREE.Group();
  const glove = makeGlove(), right = mirrored(glove), hands: THREE.Object3D[] = [];
  for (const side of [1, -1]) {
    const h = mesh(side > 0 ? glove : right, gloves);
    h.position.set(GRIP.x * side, GRIP.y, GRIP.z);
    h.rotation.set(0.1, 0, -0.12 * side, 'XZY'); // Y last-applied first: rolls round the grip
    // the grips lean in toward the bottom
    h.scale.setScalar(BIG);
    onWheel.add(h); hands.push(h);
  }

  // Creases where the suit bunches.
  const creased = (s: Shape, a: number, f: number): Shape => (x, y, z) => s(x, y, z) + a * Math.sin(z * f + 3 * Math.sin(y * 31) + 2 * Math.sin(x * 37)) * (0.6 + 0.4 * Math.sin(z * f * 0.37));
  // Each arm is two bones, built along +Z and aimed every frame.
  const sleeve = sculpt(creased(blend(0.02, limb([0, 0, 0], [0, 0, FORE], 0.046, 0.0285), limb([0, 0.004, 0.06], [0, 0, 0.12], 0.046, 0.04)), 0.0013, 150), [-0.06, -0.06, -0.06], [0.06, 0.064, FORE + 0.05], 0.007);
  const upper = sculpt(creased(limb([0, 0, 0], [0, 0, UPPER], 0.058, 0.047), 0.0014, 120), [-0.07, -0.07, -0.07], [0.07, 0.07, UPPER + 0.06], 0.009);
  const arms = [1, -1].map((side) => {
    const a = { shoulder: SHOULDER.clone(), rest: REST.clone(), upper: mesh(upper, suit), fore: mesh(sleeve, suit) };
    a.shoulder.x *= side; a.rest.x *= side;
    a.upper.position.copy(a.shoulder);
    body.add(a.upper, a.fore);
    return a;
  });

  const across = (s: 1 | -1) => limb([SHOULDER.x * s, SHOULDER.y, SHOULDER.z], [0.05 * s, 0.6, -0.03], 0.06, 0.066);
  const torso = blend(0.05, across(1), across(-1), limb([0, 0.58, -0.02], [0, 0.36, 0.09], 0.105, 0.125), limb([0, 0.58, -0.02], [0, 0.655, 0.01], 0.075, 0.066));
  body.add(mesh(sculpt(creased(torso, 0.0016, 95), [-0.31, 0.2, -0.16], [0.31, 0.75, 0.25], 0.0125), suit));
  // The head restraint's yoke over the shoulders.
  const yoke = blend(0.02, limb([0, 0.652, -0.098], [0.075, 0.647, -0.07], 0.016, 0.017), limb([0.075, 0.647, -0.07], [0.083, 0.632, 0.07], 0.017, 0.012), limb([0, 0.652, -0.098], [-0.075, 0.647, -0.07], 0.016, 0.017), limb([-0.075, 0.647, -0.07], [-0.083, 0.632, 0.07], 0.017, 0.012));
  body.add(mesh(sculpt(yoke, [-0.11, 0.6, -0.13], [0.11, 0.69, 0.1], 0.005), chrome));

  const helmet = makeHelmet(rims.paint);
  helmet.position.copy(HEAD); helmet.rotation.x = 0.1; // looking a little down the nose
  body.add(helmet);
  body.position.set(0, 0.035, 0.03); // sat up at the height a real driver's helmet reaches

  const cuff = new THREE.Vector3(), line = new THREE.Vector3(), out = new THREE.Vector3(), elbow = new THREE.Vector3(), bend = new THREE.Vector3(), back = new THREE.Vector3();
  return {
    body, onWheel,
    /** Brighter edges for the overhead shot, like the rest of the car. */
    light(far: boolean) { rims.paint.value = far ? 0.7 : 0.4; rims.cloth.value = far ? 1.1 : 0.42; },
    /** Reaches both arms to wherever the wheel has taken the hands. `lock` is 0 straight ahead, 1 at full lock. */
    follow(lock: number) {
      body.updateWorldMatrix(true, false);
      hands.forEach((h, i) => {
        const side = i ? -1 : 1, { shoulder, rest, upper: up, fore } = arms[i];
        bend.lerpVectors(rest, LOCK[i], lock).normalize();
        h.rotation.y = 0;
        // Twice: once to find the elbow, then again after rolling the wrist round the grip toward it.
        for (let pass = 0; pass < 2; pass++) {
          h.updateWorldMatrix(true, false);
          body.worldToLocal(h.localToWorld(cuff.set(CUFF.x * side, CUFF.y, CUFF.z)));
          // Where the elbow has to be for two fixed lengths to span the gap, on the side it naturally bends.
          line.subVectors(cuff, shoulder);
          const d = Math.min(line.length(), (UPPER + FORE) * 0.995);
          line.normalize();
          const along = (UPPER * UPPER - FORE * FORE + d * d) / (2 * d);
          out.copy(bend).addScaledVector(line, -bend.dot(line)).normalize();
          elbow.copy(shoulder).addScaledVector(line, along).addScaledVector(out, Math.sqrt(Math.max(0, UPPER * UPPER - along * along)));
          if (pass === 0) {
            h.worldToLocal(body.localToWorld(back.copy(elbow)));
            const want = Math.atan2(-back.x, -back.z) - Math.atan2(-CUFF.x * side, -CUFF.z);
            h.rotation.y = THREE.MathUtils.clamp(want * 0.75, -0.6, 0.6);
          }
        }
        fore.position.copy(elbow);
        aim(up, shoulder, elbow); aim(fore, elbow, cuff);
        fore.scale.z = cuff.distanceTo(elbow) / FORE;
      });
    },
  };
}

const FORWARD = new THREE.Vector3(0, 0, 1), way = new THREE.Vector3();
/** Points an object's +Z from `a` to `b` (both in its parent's space). */
function aim(o: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) {
  o.quaternion.setFromUnitVectors(FORWARD, way.subVectors(b, a).normalize());
}
