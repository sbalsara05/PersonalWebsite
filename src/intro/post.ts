import * as THREE from 'three';
import { LOOK, TIME } from './config';
import { NOISE } from './ground';
import { smoothstep } from './path';
import { fullscreen } from './smoke';

/**
 * Full-window haze: smoke zooming past the lens until it covers everything evenly, then thinning and
 * drifting off the page. Drawn into the low-resolution smoke buffer.
 */
export function makeHaze(shared: { uTime: { value: number }; uLive: { value: number }; uRes: { value: THREE.Vector2 } }) {
  const u = {
    ...shared,
    uCover: { value: 0 }, // 0 none .. 1 even, opaque haze
    uZoom: { value: 0 }, // travel into the smoke
    uGone: { value: 0 }, // 0 before it starts to clear .. 1 cleared
    uWisps: { value: 0 },
    uHaze: { value: new THREE.Color(LOOK.haze) },
    uShade: { value: new THREE.Color(LOOK.smokeShade) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
    vertexShader: `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uLive, uCover, uZoom, uGone, uWisps; uniform vec2 uRes; uniform vec3 uHaze, uShade;
      ${NOISE}
      void main() {
        vec2 p = (gl_FragCoord.xy * 2.0 - uRes) / min(uRes.x, uRes.y);
        float n, a;
        if (uGone <= 0.0) {
          // Three layers of noise, each growing from small to large as it passes the camera.
          float s = 0.0, wsum = 0.0;
          for (int i = 0; i < 3; i++) {
            float f = fract(uZoom + float(i) / 3.0), w = sin(3.14159 * f); w *= w;
            float id = float(i) * 13.7 + floor(uZoom + float(i) / 3.0) * 5.1;
            s += w * fbm((p - vec2(0.0, 0.15)) * mix(2.6, 0.45, f) + id, 4); wsum += w;
          }
          n = s / wsum;
          float reach = 1.0 - 0.25 * length(p);         // arrives from the middle of the view first
          a = smoothstep(0.0, 0.62, uCover * 1.75 - (1.0 - n) * 0.95 * mix(1.1, 0.9, reach) );
          a = mix(a, 1.0, smoothstep(0.82, 1.0, uCover));
        } else {
          // Clearing: the haze tears open where it is thinnest, and slides up and to the right as it goes.
          vec2 slide = vec2(0.55, 0.34) * uGone * uGone + vec2(0.12, 0.05) * uGone;
          vec2 q = p - slide * 1.5;
          vec2 warp = vec2(fbm(q * 0.9 + 3.0, 3), fbm(q * 0.9 + 11.0 + (uTime + uLive) * 0.12, 3)) - 0.5;
          n = fbm(q * 0.95 + warp * 0.9, 5);
          float across = dot(p, normalize(vec2(0.8, 0.5))) * 0.13; // the lower left clears first
          float level = 1.0 - uGone;
          a = smoothstep(0.0, 0.95, (n - 0.5) * 1.5 + across + level * 1.7 - 0.5);
          a *= mix(1.0, 0.35, smoothstep(0.15, 1.0, uGone));
          a = mix(1.0, a, smoothstep(0.0, 0.12, uGone));
          // Wisps: long, thin strands, still sliding the same way.
          vec2 r = mat2(0.88, -0.47, 0.47, 0.88) * (p - slide * 1.9 - vec2(0.22, 0.13) * (uTime - ${TIME.clear.toFixed(2)}));
          float strand = fbm(vec2(r.x * 0.75, r.y * 2.3) + warp * 1.5 + 21.0, 5);
          a = max(a, uWisps * smoothstep(0.5, 0.82, strand) * 0.42);
        }
        // Even off-white when full; folds of violet-grey while it is still thin.
        float even = uGone <= 0.0 ? smoothstep(0.6, 1.0, uCover) : 1.0 - smoothstep(0.0, 0.35, uGone);
        vec3 col = mix(mix(uShade, uHaze, smoothstep(0.25, 0.62, n) * 0.75 + 0.25), uHaze, even);
        a = clamp(a, 0.0, 1.0);
        gl_FragColor = vec4(col * a, a);
      }`,
  });
  const mesh = fullscreen(mat);
  mesh.renderOrder = 10;
  return {
    mesh,
    update(t: number) {
      const rush = Math.min(1, Math.max(0, (t - TIME.rush) / (TIME.full - TIME.rush)));
      u.uCover.value = Math.pow(rush, 2.3);
      u.uZoom.value = 0.25 * Math.max(0, t - TIME.cut) + 1.1 * rush * rush;
      const gone = Math.min(1, Math.max(0, (t - TIME.clear) / (TIME.cleared - TIME.clear)));
      u.uGone.value = gone > 0 ? Math.max(1e-4, 1 - Math.pow(1 - gone, 1.2)) : 0;
      u.uWisps.value = smoothstep(TIME.clear + 0.5, TIME.cleared - 0.3, t) * (1 - smoothstep(TIME.cleared - 0.1, TIME.end, t));
      mesh.visible = t > TIME.rush;
    },
  };
}

/** Puts the shot and the smoke together, adds onboard fog, and grades it to the site's violet and silver. */
export function makeComposite() {
  const u = {
    uShot: { value: null as THREE.Texture | null }, uDepth: { value: null as THREE.Texture | null }, uSmoke: { value: null as THREE.Texture | null },
    uShowShot: { value: 1 }, uFog: { value: 0 }, uTime: { value: 0 }, uYaw: { value: 0 }, uFov: { value: new THREE.Vector2(1, 1) },
    uClip: { value: new THREE.Vector2() }, uExposure: { value: LOOK.exposure }, uHaze: { value: new THREE.Color(LOOK.haze) }, uShade: { value: new THREE.Color(LOOK.smokeShade) },
    uEven: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: u, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    vertexShader: `varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uShot, uDepth, uSmoke; uniform float uShowShot, uFog, uTime, uYaw, uExposure, uEven; uniform vec2 uClip, uFov; uniform vec3 uHaze, uShade;
      varying vec2 vUv;
      ${NOISE}
      // The same ACES curve three.js gives the hero, so the car's glass and chrome come out the same.
      vec3 film(vec3 c) {
        c *= uExposure / 0.6;
        c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
        c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
        c = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c;
        return clamp(c, 0.0, 1.0);
      }
      vec3 srgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
      void main() {
        vec4 smoke = texture2D(uSmoke, vUv);
        float grain = hash(gl_FragCoord.xy + fract(uTime * 13.0) * 517.0) - 0.5;
        // The even haze is a page colour, not a light, so it skips the film curve and lands exactly on uHaze.
        if (uShowShot < 0.5) {
          float a = clamp(smoke.a, 0.0, 1.0);
          vec3 c = srgb(smoke.rgb / max(a, 1e-3)) + grain * 0.018;
          gl_FragColor = vec4(clamp(c, 0.0, 1.0) * a, a);
          return;
        }
        vec3 col = texture2D(uShot, vUv).rgb;
        if (uFog > 0.0) {
          // Smoke hanging in the air: thicker with distance, in banks that stay put as the car turns through them.
          float d = texture2D(uDepth, vUv).r;
          float z = uClip.x * uClip.y / (uClip.y - d * (uClip.y - uClip.x));
          vec2 q = vec2(uYaw + (vUv.x - 0.5) * uFov.x, (vUv.y - 0.5) * uFov.y);
          float n = fbm(vec2(q.x * 2.3, q.y * 3.2 - uTime * 0.35) + fbm(q * 1.6 + uTime * 0.2, 3), 4);
          float f = 1.0 - exp(-max(0.0, z - mix(2.4, 0.5, smoothstep(0.05, 0.4, uFog))) * uFog * (0.3 + 1.5 * n * n * 2.0));
          col = mix(col, mix(uShade * 0.55, uHaze * 0.8, smoothstep(0.28, 0.68, n + 0.12 * q.y)), f);
        }
        col = smoke.rgb + col * (1.0 - smoke.a);
        vec3 raw = srgb(col);
        vec3 g = srgb(film(col));
        // Grade: violet in the shadows, cool silver in the highlights.
        float l = dot(g, vec3(0.299, 0.587, 0.114));
        g = mix(vec3(l), g, 0.94);
        g += vec3(0.016, 0.008, 0.038) * (1.0 - smoothstep(0.0, 0.5, l));
        g = mix(g, g * vec3(0.985, 0.98, 1.02), smoothstep(0.4, 1.0, l));
        vec2 v = (vUv - 0.5) * vec2(1.05, 1.0);
        g *= mix(1.0 - 0.95 * smoothstep(0.32, 0.95, length(v)) * 0.75, 1.0, uEven);
        g = mix(g, raw, uEven);
        gl_FragColor = vec4(clamp(g + grain * mix(0.03, 0.018, uEven), 0.0, 1.0), 1.0);
      }`,
  });
  const scene = new THREE.Scene(); scene.add(fullscreen(mat));
  return { scene, u, dispose: () => mat.dispose() };
}
