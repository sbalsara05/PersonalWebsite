import * as THREE from 'three';

// Three looks, blended per part as the camera moves, after the 2006 programme covers:
// the part on show is mirror chrome, the bodywork around it is clear tinted glass you can see the
// chrome through, and the far end of the car fades to a faint ghost.
const C_CHROME = new THREE.Color('#eceef3');
const C_GLASS = new THREE.Color('#d0c4fa');
const C_GHOST = new THREE.Color('#f4f1fb');
const C_RUBBER = new THREE.Color('#0b0a10');
const C_RIM = new THREE.Color('#8a5cff');

// A world-space box whose surfaces turn chrome, used by the rear-wing cover.
export const REGION = { min: { value: new THREE.Vector3() }, max: { value: new THREE.Vector3() }, amt: { value: 0 } };

/** The x-ray car's material. `rim` drives the violet edge glow; rubber is dark and never see-through. */
export function makeMaterial(rim: { value: number }, rubber = false) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: C_GLASS.clone(), metalness: 0, roughness: 0.04,
    transmission: 1, thickness: 0.2, ior: 1.3,
    clearcoat: 1, clearcoatRoughness: 0.03,
  });
  if (rubber) {
    mat.transmission = 0; mat.color.copy(C_RUBBER); mat.roughness = 0.5; mat.clearcoat = 0.08; mat.clearcoatRoughness = 0.4;
  }
  // Inside the region box (rear-wing cover) a surface becomes opaque mirror chrome even when its mesh
  // runs the length of the car. Transmission is set inside three's own chunk, so patch it there.
  const transmissionChunk = THREE.ShaderChunk.transmission_fragment.replace(
    'material.transmission = transmission;',
    'material.transmission = transmission * (1.0 - regW);',
  );
  // Fresnel rim: a violet edge glow that follows the silhouette of every part.
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uRim: rim, uRimColor: { value: C_RIM }, uRegMin: REGION.min, uRegMax: REGION.max, uReg: REGION.amt });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vXrayWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvXrayWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uRim; uniform vec3 uRimColor;
        uniform vec3 uRegMin; uniform vec3 uRegMax; uniform float uReg;
        varying vec3 vXrayWorld;
        float xrayRegion() {
          vec3 e = vec3(0.05);
          vec3 a = smoothstep(uRegMin - e, uRegMin + e, vXrayWorld);
          vec3 b = 1.0 - smoothstep(uRegMax - e, uRegMax + e, vXrayWorld);
          return uReg * a.x * a.y * a.z * b.x * b.y * b.z;
        }`,
      )
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat regW = xrayRegion();\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.925, 0.933, 0.953), regW);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.03, regW);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 1.0, regW);')
      .replace('#include <transmission_fragment>', transmissionChunk)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float rimF = pow(1.0 - clamp(abs(dot(normalize(vViewPosition), normal)), 0.0, 1.0), 2.6);
        totalEmissiveRadiance += uRimColor * rimF * mix(uRim, 0.12, regW);`,
      );
  };
  mat.customProgramCacheKey = () => 'xray-chrome-glass';
  return mat;
}

const _c = new THREE.Color();
const mix = THREE.MathUtils.lerp;
/** Sets a part to a blend of chrome, glass and ghost (weights that add up to 1). `gone` clears away what's left of it. */
export function applyLook(part: { mat: THREE.MeshPhysicalMaterial; rim: { value: number }; rubber: boolean }, ch: number, gl: number, gh: number, gone = 0) {
  const m = part.mat;
  if (part.rubber) {
    // Dark tyres with a soft sheen, fading back with everything else when far from the shot.
    m.envMapIntensity = mix(0.45, 0.1, gh);
    m.clearcoat = 0.08 * (1 - gh);
    part.rim.value = (mix(0.5, 0.15, gh) + 0.3 * ch) * (1 - gone);
    m.envMapIntensity *= 1 - gone;
    return;
  }
  // Opaque chrome sits in the buffer that glass refracts, so it shows through the bodywork.
  const solid = ch > 0.98;
  if (solid !== (m.transmission === 0)) m.needsUpdate = true;
  m.transmission = solid ? 0 : 1;
  m.metalness = ch;
  m.roughness = ch * 0.03 + gl * 0.04 + gh * 0.1;
  m.color.setRGB(0, 0, 0)
    .add(_c.copy(C_CHROME).multiplyScalar(ch))
    .add(_c.copy(C_GLASS).multiplyScalar(gl))
    .add(_c.copy(C_GHOST).multiplyScalar(gh));
  m.thickness = gl * 0.2;
  // Glass reflects only a little face-on (fresnel brightens its edges), so it reads as see-through
  // and the chrome behind it stays the brightest thing in frame.
  m.envMapIntensity = ch * 1.4 + gl * 0.4 + gh * 0.04;
  m.specularIntensity = ch + gl * 0.22 + gh * 0.08;
  m.clearcoat = gl * 0.35;
  part.rim.value = ch * 0.1 + gl * 0.35 + gh * 0.16;
  if (gone > 0) { m.envMapIntensity *= 1 - gone; m.specularIntensity *= 1 - gone; m.clearcoat *= 1 - gone; part.rim.value *= 1 - gone; m.color.lerp(_c.set('#ffffff'), gone); }
}
