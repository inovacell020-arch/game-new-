import * as THREE from 'three';
import type { WeaponId } from '../core/weapons';

// Modelos originais das armas, feitos só com caixas e cilindros (sem arquivos
// de terceiros). Cada modelo informa onde fica a boca do cano (clarão/fumaça),
// a janela de ejeção (cápsulas) e a peça que se move a cada tiro
// (ferrolho, bomba ou ferrolho da pistola).

export interface WeaponModel {
  group: THREE.Group;
  /** boca do cano, no espaço do modelo */
  muzzle: THREE.Vector3;
  /** janela de ejeção, no espaço do modelo */
  ejector: THREE.Vector3;
  /** peça que recua no tiro (eixo z do modelo) */
  slide: THREE.Object3D;
  /** carregador (sai na recarga) */
  mag: THREE.Object3D | null;
  /** posição de descanso na tela (relativa à câmera) */
  rest: THREE.Vector3;
  /** quanto o modelo recua no tiro */
  kickBack: number;
}

const M = () => ({
  steel: new THREE.MeshStandardMaterial({ color: 0x2a2d31, metalness: 0.85, roughness: 0.32 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x15171a, metalness: 0.6, roughness: 0.5 }),
  poly: new THREE.MeshStandardMaterial({ color: 0x3b3a33, roughness: 0.75 }),
  green: new THREE.MeshStandardMaterial({ color: 0x3d5a3a, roughness: 0.6, metalness: 0.15 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.55 }),
});

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const tube = (r: number, len: number, seg = 14) => new THREE.CylinderGeometry(r, r, len, seg).rotateX(Math.PI / 2);

function adder(parent: THREE.Object3D) {
  return (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0) => {
    const me = new THREE.Mesh(g, m); me.position.set(x, y, z); me.rotation.x = rx; parent.add(me); return me;
  };
}

function rifle(): WeaponModel {
  const m = M(), group = new THREE.Group(), add = adder(group);
  const slide = new THREE.Group(); group.add(slide);
  const mag = new THREE.Group(); group.add(mag);
  add(box(0.062, 0.075, 0.36), m.steel, 0, 0, 0);               // receptor superior
  add(box(0.058, 0.05, 0.26), m.dark, 0, -0.055, 0.03);         // receptor inferior
  add(box(0.024, 0.012, 0.42), m.dark, 0, 0.044, -0.04);        // trilho
  add(box(0.072, 0.07, 0.24), m.green, 0, -0.002, -0.3);        // guarda-mão
  for (let i = 0; i < 4; i++) add(box(0.074, 0.012, 0.03), m.dark, 0, 0.0, -0.22 - i * 0.05);
  add(tube(0.012, 0.2), m.steel, 0, 0.012, -0.5);               // cano
  add(tube(0.019, 0.06, 8), m.dark, 0, 0.012, -0.62);           // quebra-chamas
  add(box(0.04, 0.05, 0.03), m.dark, 0, 0.068, 0.1);            // mira traseira
  add(box(0.012, 0.05, 0.012), m.dark, 0, 0.062, -0.4);         // mira dianteira
  adder(mag)(box(0.046, 0.12, 0.07), m.dark, 0, -0.12, -0.04, 0.18);
  adder(mag)(box(0.046, 0.08, 0.068), m.dark, 0, -0.2, -0.065, 0.42);
  add(box(0.04, 0.11, 0.05), m.poly, 0, -0.11, 0.12, -0.32);    // empunhadura
  add(box(0.035, 0.035, 0.14), m.dark, 0, -0.01, 0.22);         // tubo da coronha
  add(box(0.05, 0.085, 0.13), m.poly, 0, -0.025, 0.33);         // coronha
  adder(slide)(box(0.02, 0.02, 0.04), m.steel, 0.035, 0.015, 0.05); // alavanca de manejo
  group.scale.setScalar(0.68);
  return { group, muzzle: new THREE.Vector3(0, 0.012, -0.66), ejector: new THREE.Vector3(0.04, 0.02, 0.02), slide, mag, rest: new THREE.Vector3(0.15, -0.145, -0.4), kickBack: 0.045 };
}

function shotgun(): WeaponModel {
  const m = M(), group = new THREE.Group(), add = adder(group);
  const slide = new THREE.Group(); group.add(slide); // a "bomba" (guarda-mão que corre)
  add(box(0.066, 0.085, 0.3), m.steel, 0, 0, 0);                // receptor
  add(tube(0.017, 0.62), m.steel, 0, 0.022, -0.45);             // cano
  add(tube(0.015, 0.5), m.dark, 0, -0.02, -0.39);               // tubo do carregador
  add(tube(0.017, 0.02, 10), m.dark, 0, -0.02, -0.65);          // tampa do tubo
  adder(slide)(box(0.07, 0.06, 0.2), m.wood, 0, -0.022, -0.3);  // bomba de madeira
  for (let i = 0; i < 5; i++) adder(slide)(box(0.072, 0.008, 0.012), m.dark, 0, -0.022, -0.23 - i * 0.035);
  add(box(0.012, 0.016, 0.012), m.steel, 0, 0.045, -0.74);      // massa de mira
  add(box(0.042, 0.1, 0.055), m.wood, 0, -0.1, 0.17, -0.45);    // empunhadura
  add(box(0.05, 0.09, 0.22), m.wood, 0, -0.05, 0.34, -0.12);    // coronha
  add(box(0.052, 0.1, 0.02), m.dark, 0, -0.065, 0.455, -0.12);  // soleira
  add(box(0.006, 0.04, 0.06), m.dark, 0, -0.06, 0.06);          // guarda-mato
  group.scale.setScalar(0.64);
  return { group, muzzle: new THREE.Vector3(0, 0.022, -0.78), ejector: new THREE.Vector3(0.04, 0.02, -0.02), slide, mag: null, rest: new THREE.Vector3(0.14, -0.15, -0.36), kickBack: 0.11 };
}

function pistol(): WeaponModel {
  const m = M(), group = new THREE.Group(), add = adder(group);
  const slide = new THREE.Group(); group.add(slide);
  const mag = new THREE.Group(); group.add(mag);
  const s = adder(slide);
  s(box(0.034, 0.036, 0.2), m.steel, 0, 0.02, -0.03);           // ferrolho
  for (let i = 0; i < 5; i++) s(box(0.036, 0.024, 0.006), m.dark, 0, 0.022, 0.04 + i * 0.01); // serrilha
  s(box(0.008, 0.01, 0.008), m.dark, 0, 0.042, -0.12);          // mira dianteira
  s(box(0.026, 0.01, 0.01), m.dark, 0, 0.042, 0.06);            // mira traseira
  add(tube(0.008, 0.02, 10), m.dark, 0, 0.02, -0.135);          // boca do cano
  add(box(0.03, 0.026, 0.16), m.poly, 0, -0.008, -0.04);        // armação
  add(box(0.032, 0.11, 0.05), m.poly, 0, -0.07, 0.04, -0.22);   // empunhadura
  adder(mag)(box(0.026, 0.01, 0.044), m.dark, 0, -0.13, 0.055, -0.22); // base do carregador
  add(box(0.006, 0.026, 0.05), m.dark, 0, -0.03, -0.01);        // guarda-mato
  group.scale.setScalar(0.8);
  return { group, muzzle: new THREE.Vector3(0, 0.02, -0.15), ejector: new THREE.Vector3(0.02, 0.03, -0.02), slide, mag, rest: new THREE.Vector3(0.12, -0.12, -0.34), kickBack: 0.03 };
}

export function buildWeaponModel(id: WeaponId): WeaponModel {
  return id === 'rifle' ? rifle() : id === 'shotgun' ? shotgun() : pistol();
}
