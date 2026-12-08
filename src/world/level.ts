import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as T from './textures';
import type { Surface } from './surfaces';
import type { MapLook } from './lighting';

// Mapa original "Porto": pátio de contêineres com armazém, ao entardecer.
// Toda a geometria estática é unida por material (poucas chamadas de desenho)
// e os contêineres usam InstancedMesh (uma chamada para todos).

export interface Level {
  colliders: THREE.Box3[];
  /** Colisores que só aproximam a forma (barris, sacos de areia): sem marca de tiro */
  approxColliders: Set<THREE.Box3>;
  /** Pontos de nascimento (pés) */
  spawns: THREE.Vector3[];
  /** Limites jogáveis (dentro dos muros) */
  bounds: THREE.Box3;
  /** Objetos que os tiros podem atingir */
  shootables: THREE.Object3D[];
  materials: THREE.Material[];
  root: THREE.Group;
  /** material de cada colisor (efeito e som do impacto) */
  surfaces: Map<THREE.Box3, Surface>;
  /** objetos destrutíveis (desenhados por world/destructibles.ts) */
  props: Props;
  /** posição das lâmpadas dos postes (cones de luz) */
  lamps: THREE.Vector3[];
  /** manchas de luz no chão sem cone (luz interna) */
  pools: THREE.Vector3[];
  /** cor de filme e neblina do mapa */
  look: MapLook;
}

/** Porto ao anoitecer: azul-petróleo, sombras frias, postes quentes */
export const PORTO_LOOK: MapLook = {
  saturate: 0.72, contrast: 1.14, brightness: 1.0, tint: '#1d4a58', tintOpacity: 0.32, vignette: 0.42,
  fogColor: 0x5d6f78, fogDensity: 0.011,
};

export interface Props {
  crates: THREE.Box3[];
  barrels: { box: THREE.Box3; color: number; explosive?: boolean }[];
  panes: THREE.Box3[];
  materials: { wood: THREE.MeshStandardMaterial; barrel: THREE.MeshStandardMaterial; glass: THREE.MeshStandardMaterial };
}

type Tex = T.PBRMaps;

function pbr(maps: Tex, opts: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ ...maps, normalScale: new THREE.Vector2(1, 1), ...opts });
}

/** Caixa com UV em metros (textura repete pelo tamanho real, sem esticar). */
export function boxGeo(w: number, h: number, d: number, tile: number) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const dims: [number, number][] = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k;
    uv.setXY(i, uv.getX(i) * dims[f][0] / tile, uv.getY(i) * dims[f][1] / tile);
  }
  return g;
}

export function buildLevel(): Level {
  const root = new THREE.Group();
  const colliders: THREE.Box3[] = [];
  const shootables: THREE.Object3D[] = [];
  const approxColliders = new Set<THREE.Box3>();
  const surfaces = new Map<THREE.Box3, Surface>();
  const props: Props = {
    crates: [], barrels: [], panes: [],
    materials: {
      wood: pbr(T.planks()),
      barrel: new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.55, roughness: 0.5 }),
      glass: new THREE.MeshStandardMaterial({ color: 0x7f9fb2, metalness: 0.4, roughness: 0.06, transparent: true, opacity: 0.62, envMapIntensity: 3 }),
    },
  };

  const mats = {
    concrete: pbr(T.concrete(), { color: 0xffffff }),
    blocks: pbr(T.blocks()),
    wood: pbr(T.planks()),
    sand: pbr(T.fabric()),
    roof: pbr(T.corrugated(9), { color: 0x8d949a, metalness: 0.6 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x2b2f33, metalness: 0.8, roughness: 0.45 }),
    paint: new THREE.MeshStandardMaterial({ color: 0xd9a92b, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x1b2a36, metalness: 0.9, roughness: 0.08 }),
    trim: new THREE.MeshStandardMaterial({ color: 0x8a1f1f, roughness: 0.6 }),
    lamp: new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffd9a0, emissiveIntensity: 9 }),
    strip: new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xcfe6ff, emissiveIntensity: 7 }),
    recess: new THREE.MeshStandardMaterial({ color: 0x0b0d0f, roughness: 0.9 }),
  };
  const floor = T.pavers();
  for (const t of [floor.map, floor.normalMap, floor.roughnessMap]) t.repeat.set(90 / 4, 90 / 4);
  const groundMat = pbr(floor);

  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const push = (m: THREE.Material, g: THREE.BufferGeometry) => { if (!parts.has(m)) parts.set(m, []); parts.get(m)!.push(g); };

  /** x,z = centro; y = base. */
  function box(x: number, y: number, z: number, w: number, h: number, d: number, m: THREE.Material, tile = 2, collide = true, rotY = 0) {
    const g = boxGeo(w, h, d, tile);
    if (rotY) g.rotateY(rotY);
    g.translate(x, y + h / 2, z);
    push(m, g);
    if (collide) {
      g.computeBoundingBox(); const b = g.boundingBox!.clone();
      colliders.push(b); surfaces.set(b, surfaceOf(m));
    }
  }
  function surfaceOf(m: THREE.Material): Surface {
    if (m === mats.wood) return 'wood';
    if (m === mats.metal || m === mats.roof) return 'metal';
    if (m === mats.sand) return 'sand';
    return 'concrete';
  }
  /** caixa de madeira destrutível; y = base */
  function crate(x: number, y: number, z: number, s: number) {
    const b = new THREE.Box3(new THREE.Vector3(x - s / 2, y, z - s / 2), new THREE.Vector3(x + s / 2, y + s, z + s / 2));
    colliders.push(b); surfaces.set(b, 'wood'); props.crates.push(b);
  }
  function barrel(x: number, z: number, color: number, explosive = false) {
    const r = 0.3, h = 0.9;
    const b = new THREE.Box3(new THREE.Vector3(x - r, 0, z - r), new THREE.Vector3(x + r, h, z + r));
    colliders.push(b); approxColliders.add(b); surfaces.set(b, 'metal'); props.barrels.push({ box: b, color, explosive });
  }
  /** vidro de janela (quebra) com fundo escuro atrás; nx/nz = direção para fora da parede */
  function pane(cx: number, cy: number, cz: number, w: number, h: number, nx: number, nz: number) {
    const alongX = nz !== 0;
    const pw = alongX ? w : 0.04, pd = alongX ? 0.04 : w;
    box(cx + nx * 0.01, cy - h / 2, cz + nz * 0.01, alongX ? w : 0.02, h, alongX ? 0.02 : w, mats.recess, 1, false);
    const c = new THREE.Vector3(cx + nx * 0.045, cy, cz + nz * 0.045);
    const b = new THREE.Box3().setFromCenterAndSize(c, new THREE.Vector3(pw, h, pd));
    colliders.push(b); surfaces.set(b, 'glass'); props.panes.push(b);
  }

  // --- Chão
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(90, 90).rotateX(-Math.PI / 2), groundMat);
  ground.receiveShadow = true; root.add(ground); shootables.push(ground);

  // --- Muros do perímetro
  const S = 40, WH = 3.6;
  box(0, 0, -S, 80.5, WH, 0.5, mats.blocks, 2.5); box(0, 0, S, 80.5, WH, 0.5, mats.blocks, 2.5);
  box(-S, 0, 0, 0.5, WH, 80, mats.blocks, 2.5); box(S, 0, 0, 0.5, WH, 80, mats.blocks, 2.5);
  for (let i = -36; i <= 36; i += 8) { // pilares
    box(i, 0, -S, 0.9, WH + 0.4, 0.9, mats.concrete, 2); box(i, 0, S, 0.9, WH + 0.4, 0.9, mats.concrete, 2);
    box(-S, 0, i, 0.9, WH + 0.4, 0.9, mats.concrete, 2); box(S, 0, i, 0.9, WH + 0.4, 0.9, mats.concrete, 2);
  }

  // --- Armazém (24 x 16, 7 m de altura) com portas
  const wx = 0, wz = -20, W = 24, D = 16, H = 7, t = 0.4;
  const zS = wz + D / 2, zN = wz - D / 2, xW = wx - W / 2, xE = wx + W / 2;
  // parede sul com portão de 6 m
  box(wx - 7.5, 0, zS, 9, H, t, mats.blocks, 2.5); box(wx + 7.5, 0, zS, 9, H, t, mats.blocks, 2.5);
  box(wx, 4.2, zS, 6, H - 4.2, t, mats.blocks, 2.5);
  // parede norte com porta pequena
  box(wx - 2, 0, zN, 20, H, t, mats.blocks, 2.5); box(wx + 10.9, 0, zN, 2.2, H, t, mats.blocks, 2.5);
  box(wx + 8.9, 2.4, zN, 1.8, H - 2.4, t, mats.blocks, 2.5);
  // paredes leste/oeste com porta de 2,5 m
  for (const x of [xW, xE]) {
    box(x, 0, wz - 4.6, t, H, 6.8, mats.blocks, 2.5); box(x, 0, wz + 4.6, t, H, 6.8, mats.blocks, 2.5);
    box(x, 2.8, wz, t, H - 2.8, 2.4, mats.blocks, 2.5);
  }
  box(wx, H, wz, W + 1.2, 0.25, D + 1.2, mats.roof, 4);
  // faixa de janelas e barrado vermelho (identidade do armazém)
  for (const sx of [-1, 1]) for (const z of [wz - 5.5, wz + 5.5]) pane(wx + sx * (W / 2 + t / 2), 5.15, z, 3.2, 1.1, sx, 0);
  for (let i = -8; i <= 8; i += 4) pane(wx + i, 5.15, zN - t / 2, 3.2, 1.1, 0, -1);
  box(wx, H - 0.5, zS + 0.22, W + 0.2, 0.5, 0.04, mats.trim, 1, false);
  box(wx, H - 0.5, zN - 0.22, W + 0.2, 0.5, 0.04, mats.trim, 1, false);
  for (const sx of [-1, 1]) box(wx + sx * (W / 2 + 0.22), H - 0.5, wz, 0.04, 0.5, D + 0.2, mats.trim, 1, false);
  // vigas e luminárias internas
  for (let i = -8; i <= 8; i += 4) {
    box(wx + i, H - 0.6, wz, 0.3, 0.5, D - 0.4, mats.metal, 2, false);
    box(wx + i, H - 0.75, wz, 0.25, 0.08, 5, mats.strip, 2, false);
  }
  // mezanino com escada
  box(wx - 7, 3, wz - 4.5, 9, 0.3, 6, mats.concrete, 2);
  for (let s = 0; s < 10; s++) box(wx + 1.3 - s * 0.4, s * 0.3, wz - 2.5, 0.4, 0.3, 1.6, mats.concrete, 2);
  box(wx - 7, 3.3, wz - 1.55, 9, 1, 0.1, mats.metal, 2); // guarda-corpo
  box(wx - 2.55, 3.3, wz - 6, 0.1, 1, 3, mats.metal, 2);
  // caixas dentro
  for (const [x, z, s] of [[-8, -15, 1.2], [-6.6, -15, 1.2], [-7.3, -15, 1.2], [6, -24, 1.4], [7.6, -24, 1.4], [6.8, -22.5, 1.4], [8, -16, 1.1]] as const)
    crate(wx + x, 0, z, s);
  crate(-7.3, 1.2, -15, 1.1); crate(6.8, 1.4, -24, 1.3);

  // --- Pátio central: sacos de areia, barris, caixas, faixas pintadas
  const sandbagWall = (x: number, z: number, len: number, rot: number) => {
    const g = new THREE.CapsuleGeometry(0.22, 0.4, 4, 8).rotateZ(Math.PI / 2);
    for (let row = 0; row < 3; row++) for (let i = 0; i < Math.floor(len / 0.82); i++) {
      const off = -len / 2 + i * 0.82 + (row % 2) * 0.41 + 0.4;
      const p = new THREE.Vector3(off, 0.2 + row * 0.36, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), rot);
      const c = g.clone().scale(1, 0.75, 1.15).rotateY(rot + (Math.sin(i * 7 + row) * 0.06));
      c.translate(x + p.x, p.y, z + p.z); push(mats.sand, c);
    }
    const hl = len / 2, along = Math.abs(Math.cos(rot)) > 0.5;
    const b = new THREE.Box3(new THREE.Vector3(x - (along ? hl : 0.35), 0, z - (along ? 0.35 : hl)), new THREE.Vector3(x + (along ? hl : 0.35), 1.1, z + (along ? 0.35 : hl)));
    colliders.push(b); approxColliders.add(b); surfaces.set(b, 'sand');
  };
  sandbagWall(-6, 4, 5, 0); sandbagWall(6, 9, 5, 0); sandbagWall(-14, 14, 4, Math.PI / 2); sandbagWall(2, 20, 6, 0); sandbagWall(-2, -4, 4, 0);
  for (const [x, z, red] of [[-9, 2, 0], [-9.7, 2.6, 1], [12, 16, 0], [12.7, 16.4, 0], [-18, -2, 1], [3, 29, 0], [-30, 30, 1], [-29.3, 30.5, 0], [2.4, 11.6, 1], [-17.2, 21, 1]])
    barrel(x, z, red ? 0x8a2a1c : 0x1f4d7a, red === 1); // vermelhos explodem
  for (const [x, z, s] of [[0, 10, 1.3], [1.3, 10.2, 1.3], [0.6, 10.1, 1.1], [-20, 22, 1.4], [-18.6, 22, 1.4], [16, 2, 1.2], [-24, -6, 1.3], [24, 30, 1.3], [-4, 30, 1.2]] as const)
    crate(x, 0, z, s);
  crate(0.6, 1.3, 10.1, 1); crate(-19.3, 1.4, 22, 1.2);
  // faixas amarelas no chão (sem colisão)
  for (let z = -2; z <= 36; z += 4) box(-0.0, 0, z, 0.15, 0.01, 2.2, mats.paint, 1, false);
  box(0, 0, -11.2, 7, 0.01, 0.15, mats.paint, 1, false);
  for (let x = -36; x <= -22; x += 3.5) box(x, 0, 6, 0.12, 0.01, 6.6, mats.paint, 1, false);

  // --- Postes de luz
  const lamps: THREE.Vector3[] = [];
  for (const [x, z] of [[-14, 6], [14, 6], [-14, 28], [14, 28], [0, -38.6], [-30, -30]]) {
    lamps.push(new THREE.Vector3(x, 6.2, z + 1.1));
    box(x, 0, z, 0.22, 6.5, 0.22, mats.metal, 2);
    box(x, 6.4, z + 0.6, 0.16, 0.16, 1.3, mats.metal, 2, false);
    box(x, 6.25, z + 1.1, 0.5, 0.12, 0.3, mats.lamp, 1, false);
  }

  // --- Une a geometria estática: um mesh por material
  for (const [m, geos] of parts) {
    const merged = mergeGeometries(geos.map((g) => g.index ? g.toNonIndexed() : g));
    geos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, m);
    const emissive = m === mats.lamp || m === mats.strip || m === mats.paint || m === mats.recess || m === mats.trim;
    mesh.castShadow = !emissive; mesh.receiveShadow = true;
    root.add(mesh); shootables.push(mesh);
  }

  // --- Contêineres (InstancedMesh: 1 chamada de desenho para todos)
  const CW = 6.06, CH = 2.6, CD = 2.44;
  const cont: [number, number, number, number][] = []; // x, z, nível, rotação
  for (let i = 0; i < 6; i++) { cont.push([24, -30 + i * 4.2, 0, 0]); if (i % 2 === 0) cont.push([24, -30 + i * 4.2, 1, 0]); }
  for (let i = 0; i < 5; i++) { cont.push([33, -28 + i * 3.2, 0, 0]); cont.push([33, -28 + i * 3.2, 1, 0]); if (i === 2) cont.push([33, -28 + i * 3.2, 2, 0]); }
  for (let i = 0; i < 4; i++) cont.push([28 - (i % 2) * 3, 10 + i * 6.5, 0, Math.PI / 2]);
  cont.push([28, 10, 1, Math.PI / 2]);
  for (let i = 0; i < 4; i++) cont.push([-34, -24 + i * 3, 0, 0]);
  cont.push([-34, -21, 1, 0]); cont.push([-26, 22, 0, Math.PI / 2]); cont.push([-31, 34, 0, 0]); cont.push([-22, -32, 0, 0.0]);
  const palette = [0x8c3b2a, 0x51603f, 0x3f5d73, 0xa78445, 0x7b7f82, 0x3b6e66];
  const cMaps = T.corrugated(3);
  const cMat = pbr(cMaps, { metalness: 0.55, roughness: 1 });
  const cGeo = boxGeo(CW, CH, CD, 3);
  const inst = new THREE.InstancedMesh(cGeo, cMat, cont.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
  cont.forEach(([x, z, lvl, r], i) => {
    const y = lvl * CH + CH / 2;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r);
    m4.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
    inst.setMatrixAt(i, m4);
    inst.setColorAt(i, col.setHex(palette[(i * 5 + lvl) % palette.length]));
    const rot = Math.abs(Math.sin(r)) > 0.5;
    const hx = (rot ? CD : CW) / 2, hz = (rot ? CW : CD) / 2;
    const cb = new THREE.Box3(new THREE.Vector3(x - hx, y - CH / 2, z - hz), new THREE.Vector3(x + hx, y + CH / 2, z + hz));
    colliders.push(cb); surfaces.set(cb, 'metal');
  });
  inst.castShadow = inst.receiveShadow = true;
  inst.computeBoundingSphere();
  root.add(inst); shootables.push(inst);

  // --- Luz interna do armazém: só manchas de luz no chão sob as calhas
  // (luzes pontuais de verdade custavam ~40% do quadro em todo o mapa)
  const pools = [-6, 6].map((x) => new THREE.Vector3(x, 0, wz));

  // --- Sombras de contato: mancha escura suave na base de tudo que toca o chão.
  // Dá "peso" aos objetos sem o custo da oclusão de ambiente em tempo real.
  const blobs: THREE.BufferGeometry[] = [];
  const sz = new THREE.Vector3(), ct = new THREE.Vector3();
  // objetos destrutíveis ficam de fora: a mancha ficaria no chão depois que quebram
  const movable = new Set<THREE.Box3>([...props.crates, ...props.barrels.map((b) => b.box), ...props.panes]);
  for (const c of colliders) {
    if (c.min.y > 0.05 || movable.has(c)) continue;
    c.getSize(sz); c.getCenter(ct);
    const g = new THREE.PlaneGeometry(sz.x + 1.1, sz.z + 1.1).rotateX(-Math.PI / 2);
    g.translate(ct.x, 0.006, ct.z); blobs.push(g);
  }
  // depthWrite + mesma altura: onde duas manchas se cruzam a segunda falha no teste
  // de profundidade, então elas não somam (não fica preto nas junções).
  const blobMat = new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: T.softRect(), transparent: true, opacity: 0.55, depthWrite: true, depthFunc: THREE.LessDepth, polygonOffset: true, polygonOffsetFactor: -1, fog: true });
  const contact = new THREE.Mesh(mergeGeometries(blobs), blobMat);
  blobs.forEach((g) => g.dispose());
  contact.renderOrder = 1;
  root.add(contact);

  const materials = [...Object.values(mats), groundMat, cMat, blobMat];
  const spawns = [new THREE.Vector3(0, 0, 32), new THREE.Vector3(-30, 0, 2), new THREE.Vector3(18, 0, -36), new THREE.Vector3(-6, 0, -20)];
  const bounds = new THREE.Box3(new THREE.Vector3(-S, 0, -S), new THREE.Vector3(S, 20, S));
  return { colliders, approxColliders, shootables, materials, root, spawns, bounds, surfaces, props, lamps, pools, look: PORTO_LOOK };
}
