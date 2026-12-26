import * as THREE from 'three';

/**
 * A hard-edged studio for the chrome to reflect: a bright sky that ramps up to a black horizon line,
 * a dim floor, and narrow white strip lights. Mirror chrome reads as chrome because of those sharp
 * light and dark bands; a soft, even studio makes it look like grey paint.
 */
export function makeEnvironment(renderer: THREE.WebGLRenderer) {
  const env = new THREE.Scene();
  const dome = new THREE.SphereGeometry(30, 64, 160);
  const pos = dome.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const sky = new THREE.Color('#d9d6e6'), floor = new THREE.Color('#2a2a30'), c = new THREE.Color();
  for (let v = 0; v < pos.count; v++) {
    const y = pos.getY(v) / 30; // -1 floor .. 1 zenith
    if (y > 0.04) c.copy(sky).multiplyScalar(2.6 + (0.35 - 2.6) * Math.pow((y - 0.04) / 0.96, 0.55)); // bright at the horizon, dimmer overhead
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
