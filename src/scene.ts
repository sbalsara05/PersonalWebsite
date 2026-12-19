import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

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
  { id: 'hero', focus: null, az: 28, el: 58, roll: 38, fit: 0.92, shift: [0.05, -0.02] },
  { id: 'projects', focus: /^GEO_Front_Nose_Mesh$/, az: 34, el: 22, roll: 0, fit: 1.05, shift: [-0.2, 0.03] },
  // The wing's main planes and endplates are merged into the full-length chassis meshes, so this
  // cover lights a box around the wing instead of relying on the DRS node names alone.
  { id: 'experience', focus: /^(DRS_MAIN|DRS_3|Object003)$/, region: [[-0.64, 0.67, -2.62], [0.64, 1.2, -1.9]], az: 156, el: 22, roll: 0, fit: 0.9, shift: [0.2, 0.03] },
  { id: 'leadership', focus: /^(WHEEL|RIM|TIRE|SUSP|DISC|SUP|HUB)_/, frame: /^HUB_LF$/, az: 62, el: 9, roll: 0, fit: 1.55, shift: [-0.2, 0.03] },
  { id: 'about', focus: /^(COCKPIT_HR|STEER_HR)$/, az: 170, el: 48, roll: 0, fit: 1.1, shift: [0.2, 0] },
];

// Running gear that stays chrome on the opening cover, while the bodywork is glass.
const HERO_CHROME = /^(WHEEL|RIM|SUSP|DISC|SUP|HUB)_|^DRS_|^STEER_HR$|^Mirror_/;
const RUBBER = /^TIRE_/;
// The model ships with sponsor decals and badges as geometry. They are not shown.
const HIDDEN = /logo|badge|label|plaque|Formula_FSR/i;

const C_GLASS = new THREE.Color('#9fc3ff');
const C_CLEAR = new THREE.Color('#f2f7ff');
const C_CHROME = new THREE.Color('#f3f6fb');
const C_RUBBER = new THREE.Color('#0a0c11');
const C_RIM = new THREE.Color('#2a86ff');
const C_LIFT = new THREE.Color('#183a78'); // keeps chrome from going black where it reflects the dark studio

type Part = {
  mat: THREE.MeshPhysicalMaterial;
  rim: { value: number };
  out: { value: number };
  regionHit: boolean[];
  rubber: boolean;
  heroChrome: boolean;
  inFocus: boolean[];
  box: THREE.Box3;
  names: string[];
};

type Pose = { target: THREE.Vector3; az: number; el: number; dist: number; roll: number; sx: number; sy: number };

const REGION = { min: { value: new THREE.Vector3() }, max: { value: new THREE.Vector3() }, amt: { value: 0 } };

function makeMaterial(rim: { value: number }, out: { value: number }) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: C_GLASS.clone(), metalness: 0, roughness: 0.1,
    transmission: 0.9, thickness: 0.04, ior: 1.12,
    clearcoat: 0.6, clearcoatRoughness: 0.15,
  });
  // Fresnel rim: a cool blue edge glow that follows the silhouette of every part.
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uRim: rim, uOut: out, uRimColor: { value: C_RIM }, uRegMin: REGION.min, uRegMax: REGION.max, uReg: REGION.amt });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vXrayWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvXrayWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uRim; uniform float uOut; uniform vec3 uRimColor;
        uniform vec3 uRegMin; uniform vec3 uRegMax; uniform float uReg;
        varying vec3 vXrayWorld;
        float xrayRegion() {
          vec3 e = vec3(0.05);
          vec3 a = smoothstep(uRegMin - e, uRegMin + e, vXrayWorld);
          vec3 b = 1.0 - smoothstep(uRegMax - e, uRegMax + e, vXrayWorld);
          return uReg * a.x * a.y * a.z * b.x * b.y * b.z;
        }`,
      )
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat regW = xrayRegion();\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.96, 0.98), regW);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 1.0, regW);')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float rimF = pow(1.0 - clamp(abs(dot(normalize(vViewPosition), normal)), 0.0, 1.0), 2.6);
        totalEmissiveRadiance += uRimColor * rimF * mix(uRim, 0.85, regW) + vec3(0.094, 0.227, 0.47) * regW;`,
      )
      .replace('#include <opaque_fragment>', 'outgoingLight *= mix(uOut, 1.0, regW);\n#include <opaque_fragment>');
  };
  mat.customProgramCacheKey = () => 'xray-rim-region';
  return mat;
}

/** Dark studio with a few cool strip lights, so the chrome has something to reflect. */
function makeEnvironment(renderer: THREE.WebGLRenderer) {
  const env = new THREE.Scene();
  env.add(new THREE.Mesh(new THREE.SphereGeometry(30, 16, 12), new THREE.MeshBasicMaterial({ color: '#0b1730', side: THREE.BackSide })));
  const panel = (color: string, gain: number, w: number, h: number, p: [number, number, number]) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(gain), side: THREE.DoubleSide }));
    m.position.set(...p); m.lookAt(0, 0, 0); env.add(m);
  };
  panel('#dbe8ff', 16, 16, 6, [0, 14, 2]);
  panel('#4f9dff', 12, 4, 12, [-14, 4, 0]);
  panel('#9cc4ff', 11, 4, 12, [14, 5, 3]);
  panel('#cfe0ff', 14, 16, 7, [0, 7, -14]);
  panel('#cfe0ff', 8, 10, 2.5, [0, 2, 15]);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(env, 0.02).texture;
  pmrem.dispose();
  return tex;
}

function makeBackdrop() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(256, 200, 0, 256, 256, 380);
  grad.addColorStop(0, '#0c1b3a'); grad.addColorStop(0.55, '#060d1f'); grad.addColorStop(1, '#020409');
  g.fillStyle = grad; g.fillRect(0, 0, 512, 512);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const smooth = (t: number) => { const x = Math.min(1, Math.max(0, (t - 0.12) / 0.76)); return x * x * (3 - 2 * x); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export async function start(canvas: HTMLCanvasElement, opts: { capture: boolean }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: opts.capture });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));

  const scene = new THREE.Scene();
  scene.background = makeBackdrop();
  scene.environment = makeEnvironment(renderer);
  const key = new THREE.DirectionalLight('#cfe1ff', 1.4); key.position.set(3, 8, 4); scene.add(key);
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
    const rim = { value: 1 }, out = { value: 1 };
    const part: Part = {
      mat: makeMaterial(rim, out), rim, out, regionHit: [],
      rubber: names.some((n) => RUBBER.test(n)),
      heroChrome: names.some((n) => HERO_CHROME.test(n)),
      inFocus: SHOTS.map((s) => (s.focus ? names.some((n) => s.focus!.test(n)) : true)),
      box: new THREE.Box3().setFromObject(mesh),
      names,
    };
    if (part.rubber) { part.mat.transmission = 0; part.mat.color.copy(C_RUBBER); part.mat.roughness = 0.55; part.mat.clearcoat = 0; }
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
  let poses: Pose[] = [];
  const layout = () => {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const vHalf = (camera.fov * DEG) / 2;
    const half = Math.min(vHalf, Math.atan(Math.tan(vHalf) * camera.aspect));
    poses = SHOTS.map((s, i) => ({
      target: boxes[i].center.clone(), az: s.az * DEG, el: s.el * DEG, roll: s.roll * DEG,
      dist: (boxes[i].radius * s.fit) / Math.sin(half),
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

  const cur: Pose = { ...poses[0], target: poses[0].target.clone() };
  let curP = 0;
  const dir = new THREE.Vector3();

  const apply = (p: number) => {
    const i = Math.min(SHOTS.length - 2, Math.floor(p)), t = p - i;
    const a = poses[i], b = poses[i + 1];
    cur.target.lerpVectors(a.target, b.target, t);
    cur.az = mix(a.az, b.az, t); cur.el = mix(a.el, b.el, t); cur.dist = mix(a.dist, b.dist, t);
    cur.roll = mix(a.roll, b.roll, t); cur.sx = mix(a.sx, b.sx, t); cur.sy = mix(a.sy, b.sy, t);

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
    if (regK >= 0) { REGION.min.value.set(...SHOTS[regK].region![0]); REGION.max.value.set(...SHOTS[regK].region![1]); }

    // Blend materials: focus parts turn to solid chrome, the rest fades to a clear ghost.
    for (const part of parts) {
      let chrome = 0, dim = 0;
      // A mesh that crosses the lit region keeps its reflections; its surface outside the box is darkened in the shader.
      const hit = regK >= 0 && part.regionHit[regK] ? regW : 0;
      part.out.value = mix(1, 0.16, hit);
      for (const [k, wgt] of [[i, 1 - t], [i + 1, t]] as const) {
        if (k === 0) chrome += wgt * (part.heroChrome ? 1 : 0);
        else if (part.inFocus[k]) chrome += wgt;
        else if (!(k === regK && part.regionHit[k])) dim += wgt;
      }
      const m = part.mat;
      if (part.rubber) {
        m.envMapIntensity = mix(0.5, 0.12, dim);
        part.rim.value = mix(0.35, 1.1, chrome) * (1 - 0.8 * dim);
        continue;
      }
      const solid = chrome > 0.98;
      if (solid !== (m.transmission === 0)) m.needsUpdate = true;
      // Fully transmissive when dimmed, so a faded part leaves only its edge glow.
      m.transmission = solid ? 0 : mix(0.9, 1, dim);
      m.metalness = chrome;
      m.emissive.copy(C_LIFT).multiplyScalar(chrome * (i === 0 && t < 1 ? mix(0.35, 1, t) : 1));
      m.roughness = mix(0.1, 0.16, chrome);
      m.color.copy(C_GLASS).lerp(C_CLEAR, dim).lerp(C_CHROME, chrome);
      m.envMapIntensity = mix(mix(0.9, 0.04, dim), 1.3, chrome);
      m.clearcoat = mix(0.6, 0, dim);
      m.specularIntensity = mix(mix(1, 0.08, dim), 1, chrome);
      part.rim.value = mix(mix(1.1, 0.2, dim), 0.85, chrome);
    }
  };

  let last = performance.now();
  let running = true;
  const frame = (now: number) => {
    if (!running) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    curP += (progress() - curP) * (1 - Math.exp(-dt * 7));
    apply(curP);
    renderer.render(scene, camera);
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

  addEventListener('resize', layout);
  document.addEventListener('visibilitychange', () => {
    running = !document.hidden;
    if (running) { last = performance.now(); requestAnimationFrame(frame); }
  });
  curP = progress();
  requestAnimationFrame(frame);
}
