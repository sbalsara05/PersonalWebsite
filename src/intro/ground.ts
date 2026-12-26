import * as THREE from 'three';
import { LOOK, TIME } from './config';
import { REAR } from './car';
import { toWorld, type Path } from './path';

export const NOISE = /* glsl */ `
  float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p, int oct) {
    float a = 0.5, s = 0.0, n = 0.0;
    for (int i = 0; i < 6; i++) { if (i >= oct) break; s += a * vnoise(p); n += a; a *= 0.5; p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; }
    return s / n;
  }`;

export const SHADOW_SIZE = 7;

/** The pit straight: dark tarmac, a white track edge, and staggered grid boxes. The straight runs along Z. */
export function makeGround(shadow: THREE.Texture) {
  const uniforms = {
    uShadow: { value: shadow },
    uCar: { value: new THREE.Vector3() }, // x, z, heading
    uAsphalt: { value: new THREE.Color(LOOK.asphalt) },
    uRunoff: { value: new THREE.Color(LOOK.runoff) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uShadow; uniform vec3 uCar, uAsphalt, uRunoff;
      varying vec2 vP;
      ${NOISE}
      // Antialiased filled box.
      float box(vec2 p, vec2 c, vec2 h) {
        vec2 d = abs(p - c) - h; vec2 w = fwidth(vP) * 0.75 + 1e-4; // from vP: p jumps between grid rows
        vec2 e = 1.0 - smoothstep(-w, w, d);
        return e.x * e.y;
      }
      // A grid box: a line across the front with two short arms behind it.
      float slot(vec2 p) {
        return max(box(p, vec2(0.0, 0.0), vec2(1.35, 0.075)), max(box(p, vec2(-1.29, -0.75), vec2(0.06, 0.75)), box(p, vec2(1.29, -0.75), vec2(0.06, 0.75))));
      }
      void main() {
        vec2 p = vP;
        float grit = vnoise(p * 34.0) * 0.6 + vnoise(p * 90.0) * 0.4;
        float detail = clamp(1.0 - fwidth(p.x) * 22.0, 0.0, 1.0);
        float patches = fbm(p * 0.35, 4);
        float lanes = fbm(vec2(p.x * 2.2, p.y * 0.07), 3); // rubber laid down along the straight
        vec3 col = uAsphalt * (0.62 + 0.5 * patches) * (0.72 + 0.42 * lanes) * mix(1.0, 0.72 + 0.56 * grit, detail);

        // Track edge: white line, then a painted band.
        float side = abs(p.x - 0.6);
        float band = smoothstep(7.62, 7.66, side) * (1.0 - smoothstep(9.9, 9.94, side));
        col = mix(col, uRunoff * (0.75 + 0.4 * patches), band * 0.85);
        float paint = box(vec2(side, p.y), vec2(7.55, p.y), vec2(0.1, 1.0));
        // Grid boxes every 8 m, alternating sides.
        float row = floor((p.y + 4.0) / 8.0);
        vec2 q = vec2(p.x - 0.6 - (mod(row, 2.0) < 0.5 ? 3.3 : -3.3), p.y - row * 8.0 - 1.7);
        paint = max(paint, slot(q));
        float wear = smoothstep(0.16, 0.5, fbm(p * 5.0, 4) + 0.12 * detail * (grit - 0.5));
        col = mix(col, vec3(0.5, 0.49, 0.55), paint * mix(0.5, 0.94, wear));

        // The car's shadow: its own outline, blurred by reading smaller mips. Tight under the floor, soft around it.
        vec2 d = p - uCar.xy; float c = cos(uCar.z), s = sin(uCar.z);
        vec2 l = vec2(d.x * c - d.y * s, d.x * s + d.y * c) / ${SHADOW_SIZE.toFixed(1)};
        vec2 uv = vec2(0.5 - l.x, 0.5 + l.y);
        float near = textureLod(uShadow, uv, 2.6).r, wide = textureLod(uShadow, uv, 4.6).r;
        col *= 1.0 - 0.88 * near; col *= 1.0 - 0.6 * wide;

        // Floodlights: a pool of light falling off into the dark.
        float r = length(p);
        col *= mix(0.16, 1.5, exp(-r * r / 150.0));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), mat);
  mesh.rotation.x = -Math.PI / 2;
  return { mesh, uniforms };
}

/** Black rubber laid along both rear tyres' paths. Each point knows when it was laid, and shows from then on. */
export function makeTyreMarks(path: Path) {
  const t0 = TIME.smokeStart, t1 = TIME.cut + 0.6, n = Math.ceil((t1 - t0) * 150);
  const pos: number[] = [], born: number[] = [], across: number[] = [], along: number[] = [], idx: number[] = [];
  for (const side of [-1, 1]) {
    let dist = side * 40, prev: [number, number] | null = null;
    for (let i = 0; i <= n; i++) {
      const t = t0 + ((t1 - t0) * i) / n, p = path.at(t);
      const c = toWorld(p, side * REAR.x, REAR.z);
      if (prev) dist += Math.hypot(c[0] - prev[0], c[1] - prev[1]);
      prev = c;
      const base = pos.length / 3;
      // The tyre slides sideways, so the mark's width runs between the patch's extremes across the travel.
      const a = path.at(t - 0.004), b = path.at(t + 0.004);
      const pa = toWorld(a, side * REAR.x, REAR.z), pb = toWorld(b, side * REAR.x, REAR.z);
      let dx = pb[0] - pa[0], dz = pb[1] - pa[1];
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) { dx = Math.sin(p.h); dz = Math.cos(p.h); } else { dx /= len; dz /= len; }
      for (const e of [-1, 1]) {
        pos.push(c[0] - dz * e * REAR.halfWidth, 0.004 + side * 0.001, c[1] + dx * e * REAR.halfWidth);
        born.push(t); across.push(e); along.push(dist);
      }
      if (i < n) idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
    // Don't bridge the two tyres' ribbons.
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aBorn', new THREE.Float32BufferAttribute(born, 1));
  g.setAttribute('aAcross', new THREE.Float32BufferAttribute(across, 1));
  g.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 1));
  g.setIndex(idx);
  const uniforms = { uTime: { value: 0 } };
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms, depthWrite: false, side: THREE.DoubleSide,
    // Blended, but drawn with the solid things: glass only refracts those, and the marks should show through the car.
    transparent: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    vertexShader: /* glsl */ `
      attribute float aBorn, aAcross, aAlong; varying float vBorn, vAcross, vAlong;
      void main() { vBorn = aBorn; vAcross = aAcross; vAlong = aAlong; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; varying float vBorn, vAcross, vAlong;
      ${NOISE}
      void main() {
        if (vBorn > uTime) discard;
        float edge = 1.0 - smoothstep(0.72, 1.0, abs(vAcross));
        float shoulders = mix(0.72, 1.0, smoothstep(0.2, 0.75, abs(vAcross))); // darker under the tyre's shoulders
        float streak = 0.62 + 0.5 * vnoise(vec2(vAcross * 9.0, vAlong * 0.8)) + 0.25 * (vnoise(vec2(vAcross * 30.0, vAlong * 3.0)) - 0.5);
        gl_FragColor = vec4(vec3(0.004, 0.0035, 0.006), clamp(edge * shoulders * streak, 0.0, 1.0) * 0.86);
      }`,
  }));
  mesh.renderOrder = 1;
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}
