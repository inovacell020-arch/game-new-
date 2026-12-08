import * as THREE from 'three';
import * as T from '../textures';
import { assemble, boxGeo, macroVariation, MapBuilder, pbr } from '../kit';
import type { Level } from '../level';
import type { MapLook } from '../lighting';

// Mapa original "Porto": pátio de contêineres com armazém, ao entardecer.
// Ataque nasce no sul (portão), defesa atrás do armazém (norte).
// A = pátio de contêineres a leste; B = dentro do armazém.

/** Porto ao anoitecer: azul-petróleo, sombras frias, postes quentes */
export const PORTO_LOOK: MapLook = {
  saturate: 0.72, contrast: 1.14, brightness: 1.0, tint: '#1d4a58', tintOpacity: 0.32, vignette: 0.42,
  fogColor: 0x5d6f78, fogDensity: 0.011,
};

export function buildPorto(): Level {
  const b = new MapBuilder();
  const mats = {
    concrete: b.mat(macroVariation(pbr(T.concrete(), { color: 0xffffff })), 'concrete'),
    blocks: b.mat(macroVariation(pbr(T.blocks())), 'concrete'),
    roof: b.mat(pbr(T.corrugated(9), { color: 0x8d949a, metalness: 0.6 }), 'metal'),
    trim: b.mat(new THREE.MeshStandardMaterial({ color: 0x8a1f1f, roughness: 0.6 }), 'concrete', true),
    plate: b.mat(pbr(T.treadPlate(), { metalness: 0.7 }), 'metal'),
  };
  const { metal, strip } = b.m;
  b.ground(90, 90, T.pavers(), 4);

  // --- Muros do perímetro
  const S = 40, WH = 3.6;
  b.box(0, 0, -S, 80.5, WH, 0.5, mats.blocks, 2.5); b.box(0, 0, S, 80.5, WH, 0.5, mats.blocks, 2.5);
  b.box(-S, 0, 0, 0.5, WH, 80, mats.blocks, 2.5); b.box(S, 0, 0, 0.5, WH, 80, mats.blocks, 2.5);
  for (let i = -36; i <= 36; i += 8) { // pilares
    b.box(i, 0, -S, 0.9, WH + 0.4, 0.9, mats.concrete, 2); b.box(i, 0, S, 0.9, WH + 0.4, 0.9, mats.concrete, 2);
    b.box(-S, 0, i, 0.9, WH + 0.4, 0.9, mats.concrete, 2); b.box(S, 0, i, 0.9, WH + 0.4, 0.9, mats.concrete, 2);
  }

  // --- Armazém (24 x 16, 7 m de altura) com portas
  const wx = 0, wz = -20, W = 24, D = 16, H = 7, t = 0.4;
  const zS = wz + D / 2, zN = wz - D / 2, xW = wx - W / 2, xE = wx + W / 2;
  b.box(wx - 7.5, 0, zS, 9, H, t, mats.blocks, 2.5); b.box(wx + 7.5, 0, zS, 9, H, t, mats.blocks, 2.5);
  b.box(wx, 4.2, zS, 6, H - 4.2, t, mats.blocks, 2.5);
  b.box(wx - 2, 0, zN, 20, H, t, mats.blocks, 2.5); b.box(wx + 10.9, 0, zN, 2.2, H, t, mats.blocks, 2.5);
  b.box(wx + 8.9, 2.4, zN, 1.8, H - 2.4, t, mats.blocks, 2.5);
  for (const x of [xW, xE]) {
    b.box(x, 0, wz - 4.6, t, H, 6.8, mats.blocks, 2.5); b.box(x, 0, wz + 4.6, t, H, 6.8, mats.blocks, 2.5);
    b.box(x, 2.8, wz, t, H - 2.8, 2.4, mats.blocks, 2.5);
  }
  b.box(wx, H, wz, W + 1.2, 0.25, D + 1.2, mats.roof, 4);
  for (const sx of [-1, 1]) for (const z of [wz - 5.5, wz + 5.5]) b.pane(wx + sx * (W / 2 + t / 2), 5.15, z, 3.2, 1.1, sx, 0);
  for (let i = -8; i <= 8; i += 4) b.pane(wx + i, 5.15, zN - t / 2, 3.2, 1.1, 0, -1);
  b.box(wx, H - 0.5, zS + 0.22, W + 0.2, 0.5, 0.04, mats.trim, 1, false);
  b.box(wx, H - 0.5, zN - 0.22, W + 0.2, 0.5, 0.04, mats.trim, 1, false);
  for (const sx of [-1, 1]) b.box(wx + sx * (W / 2 + 0.22), H - 0.5, wz, 0.04, 0.5, D + 0.2, mats.trim, 1, false);
  for (let i = -8; i <= 8; i += 4) {
    b.box(wx + i, H - 0.6, wz, 0.3, 0.5, D - 0.4, metal, 2, false);
    b.box(wx + i, H - 0.75, wz, 0.25, 0.08, 5, strip, 2, false);
  }
  // mezanino com escada (piso de chapa)
  b.box(wx - 7, 3, wz - 4.5, 9, 0.3, 6, mats.plate, 1);
  for (let s = 0; s < 10; s++) b.box(wx + 1.3 - s * 0.4, s * 0.3, wz - 2.5, 0.4, 0.3, 1.6, mats.concrete, 2);
  b.box(wx - 7, 3.3, wz - 1.55, 9, 1, 0.1, metal, 2);
  b.box(wx - 2.55, 3.3, wz - 6, 0.1, 1, 3, metal, 2);
  for (const [x, z, s] of [[-8, -15, 1.2], [-6.6, -15, 1.2], [-7.3, -15, 1.2], [6, -24, 1.4], [7.6, -24, 1.4], [6.8, -22.5, 1.4], [8, -16, 1.1]] as const)
    b.crate(wx + x, 0, z, s);
  b.crate(-7.3, 1.2, -15, 1.1); b.crate(6.8, 1.4, -24, 1.3);

  // --- Pátio central
  b.sandbagWall(-6, 4, 5, 0); b.sandbagWall(6, 9, 5, 0); b.sandbagWall(-14, 14, 4, Math.PI / 2); b.sandbagWall(2, 20, 6, 0); b.sandbagWall(-2, -4, 4, 0);
  b.sandbagWall(29, -1, 4, 0); // cobertura no ponto A
  for (const [x, z, red] of [[-9, 2, 0], [-9.7, 2.6, 1], [12, 16, 0], [12.7, 16.4, 0], [-18, -2, 1], [3, 29, 0], [-30, 30, 1], [-29.3, 30.5, 0], [2.4, 11.6, 1], [-17.2, 21, 1]])
    b.barrel(x, z, red ? 0x8a2a1c : 0x1f4d7a, red === 1);
  for (const [x, z, s] of [[0, 10, 1.3], [1.3, 10.2, 1.3], [0.6, 10.1, 1.1], [-20, 22, 1.4], [-18.6, 22, 1.4], [16, 2, 1.2], [-24, -6, 1.3], [24, 30, 1.3], [-4, 30, 1.2]] as const)
    b.crate(x, 0, z, s);
  b.crate(0.6, 1.3, 10.1, 1); b.crate(-19.3, 1.4, 22, 1.2);
  for (let z = -2; z <= 36; z += 4) b.box(-0.0, 0, z, 0.15, 0.01, 2.2, b.m.paint, 1, false);
  b.box(0, 0, -11.2, 7, 0.01, 0.15, b.m.paint, 1, false);
  for (let x = -36; x <= -22; x += 3.5) b.box(x, 0, 6, 0.12, 0.01, 6.6, b.m.paint, 1, false);

  // --- Postes de luz
  for (const [x, z] of [[-14, 6], [14, 6], [-14, 28], [14, 28], [0, -38.6], [-30, -30]]) b.lampPost(x, z);

  // --- Contêineres (InstancedMesh: 1 chamada de desenho para todos)
  const CW = 6.06, CH = 2.6, CD = 2.44;
  const cont: [number, number, number, number][] = [];
  for (let i = 0; i < 6; i++) { cont.push([24, -30 + i * 4.2, 0, 0]); if (i % 2 === 0) cont.push([24, -30 + i * 4.2, 1, 0]); }
  for (let i = 0; i < 5; i++) { cont.push([33, -28 + i * 3.2, 0, 0]); cont.push([33, -28 + i * 3.2, 1, 0]); if (i === 2) cont.push([33, -28 + i * 3.2, 2, 0]); }
  for (let i = 0; i < 4; i++) cont.push([28 - (i % 2) * 3, 10 + i * 6.5, 0, Math.PI / 2]);
  cont.push([28, 10, 1, Math.PI / 2]);
  for (let i = 0; i < 4; i++) cont.push([-34, -24 + i * 3, 0, 0]);
  cont.push([-34, -21, 1, 0]); cont.push([-26, 22, 0, Math.PI / 2]); cont.push([-31, 34, 0, 0]); cont.push([-22, -32, 0, 0.0]);
  containers(b, cont, [0x8c3b2a, 0x51603f, 0x3f5d73, 0xa78445, 0x7b7f82, 0x3b6e66], CW, CH, CD);

  // --- Luz interna do armazém: só manchas de luz no chão sob as calhas
  b.pools.push(...[-6, 6].map((x) => new THREE.Vector3(x, 0, wz)));

  // --- Placas
  b.sign({ kind: 'wall', lines: [{ text: 'ARMAZÉM 3', size: 120, color: '#f4efe6' }, { text: 'ZONA PORTUÁRIA · CARGA', size: 48, color: '#f2b233' }], bg: '#1f3a2c', w: 6.4, h: 2, pos: [0, 5.2, -11.72], rotY: 0, px: [1024, 320] });
  b.sign({ kind: 'wall', lines: [{ text: 'STRIKE FORCE BR', size: 92, color: '#f4efe6' }, { text: 'ÁREA DE TREINAMENTO', size: 44, color: '#f2b233' }], bg: '#7a1f1f', w: 5, h: 1.5, pos: [0, 2.2, 39.7], rotY: Math.PI, px: [1024, 300] });
  b.sign({ kind: 'wall', lines: [{ text: 'PÁTIO B', size: 140, color: '#111' }], bg: '#e8c23a', w: 2.4, h: 1.1, pos: [39.7, 2.2, -10], rotY: -Math.PI / 2, px: [640, 300] });

  const sites = [b.site('A', 29, -5, 6, 6), b.site('B', 2, -16, 6, 5)];
  const V = (x: number, z: number) => new THREE.Vector3(x, 0, z);
  return assemble(b, {
    id: 'porto', name: 'Porto', mood: 'Porto ao anoitecer',
    spawns: [V(0, 32), V(-30, 2), V(18, -36), V(-6, -20)],
    teamSpawns: { a: [V(0, 33), V(-4, 34), V(4, 34), V(-8, 33), V(8, 33)], b: [V(18, -36), V(14, -36), V(-10, -35), V(-14, -36), V(10, -36)] },
    sites, bounds: new THREE.Box3(new THREE.Vector3(-S, 0, -S), new THREE.Vector3(S, 20, S)),
    lampColor: 0xffe9cc, look: PORTO_LOOK, sky: null,
  });
}

/** Contêineres empilhados: [x, z, nível, rotação]. Uma InstancedMesh para todos. */
export function containers(b: MapBuilder, list: [number, number, number, number][], palette: number[], CW = 6.06, CH = 2.6, CD = 2.44) {
  const cMat = b.mat(pbr(T.corrugated(3), { metalness: 0.55, roughness: 1 }), 'metal');
  const inst = new THREE.InstancedMesh(boxGeo(CW, CH, CD, 3), cMat, list.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
  list.forEach(([x, z, lvl, r], i) => {
    const y = lvl * CH + CH / 2;
    q.setFromAxisAngle(up, r);
    m4.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
    inst.setMatrixAt(i, m4);
    inst.setColorAt(i, col.setHex(palette[(i * 5 + lvl) % palette.length]));
    const rot = Math.abs(Math.sin(r)) > 0.5;
    const hx = (rot ? CD : CW) / 2, hz = (rot ? CW : CD) / 2;
    b.addCollider(new THREE.Box3(new THREE.Vector3(x - hx, y - CH / 2, z - hz), new THREE.Vector3(x + hx, y + CH / 2, z + hz)), 'metal');
  });
  inst.castShadow = inst.receiveShadow = true;
  inst.computeBoundingSphere();
  b.root.add(inst); b.shootables.push(inst);
}
