import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';

/**
 * A dark, glossy studio floor that mirrors the car, like the floor in the 2006 programme cover shoots.
 * It fades out in a soft oval around the car, so it reads as a pool of reflection rather than an
 * edge-to-edge plane. The reflection is rendered at half resolution, which also softens it a little.
 */
const shader = {
  name: 'FloorReflectorShader',
  uniforms: {
    color: { value: null as THREE.Color | null },
    tDiffuse: { value: null as THREE.Texture | null },
    textureMatrix: { value: null as THREE.Matrix4 | null },
    uStrength: { value: 0.5 },
    uCenter: { value: new THREE.Vector2() },
    uRadius: { value: new THREE.Vector2(1.4, 4) },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vWorld;
    #include <common>
    #include <logdepthbuf_pars_vertex>
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      #include <logdepthbuf_vertex>
    }`,
  fragmentShader: /* glsl */ `
    uniform vec3 color;
    uniform sampler2D tDiffuse;
    uniform float uStrength;
    uniform vec2 uCenter;
    uniform vec2 uRadius;
    varying vec4 vUv;
    varying vec3 vWorld;
    #include <logdepthbuf_pars_fragment>
    void main() {
      #include <logdepthbuf_fragment>
      vec4 base = texture2DProj(tDiffuse, vUv);
      // An oval pool, longer along the car (Z) than across it.
      vec2 d = vWorld.xz - uCenter;
      float fade = 1.0 - smoothstep(uRadius.x, uRadius.y, length(vec2(d.x, d.y * 0.6)));
      gl_FragColor = vec4(base.rgb * color * uStrength, fade);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

export function makeFloor(center: THREE.Vector3) {
  const size = () => {
    const dpr = Math.min(devicePixelRatio, 1.75);
    return [Math.round(innerWidth * dpr * 0.5), Math.round(innerHeight * dpr * 0.5)] as const;
  };
  const [w, h] = size();
  const floor = new Reflector(new THREE.PlaneGeometry(16, 16), {
    color: '#d8d2ee', textureWidth: w, textureHeight: h, clipBias: 0.003, multisample: 0, shader,
  });
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(center.x, 0, center.z);
  floor.renderOrder = -1;
  const mat = floor.material as THREE.ShaderMaterial;
  mat.transparent = true;
  mat.depthWrite = false;
  mat.uniforms.uCenter.value.set(center.x, center.z);
  return {
    floor,
    /** 0..1: how strongly the floor mirrors the car. */
    setStrength(s: number) { mat.uniforms.uStrength.value = s; floor.visible = s > 0.001; },
    resize() { const [rw, rh] = size(); floor.getRenderTarget().setSize(rw, rh); },
  };
}
