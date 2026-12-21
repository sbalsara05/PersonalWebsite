import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { addDecals, setDecalWeights, type Spot } from './decals';
import { makeFloor } from './floor';

const MODEL_URL = '/models/car.glb';
const DEG = Math.PI / 180;

/** One camera "cover" per section. `focus` matches node names in car.glb. */
type Shot = {
  id: string;
  focus: RegExp | null; // null = whole car. These parts turn chrome; the rest fades.
  frame?: RegExp; // camera frames only these nodes (default: everything in focus)
  // World-space box [min, max] in metres. Surfaces inside it turn chrome even when they belong to a
  // mesh that spans the whole car, and the camera frames the box.
  region?: [[number, number, number], [number, number, number]];
  az: number; // degrees around the car, 0 = straight ahead of the nose (+Z)
  el: number; // degrees above the ground plane
  roll: number; // degrees, tilts the car across the frame
  fit: number; // >1 leaves more room around the focus part
  shift: [number, number]; // fraction of the viewport to move the subject (x right, y down)
  reach?: [number, number, number]; // metres: also light meshes that sit inside the focus box grown by this much
};

const SHOTS: Shot[] = [
  { id: 'hero', focus: null, az: 28, el: 58, roll: 38, fit: 0.76, shift: [0.08, -0.02] },
  { id: 'projects', focus: /^GEO_Front_Nose_Mesh$/, az: 34, el: 22, roll: 0, fit: 0.82, shift: [-0.2, 0.03] },
  // The wing's main planes and endplates are merged into the full-length chassis meshes, so this
  // cover lights a box around the wing instead of relying on the DRS node names alone.
  { id: 'experience', focus: /^(DRS_MAIN|DRS_3|Object003)$/, region: [[-0.64, 0.4, -2.62], [0.64, 1.2, -1.9]], az: 140, el: 17, roll: 0, fit: 0.92, shift: [0.24, 0.06] },
  { id: 'leadership', focus: /^(HUB_LF|SUP_(UPPER|LOWER|MIDDLE)_LF)$/, frame: /^HUB_LF$/, az: 96, el: 9, roll: 0, fit: 0.92, shift: [-0.2, -0.04] },
  { id: 'about', focus: /^(COCKPIT_HR|STEER_HR)$/, az: 170, el: 48, roll: 0, fit: 0.85, shift: [0.2, 0] },
];

// Running gear that stays chrome on the opening cover, while the bodywork is glass.
const HERO_CHROME = /^(WHEEL|RIM|SUSP|DISC|SUP|HUB)_|^DRS_|^STEER_HR$|^Mirror_/;
const RUBBER = /^TIRE_/;
// The model ships with sponsor decals and badges as geometry. They are not shown.
const HIDDEN = /logo|badge|label|plaque|Formula_FSR/i;

// Three looks, blended per part as the camera moves, after the 2006 programme covers:
// the part on show is mirror chrome, the bodywork around it is clear tinted glass you can see the
// chrome through, and the far end of the car fades to a faint ghost.
const C_CHROME = new THREE.Color('#eceef3');
const C_GLASS = new THREE.Color('#d0c4fa');
const C_GHOST = new THREE.Color('#f4f1fb');
const C_RUBBER = new THREE.Color('#0b0a10');
const C_RIM = new THREE.Color('#8a5cff');

type Look = { chrome: number; glass: number; ghost: number };

type Part = {
  mat: THREE.MeshPhysicalMaterial;
  rim: { value: number };
  regionHit: boolean[];
  rubber: boolean;
  heroChrome: boolean;
  inFocus: boolean[];
  near: number[]; // per shot: 1 = close to the part on show (glass), 0 = far away (ghost)
  nearSpot: number[]; // per hoverable logo: 1 = right by it, so it turns to glass while that logo is framed
  box: THREE.Box3;
  names: string[];
};

type Pose = { target: THREE.Vector3; az: number; el: number; dist: number; roll: number; sx: number; sy: number };

const REGION = { min: { value: new THREE.Vector3() }, max: { value: new THREE.Vector3() }, amt: { value: 0 } };

function makeMaterial(rim: { value: number }) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: C_GLASS.clone(), metalness: 0, roughness: 0.04,
    transmission: 1, thickness: 0.2, ior: 1.3,
    clearcoat: 1, clearcoatRoughness: 0.03,
  });
  // Inside the region box (rear-wing cover) a surface becomes opaque mirror chrome even when its mesh
  // runs the length of the car. Transmission is set inside three's own chunk, so patch it there.
  const transmissionChunk = THREE.ShaderChunk.transmission_fragment.replace(
    'material.transmission = transmission;',
    'material.transmission = transmission * (1.0 - regW);',
  );
  // Fresnel rim: a violet edge glow that follows the silhouette of every part.
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uRim: rim, uRimColor: { value: C_RIM }, uRegMin: REGION.min, uRegMax: REGION.max, uReg: REGION.amt });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vXrayWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvXrayWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uRim; uniform vec3 uRimColor;
        uniform vec3 uRegMin; uniform vec3 uRegMax; uniform float uReg;
        varying vec3 vXrayWorld;
        float xrayRegion() {
          vec3 e = vec3(0.05);
          vec3 a = smoothstep(uRegMin - e, uRegMin + e, vXrayWorld);
          vec3 b = 1.0 - smoothstep(uRegMax - e, uRegMax + e, vXrayWorld);
          return uReg * a.x * a.y * a.z * b.x * b.y * b.z;
        }`,
      )
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat regW = xrayRegion();\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.925, 0.933, 0.953), regW);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.03, regW);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 1.0, regW);')
      .replace('#include <transmission_fragment>', transmissionChunk)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float rimF = pow(1.0 - clamp(abs(dot(normalize(vViewPosition), normal)), 0.0, 1.0), 2.6);
        totalEmissiveRadiance += uRimColor * rimF * mix(uRim, 0.12, regW);`,
      );
  };
  mat.customProgramCacheKey = () => 'xray-chrome-glass';
  return mat;
}

/**
 * A hard-edged studio for the chrome to reflect: a bright sky that ramps up to a black horizon line,
 * a dim floor, and narrow white strip lights. Mirror chrome reads as chrome because of those sharp
 * light and dark bands; a soft, even studio makes it look like grey paint.
 */
function makeEnvironment(renderer: THREE.WebGLRenderer) {
  const env = new THREE.Scene();
  const dome = new THREE.SphereGeometry(30, 64, 160);
  const pos = dome.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const sky = new THREE.Color('#d9d6e6'), floor = new THREE.Color('#2a2a30'), c = new THREE.Color();
  for (let v = 0; v < pos.count; v++) {
    const y = pos.getY(v) / 30; // -1 floor .. 1 zenith
    if (y > 0.04) c.copy(sky).multiplyScalar(mix(2.6, 0.35, Math.pow((y - 0.04) / 0.96, 0.55))); // bright at the horizon, dimmer overhead
    else if (y > -0.02) c.setRGB(0.004, 0.003, 0.008); // the black horizon line
    else c.copy(floor).multiplyScalar(Math.min(1, (-y - 0.02) * 4)); // dark under the horizon, then the floor
    col.set([c.r, c.g, c.b], v * 3);
  }
  dome.setAttribute('color', new THREE.BufferAttribute(col, 3));
  env.add(new THREE.Mesh(dome, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));

  const strip = (color: string, gain: number, w: number, h: number, p: [number, number, number]) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(gain), side: THREE.DoubleSide }));
    m.position.set(...p); m.lookAt(0, 0, 0); env.add(m);
  };
  strip('#ffffff', 14, 1.1, 18, [-9, 10, 6]); // tall strips: the thin white lines along chrome edges
  strip('#ffffff', 12, 1.1, 18, [10, 9, -5]);
  strip('#ffffff', 16, 22, 1.4, [0, 18, 0]); // overhead bar
  strip('#ffffff', 9, 0.8, 14, [3, 6, 15]);
  strip('#ffffff', 9, 0.8, 14, [-4, 6, -15]);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(env, 0).texture;
  pmrem.dispose();
  return tex;
}

function makeBackdrop() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(256, 200, 0, 256, 256, 380);
  grad.addColorStop(0, '#1d1238'); grad.addColorStop(0.55, '#0d0920'); grad.addColorStop(1, '#040309');
  g.fillStyle = grad; g.fillRect(0, 0, 512, 512);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const smooth = (t: number) => { const x = Math.min(1, Math.max(0, (t - 0.12) / 0.76)); return x * x * (3 - 2 * x); };
function mix(a: number, b: number, t: number) { return a + (b - a) * t; }
const step = (lo: number, hi: number, x: number) => { const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo))); return t * t * (3 - 2 * t); };

export async function start(canvas: HTMLCanvasElement, opts: { capture: boolean }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: opts.capture });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));

  const scene = new THREE.Scene();
  scene.background = makeBackdrop();
  scene.environment = makeEnvironment(renderer);
  const key = new THREE.DirectionalLight('#eceaf2', 1.4); key.position.set(3, 8, 4); scene.add(key);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 80);

  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(MODEL_URL);
  const car = gltf.scene.getObjectByName('car') ?? gltf.scene;
  scene.add(gltf.scene);
  scene.updateMatrixWorld(true);

  // Geometry only: every mesh gets the x-ray material. Its ancestors decide which sections it belongs to.
  const parts: Part[] = [];
  car.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const names: string[] = [];
    for (let n: THREE.Object3D | null = mesh; n && n !== car.parent; n = n.parent) names.push(n.name);
    if (names.some((n) => HIDDEN.test(n))) { mesh.visible = false; return; }
    const rim = { value: 1 };
    const part: Part = {
      mat: makeMaterial(rim), rim, regionHit: [],
      rubber: names.some((n) => RUBBER.test(n)),
      heroChrome: names.some((n) => HERO_CHROME.test(n)),
      inFocus: SHOTS.map((s) => (s.focus ? names.some((n) => s.focus!.test(n)) : true)),
      near: [],
      nearSpot: [],
      box: new THREE.Box3().setFromObject(mesh),
      names,
    };
    if (part.rubber) {
      const m = part.mat;
      m.transmission = 0; m.color.copy(C_RUBBER); m.roughness = 0.5; m.clearcoat = 0.08; m.clearcoatRoughness = 0.4;
    }
    mesh.material = part.mat;
    parts.push(part);
  });

  // Frame each section on the bounding box of its nodes.
  const boxes = SHOTS.map((s, k) => {
    const box = new THREE.Box3();
    for (const part of parts) if (part.inFocus[k]) box.union(part.box);
    if (box.isEmpty()) {
      console.warn(`[scene] no nodes matched for "${s.id}", framing the whole car`);
      for (const part of parts) box.union(part.box);
    }
    if (s.reach) {
      // The named nodes can be a small piece of an assembly (the DRS flaps of the rear wing).
      // Pull in the meshes that sit wholly inside the grown box so the whole assembly reads.
      const grown = box.clone().expandByVector(new THREE.Vector3(...s.reach));
      for (const part of parts) if (grown.containsBox(part.box)) { part.inFocus[k] = true; box.union(part.box); }
    }
    if (s.region) {
      const region = new THREE.Box3(new THREE.Vector3(...s.region[0]), new THREE.Vector3(...s.region[1]));
      for (const part of parts) part.regionHit[k] = !part.rubber && !part.inFocus[k] && region.intersectsBox(part.box);
      return region.getBoundingSphere(new THREE.Sphere());
    }
    if (s.frame) {
      const tight = new THREE.Box3();
      for (const part of parts) if (part.names.some((n) => s.frame!.test(n))) tight.union(part.box);
      if (!tight.isEmpty()) return tight.getBoundingSphere(new THREE.Sphere());
      console.warn(`[scene] frame nodes not found for "${s.id}"`);
    }
    return box.getBoundingSphere(new THREE.Sphere());
  });

  // How close each part sits to the part on show. Close parts become glass, far ones fade to a ghost.
  // The opening cover shows the whole car, so every part counts as close.
  for (const part of parts) {
    part.near = boxes.map((sphere, k) => {
      if (!SHOTS[k].focus) return 1;
      const d = part.box.distanceToPoint(sphere.center);
      return 1 - step(sphere.radius * 0.5, sphere.radius * 1.6, d);
    });
  }

  /** What a part looks like in shot k. */
  const lookIn = (part: Part, k: number): Look => {
    const chrome = k === 0 ? (part.heroChrome ? 1 : 0) : part.inFocus[k] ? 1 : 0;
    // Meshes that cross the rear-wing box are chrome inside it (in the shader) and glass elsewhere.
    const near = part.regionHit[k] ? 1 : part.near[k];
    return { chrome, glass: (1 - chrome) * near, ghost: (1 - chrome) * (1 - near) };
  };

  const { decals, spots } = await addDecals(scene, car);
  // Glossy floor under the car; its reflection fills the dark band below each shot.
  const carBox = new THREE.Box3().setFromObject(car);
  const floor = makeFloor(carBox.getCenter(new THREE.Vector3()));
  scene.add(floor.floor);
  for (const part of parts) part.nearSpot = spots.map((sp) => 1 - step(0.2, 0.8, part.box.distanceToPoint(sp.center)));

  // Hover focus: hovering a logo eases the camera round to face it, and a card shows the role beside it.
  // `focusIdx` is the logo asked for; `shownIdx` the one the camera is framing (they differ while it
  // swings back out before moving to another logo); `focusAmt` eases 0..1.
  let focusIdx = -1, shownIdx = -1, focusAmt = 0;
  let half = 0;
  type Rect = { l: number; t: number; r: number; b: number };
  let originRect: Rect | null = null;
  let poses: Pose[] = [];
  const layout = () => {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const vHalf = (camera.fov * DEG) / 2;
    half = Math.min(vHalf, Math.atan(Math.tan(vHalf) * camera.aspect));
    poses = SHOTS.map((s, i) => ({
      target: boxes[i].center.clone(), az: s.az * DEG, el: s.el * DEG, roll: s.roll * DEG,
      // On windows wider than 16:10 the shot is framed by its height, which leaves empty space at the
      // sides; move in a little so the car fills more of the frame.
      dist: (boxes[i].radius * s.fit) / Math.sin(half) / (1 + 0.35 * Math.max(0, camera.aspect - 1.6)),
      sx: opts.capture ? 0 : s.shift[0], sy: opts.capture ? 0 : s.shift[1],
    }));
  };
  layout();

  const sections = SHOTS.map((s) => document.querySelector<HTMLElement>(`[data-shot="${s.id}"]`));
  /** Scroll position as a section index with a fraction, e.g. 1.4 = 40% of the way from projects to experience. */
  const progress = () => {
    const mid = scrollY + innerHeight / 2;
    const centers = sections.map((el) => (el ? el.offsetTop + el.offsetHeight / 2 : 0));
    if (mid <= centers[0]) return 0;
    for (let i = 0; i < centers.length - 1; i++) {
      if (mid < centers[i + 1]) return i + smooth((mid - centers[i]) / (centers[i + 1] - centers[i]));
    }
    return centers.length - 1;
  };

  const _c = new THREE.Color();
  const cur: Pose = { ...poses[0], target: poses[0].target.clone() };
  let curP = 0;
  const dir = new THREE.Vector3();

  let lastI = 0, lastT = 0;
  /** How much of cover `id` is on screen right now (0..1). */
  const weightOf = (id: string) => {
    const k = SHOTS.findIndex((s) => s.id === id);
    return k === lastI ? 1 - lastT : k === lastI + 1 ? lastT : 0;
  };
  const ease = (x: number) => x * x * (3 - 2 * x);

  const apply = (p: number) => {
    const i = Math.min(SHOTS.length - 2, Math.floor(p)), t = p - i;
    lastI = i; lastT = t;
    const a = poses[i], b = poses[i + 1];
    cur.target.lerpVectors(a.target, b.target, t);
    cur.az = mix(a.az, b.az, t); cur.el = mix(a.el, b.el, t); cur.dist = mix(a.dist, b.dist, t);
    cur.roll = mix(a.roll, b.roll, t); cur.sx = mix(a.sx, b.sx, t); cur.sy = mix(a.sy, b.sy, t);

    // Swing round to a hovered logo: face it square-on, about a third of the screen wide, kept clear of
    // the text column like every other shot.
    const fe = shownIdx >= 0 ? ease(focusAmt) : 0;
    if (fe > 0) {
      const sp = spots[shownIdx];
      const az = Math.atan2(sp.view.x, sp.view.z), el = Math.asin(sp.view.y);
      let d = az - cur.az;
      d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI; // the short way round
      cur.target.lerp(sp.center, fe);
      cur.az += d * fe; cur.el = mix(cur.el, el, fe);
      cur.dist = mix(cur.dist, (sp.width * 1.05) / Math.sin(half), fe);
      cur.roll = mix(cur.roll, sp.roll, fe); cur.sx = mix(cur.sx, opts.capture ? 0 : sp.sx, fe); cur.sy = mix(cur.sy, 0, fe);
    }

    dir.set(Math.sin(cur.az) * Math.cos(cur.el), Math.sin(cur.el), Math.cos(cur.az) * Math.cos(cur.el));
    camera.position.copy(cur.target).addScaledVector(dir, cur.dist);
    camera.up.set(0, 1, 0);
    camera.lookAt(cur.target);
    camera.rotateZ(cur.roll);
    const w = innerWidth, h = innerHeight;
    camera.setViewOffset(w, h, -cur.sx * w, -cur.sy * h, w, h);

    // At most one of the two shots being blended lights a region.
    let regW = 0, regK = -1;
    for (const [k, wgt] of [[i, 1 - t], [i + 1, t]] as const) if (SHOTS[k].region && wgt > regW) { regW = wgt; regK = k; }
    REGION.amt.value = regW;
    setDecalWeights(decals, (id) => {
      const k = SHOTS.findIndex((s) => s.id === id);
      return k === i ? 1 - t : k === i + 1 ? t : 0;
    });
    if (regK >= 0) { REGION.min.value.set(...SHOTS[regK].region![0]); REGION.max.value.set(...SHOTS[regK].region![1]); }

    // Blend each part between chrome, glass and ghost.
    for (const part of parts) {
      const A = lookIn(part, i), B = lookIn(part, i + 1);
      const ch = mix(A.chrome, B.chrome, t);
      let gl = mix(A.glass, B.glass, t), gh = mix(A.ghost, B.ghost, t);
      // Bodywork right around a framed logo turns to glass, so the logo doesn't float on a faint outline.
      if (fe > 0) { const x = gh * fe * part.nearSpot[shownIdx]; gh -= x; gl += x; }
      const m = part.mat;
      if (part.rubber) {
        // Dark tyres with a soft sheen, fading back with everything else when far from the shot.
        m.envMapIntensity = mix(0.45, 0.1, gh);
        m.clearcoat = 0.08 * (1 - gh);
        part.rim.value = mix(0.5, 0.15, gh) + 0.3 * ch;
        continue;
      }
      // Opaque chrome sits in the buffer that glass refracts, so it shows through the bodywork.
      const solid = ch > 0.98;
      if (solid !== (m.transmission === 0)) m.needsUpdate = true;
      m.transmission = solid ? 0 : 1;
      m.metalness = ch;
      m.roughness = ch * 0.03 + gl * 0.04 + gh * 0.1;
      m.color.setRGB(0, 0, 0)
        .add(_c.copy(C_CHROME).multiplyScalar(ch))
        .add(_c.copy(C_GLASS).multiplyScalar(gl))
        .add(_c.copy(C_GHOST).multiplyScalar(gh));
      m.thickness = gl * 0.2;
      // Glass reflects only a little face-on (fresnel brightens its edges), so it reads as see-through
      // and the chrome behind it stays the brightest thing in frame.
      m.envMapIntensity = ch * 1.4 + gl * 0.4 + gh * 0.04;
      m.specularIntensity = ch + gl * 0.22 + gh * 0.08;
      m.clearcoat = gl * 0.35;
      part.rim.value = ch * 0.1 + gl * 0.35 + gh * 0.16;
    }
  };

  let last = performance.now();
  let running = true;
  const frame = (now: number) => {
    if (!running) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    curP += (progress() - curP) * (1 - Math.exp(-dt * 7));
    if (focusIdx >= 0 && weightOf(spots[focusIdx].shot) < 0.6) setFocus(null); // scrolled away
    // Swing back out before moving to a different logo.
    const want = focusIdx >= 0 && focusIdx === shownIdx ? 1 : 0;
    focusAmt += (want - focusAmt) * (1 - Math.exp(-dt * 4.5));
    if (focusAmt < 0.02 && shownIdx !== focusIdx) { shownIdx = focusIdx; if (shownIdx < 0) focusAmt = 0; }
    apply(curP);
    renderer.render(scene, camera);
    placeCards();
    requestAnimationFrame(frame);
  };

  if (opts.capture) {
    // Used by scripts/frames.mjs to render the stills that phones and reduced-motion visitors get.
    (window as any).__shots = SHOTS.map((s) => s.id);
    (window as any).__frame = (i: number) => {
      layout(); apply(i); renderer.render(scene, camera);
      // Second pass so a material that just switched to chrome is in the transmission buffer.
      renderer.render(scene, camera);
      return canvas.toDataURL('image/webp', 0.9);
    };
    apply(0); renderer.render(scene, camera);
    return;
  }

  // ---- Hover focus: pointer, keyboard and the role cards -------------------------------------------
  const corner = new THREE.Vector3();
  /** A logo's on-screen box in CSS pixels (the artwork itself, not its whole projector). */
  const screenRect = (sp: Spot): Rect => {
    const r = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity };
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      corner.copy(sp.center).addScaledVector(sp.right, (a * sp.width) / 2).addScaledVector(sp.up, (b * sp.height) / 2).project(camera);
      const x = (corner.x * 0.5 + 0.5) * innerWidth, y = (-corner.y * 0.5 + 0.5) * innerHeight;
      r.l = Math.min(r.l, x); r.r = Math.max(r.r, x); r.t = Math.min(r.t, y); r.b = Math.max(r.b, y);
    }
    return r;
  };
  /** Whether a point on a logo's decal falls on the artwork (with a little slack), not its clear margin. */
  const onArtwork = (sp: Spot, p: THREE.Vector3) => {
    const slack = 0.008 + sp.height * 0.12;
    corner.copy(p).sub(sp.center);
    return Math.abs(corner.dot(sp.right)) < sp.width / 2 + slack && Math.abs(corner.dot(sp.up)) < sp.height / 2 + slack;
  };
  const inside = (r: Rect | null, x: number, y: number, pad: number) => !!r && x > r.l - pad && x < r.r + pad && y > r.t - pad && y < r.b + pad;

  function setFocus(id: string | null) {
    const idx = id ? spots.findIndex((sp) => sp.id === id) : -1;
    if (idx === focusIdx) return;
    if (idx >= 0 && weightOf(spots[idx].shot) < 0.85) return; // only while its cover is on screen
    focusIdx = idx;
    originRect = idx >= 0 ? screenRect(spots[idx]) : null;
    for (const el of document.querySelectorAll<HTMLElement>('[data-logo]')) el.classList.toggle('is-focused', el.dataset.logo === id);
  }

  const cards = new Map<string, HTMLElement>();
  for (const el of document.querySelectorAll<HTMLElement>('.logo-card')) cards.set(el.dataset.logo!, el);
  function placeCards() {
    for (const [id, card] of cards) {
      const on = shownIdx >= 0 && spots[shownIdx].id === id;
      const o = on ? ease(Math.min(1, Math.max(0, (focusAmt - 0.35) / 0.65))) : 0;
      card.style.opacity = String(o);
      card.style.pointerEvents = o > 0.5 ? 'auto' : 'none';
      card.style.visibility = o > 0.01 ? 'visible' : 'hidden';
      if (o <= 0.01) continue;
      // Under the logo, or above it if there's no room below; kept inside the window.
      const r = screenRect(spots[shownIdx]);
      const w = card.offsetWidth, h = card.offsetHeight;
      let top = r.b + 28;
      if (top + h > innerHeight - 56) top = r.t - h - 28;
      const left = Math.min(innerWidth - w - 24, Math.max(24, (r.l + r.r) / 2 - w / 2));
      card.style.transform = `translate(${Math.round(left)}px, ${Math.round(Math.max(24, top))}px)`;
    }
  }

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const root = document.documentElement;
  addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const target = e.target as Element;
    const tagged = target.closest?.('[data-logo]') as HTMLElement | null;
    if (tagged) { root.style.cursor = ''; setFocus(tagged.dataset.logo!); return; }
    // Over the text column, the wordmark or the title: let go.
    if (target.closest?.('.body, .title, .wordmark, .strip')) { root.style.cursor = ''; setFocus(null); return; }
    ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const live = spots.filter((sp) => weightOf(sp.shot) > 0.85);
    // Several logos can share one decal (the tyre), so check the hit point against each one's artwork.
    const hits = ray.intersectObjects([...new Set(live.flatMap((sp) => sp.meshes))], false);
    let sp: Spot | undefined;
    for (const h of hits) {
      sp = live.find((s) => s.meshes.includes(h.object as THREE.Mesh) && onArtwork(s, h.point));
      if (sp) break;
    }
    root.style.cursor = sp ? 'pointer' : '';
    if (sp) { setFocus(sp.id); return; }
    // Moving well away from the logo (where it started or where it is now) lets go. The camera moves the
    // logo out from under the pointer, so both places count.
    if (focusIdx >= 0 && focusAmt > 0.9) {
      const pad = Math.max(140, innerWidth * 0.08);
      if (!inside(originRect, e.clientX, e.clientY, pad) && !inside(screenRect(spots[focusIdx]), e.clientX, e.clientY, pad)) setFocus(null);
    }
  });
  root.addEventListener('pointerleave', () => { root.style.cursor = ''; setFocus(null); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') setFocus(null); });
  // Keyboard: tabbing to a role in the text frames its logo too.
  document.addEventListener('focusin', (e) => {
    const el = (e.target as Element).closest?.('[data-logo]') as HTMLElement | null;
    if (el) setFocus(el.dataset.logo!);
  });
  document.addEventListener('focusout', (e) => {
    if ((e.target as Element).closest?.('[data-logo]')) setFocus(null);
  });

  addEventListener('resize', () => { layout(); floor.resize(); });
  document.addEventListener('visibilitychange', () => {
    running = !document.hidden;
    if (running) { last = performance.now(); requestAnimationFrame(frame); }
  });
  curP = progress();
  requestAnimationFrame(frame);
}
