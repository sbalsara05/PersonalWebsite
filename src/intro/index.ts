import * as THREE from 'three';
import { loadCar } from '../model';
import type { Hero } from '../scene';
import { makeEnvironment } from '../studio';
import { CAMERA, SCRUB, SMOKE, TIME } from './config';
import { bakeShadow, makeCar } from './car';
import { makeGround, makeTyreMarks, SHADOW_SIZE } from './ground';
import { makePath, smoothstep, toWorld } from './path';
import { makeComposite, makeHaze } from './post';
import { bakePuffs, makeSmoke, type SmokeShared } from './smoke';

const DEG = Math.PI / 180;
const NEAR = 0.08, FAR = 140;

export { SCRUB };

export type IntroOptions = {
  overlay: HTMLElement;
  hero: Promise<Hero | null>; // null on phones, where the hero is a still image
  track: () => number; // how far down the track the page is scrolled, 0..1
  alive: () => boolean; // false once the visitor skipped or loading took too long
  onPlay: () => void;
  onReveal: (shown: boolean) => void; // the haze is solid: the page underneath can wake up (or, rewinding, sleep)
  onScrub: (p: number, over: boolean) => void; // every frame; `over` once the hero is completely clear
};

export async function play(opts: IntroOptions) {
  const density = Number(new URLSearchParams(location.search).get('density')) || 1;
  const mobile = matchMedia('(max-width: 767px), (pointer: coarse)').matches;

  const [gltf, hero] = await Promise.all([loadCar(), opts.hero]);
  if (!opts.alive()) return;

  const canvas = opts.overlay.querySelector('canvas')!;
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = false;
  // What you see through the glass is a second render of the shot; half size is plenty behind tinted bodywork.
  renderer.transmissionResolutionScale = 0.5;

  // ---- The shot
  const path = makePath();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#050309');
  scene.environment = makeEnvironment(renderer);
  const sun = new THREE.DirectionalLight('#f1efff', 2.2); sun.position.set(2.2, 10, 1.2); scene.add(sun);
  const { car, steer, light } = makeCar(gltf.scene.getObjectByName('car') ?? gltf.scene);
  const shadow = bakeShadow(renderer, car, SHADOW_SIZE);
  scene.add(car);
  const ground = makeGround(shadow.texture), marks = makeTyreMarks(path);
  scene.add(ground.mesh, marks.mesh);
  const camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, NEAR, FAR);

  // ---- Smoke and finishing
  const shared: SmokeShared = { uTime: { value: 0 }, uLive: { value: 0 }, uDepth: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uClip: { value: new THREE.Vector2(NEAR, FAR) }, uKeep: { value: 1 } };
  const atlas = bakePuffs(renderer);
  const smoke = makeSmoke(atlas, path, mobile, density, shared);
  const haze = makeHaze(shared);
  const hazeScene = new THREE.Scene(); hazeScene.add(haze.mesh);
  const comp = makeComposite();
  const flat = new THREE.Camera();

  const shotRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: mobile ? 2 : 4, depthTexture: new THREE.DepthTexture(4, 4) });
  const smokeRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
  comp.u.uShot.value = shotRT.texture; comp.u.uDepth.value = shared.uDepth.value = shotRT.depthTexture; comp.u.uSmoke.value = smokeRT.texture;
  comp.u.uClip.value.set(NEAR, FAR);

  let quality = 1, size = { w: 0, h: 0, q: 0 };
  const layout = () => {
    const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
    if (w === size.w && h === size.h && quality === size.q) return;
    size = { w, h, q: quality };
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5) * (quality < 1 ? 0.72 : 1));
    renderer.setSize(w, h, false);
    const W = canvas.width, H = canvas.height, k = SMOKE.resolution * (quality < 1 ? 0.75 : 1);
    shotRT.setSize(W, H);
    smokeRT.setSize(Math.ceil(W * k), Math.ceil(H * k));
    shared.uRes.value.set(smokeRT.width, smokeRT.height);
    camera.aspect = w / h;
  };
  layout();

  // ---- Cameras
  const middle = new THREE.Vector3();
  { // The middle of the ring: average of where the rear tyres go.
    let n = 0;
    for (let t = TIME.spinStart; t < TIME.cut; t += 0.05, n++) { const p = path.at(t); const [x, z] = toWorld(p, 0, -1.88); middle.x += x; middle.z += z; }
    middle.divideScalar(n);
  }
  const wobble = (t: number, s: number) => Math.sin(t * 7.1 + s) * 0.5 + Math.sin(t * 12.7 + s * 2.3) * 0.3 + Math.sin(t * 23.9 + s * 4.1) * 0.2;
  const eye = new THREE.Vector3(), look = new THREE.Vector3();

  const overhead = (t: number, s: number) => {
    const portrait = camera.aspect < 1;
    camera.fov = CAMERA.fov;
    const half = Math.tan((CAMERA.fov * DEG) / 2) * Math.min(1, camera.aspect);
    // Starts tight on the parked car, and stays with it through the spin, easing back slightly as the smoke builds.
    const wide = smoothstep(TIME.spinStart, TIME.spinStart + 1.9, t), frame = portrait ? CAMERA.framePortrait : CAMERA.frame;
    const dist = (frame[0] + (frame[1] - frame[0]) * wide) / 2 / half;
    const el = CAMERA.elevation * DEG, az = CAMERA.azimuth * DEG;
    const p = path.at(t), follow = CAMERA.follow[0] + (CAMERA.follow[1] - CAMERA.follow[0]) * smoothstep(TIME.spinStart, TIME.spinStart + 1.9, t);
    look.copy(middle); look.x += (p.x - middle.x) * follow; look.z += (p.z - middle.z) * follow;
    eye.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(dist).add(look);
    camera.position.copy(eye); camera.up.set(0, 1, 0); camera.lookAt(look);
    const k = CAMERA.shake * (0.0016 + 0.0011 * smoothstep(TIME.spinStart, 1.4, t));
    camera.rotateX(wobble(s, 1) * k); camera.rotateY(wobble(s, 5) * k); camera.rotateZ(wobble(s * 0.6, 9) * k);
  };
  const onboard = (_t: number, s: number) => {
    const o = CAMERA.onboard, portrait = camera.aspect < 1, pos = portrait ? o.posPortrait : o.pos, at = portrait ? o.lookPortrait : o.look;
    camera.fov = portrait ? o.fovPortrait : o.fov;
    car.updateMatrixWorld(true);
    eye.set(pos[0], pos[1], pos[2]).applyMatrix4(car.matrixWorld);
    look.set(at[0], at[1], at[2]).applyMatrix4(car.matrixWorld);
    camera.position.copy(eye); camera.up.set(0, 1, 0); camera.lookAt(look);
    const k = CAMERA.shake * 0.0042;
    camera.rotateX(wobble(s * 2.3, 1) * k); camera.rotateY(wobble(s * 2.1, 5) * k); camera.rotateZ(-0.02 + wobble(s * 1.7, 9) * k);
  };

  // ---- One frame, entirely from `t`. `live` is a free-running clock: it only stirs the smoke and shakes the camera.
  const draw = (t: number, live: number) => {
    shared.uLive.value = live * SCRUB.idle;
    shared.uTime.value = t; comp.u.uTime.value = t;
    const shot = t < TIME.full;
    if (shot) {
      const p = path.at(t), on = t >= TIME.cut;
      car.position.set(p.x, 0, p.z); car.rotation.y = p.h; steer(p.steer, p.steer * 0.12 * (1 + wobble((t + live * 0.5) * 0.55, 3))); light(!on);
      if (!on) { // the back end squats and buzzes under power
        const buzz = smoothstep(TIME.smokeStart, TIME.spinStart, t);
        car.position.y = 0.004 * buzz * Math.sin(t * 95);
      }
      ground.uniforms.uCar.value.set(p.x, p.z, p.h);
      marks.uniforms.uTime.value = t;
      if (on) onboard(t, t + live * 0.5); else overhead(t, t + live * 0.6);
      camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
      car.updateMatrixWorld(true);
      smoke.carFrame.copy(car.matrixWorld); smoke.rush.visible = on;
      comp.u.uFog.value = on ? 0.07 + 0.6 * Math.pow(smoothstep(TIME.cut, TIME.full, t), 1.4) : 0;
      comp.u.uYaw.value = -p.h;
      const fy = camera.fov * DEG; comp.u.uFov.value.set(2 * Math.atan(Math.tan(fy / 2) * camera.aspect), fy);
      renderer.setRenderTarget(shotRT); renderer.clear(); renderer.render(scene, camera);
    }
    haze.update(t);
    comp.u.uShowShot.value = shot ? 1 : 0;
    comp.u.uEven.value = smoothstep(TIME.rush + 0.35, TIME.full - 0.05, t);
    renderer.setRenderTarget(smokeRT); renderer.setClearColor(0x000000, 0); renderer.clear();
    if (shot) renderer.render(smoke.scene, camera);
    if (haze.mesh.visible) renderer.render(hazeScene, flat);
    renderer.setRenderTarget(null); renderer.clear(); renderer.render(comp.scene, flat);
  };

  // ---- Playback
  let raf = 0, over = false;
  const dispose = () => {
    if (over) return;
    over = true; cancelAnimationFrame(raf); removeEventListener('resize', layout);
    for (const s of [scene, smoke.scene, hazeScene, comp.scene]) s.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
    scene.environment?.dispose();
    for (const rt of [shotRT, smokeRT, atlas, shadow]) rt.dispose();
    shotRT.depthTexture?.dispose();
    renderer.dispose(); renderer.forceContextLoss();
  };
  addEventListener('resize', layout);

  // Compile every shader and upload every buffer behind the cover, so nothing hitches at the cut.
  const settle = () => new Promise<number>((r) => requestAnimationFrame(r));
  for (const t of [0.1, TIME.cut + 0.1, TIME.rush + 0.5, TIME.clear + 0.5]) { draw(t, 0); await settle(); }
  hero?.pause();
  // How often this browser draws at all when nothing is going on. Battery savers cap it at 30 a second, which
  // mustn't be mistaken for a struggling machine.
  const gaps: number[] = [];
  for (let i = 0, was = 0; i < 6; i++) { const now = await settle(); if (i > 1) gaps.push(now - was); was = now; }
  const usual = gaps.sort((a, b) => a - b)[1];
  if (!opts.alive()) { hero?.resume(); dispose(); return; }

  let revealed = false;
  const reveal = (shown = true) => {
    if (revealed === shown) return;
    revealed = shown;
    if (shown) hero?.resume(); else hero?.pause();
    opts.onReveal(shown);
  };
  opts.onPlay();

  let last = performance.now(), seen = 0, slow = 0;
  // Struggling machines drop to a smaller picture and fewer puffs.
  const watch = (dt: number) => {
    if (++seen <= 5 || quality < 1) return;
    slow = slow * 0.85 + (dt * 1000 > Math.max(24, usual * 1.45) ? 0.15 : 0);
    if (slow > 0.6) { quality = 0.5; shared.uKeep.value = 0.55; layout(); }
  };

  // The scroll position is the clock, forwards and backwards.
  const beats = SCRUB.beats;
  const timeAt = (p: number) => {
    let i = 0;
    while (i < beats.length - 2 && p > beats[i + 1][0]) i++;
    const [p0, t0] = beats[i], [p1, t1] = beats[i + 1];
    return t0 + (t1 - t0) * Math.min(1, Math.max(0, (p - p0) / (p1 - p0)));
  };
  let p = opts.track(), live = 0, drew = false;
  const scrub = (now: number) => {
    if (over) return;
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)), to = opts.track(); last = now;
    p += (to - p) * (1 - Math.exp(-dt * SCRUB.follow));
    if (Math.abs(to - p) < 1e-4) p = to;
    const t = timeAt(p), done = p >= 1;
    reveal(t >= TIME.full);
    opts.onScrub(p, done);
    if (!done) { live += dt; draw(t, live); if (t < TIME.full && drew) watch(dt); }
    drew = !done;
    raf = requestAnimationFrame(scrub);
  };
  raf = requestAnimationFrame(scrub);
  return {
    skip() {
      // Stop first: another frame would see the page back at the top and put the hero to sleep again.
      cancelAnimationFrame(raf);
      reveal();
      setTimeout(dispose, 500); // the last picture stays up while the cover fades
    },
  };
}
