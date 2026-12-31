import * as THREE from 'three';
import { addDecals, setDecalWeights, type Spot } from './decals';
import { makeFloor } from './floor';
import { hoverHint } from './hints';
import { applyLook, makeMaterial, REGION } from './look';
import { HERO_CHROME, HIDDEN, RUBBER, loadCar } from './model';
import { holdOf, skillsFrom } from './sections';
import { DIVE, makeSkills, WHEEL, wheelDistance } from './skills';
import { makeEnvironment } from './studio';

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
  { id: 'about', focus: /^(COCKPIT_HR|STEER_HR)$/, az: 170, el: 48, roll: 0, fit: 0.85, shift: [0.245, 0] },
  // Head-on, low to the floor. 360 rather than 0 so the camera swings round the car from the shot before.
  { id: 'contact', focus: null, az: 360, el: 4.5, roll: 0, fit: 0.56, shift: [-0.21, -0.01] },
];

type Look = { chrome: number; glass: number; ghost: number };

type Part = {
  mesh: THREE.Mesh;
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

function makeBackdrop() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(256, 200, 0, 256, 256, 380);
  grad.addColorStop(0, '#1d1238'); grad.addColorStop(0.55, '#0d0920'); grad.addColorStop(1, '#040309');
  g.fillStyle = grad; g.fillRect(0, 0, 512, 512);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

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

  const gltf = await loadCar();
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
    const rim = { value: 1 }, rubber = names.some((n) => RUBBER.test(n));
    const part: Part = {
      mesh,
      mat: makeMaterial(rim, rubber), rim, regionHit: [],
      rubber,
      heroChrome: names.some((n) => HERO_CHROME.test(n)),
      inFocus: SHOTS.map((s) => (s.focus ? names.some((n) => s.focus!.test(n)) : true)),
      near: [],
      nearSpot: [],
      box: new THREE.Box3().setFromObject(mesh),
      names,
    };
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
  // The first and last covers show the whole car, so every part counts as close.
  for (const part of parts) {
    part.near = boxes.map((sphere, k) => {
      if (!SHOTS[k].focus) return 1;
      const d = part.box.distanceToPoint(sphere.center);
      return 1 - step(sphere.radius * 0.5, sphere.radius * 1.6, d);
    });
  }

  /** What a part looks like in shot k. */
  const lookIn = (part: Part, k: number): Look => {
    const chrome = !SHOTS[k].focus ? (part.heroChrome ? 1 : 0) : part.inFocus[k] ? 1 : 0;
    // Meshes that cross the rear-wing box are chrome inside it (in the shader) and glass elsewhere.
    const near = part.regionHit[k] ? 1 : part.near[k];
    return { chrome, glass: (1 - chrome) * near, ghost: (1 - chrome) * (1 - near) };
  };

  // The phone still of Experience is cropped to the rear wing, which would cut the engine cover's logo in half.
  const { decals, spots } = await addDecals(scene, car, opts.capture, opts.capture && innerWidth < innerHeight ? ['within3'] : []);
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
  /**
   * The scroll positions the car swings from each section to the next between: it leaves as the last entry lets go,
   * and is in place by the time the next heading reaches the middle. Measured again whenever the page changes height.
   */
  let swings: [number, number][] = [];
  const measureSwings = () => {
    swings = sections.slice(1).map((next, i) => {
      const prev = sections[i], last = prev?.querySelector<HTMLElement>('.hold:last-child > *') ?? null, held = holdOf(last);
      const box = (prev?.closest('.track') ?? prev)?.getBoundingClientRect(), head = next?.querySelector('.head')?.getBoundingClientRect();
      if (!box || !head) return [0, 1];
      const from = held ? held.end : box.bottom + scrollY - innerHeight * 0.85;
      return [from, Math.max(from + 1, head.top + scrollY - innerHeight * 0.52)];
    });
  };
  /** Scroll position as a section index with a fraction, e.g. 1.4 = 40% of the way from projects to experience. */
  const progress = () => swings.reduce((p, [from, to]) => p + step(from, to, scrollY), 0);

  // The front-left wheel and the logos on it turn as one about the axle. `turnWheel` also moves the hover targets.
  const onTyre = spots.filter((sp) => sp.shot === 'leadership');
  const atRest = onTyre.map((sp) => ({ center: sp.center.clone(), view: sp.view.clone(), right: sp.right.clone(), up: sp.up.clone() }));
  const wheel = car.getObjectByName('WHEEL_LF'), hub = new THREE.Vector3(), AXLE = new THREE.Vector3(1, 0, 0);
  const artwork = new THREE.Group();
  if (wheel) {
    wheel.getWorldPosition(hub);
    AXLE.applyQuaternion(wheel.getWorldQuaternion(new THREE.Quaternion())); // it leans in a few degrees (camber)
    artwork.position.copy(hub);
    for (const m of new Set(onTyre.flatMap((sp) => sp.meshes))) { artwork.add(m); m.position.copy(hub).negate(); }
    scene.add(artwork);
  }
  const restTurn = wheel?.rotation.x ?? 0;
  let turned = 0;
  const turnWheel = (angle: number) => {
    if (!wheel || angle === turned) return;
    turned = angle;
    wheel.rotation.x = restTurn + angle; artwork.quaternion.setFromAxisAngle(AXLE, angle);
    onTyre.forEach((sp, i) => {
      const r = atRest[i];
      sp.center.copy(r.center).sub(hub).applyAxisAngle(AXLE, angle).add(hub);
      sp.right.copy(r.right).applyAxisAngle(AXLE, angle); sp.up.copy(r.up).applyAxisAngle(AXLE, angle);
      sp.roll = Math.max(-0.7, Math.min(0.7, -Math.atan2(-sp.right.y, -sp.right.z)));
    });
  };

  /**
   * Sections that take their entries one at a time, turning the car to each one's logo as it scrolls in.
   * `room` is how far back to stand (1 = as tight as hovering the logo; the tyre's are set so it stays one size); `turn` is where the wheel is, in
   * degrees, rolling forwards; `sy` shifts the logo down the window. A stop with no logo uses the section's own shot. The car
   * stays put while an entry holds still, and moves between one entry letting go and the next arriving.
   */
  type Stop = { logo?: string; room?: number; turn?: number; sy?: number };
  const tours = [
    { shot: 'projects', entries: ['earshot', 'formula-function', 'dicom'], stops: [{ logo: 'earshot', room: 1.75 }, { logo: 'formula-function', room: 1.7 }, { logo: 'dicom', room: 2 }] as Stop[] },
    { shot: 'experience', entries: ['funnel', 'wolters-kluwer', 'within3'], stops: [{ logo: 'funnel', room: 1.9 }, {}, { logo: 'within3', room: 1.45 }] as Stop[] },
    { shot: 'leadership', entries: ['burrow', 'forge', 'acm', 'rev'], stops: [{ logo: 'burrow', room: 1.12, turn: 0, sy: -0.15 }, { logo: 'forge', room: 1.65, turn: 90, sy: -0.15 }, { logo: 'acm', room: 2.85, turn: 180, sy: -0.15 }, { logo: 'rev', room: 1.42, turn: 270, sy: -0.15 }] as Stop[] },
  ].map((tour) => ({
    ...tour, at: 0,
    /** The scroll positions each move runs between. Measured again whenever the page changes height. */
    moves: [] as [number, number][],
    measure() {
      const all = [...document.querySelectorAll<HTMLElement>(`#${tour.shot} article`)];
      this.moves = tour.entries.slice(1).flatMap((id) => {
        const n = all.findIndex((el) => el.dataset.logo === id), from = holdOf(all[n - 1] ?? null), to = holdOf(all[n] ?? null);
        return from && to ? [[from.end, to.start - innerHeight * 0.06] as [number, number]] : [];
      });
    },
    /** How far through the stops the scroll is: 0 = the first, 1.5 = halfway from the second to the third. */
    now() { return this.moves.reduce((n, [from, to]) => n + step(from, to, scrollY), 0); },
  }));
  // The end of About drops into the cockpit. `skillsAt` counts screens of scrolling since the Skills row opened.
  const skills = opts.capture ? null : makeSkills(scene, car.getObjectByName('STEER_HR'), document.querySelector('.sheet .stack'));
  const onWheel = parts.map((part) => part.names.includes('STEER_HR')), ABOUT = SHOTS.findIndex((s) => s.id === 'about');
  let skillsStart = Infinity, skillsAt = -9;
  const skillsNow = () => Math.max(-9, Math.min(9, (scrollY - skillsStart) / innerHeight));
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

  /** Where the camera stands at one stop of a tour, with the wheel already turned for it. */
  const stopPose = (stop: Stop): Pose => {
    const now = { ...cur, target: cur.target.clone() }, sp = spots.find((x) => x.id === stop.logo);
    if (!sp) return now;
    const i = onTyre.indexOf(sp), az = Math.atan2(sp.view.x, sp.view.z);
    const target = i < 0 ? sp.center.clone() : atRest[i].center.clone().sub(hub).applyAxisAngle(AXLE, (stop.turn ?? 0) * DEG).add(hub);
    return {
      target, az: cur.az + Math.atan2(Math.sin(az - cur.az), Math.cos(az - cur.az)), el: Math.asin(sp.view.y), // the short way round
      dist: (sp.width * 1.05 * (stop.room ?? 1)) / Math.sin(half), roll: i < 0 ? sp.roll : 0, sx: sp.sx, sy: stop.sy ?? 0,
    };
  };
  /** Moves the camera `amt` of the way (0..1) from where it is to square-on with a logo. */
  const faceLogo = (sp: Spot, amt: number) => {
    const az = Math.atan2(sp.view.x, sp.view.z), el = Math.asin(sp.view.y);
    let d = az - cur.az;
    d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI; // the short way round
    cur.target.lerp(sp.center, amt);
    cur.az += d * amt; cur.el = mix(cur.el, el, amt);
    cur.dist = mix(cur.dist, (sp.width * 1.05) / Math.sin(half), amt);
    cur.roll = mix(cur.roll, sp.roll, amt); cur.sx = mix(cur.sx, opts.capture ? 0 : sp.sx, amt); cur.sy = mix(cur.sy, 0, amt);
  };

  const apply = (p: number) => {
    const i = Math.min(SHOTS.length - 2, Math.floor(p)), t = p - i;
    lastI = i; lastT = t;
    const a = poses[i], b = poses[i + 1];
    cur.target.lerpVectors(a.target, b.target, t);
    cur.az = mix(a.az, b.az, t); cur.el = mix(a.el, b.el, t); cur.dist = mix(a.dist, b.dist, t);
    cur.roll = mix(a.roll, b.roll, t); cur.sx = mix(a.sx, b.sx, t); cur.sy = mix(a.sy, b.sy, t);

    const lit: [number, number][] = []; // logos being toured, and how strongly
    for (const tour of opts.capture ? [] : tours) {
      const k = Math.min(tour.stops.length - 2, Math.floor(tour.at)), f = tour.at - k, w = weightOf(tour.shot);
      const [A, B] = [tour.stops[k], tour.stops[k + 1]];
      if (A.turn !== undefined && B.turn !== undefined) turnWheel(mix(A.turn, B.turn, f) * DEG);
      if (w <= 0) continue;
      const a = stopPose(A), b = stopPose(B);
      a.target.lerp(b.target, f);
      for (const key of ['az', 'el', 'dist', 'roll', 'sx', 'sy'] as const) cur[key] = mix(cur[key], mix(a[key], b[key], f), w);
      cur.target.lerp(a.target, w);
      for (const [stop, amt] of [[A, 1 - f], [B, f]] as const) { const n = spots.findIndex((sp) => sp.id === stop.logo); if (n >= 0) lit.push([n, amt * w]); }
    }

    // The dive to the steering wheel. Everything but the wheel clears away on the way in.
    const inAbout = weightOf('about'), dive = skills ? step(DIVE.from, DIVE.to, skillsAt) : 0, dw = dive * inAbout;
    const clear = step(0.08, 0.46, dive) * step(0.3, 0.72, inAbout);
    if (dw > 0) {
      const from = poses[ABOUT].dist, close = wheelDistance(camera.fov * DEG, camera.aspect);
      cur.target.lerp(WHEEL.target, dw);
      cur.az = mix(cur.az, WHEEL.az, dw); cur.el = mix(cur.el, WHEEL.el, step(0.3, 1, dive) * inAbout);
      cur.dist = mix(cur.dist, from * Math.pow(close / from, dive), inAbout);
      cur.roll = mix(cur.roll, 0, dw); cur.sx = mix(cur.sx, 0, dw); cur.sy = mix(cur.sy, -0.035, dw);
    }

    // Step back through the middle of a long swing, so the car turns in view instead of rushing past up close.
    cur.dist *= 1 + 0.42 * Math.min(1, Math.abs(b.az - a.az) / Math.PI) * Math.sin(Math.PI * t) ** 2;

    // Swing round to a hovered logo: face it square-on, about a third of the screen wide, kept clear of
    // the text column like every other shot.
    const fe = shownIdx >= 0 ? ease(focusAmt) : 0;
    if (fe > 0) {
      faceLogo(spots[shownIdx], fe);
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
      return step(0.4, 0.95, k === i ? 1 - t : k === i + 1 ? t : 0); // gone before the next heading is up
    }, (id) => step(0.45, 0.95, lit.reduce((sum, [n, amt]) => sum + (spots[n].id === id ? amt : 0), 0)));
    if (regK >= 0) { REGION.min.value.set(...SHOTS[regK].region![0]); REGION.max.value.set(...SHOTS[regK].region![1]); }

    // Blend each part between chrome, glass and ghost.
    parts.forEach((part, n) => {
      const A = lookIn(part, i), B = lookIn(part, i + 1);
      let ch = mix(A.chrome, B.chrome, t);
      let gl = mix(A.glass, B.glass, t), gh = mix(A.ghost, B.ghost, t);
      // Bodywork right around a framed logo turns to glass, so the logo doesn't float on a faint outline.
      for (const [n, amt] of lit) { const x = gh * amt * part.nearSpot[n]; gh -= x; gl += x; }
      if (fe > 0) { const x = gh * fe * part.nearSpot[shownIdx]; gh -= x; gl += x; }
      const gone = onWheel[n] ? 0 : clear;
      part.mesh.visible = gone < 0.995;
      if (gone > 0) { gh += (ch + gl) * gone; ch *= 1 - gone; gl *= 1 - gone; }
      applyLook(part, ch, gl, gh, gone);
    });
  };

  let last = performance.now();
  let running = true, paused = false, queued = false;
  let lastY = scrollY, scrolled = -Infinity, byPointer = false;
  const frame = (now: number) => {
    queued = false;
    if (!running || paused) return;
    // A frame's timestamp can be older than `last` after a stall; a negative step would throw the camera off.
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now;
    curP += (progress() - curP) * (1 - Math.exp(-dt * 7));
    for (const tour of tours) tour.at += (tour.now() - tour.at) * (1 - Math.exp(-dt * 7));
    if (scrollY !== lastY) { // scrolling lets go of a hovered logo, so one rolling past under the cursor can't grab the camera
      lastY = scrollY; scrolled = now;
      if (byPointer) setFocus(null);
    }
    skillsAt += (skillsNow() - skillsAt) * (1 - Math.exp(-dt * 7));
    if (focusIdx >= 0 && weightOf(spots[focusIdx].shot) < 0.6) setFocus(null); // scrolled away
    // Swing back out before moving to a different logo.
    const want = focusIdx >= 0 && focusIdx === shownIdx ? 1 : 0;
    focusAmt += (want - focusAmt) * (1 - Math.exp(-dt * 4.5));
    if (focusAmt < 0.02 && shownIdx !== focusIdx) { shownIdx = focusIdx; if (shownIdx < 0) focusAmt = 0; }
    apply(curP);
    renderer.render(scene, camera);
    placeCards(); placeHint(now); placeLead(dt); skills?.update(camera, skillsAt, weightOf('about'), dt);
    wake();
  };
  const wake = () => { if (!queued) { queued = true; requestAnimationFrame(frame); } };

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
    return null;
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

  // About: a line from the open row of the spec sheet to a part of the car, drawn like a cutaway's callout.
  const sheet = document.querySelector<HTMLElement>('.sheet');
  // The headrest by the ear, front suspension, the tub, the seat, the wheel's buttons. Car space, metres.
  const PARTS = [[0.12, 0.72, -0.05], [0.47, 0.42, 1.36], [0.02, 0.62, 0.86], [0.02, 0.42, 0.24], [0.05, 0.585, 0.46]].map((p) => new THREE.Vector3(...p));
  const lead = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  lead.classList.add('lead'); lead.setAttribute('aria-hidden', 'true');
  lead.innerHTML = '<path pathLength="1" class="lead__edge"/><path pathLength="1"/><circle r="11"/><rect x="-4" y="-4" width="8" height="8"/>';
  document.body.append(lead);
  const [leadEdge, leadLine, leadRing, leadDot] = lead.children as unknown as SVGElement[];
  let leadRow: Element | null = null, drawn = 0;
  function placeLead(dt: number) {
    const row = sheet?.querySelector('.is-open') ?? null, r = row?.getBoundingClientRect();
    if (row !== leadRow) { leadRow = row; drawn = 0; }
    const settled = weightOf('about') > 0.97 && skillsAt < DIVE.from + 0.1 && !!r && r.top > 60 && r.bottom < innerHeight + 40;
    drawn = settled ? Math.min(1, drawn + dt / 0.7) : Math.max(0, drawn - dt / 0.2);
    lead.style.opacity = String(Math.min(1, drawn * 4));
    if (!row || !r || drawn <= 0) return;
    corner.copy(PARTS[[...row.parentElement!.children].indexOf(row)]).project(camera);
    const x = (corner.x * 0.5 + 0.5) * innerWidth, y = (-corner.y * 0.5 + 0.5) * innerHeight;
    const y0 = r.top + 0.5, x0 = r.right, bend = x - Math.min(Math.abs(y - y0), Math.max(0, x - x0 - 24)); // along the row's rule, then down or up at 45 degrees
    const e = ease(drawn), on = ease(Math.max(0, (drawn - 0.75) / 0.25));
    for (const line of [leadEdge, leadLine]) { line.setAttribute('d', `M${r.left} ${y0}H${bend}L${x} ${y}`); line.style.strokeDashoffset = String(1 - e); }
    leadRing.setAttribute('transform', `translate(${x} ${y}) scale(${2 - on})`); leadRing.style.opacity = String(on);
    leadDot.setAttribute('transform', `translate(${x} ${y}) rotate(45)`); leadDot.style.opacity = String(on);
  }

  // The first logo of each section says it can be hovered, until one has been.
  const logoHint = hoverHint('logo', 'Hover the logo');
  function placeHint(now: number) {
    if (logoHint.learned) return;
    if (byPointer && shownIdx >= 0 && focusAmt > 0.7) { logoHint.learn(); return; }
    const tour = tours.find((t) => weightOf(t.shot) > 0.985), sp = tour && tour.at < 0.02 ? spots.find((x) => x.id === tour.stops[0].logo) : undefined;
    const r = sp && focusIdx < 0 && shownIdx < 0 && now - scrolled > 900 ? screenRect(sp) : null;
    logoHint.show(r && { x: (r.l + r.r) / 2, y: Math.min(r.b + 16, innerHeight - 90) });
  }

  /** The logo of the entry being read, the only one that can be hovered. None while the car is between two. */
  const reading = () => {
    const tour = tours.find((t) => weightOf(t.shot) > 0.85), k = tour ? Math.round(tour.at) : 0;
    return tour && Math.abs(tour.at - k) < 0.15 ? tour.entries[k] : null;
  };

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let at = { x: -99, y: -99 }; // where the cursor last was
  const root = document.documentElement;
  addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    // Browsers report a move when the page scrolls under a resting cursor. Only a real one counts.
    const far = Math.hypot(e.clientX - at.x, e.clientY - at.y);
    if (performance.now() - scrolled < 300) { at = { x: e.clientX, y: e.clientY }; return; }
    if (focusIdx < 0 && far < 4) return;
    at = { x: e.clientX, y: e.clientY };
    byPointer = true;
    const target = e.target as Element;
    if (target.closest?.('.logo-card')) { root.style.cursor = ''; return; }
    // Over the text column, the wordmark or the title: let go.
    if (target.closest?.('.body, .title, .bar, .wordmark, .strip')) { root.style.cursor = ''; setFocus(null); return; }
    ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const live = spots.filter((sp) => sp.id === reading());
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
    if (el) { byPointer = false; setFocus(el.dataset.logo!); }
  });
  document.addEventListener('focusout', (e) => {
    if ((e.target as Element).closest?.('[data-logo]')) setFocus(null);
  });

  addEventListener('resize', () => { layout(); floor.resize(); });
  document.addEventListener('visibilitychange', () => {
    running = !document.hidden;
    if (running) { last = performance.now(); wake(); }
  });
  const measure = () => { measureSwings(); skillsStart = skillsFrom(); for (const tour of tours) tour.measure(); };
  measure();
  new ResizeObserver(measure).observe(document.body); // late fonts, the intro's scroll length coming off, a resize
  const settle = () => { curP = progress(); skillsAt = skillsNow(); for (const tour of tours) tour.at = tour.now(); };
  settle();
  addEventListener('jumped', settle); // a menu link cut straight to a far section
  wake();
  // The intro pauses this scene while it covers the page, so the two never compete for the GPU.
  return {
    pause() { paused = true; },
    resume() { if (paused) { paused = false; last = performance.now(); wake(); } },
  };
}

export type Hero = NonNullable<Awaited<ReturnType<typeof start>>>;
