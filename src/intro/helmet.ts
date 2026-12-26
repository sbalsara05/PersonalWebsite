import * as THREE from 'three';
import { makeMaterial } from '../look';

/**
 * The helmet. The paint follows the old hot-rod idea on Daniel Ricciardo's 2023 lid, where the
 * front colour breaks into flames that lick back over the crown, with a light pinstripe round every tongue
 * and a rear that fades from dark to pale. Drawn from scratch in the site's silver and violet.
 */
const INK = '#0d0626', DEEP = '#2a1180', VIOLET = '#6b3df0', LILAC = '#b296ff', PALE = '#e4defa', SILVER = '#d9dae4';

const sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Distance from the helmet's middle to its shell in a direction (unit vector; +Z is forward). Metres. */
function shell(x: number, y: number, z: number) {
  const low = sm(0, -0.8, y), n = 2.25;
  const a = 0.117, b = y > 0 ? 0.127 : 0.138;
  const c = z > 0 ? 0.146 + 0.02 * low : 0.142 - 0.022 * low; // chin bar forward, nape tucked in
  let r = Math.pow(Math.pow(Math.abs(x) / a, n) + Math.pow(Math.abs(y) / b, n) + Math.pow(Math.abs(z) / c, n), -1 / n);
  const el = Math.asin(y), rear = sm(0.15, -0.55, z);
  // The lip across the back that stops the helmet lifting, with a hollow under it.
  r *= 1 + rear * (0.062 * Math.exp(-(((el - 0.56) / 0.1) ** 2)) - 0.022 * Math.exp(-(((el - 0.3) / 0.13) ** 2)));
  // Two raised intakes on the crown.
  const cx = Math.abs(x) - 0.2, cz = z - 0.25;
  r *= 1 + 0.035 * sm(0.6, 0.85, y) * Math.exp(-(cx * cx) / 0.006 - (cz * cz) / 0.05);
  return r;
}

/** Hot-rod flames in a 2:1 canvas: across = round the helmet (middle = crown), down = front to back. */
function paint() {
  const W = 2048, H = 1024, colour = document.createElement('canvas'), metal = document.createElement('canvas');
  colour.width = metal.width = W; colour.height = metal.height = H;
  const g = colour.getContext('2d')!, m = metal.getContext('2d')!;
  const back = g.createLinearGradient(0, H * 0.3, 0, H);
  back.addColorStop(0, INK); back.addColorStop(0.3, DEEP); back.addColorStop(0.58, VIOLET); back.addColorStop(0.82, LILAC); back.addColorStop(1, PALE);
  g.fillStyle = back; g.fillRect(0, 0, W, H);
  m.fillStyle = 'rgb(0,60,50)'; m.fillRect(0, 0, W, H); // G = roughness, B = metalness

  // Tongues for one half: [middle (0 crown .. 1 underneath), root, half width, tip, sway].
  type Tongue = [number, number, number, number, number];
  const front: Tongue[] = [[0.0, 0.49, 0.04, 0.74, 0], [0.135, 0.46, 0.041, 0.9, 0.05], [0.275, 0.48, 0.042, 0.72, 0.055], [0.415, 0.45, 0.043, 0.86, 0.06], [0.56, 0.47, 0.046, 0.7, 0.055], [0.71, 0.44, 0.05, 0.82, 0.06], [0.88, 0.42, 0.058, 0.62, 0.03]];
  const under: Tongue[] = [[0.065, 0.50, 0.034, 0.84, 0.02], [0.2, 0.50, 0.036, 0.99, 0.045], [0.34, 0.50, 0.036, 0.84, 0.05], [0.485, 0.50, 0.038, 0.96, 0.055], [0.635, 0.48, 0.042, 0.82, 0.05], [0.79, 0.46, 0.046, 0.92, 0.05]];
  /** A tongue swings one way, then curls back at its tip; it swells after the root and ends in a point. */
  const trace = (list: Tongue[], side: number) => {
    const X = (u: number) => W / 2 + side * u * (W / 2), Y = (v: number) => v * H, N = 28;
    const p = new Path2D();
    p.moveTo(X(-0.06), 0);
    let last: number | null = null;
    for (const [mid, root, hw, tip, sway] of list) {
      const spine = (t: number) => mid + sway * (0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, t * 1.45))) - sway * 1.15 * Math.pow(Math.max(0, t - 0.45) / 0.55, 1.7);
      const half = (t: number) => hw * Math.pow(1 - t, 0.85) * (1 + 0.28 * Math.sin(Math.PI * Math.min(1, t * 1.5)));
      const l = mid - hw, r = mid + hw;
      // The round gap between two tongues.
      if (last === null) p.lineTo(X(l), Y(root)); else p.bezierCurveTo(X(last), Y(root - 0.07), X(l), Y(root - 0.07), X(l), Y(root));
      for (let i = 1; i <= N; i++) { const t = i / N; p.lineTo(X(spine(t) - half(t)), Y(root + (tip - root) * t)); }
      for (let i = N - 1; i >= 0; i--) { const t = i / N; p.lineTo(X(spine(t) + half(t)), Y(root + (tip - root) * t)); }
      last = r;
    }
    p.lineTo(X(1.02), Y(list[list.length - 1][1])); p.lineTo(X(1.02), 0); p.closePath();
    return p;
  };
  const drop = (side: number, u: number, v: number, len: number, w: number, lean: number) => { // a loose lick thrown off a tip
    const x = W / 2 + side * u * (W / 2), y = v * H, L = len * H, k = w * W, s = side * lean * W, p = new Path2D();
    p.moveTo(x, y); p.bezierCurveTo(x - k, y + L * 0.15, x - k * 0.7 + s, y + L * 0.5, x + s, y + L); p.bezierCurveTo(x + k * 0.5 + s, y + L * 0.5, x + k, y + L * 0.2, x, y);
    return p;
  };
  g.lineJoin = 'round';
  const fire = g.createLinearGradient(0, H * 0.3, 0, H * 0.88);
  fire.addColorStop(0, SILVER); fire.addColorStop(0.5, '#c9c7da'); fire.addColorStop(1, '#a18cf0');
  // Both halves are outlined before either is filled, so lines only show round the outside of the whole flame.
  const layer = (paths: Path2D[], fill: string | CanvasGradient, line: string, width: number, shadow: number) => {
    if (shadow) { g.strokeStyle = INK; g.lineWidth = shadow; for (const p of paths) g.stroke(p); }
    g.strokeStyle = line; g.lineWidth = width; for (const p of paths) g.stroke(p);
    g.fillStyle = fill; for (const p of paths) g.fill(p);
  };
  const both = (f: (side: number) => Path2D) => [f(-1), f(1)];
  layer(both((s) => trace(under, s)), INK, LILAC, 12, 0); // a dark set behind, so the silver ones have depth
  const licks = [[0.29, 0.77, 0.12, 0.01, 0.012], [0.57, 0.75, 0.12, 0.01, 0.012], [0.0, 0.79, 0.12, 0.009, 0]] as const;
  const silver = [...both((s) => trace(front, s)), ...licks.flatMap(([u, v, len, w, lean]) => both((s) => drop(s, u, v, len, w, lean)))];
  layer(silver, fire, '#ffffff', 17, 40);
  m.fillStyle = 'rgb(0,40,225)'; for (const p of silver) m.fill(p);
  const tex = (c: HTMLCanvasElement, srgb: boolean) => { const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8; t.flipY = false; return t; };
  return { colour: tex(colour, true), metal: tex(metal, false) };
}

/** A sheet of shell from a grid of directions, lifted `out` times off the surface. */
function sheet(nu: number, nv: number, out: number, dir: (u: number, v: number) => [number, number, number]) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const [x, y, z] = dir(i / nu, j / nv), r = shell(x, y, z) * out;
    pos.push(x * r, Math.max(y * r, -0.112), z * r); uv.push(i / nu, j / nv);
    if (i < nu && j < nv) { const a = j * (nu + 1) + i, b = a + nu + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

export function makeHelmet(rim: { value: number }) {
  const helmet = new THREE.Group();
  const add = (g: THREE.BufferGeometry, m: THREE.Material) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; helmet.add(o); return o; };
  // The car's own material, so the same violet edge light runs round it, with paint instead of glass.
  const solid = (o: THREE.MeshPhysicalMaterialParameters) => {
    const mat = makeMaterial(rim);
    mat.setValues({ transmission: 0, thickness: 0, specularIntensity: 1, clearcoat: 1, clearcoatRoughness: 0.04, side: THREE.DoubleSide, ...o });
    return mat;
  };
  const { colour, metal } = paint();
  add(sheet(112, 64, 1, (u, v) => { // poles at the visor and the nape, so the flames run front to back
    const phi = (u - 0.5) * 2 * Math.PI, th = v * Math.PI;
    return [Math.sin(th) * Math.sin(phi), Math.sin(th) * Math.cos(phi), Math.cos(th)];
  }), solid({ color: '#ffffff', map: colour, roughnessMap: metal, metalnessMap: metal, roughness: 1, metalness: 1, envMapIntensity: 0.85 }));
  const around = (az0: number, az1: number, el0: number, el1: number) => (u: number, v: number): [number, number, number] => {
    const az = az0 + (az1 - az0) * u, el = el0 + (el1 - el0) * v;
    return [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
  };
  add(sheet(64, 16, 1.012, around(-1.42, 1.42, -0.2, 0.36)), solid({ color: '#3b1fb0', metalness: 1, roughness: 0.05, envMapIntensity: 1.3 })); // mirrored visor
  add(sheet(64, 4, 1.02, around(-1.46, 1.46, 0.35, 0.44)), solid({ color: '#0b0a10', metalness: 0.2, roughness: 0.3 })); // its top seal
  for (const s of [-1, 1]) {
    const d = [s * 0.99, 0.08, 0.1] as const, r = shell(...d), bolt = add(new THREE.CylinderGeometry(0.016, 0.018, 0.008, 24), solid({ color: '#eceef3', metalness: 1, roughness: 0.12 }));
    bolt.position.set(d[0] * r, d[1] * r, d[2] * r); bolt.rotation.z = Math.PI / 2;
  }
  return helmet;
}
