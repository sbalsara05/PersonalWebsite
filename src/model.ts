import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const MODEL_URL = '/models/car.glb';

// Node names in car.glb, shared by the scroll scene and the intro.
// Running gear that stays chrome on the opening cover, while the bodywork is glass.
export const HERO_CHROME = /^(WHEEL|RIM|SUSP|DISC|SUP|HUB)_|^DRS_|^STEER_HR$|^Mirror_/;
export const RUBBER = /^TIRE_/;
// The model ships with sponsor decals and badges as geometry. They are not shown.
export const HIDDEN = /logo|badge|label|plaque|Formula_FSR/i;

let car: Promise<GLTF> | null = null;
/** Loads the car once, however many scenes ask for it. */
export function loadCar() {
  return (car ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(MODEL_URL));
}
