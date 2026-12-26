import * as THREE from 'three';
import { applyLook, makeMaterial } from '../look';
import { LOOK, SPIN } from './config';
import { makeDriver } from './driver';
import { HERO_CHROME, HIDDEN, RUBBER } from '../model';

/** Rear tyre contact patches in car space (metres). */
export const REAR = { x: 0.71, z: -1.88, halfWidth: 0.165 };

type Finish = 'glass' | 'chrome' | 'rubber';
type Bucket = { finish: Finish; pivot: string; pos: number[][]; nor: number[][]; idx: number[][]; verts: number };

const STEERED = /^(HUB_LF|HUB_RF|STEER_HR)$/; // front wheels and steering wheel

/**
 * The hero's x-ray car (car.glb, same material) built for this shot. Its 236 meshes are merged into a
 * handful by finish, with the front wheels and steering wheel kept apart so they can turn. The driver
 * (gloves, suit, helmet) isn't part of car.glb; driver.ts adds one.
 */
export function makeCar(source: THREE.Object3D) {
  source.updateMatrixWorld(true);
  const buckets = new Map<string, Bucket>();
  const pivots = new Map<string, THREE.Vector3>();
  const v = new THREE.Vector3(), nm = new THREE.Matrix3();

  source.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const chain: THREE.Object3D[] = [];
    for (let n: THREE.Object3D | null = mesh; n && n !== source.parent; n = n.parent) chain.push(n);
    const is = (re: RegExp) => chain.some((n) => re.test(n.name));
    if (is(HIDDEN)) return;
    const finish: Finish = is(RUBBER) ? 'rubber' : is(HERO_CHROME) ? 'chrome' : 'glass';
    const hub = chain.find((n) => STEERED.test(n.name));
    const pivot = hub?.name ?? '';
    if (hub && !pivots.has(pivot)) pivots.set(pivot, hub.getWorldPosition(new THREE.Vector3()));

    const key = finish + pivot;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { finish, pivot, pos: [], nor: [], idx: [], verts: 0 }));
    const g = mesh.geometry, P = g.attributes.position, N = g.attributes.normal;
    const pos: number[] = new Array(P.count * 3), nor: number[] = new Array(P.count * 3);
    nm.getNormalMatrix(mesh.matrixWorld);
    const origin = pivots.get(pivot);
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(mesh.matrixWorld);
      if (origin) v.sub(origin);
      pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
      v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
      nor[i * 3] = v.x; nor[i * 3 + 1] = v.y; nor[i * 3 + 2] = v.z;
    }
    const src = g.index!, idx: number[] = new Array(src.count);
    for (let i = 0; i < src.count; i++) idx[i] = src.getX(i) + b.verts;
    b.pos.push(pos); b.nor.push(nor); b.idx.push(idx); b.verts += P.count;
  });

  // Exactly the opening cover's finish: chrome running gear inside clear bodywork, on dark tyres.
  const finishOf = (rubber: boolean, chrome: number) => {
    const rim = { value: 1 }, part = { mat: makeMaterial(rim, rubber), rim, rubber };
    applyLook(part, chrome, 1 - chrome, 0);
    return part;
  };
  const parts: Record<Finish, ReturnType<typeof finishOf>> = { glass: finishOf(false, 0), chrome: finishOf(false, 1), rubber: finishOf(true, 0) };

  const car = new THREE.Group();
  const steered: THREE.Object3D[] = [];
  const groups = new Map<string, THREE.Object3D>([['', car]]);
  for (const [name, p] of pivots) {
    const g = new THREE.Group(); g.position.copy(p); car.add(g); groups.set(name, g); if (name !== 'STEER_HR') steered.push(g);
  }
  const join = <T extends Float32Array | Uint32Array>(out: T, runs: number[][]) => { let o = 0; for (const r of runs) { out.set(r, o); o += r.length; } return out; };
  for (const b of buckets.values()) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(join(new Float32Array(b.verts * 3), b.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(join(new Float32Array(b.verts * 3), b.nor), 3));
    g.setIndex(new THREE.BufferAttribute(join(new Uint32Array(b.idx.reduce((a, r) => a + r.length, 0)), b.idx), 1));
    const m = new THREE.Mesh(g, parts[b.finish].mat);
    m.frustumCulled = false;
    groups.get(b.pivot)!.add(m);
  }

  const wheel = groups.get('STEER_HR')!, driver = makeDriver();
  driver.onWheel.position.copy(wheel.position).negate(); // its hands are placed in car space
  wheel.add(driver.onWheel); car.add(driver.body);

  const { glass, chrome, rubber } = parts;
  const near = [glass.rim.value, glass.mat.envMapIntensity, glass.mat.specularIntensity, chrome.rim.value, rubber.rim.value];
  /** Light the car for the overhead camera (`far`) or exactly as on the opening cover. */
  const light = (far: boolean) => {
    glass.rim.value = far ? LOOK.farRim : near[0];
    glass.mat.envMapIntensity = far ? LOOK.farReflections : near[1];
    glass.mat.specularIntensity = far ? 0.6 : near[2];
    chrome.rim.value = far ? 0.3 : near[3];
    rubber.rim.value = far ? LOOK.farRim : near[4];
    driver.light(far);
  };

  return { car, light, 
    /** `angle` turns the front wheels, and the steering wheel with them; `slack` is how far it's eased back off the lock. Radians. */
    steer(angle: number, slack: number) {
      for (const s of steered) s.rotation.y = angle;
      wheel.rotation.z = -(angle / SPIN.steer) * THREE.MathUtils.degToRad(SPIN.wheel) + slack;
      car.updateMatrixWorld(true);
      driver.follow(angle / SPIN.steer);
    },
  };
}

/** The car's outline from straight above, used by the ground as its shadow. Covers `size` metres, car-centred. */
export function bakeShadow(renderer: THREE.WebGLRenderer, car: THREE.Object3D, size: number) {
  const rt = new THREE.WebGLRenderTarget(256, 256, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  const scene = new THREE.Scene();
  scene.overrideMaterial = new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide });
  const cam = new THREE.OrthographicCamera(-size / 2, size / 2, size / 2, -size / 2, 0.1, 10);
  cam.position.set(0, 5, 0); cam.up.set(0, 0, 1); cam.lookAt(0, 0, 0);
  const parent = car.parent;
  scene.add(car);
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x000000, 1);
  renderer.clear();
  renderer.render(scene, cam);
  renderer.setRenderTarget(null);
  if (parent) parent.add(car); else scene.remove(car);
  scene.overrideMaterial.dispose();
  return rt;
}
