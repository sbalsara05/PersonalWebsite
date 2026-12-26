import * as THREE from 'three';
import { LOOK, SMOKE, TIME } from './config';
import { REAR } from './car';
import { toWorld, type Path } from './path';

const PUFF_PX = 256; // per puff; the atlas is 2 x 2

/** One triangle that covers the window. */
export function fullscreen(material: THREE.Material) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const m = new THREE.Mesh(g, material); m.frustumCulled = false;
  return m;
}

/**
 * Four smoke puffs, ray-marched once at start-up. As well as opacity, each one stores how brightly it is lit
 * from the right, left, top, bottom, front and back, so in the shot a flat sprite can be lit
 * from overhead whichever way it's turned.
 */
export function bakePuffs(renderer: THREE.WebGLRenderer) {
  const size = PUFF_PX * 2;
  const rt = new THREE.WebGLRenderTarget(size, size, { count: 2, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  const mat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    vertexShader: `in vec3 position; out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      in vec2 vUv;
      layout(location = 0) out vec4 oA; // lit from right, left, top; opacity
      layout(location = 1) out vec4 oB; // lit from bottom, front, back; opacity
      float h3(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
      float n3(vec3 p) {
        vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
      vec3 seed;
      float density(vec3 p) {
        float r = length(p);
        if (r > 1.0) return 0.0;
        vec3 q = p * 2.1 + seed;
        // Folded noise makes rounded lobes with creases between them, like billowing smoke.
        float n = abs(n3(q) * 2.0 - 1.0) * 0.55 + abs(n3(q * 2.1 + 3.1) * 2.0 - 1.0) * 0.28 + abs(n3(q * 4.3 + 9.2) * 2.0 - 1.0) * 0.17;
        return smoothstep(0.0, 0.42, 0.86 - r - n * 0.75);
      }
      float reach(vec3 p, vec3 d) {
        float s = 0.0;
        for (int i = 1; i <= 4; i++) s += density(p + d * (float(i) * 0.15));
        return exp(-s * 0.62);
      }
      void main() {
        vec2 cell = floor(vUv * 2.0);
        vec2 uv = (fract(vUv * 2.0) * 2.0 - 1.0) * 1.04;
        seed = vec3(cell * 17.3 + 4.0, cell.x * 5.0 + cell.y * 11.0);
        vec3 a = vec3(0.0), b = vec3(0.0); float T = 1.0;
        float R = 1.0 - dot(uv, uv);
        if (R > 0.0) {
          float z1 = sqrt(R); const int N = 26; float dz = 2.0 * z1 / float(N);
          for (int i = 0; i < N; i++) {
            vec3 p = vec3(uv, z1 - (float(i) + 0.5) * dz);
            float d = density(p);
            if (d < 0.01) continue;
            float k = (1.0 - exp(-d * dz * 5.0)) * T;
            a += k * vec3(reach(p, vec3(1,0,0)), reach(p, vec3(-1,0,0)), reach(p, vec3(0,1,0)));
            b += k * vec3(reach(p, vec3(0,-1,0)), reach(p, vec3(0,0,1)), reach(p, vec3(0,0,-1)));
            T -= k;
            if (T < 0.02) break;
          }
        }
        float o = 1.0 - T;
        oA = vec4(o > 0.0 ? a / max(o, 1e-3) : vec3(0.5), o);
        oB = vec4(o > 0.0 ? b / max(o, 1e-3) : vec3(0.5), o);
      }`,
  });
  const scene = new THREE.Scene(); scene.add(fullscreen(mat));
  renderer.setRenderTarget(rt);
  renderer.render(scene, new THREE.Camera());
  renderer.setRenderTarget(null);
  mat.dispose();
  return rt;
}

/** Repeatable random numbers, so the smoke is the same shape every time and can be tuned. */
function rng(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

type Puff = { thick: number;  born: number; p: [number, number, number]; v: [number, number, number]; size: number };

/** Puffs thrown off the rear tyres, in world space. */
function tyrePuffs(path: Path, count: number): Puff[] {
  const r = rng(7), out: Puff[] = [];
  const t0 = TIME.smokeStart, t1 = TIME.rush + 0.5;
  for (let i = 0; i < count; i++) {
    const born = t0 + ((i + r()) / count) * (t1 - t0);
    const pose = path.at(born), side = i % 2 ? 1 : -1;
    const [x, z] = toWorld(pose, side * REAR.x + (r() - 0.5) * 0.34, REAR.z - 0.2 - r() * 0.25);
    const [ax, az] = toWorld(path.at(born - 0.01), side * REAR.x, REAR.z), [bx, bz] = toWorld(path.at(born + 0.01), side * REAR.x, REAR.z);
    const fx = Math.sin(pose.h), fz = Math.cos(pose.h);
    // Straight back off the spinning tyre, plus some of the tyre's own sideways slide.
    // It comes off in surges, not as an even band.
    const surge = 0.5 + 0.28 * Math.sin(born * 9.7 + side) + 0.22 * Math.sin(born * 23.1 + 1.7);
    const back = SMOKE.throwSpeed * (0.25 + 0.75 * r() + 0.55 * surge * r()), slide = 0.2;
    const pace = Math.hypot(bx - ax, bz - az) / 0.02; // m/s; a slow tyre would pile its smoke up in one spot
    out.push({
      born, p: [x, 0.1 + r() * 0.16, z],
      v: [-fx * back + ((bx - ax) / 0.02) * slide + (r() - 0.5) * 1.5, 0.25 + r() * 0.9, -fz * back + ((bz - az) / 0.02) * slide + (r() - 0.5) * 1.5],
      size: 0.55 + 0.75 * r() * (0.6 + 0.8 * surge), thick: (0.35 + 0.65 * Math.min(1, pace / 18)) * (0.45 + 0.75 * surge) * (0.6 + 0.8 * r()),
    });
  }
  return out;
}

/** Puffs that fly at the onboard camera, in car space (nose = +Z). */
function rushPuffs(count: number): Puff[] {
  const r = rng(21), out: Puff[] = [];
  for (let i = 0; i < count; i++) {
    const k = i / count;
    // Thin at first, then everything at once.
    const born = TIME.cut - 0.5 + (TIME.full - TIME.cut + 0.3) * Math.pow(k, 0.72);
    const a = (r() - 0.5) * 2.1, d = 5 + r() * 3.5;
    const x = Math.sin(a) * d, z = Math.cos(a) * d, speed = 3.4 + r() * 3 + k * 2.5;
    out.push({ born, p: [x, 0.3 + r() * 2.2, z], v: [-Math.sin(a) * speed + (r() - 0.5) * 1.5, (r() - 0.35) * 0.8, -Math.cos(a) * speed], size: 1 + 0.9 * r(), thick: 0.8 + 0.4 * r() });
  }
  return out;
}

export type SmokeShared = {
  uTime: { value: number }; uLive: { value: number }; uDepth: { value: THREE.Texture | null }; uRes: { value: THREE.Vector2 };
  uClip: { value: THREE.Vector2 }; uKeep: { value: number };
};

function puffMesh(puffs: Puff[], atlas: THREE.WebGLRenderTarget, shared: SmokeShared, opts: { drag: number; opacity: number; frame: THREE.Matrix4 }) {
  // Oldest last: older smoke has risen above and outside the new, and a fixed order never flickers.
  puffs.sort((a, b) => b.born - a.born);
  const r = rng(3);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('aPos', new THREE.InstancedBufferAttribute(new Float32Array(puffs.flatMap((p) => [...p.p, p.born])), 4));
  g.setAttribute('aVel', new THREE.InstancedBufferAttribute(new Float32Array(puffs.flatMap((p) => [...p.v, p.size])), 4));
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(puffs.flatMap(() => [r(), r(), r(), r()])), 4));
  g.setAttribute('aThick', new THREE.InstancedBufferAttribute(new Float32Array(puffs.map((p) => p.thick)), 1));
  g.instanceCount = puffs.length;
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
    uniforms: {
      ...shared,
      uA: { value: atlas.textures[0] }, uB: { value: atlas.textures[1] },
      uFrame: { value: opts.frame }, uDrag: { value: opts.drag }, uOpacity: { value: opts.opacity },
      uSize: { value: new THREE.Vector3(SMOKE.startSize, SMOKE.growth, SMOKE.creep) },
      uDrift: { value: new THREE.Vector4(SMOKE.wind[0], SMOKE.rise, SMOKE.wind[2], SMOKE.churn) },
      uSettle: { value: SMOKE.settle },
      uLit: { value: new THREE.Color(LOOK.smokeLit) }, uShade: { value: new THREE.Color(LOOK.smokeShade) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime, uLive, uDrag, uOpacity, uSettle, uKeep; uniform mat4 uFrame; uniform vec3 uSize; uniform vec4 uDrift;
      attribute vec4 aPos, aVel, aSeed; attribute float aThick;
      varying vec2 vUv; varying vec2 vCell; varying float vAlpha, vZ, vR, vAge, vSeed, vLow; varying vec3 vL;
      void main() {
        float age = uTime - aPos.w;
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        if (age <= 0.0 || aSeed.w > uKeep) return;
        // Thrown off fast, then slowed by the air; after that it rises, drifts and churns.
        vec3 p = aPos.xyz + aVel.xyz * (1.0 - exp(-uDrag * age)) / uDrag;
        p += uDrift.xyz * age * (0.6 + 0.8 * aSeed.x);
        float roll = uDrift.w * (1.0 - exp(-age * 0.9));
        vec3 q = aPos.xyz * 0.85 + vec3(0.0, 0.0, age * 0.7 + uLive * 0.55) + aSeed.xyz * 1.4;
        p += roll * vec3(sin(q.z * 1.7 + q.y), 0.45 * sin(q.x * 2.1 + q.z), sin(q.x * 1.6 - age));
        float radius = aVel.w * (uSize.x + uSize.y * (1.0 - exp(-1.5 * age)) + uSize.z * age);
        p.y = max(p.y, radius * 0.42);
        vec4 mv = viewMatrix * uFrame * vec4(p, 1.0);
        vR = radius; vZ = -mv.z; vAge = age + uLive * 0.6; vSeed = aSeed.y; vLow = p.y;
        vAlpha = uOpacity * aThick * smoothstep(0.0, 0.1, age) * mix(1.0, uSettle, smoothstep(0.25, 2.4, age));
        vAlpha *= mix(1.0, 1.0 / uKeep, 0.45);         // fewer puffs on slow machines, each a little denser
        vAlpha *= smoothstep(0.35, 1.9, vZ);            // don't pop as one passes the lens
        if (vAlpha < 0.003) return;
        // Any turn is fine because the light direction is turned to match.
        float a = (aSeed.x - 0.5) * 6.2832 + (aSeed.z - 0.5) * 0.9 * age, c = cos(a), s = sin(a);
        vec2 k = position.xy;
        mv.xy += vec2(k.x * c - k.y * s, k.x * s + k.y * c) * radius;
        vec3 L = normalize((viewMatrix * vec4(0.55, 0.8, 0.3, 0.0)).xyz);
        vL = vec3(L.x * c + L.y * s, -L.x * s + L.y * c, L.z);
        vUv = k * 0.5 + 0.5;
        vCell = floor(vec2(aSeed.y, aSeed.z) * 1.999) * 0.5;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uA, uB, uDepth; uniform vec2 uRes, uClip; uniform vec3 uLit, uShade;
      varying vec2 vUv; varying vec2 vCell; varying float vAlpha, vZ, vR, vAge, vSeed, vLow; varying vec3 vL;
      void main() {
        // Slow internal swirl, so a puff keeps changing shape instead of sliding about like a sticker.
        vec2 w = vUv + 0.035 * vec2(sin(vUv.y * 9.0 + vAge * 1.9 + vSeed * 40.0), cos(vUv.x * 8.0 - vAge * 1.6 + vSeed * 23.0));
        vec2 uv = vCell + clamp(w, 0.01, 0.99) * 0.5;
        vec4 A = texture2D(uA, uv);
        float a = A.a * vAlpha;
        if (a < 0.003) discard;
        vec3 B = texture2D(uB, uv).rgb;
        // Fade where smoke meets the car or the ground instead of cutting a hard line.
        float d = texture2D(uDepth, gl_FragCoord.xy / uRes).r;
        float zS = uClip.x * uClip.y / (uClip.y - d * (uClip.y - uClip.x));
        a *= smoothstep(0.0, vR * 0.55, zS - vZ + vR * 0.12);
        vec3 l2 = vL * vL;
        float lit = l2.x * (vL.x > 0.0 ? A.r : A.g) + l2.y * (vL.y > 0.0 ? A.b : B.r) + l2.z * (vL.z > 0.0 ? B.g : B.b);
        lit = smoothstep(0.2, 0.9, lit);
        lit *= mix(0.62, 1.0, smoothstep(0.0, 1.3, vLow)); // shaded by the smoke above it
        vec3 col = mix(uShade * 0.62, uLit, lit);
        gl_FragColor = vec4(col * a, a);
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  return mesh;
}

export function makeSmoke(atlas: THREE.WebGLRenderTarget, path: Path, mobile: boolean, density: number, shared: SmokeShared) {
  const scene = new THREE.Scene();
  const carFrame = new THREE.Matrix4();
  // Fewer puffs on phones, each a bit denser, so the ring still reads as solid.
  const op = SMOKE.density * density * (mobile ? 1.35 : 1);
  const tyres = puffMesh(tyrePuffs(path, mobile ? SMOKE.countMobile : SMOKE.count), atlas, shared, { drag: 1.9, opacity: Math.min(1, op), frame: new THREE.Matrix4() });
  const rush = puffMesh(rushPuffs(mobile ? SMOKE.rushCountMobile : SMOKE.rushCount), atlas, shared, { drag: 0.25, opacity: Math.min(1, op * 1.1), frame: carFrame });
  tyres.renderOrder = 0; rush.renderOrder = 1;
  scene.add(tyres, rush);
  return { scene, rush, carFrame };
}
