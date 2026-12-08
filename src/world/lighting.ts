import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Luz "de cinema" barata para os postes: cone de luz visível no ar (poeira
// iluminada) e mancha de luz no chão. Nada disso é luz de verdade: são
// superfícies aditivas, então custam quase nada (2 desenhos para todos os postes).

export interface MapLook {
  /** cor de filme da imagem final (GradeShader em graphics.ts) */
  saturate: number;
  contrast: number;
  brightness: number;
  /** cor que tinge as sombras e o meio-tom */
  tint: string;
  tintOpacity: number;
  vignette: number;
  /** neblina exponencial */
  fogColor: number;
  fogDensity: number;
}

const coneVert = /* glsl */ `
varying float vH; varying vec3 vN; varying vec3 vV;
attribute float aH;
#include <fog_pars_vertex>
void main() {
  vH = aH; // 0 no chão, 1 na lâmpada (cada cone tem a altura do seu poste)
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal); vV = normalize(-mvPosition.xyz);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const coneFrag = /* glsl */ `
varying float vH; varying vec3 vN; varying vec3 vV;
uniform vec3 uColor; uniform float uOpacity;
#include <fog_pars_fragment>
void main() {
  // mais forte perto da lâmpada e no meio do cone (bordas somem)
  float edge = pow(abs(dot(vN, vV)), 1.6);
  float a = uOpacity * edge * pow(vH, 1.4);
  gl_FragColor = vec4(uColor * a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // superfície aditiva: a neblina apaga (vai para preto); misturar com a cor
  // da neblina somaria cinza no cilindro inteiro
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    gl_FragColor.rgb *= 1.0 - fogFactor;
  #endif
}`;

function poolTexture(size = 128) {
  const d = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot(x - size / 2 + 0.5, y - size / 2 + 0.5) / (size / 2);
    const a = Math.max(0, 1 - r);
    const v = Math.round(a * a * (3 - 2 * a) * 255);
    const i = (y * size + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
  }
  const t = new THREE.DataTexture(d, size, size, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

/** lamps: posição da lâmpada de cada poste (alturas podem variar) */
export function lampEffects(lamps: THREE.Vector3[], pools2: THREE.Vector3[] = [], color = 0xffe9cc) {
  const group = new THREE.Group();
  if (!lamps.length) return { group, dispose() {} };
  const cones: THREE.BufferGeometry[] = [], pools: THREE.BufferGeometry[] = [];
  for (const l of lamps) {
    const h = l.y - 0.1;
    const c = new THREE.CylinderGeometry(0.2, 1.9 * Math.min(1, h / 5.9), h, 14, 1, true);
    const p = c.attributes.position, aH = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) aH[i] = p.getY(i) / h + 0.5;
    c.setAttribute('aH', new THREE.BufferAttribute(aH, 1));
    cones.push(c.translate(l.x, l.y - 0.1 - h / 2, l.z));
    pools.push(new THREE.PlaneGeometry(7, 7).rotateX(-Math.PI / 2).translate(l.x, 0.012, l.z));
  }
  for (const l of pools2) pools.push(new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2).translate(l.x, 0.012, l.z));
  const coneMat = new THREE.ShaderMaterial({
    vertexShader: coneVert, fragmentShader: coneFrag, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.FrontSide, fog: true, // só a face de fora: metade do custo
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uColor: { value: new THREE.Color(color) }, uOpacity: { value: 0.09 } }]),
  });
  const poolMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(color).multiplyScalar(0.8), map: poolTexture(), transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2,
    fog: false, // aditivo: a neblina somaria cinza no quadrado todo
  });
  const cone = new THREE.Mesh(mergeGeometries(cones), coneMat);
  const pool = new THREE.Mesh(mergeGeometries(pools), poolMat);
  cones.forEach((g) => g.dispose()); pools.forEach((g) => g.dispose());
  cone.renderOrder = 3; pool.renderOrder = 1;
  group.add(pool, cone);
  return {
    group,
    dispose() { for (const m of [cone, pool]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } poolMat.map?.dispose(); },
  };
}
