import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { gunTextures } from './gunTextures';

// Modelos 3D originais de todas as armas do catálogo, montados por código
// (perfis extrudados, caixas arredondadas, cilindros e tornos) e texturizados
// com mapas procedurais (aço escovado, polímero granulado, madeira).
// Usados pelo jogo (arma na mão) e pelo lobby (personagem e Armazém).
//
// Desempenho: as peças de cada arma são fundidas por material, então uma arma
// inteira vira ~5 a 8 desenhos, não dezenas. Materiais e texturas são
// divididos por todas as armas (criados uma vez).
//
// Convenção: metros, cano para -Z, +Y para cima, origem perto do centro do
// receptor. `rest` é onde a arma fica na tela (relativo à câmera da arma).

export type GunAction = 'bolt' | 'pump' | 'slide' | 'none';

export interface GunModel {
  id: string;
  group: THREE.Group;
  /** boca do cano, no espaço do modelo */
  muzzle: THREE.Vector3;
  /** janela de ejeção, no espaço do modelo */
  ejector: THREE.Vector3;
  /** peça que se move no tiro (ferrolho, bomba ou ferrolho da pistola) */
  slide: THREE.Object3D;
  action: GunAction;
  /** carregador (sai na recarga) */
  mag: THREE.Object3D | null;
  /** posição de descanso na tela (relativa à câmera) */
  rest: THREE.Vector3;
  /** quanto o modelo recua no tiro */
  kickBack: number;
  /** ponto da mira (alça/ponto vermelho/luneta), no espaço do modelo */
  sight: THREE.Vector3;
  /** mirando: distância do olho até o ponto da mira (unidades da câmera da arma) */
  aimDist: number;
  /** onde as mãos seguram (o lobby leva as mãos do personagem até aqui) */
  anchors: { grip: THREE.Object3D; guard: THREE.Object3D; mag: THREE.Object3D };
  /** libera as geometrias (materiais e texturas são compartilhados) */
  dispose(): void;
}

// ---------------------------------------------------------------- materiais

type Finish =
  | 'steel' | 'blued' | 'silver' | 'black' | 'olive' | 'tan' | 'gray' | 'amber' | 'wood' | 'rubber'
  | 'lens' | 'glow' | 'glass' | 'brass' | 'od' | 'flash' | 'smoke' | 'band';

const mats = new Map<Finish, THREE.Material>();

function material(f: Finish): THREE.Material {
  let m = mats.get(f);
  if (m) return m;
  const t = gunTextures();
  const metal = (color: number, metalness: number, rough = 1) =>
    new THREE.MeshStandardMaterial({ color, metalness, roughness: rough, map: t.metal.map, roughnessMap: t.metal.roughnessMap, normalMap: t.metal.normalMap, normalScale: new THREE.Vector2(0.35, 0.35) });
  const poly = (color: number, rough = 1) =>
    new THREE.MeshStandardMaterial({ color, metalness: 0.05, roughness: rough, map: t.poly.map, roughnessMap: t.poly.roughnessMap, normalMap: t.poly.normalMap, normalScale: new THREE.Vector2(0.5, 0.5) });
  switch (f) {
    case 'steel': m = metal(0x5a5d62, 0.9); break;
    case 'blued': m = metal(0x24272c, 0.82); break;
    case 'silver': m = metal(0xc4c6c9, 1, 0.75); break;
    case 'brass': m = metal(0xb8924a, 1, 0.7); break;
    case 'black': m = poly(0x232427); break;
    case 'olive': m = poly(0x4b5236); break;
    case 'tan': m = poly(0x9a8361); break;
    case 'gray': m = poly(0x5a5e63); break;
    case 'amber': m = poly(0x7d6c4a, 0.8); break;
    case 'rubber': m = poly(0x121212, 1.2); break;
    case 'od': m = poly(0x434a2e, 0.9); break;
    case 'flash': m = metal(0x8d9397, 0.55, 1.1); break;
    case 'smoke': m = metal(0x5d6656, 0.35, 1.2); break;
    case 'band': m = poly(0xc9a227, 0.8); break;
    case 'wood': m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, map: t.wood.map, roughnessMap: t.wood.roughnessMap, normalMap: t.wood.normalMap, normalScale: new THREE.Vector2(0.4, 0.4) }); break;
    case 'lens': m = new THREE.MeshStandardMaterial({ color: 0x0b1a24, metalness: 1, roughness: 0.06, emissive: 0x061820 }); break;
    case 'glow': m = new THREE.MeshBasicMaterial({ color: 0xff3020, toneMapped: false, side: THREE.DoubleSide }); break;
    // vidro da mira holográfica: quase transparente, um leve tom azulado
    case 'glass': m = new THREE.MeshStandardMaterial({ color: 0x9fd6ff, metalness: 0, roughness: 0.05, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }); break;
  }
  mats.set(f, m!);
  return m!;
}

// ---------------------------------------------------------------- geometria

const UV_TILE = 1 / 0.18; // uma repetição da textura a cada 18 cm

/** UV por projeção de caixa: densidade igual em todas as peças, veio ao longo do cano. */
function boxUV(g: THREE.BufferGeometry) {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const uv = new Float32Array(p.count * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    for (let k = 0; k < 3; k++) {
      const x = p.getX(i + k), y = p.getY(i + k), z = p.getZ(i + k);
      const [u, v] = ax >= ay && ax >= az ? [z, y] : ay >= az ? [z, x] : [x, y];
      uv[(i + k) * 2] = u * UV_TILE; uv[(i + k) * 2 + 1] = v * UV_TILE;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

const box = (w: number, h: number, d: number, r = 0.004) => {
  const rr = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4);
  return rr > 0.0008 ? new RoundedBoxGeometry(w, h, d, 2, rr) : new THREE.BoxGeometry(w, h, d);
};
/** cilindro deitado no eixo z */
const cyl = (r: number, len: number, seg = 16, r2 = r) => new THREE.CylinderGeometry(r2, r, len, seg).rotateX(Math.PI / 2);
const ring = (r: number, tube: number, seg = 16) => new THREE.TorusGeometry(r, tube, 6, seg);

/**
 * Perfil lateral extrudado na largura: pontos [z, y] (contorno da peça vista de lado).
 * Furos opcionais (coronha vazada, empunhadura de polegar).
 */
function profile(pts: [number, number][], width: number, holes: [number, number][][] = [], bevel = 0.003) {
  const s = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  for (const h of holes) s.holes.push(new THREE.Path(h.map(([z, y]) => new THREE.Vector2(z, y))));
  const depth = Math.max(0.001, width - bevel * 2);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 4 });
  // forma no plano (z, y), extrusão para +x, centrada
  g.rotateY(-Math.PI / 2).translate(depth / 2, 0, 0);
  return g;
}

/** retângulo arredondado em pontos (para furos) */
const slot = (z0: number, z1: number, y0: number, y1: number): [number, number][] => [[z0, y0], [z1, y0], [z1, y1], [z0, y1]];

type Target = 'root' | 'slide' | 'mag';

class Kit {
  readonly group = new THREE.Group();
  readonly slide = new THREE.Group();
  readonly magGroup = new THREE.Group();
  private parts = new Map<Target, Map<Finish, THREE.BufferGeometry[]>>();
  private geos: THREE.BufferGeometry[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);
  anchors = { grip: new THREE.Object3D(), guard: new THREE.Object3D(), mag: new THREE.Object3D() };
  hasMag = false;

  constructor() { this.group.add(this.slide, this.magGroup); }

  put(g: THREE.BufferGeometry, f: Finish, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, to: Target = 'root') {
    g.applyMatrix4(this.m.compose(this.v.set(x, y, z), this.q.setFromEuler(this.e.set(rx, ry, rz)), this.one));
    if (to === 'mag') this.hasMag = true;
    let byMat = this.parts.get(to);
    if (!byMat) this.parts.set(to, (byMat = new Map()));
    const list = byMat.get(f) ?? [];
    list.push(g); byMat.set(f, list);
    return this;
  }

  grip(x: number, y: number, z: number) { this.anchors.grip.position.set(x, y, z); return this; }
  guard(x: number, y: number, z: number) { this.anchors.guard.position.set(x, y, z); return this; }
  magAt(x: number, y: number, z: number) { this.anchors.mag.position.set(x, y, z); return this; }

  finish(id: string, o: Omit<GunModel, 'id' | 'group' | 'slide' | 'mag' | 'anchors' | 'dispose' | 'aimDist'> & { aimDist?: number }, scale: number): GunModel {
    const targets: Record<Target, THREE.Object3D> = { root: this.group, slide: this.slide, mag: this.magGroup };
    for (const [to, byMat] of this.parts) {
      for (const [f, list] of byMat) {
        const flat = list.map((g) => {
          const n = g.index ? g.toNonIndexed() : g;
          if (n !== g) g.dispose();
          for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal') n.deleteAttribute(k);
          boxUV(n);
          return n;
        });
        const merged = mergeGeometries(flat, false)!;
        for (const g of flat) g.dispose();
        this.geos.push(merged);
        const mesh = new THREE.Mesh(merged, material(f));
        mesh.name = `${id}:${to}:${f}`;
        targets[to].add(mesh);
      }
    }
    this.group.add(this.anchors.grip, this.anchors.guard, this.anchors.mag);
    this.group.scale.setScalar(scale);
    this.group.name = id;
    const geos = this.geos;
    return {
      id, group: this.group, slide: this.slide, mag: this.hasMag ? this.magGroup : null, anchors: this.anchors, ...o, aimDist: o.aimDist ?? AIM_IRON,
      dispose() { for (const g of geos) g.dispose(); geos.length = 0; },
    };
  }
}

// ---------------------------------------------------------------- peças

/** trilho com dentes (z0 atrás, z1 na frente: z1 < z0) */
function rail(k: Kit, z0: number, z1: number, y: number, f: Finish = 'blued', w = 0.022) {
  const len = z0 - z1, mid = (z0 + z1) / 2;
  k.put(box(w, 0.008, len, 0.002), f, 0, y, mid);
  const n = Math.floor(len / 0.01);
  for (let i = 0; i < n; i += 2) k.put(new THREE.BoxGeometry(w + 0.004, 0.005, 0.005), f, 0, y + 0.006, z1 + 0.005 + i * 0.01);
}

function ironSights(k: Kit, zRear: number, zFront: number, y: number, f: Finish = 'blued') {
  k.put(box(0.026, 0.02, 0.022, 0.002), f, 0, y + 0.01, zRear);
  k.put(new THREE.BoxGeometry(0.006, 0.012, 0.004), f, -0.008, y + 0.024, zRear);
  k.put(new THREE.BoxGeometry(0.006, 0.012, 0.004), f, 0.008, y + 0.024, zRear);
  k.put(box(0.018, 0.016, 0.02, 0.002), f, 0, y + 0.008, zFront);
  k.put(new THREE.BoxGeometry(0.004, 0.018, 0.004), f, 0, y + 0.024, zFront);
}

/**
 * Mira holográfica (ponto vermelho): base no trilho, moldura retangular aberta,
 * vidro fino e retículo (anel + ponto) que brilha no vidro. Aberta atrás e na
 * frente, então dá para olhar através dela quando mira de perto.
 * y = topo do trilho; retorna a altura do centro da janela.
 */
// Ainda não usada: fica pronta para a personalização de mira (por enquanto só alça e massa).
export function redDot(k: Kit, z: number, y: number) {
  const W = 0.036, H = 0.028, T = 0.0045, D = 0.022;
  const by = y + 0.006;                       // topo da base
  const cy = by + H / 2;                      // centro da janela
  k.put(box(0.034, 0.012, 0.064, 0.003), 'blued', 0, y, z);                            // base / trava
  k.put(box(0.012, 0.008, 0.02, 0.002), 'steel', 0.021, y - 0.002, z + 0.012);          // alavanca da trava
  k.put(box(W + T * 2, 0.006, D + 0.012, 0.002), 'blued', 0, by - 0.003, z);           // fundo da moldura
  for (const s of [-1, 1]) k.put(box(T, H + T, D, 0.0015), 'blued', s * (W + T) / 2, cy + T / 2, z); // laterais
  k.put(box(W + T * 2, T, D, 0.0015), 'blued', 0, by + H + T / 2, z);                  // teto
  k.put(box(0.014, 0.005, 0.02, 0.0015), 'blued', W / 2 + T + 0.002, cy, z + 0.008);    // botões
  k.put(new THREE.PlaneGeometry(W, H), 'glass', 0, cy, z - D * 0.3);
  // retículo: anel e ponto, logo atrás do vidro (lado do olho)
  k.put(new THREE.RingGeometry(0.0042, 0.0052, 28), 'glow', 0, cy, z - D * 0.3 + 0.0006);
  k.put(new THREE.CircleGeometry(0.0009, 10), 'glow', 0, cy, z - D * 0.3 + 0.0006);
  return cy;
}

/** distância do olho mirando: holográfica bem perto (janela grande), alça e massa um pouco mais longe */
export const AIM_HOLO = 0.072;
const AIM_IRON = 0.15;
const AIM_PISTOL = 0.2;

/** luneta com anéis, torres e lentes; retorna a altura do eixo */
function scope(k: Kit, z: number, y: number, len: number, r = 0.016, obj = 0.026) {
  const ay = y + obj + 0.012;
  k.put(cyl(r, len * 0.5, 20), 'blued', 0, ay, z);
  k.put(cyl(obj, len * 0.26, 20, r), 'blued', 0, ay, z - len * 0.36);       // objetiva (frente)
  k.put(cyl(r * 1.35, len * 0.22, 20, r), 'blued', 0, ay, z + len * 0.35);  // ocular (atrás)
  k.put(cyl(obj - 0.003, 0.004, 20), 'lens', 0, ay, z - len * 0.495);
  k.put(cyl(r * 1.25, 0.004, 20), 'lens', 0, ay, z + len * 0.465);
  k.put(new THREE.CylinderGeometry(0.008, 0.008, 0.016, 10), 'blued', 0, ay + r + 0.006, z);
  k.put(new THREE.CylinderGeometry(0.008, 0.008, 0.016, 10).rotateZ(Math.PI / 2), 'blued', r + 0.006, ay, z);
  for (const dz of [-0.22, 0.2]) {
    k.put(ring(r + 0.002, 0.004, 18), 'blued', 0, ay, z + len * dz);
    k.put(box(0.018, ay - y - r, 0.02, 0.002), 'blued', 0, y + (ay - y - r) / 2, z + len * dz);
  }
  return ay;
}

function barrel(k: Kit, zStart: number, len: number, r: number, y = 0.012, f: Finish = 'blued') {
  k.put(cyl(r, len, 14), f, 0, y, zStart - len / 2);
  return zStart - len;
}

/** quebra-chamas / freio / supressor na ponta; retorna a nova ponta */
function muzzleDevice(k: Kit, type: 'brake' | 'flash' | 'suppressor' | 'slant', z: number, r: number, y = 0.012) {
  if (type === 'suppressor') {
    k.put(cyl(r * 2.1, 0.16, 18), 'black', 0, y, z - 0.08);
    k.put(cyl(r * 2.15, 0.01, 18), 'blued', 0, y, z - 0.003);
    return z - 0.16;
  }
  if (type === 'brake') {
    k.put(box(r * 3, r * 2.2, 0.06, 0.003), 'blued', 0, y, z - 0.03);
    for (const dz of [0.012, 0.03, 0.048]) k.put(new THREE.BoxGeometry(r * 3.1, r * 1.2, 0.006), 'rubber', 0, y, z - dz);
    return z - 0.06;
  }
  if (type === 'slant') {
    k.put(cyl(r * 1.45, 0.055, 12), 'blued', 0, y, z - 0.027);
    k.put(new THREE.BoxGeometry(r * 1.6, r * 0.9, 0.02), 'rubber', 0, y + r * 0.9, z - 0.035, 0.6);
    return z - 0.055;
  }
  k.put(cyl(r * 1.4, 0.05, 12), 'blued', 0, y, z - 0.025);
  for (let i = 0; i < 4; i++) k.put(new THREE.BoxGeometry(0.003, r * 2.9, 0.03), 'rubber', 0, y, z - 0.03, 0, 0, (i * Math.PI) / 4);
  return z - 0.05;
}

/** empunhadura inclinada (perfil) com guarda-mato e gatilho; z = topo da frente */
function pistolGrip(k: Kit, z: number, y: number, f: Finish, len = 0.11, w = 0.032) {
  const rake = len * 0.35;
  k.put(profile([[z, y], [z + 0.04, y], [z + 0.04 + rake + 0.008, y - len], [z + rake - 0.004, y - len - 0.004], [z + rake * 0.4, y - len * 0.5], [z - 0.002, y - 0.02]], w), f);
  // guarda-mato e gatilho
  k.put(box(0.006, 0.006, 0.06, 0.002), 'blued', 0, y - 0.035, z - 0.028);
  k.put(box(0.006, 0.03, 0.006, 0.002), 'blued', 0, y - 0.02, z - 0.058);
  k.put(box(0.005, 0.024, 0.006, 0.002), 'steel', 0, y - 0.018, z - 0.022, 0.25);
  k.grip(0, y - len * 0.45, z + rake * 0.6 + 0.02);
}

/** carregador curvo (perfil banana) */
function magCurved(k: Kit, zBack: number, y: number, len: number, depth: number, curve: number, w = 0.028, f: Finish = 'blued') {
  const pts: [number, number][] = [];
  const N = 8;
  for (let i = 0; i <= N; i++) { const t = i / N; pts.push([zBack - depth - curve * t * t - depth * 0.15 * t, y - len * t]); }
  for (let i = N; i >= 0; i--) { const t = i / N; pts.push([zBack - curve * t * t + 0.004 * t, y - len * t * 1.02]); }
  k.put(profile(pts, w, [], 0.002), f, 0, 0, 0, 0, 0, 0, 'mag');
  // ribs laterais
  for (let i = 1; i < 4; i++) {
    const t = i / 4;
    k.put(new THREE.BoxGeometry(w + 0.003, 0.004, depth * 0.8), f, 0, y - len * t, zBack - depth / 2 - curve * t * t, 0.15 * t, 0, 0, 'mag');
  }
  k.magAt(0, y - len * 0.55, zBack - depth / 2 - curve * 0.3);
}

function magStraight(k: Kit, z: number, y: number, len: number, depth: number, w = 0.026, f: Finish = 'blued', tilt = 0.1) {
  k.put(box(w, len, depth, 0.003), f, 0, y - len / 2, z + Math.sin(tilt) * len / 2, tilt, 0, 0, 'mag');
  k.put(box(w + 0.006, 0.012, depth + 0.008, 0.003), 'black', 0, y - len - 0.004, z + Math.sin(tilt) * len, tilt, 0, 0, 'mag');
  k.magAt(0, y - len * 0.6, z + Math.sin(tilt) * len * 0.6);
}

function bipod(k: Kit, z: number, y: number, folded = true) {
  k.put(box(0.03, 0.02, 0.03, 0.004), 'blued', 0, y, z);
  for (const s of [-1, 1]) {
    if (folded) k.put(cyl(0.005, 0.17, 8), 'blued', s * 0.012, y - 0.012, z + 0.09, 0, 0, 0);
    else k.put(new THREE.CylinderGeometry(0.005, 0.005, 0.2, 8), 'blued', s * 0.04, y - 0.1, z, 0, 0, s * 0.35);
  }
}

function trigger(k: Kit, z: number, y: number) {
  k.put(box(0.006, 0.006, 0.055, 0.002), 'blued', 0, y - 0.03, z - 0.03);
  k.put(box(0.005, 0.024, 0.006, 0.002), 'steel', 0, y - 0.016, z - 0.025, 0.25);
}

// ---------------------------------------------------------------- armas

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const LONG_REST = V(0.15, -0.145, -0.4);

type Builder = () => GunModel;

const BUILDERS: Record<string, Builder> = {
  // ---------- Fuzis
  /** fuzil pesado de madeira e aço estampado */
  rifle() {
    const k = new Kit();
    k.put(box(0.05, 0.062, 0.34, 0.006), 'blued', 0, -0.006, 0);
    k.put(box(0.046, 0.026, 0.3, 0.011), 'blued', 0, 0.026, 0.015);                  // tampa
    k.put(box(0.03, 0.022, 0.05, 0.003), 'blued', 0, 0.034, -0.15);                   // base da alça
    k.put(box(0.052, 0.05, 0.2, 0.012), 'wood', 0, -0.008, -0.27);                    // guarda-mão
    k.put(box(0.04, 0.026, 0.16, 0.01), 'wood', 0, 0.03, -0.27);                      // guarda-mão de cima
    k.put(cyl(0.009, 0.1, 10), 'blued', 0, 0.03, -0.4);                               // tubo de gás
    const end = barrel(k, -0.37, 0.25, 0.010);
    k.put(box(0.016, 0.03, 0.02, 0.003), 'blued', 0, 0.03, -0.585);                  // base da massa
    k.put(ring(0.012, 0.002, 14).rotateY(Math.PI / 2), 'blued', 0, 0.05, -0.585);
    k.put(new THREE.BoxGeometry(0.003, 0.02, 0.003), 'blued', 0, 0.048, -0.585);
    k.put(new THREE.BoxGeometry(0.024, 0.008, 0.03), 'blued', 0, 0.05, -0.15);         // alça
    const tip = muzzleDevice(k, 'slant', end, 0.011);
    magCurved(k, 0.0, -0.035, 0.19, 0.055, 0.07);
    pistolGrip(k, 0.06, -0.035, 'black', 0.11);
    k.put(profile([[0.16, 0.025], [0.16, -0.036], [0.43, -0.1], [0.44, -0.1], [0.44, 0.032], [0.4, 0.036], [0.3, 0.032]], 0.042), 'wood');
    k.put(box(0.046, 0.14, 0.014, 0.004), 'rubber', 0, -0.034, 0.447, -0.2);
    k.put(box(0.012, 0.012, 0.04, 0.003), 'steel', 0.032, 0.022, 0.08, 0, 0, 0, 'slide'); // alavanca
    k.guard(0, -0.045, -0.27);
    return k.finish('rifle', { muzzle: V(0, 0.012, tip), ejector: V(0.03, 0.02, 0.03), action: 'bolt', rest: LONG_REST.clone(), kickBack: 0.045, sight: V(0, 0.054, -0.15) }, 0.68);
  },
  /** carabina de trilhos, coronha regulável e ponto vermelho */
  'rifle-c4'() {
    const k = new Kit();
    k.put(box(0.042, 0.05, 0.24, 0.004), 'blued', 0, 0.008, 0.02);                   // receptor de cima
    k.put(box(0.038, 0.044, 0.17, 0.006), 'blued', 0, -0.035, 0.03);                 // de baixo
    k.put(box(0.046, 0.03, 0.06, 0.004), 'blued', 0, -0.045, -0.04);                  // poço do carregador
    rail(k, 0.13, -0.4, 0.037);
    k.put(box(0.056, 0.056, 0.28, 0.01), 'tan', 0, 0.006, -0.25);                     // guarda-mão
    for (let i = 0; i < 6; i++) k.put(box(0.058, 0.01, 0.028, 0.003), 'black', 0, 0.006, -0.15 - i * 0.04);
    const end = barrel(k, -0.39, 0.13, 0.009);
    const tip = muzzleDevice(k, 'flash', end, 0.009);
    magCurved(k, -0.012, -0.056, 0.17, 0.05, 0.02, 0.026);
    pistolGrip(k, 0.07, -0.05, 'tan', 0.1);
    k.put(cyl(0.015, 0.2, 14), 'blued', 0, 0.0, 0.24);                                // tubo da coronha
    k.put(profile([[0.24, 0.03], [0.36, 0.036], [0.4, 0.04], [0.4, -0.085], [0.37, -0.085], [0.3, -0.02], [0.24, -0.012]], 0.04, [slot(0.3, 0.36, -0.005, 0.02)]), 'tan');
    k.put(box(0.044, 0.13, 0.012, 0.004), 'rubber', 0, -0.022, 0.405);
    k.put(box(0.03, 0.008, 0.03, 0.002), 'black', 0, 0.03, 0.12, 0, 0, 0, 'slide');    // manejo
    ironSights(k, 0.08, -0.36, 0.045);
    k.guard(0, -0.03, -0.25);
    return k.finish('rifle-c4', { muzzle: V(0, 0.012, tip), ejector: V(0.028, 0.012, 0.03), action: 'bolt', rest: LONG_REST.clone(), kickBack: 0.04, sight: V(0, 0.073, 0.08) }, 0.68);
  },
  /** fuzil de polímero oliva com alça de transporte e pente translúcido */
  'rifle-g5'() {
    const k = new Kit();
    k.put(box(0.05, 0.075, 0.44, 0.012), 'olive', 0, -0.004, -0.05);
    k.put(profile([[0.08, 0.03], [0.06, 0.075], [-0.2, 0.075], [-0.22, 0.03], [-0.19, 0.03], [-0.18, 0.06], [0.04, 0.06], [0.05, 0.03]], 0.03), 'olive'); // alça de transporte
    for (let i = 0; i < 4; i++) k.put(box(0.052, 0.014, 0.03, 0.003), 'black', 0, -0.01, -0.2 - i * 0.04);
    const end = barrel(k, -0.27, 0.24, 0.0095);
    const tip = muzzleDevice(k, 'flash', end, 0.0095);
    k.put(new THREE.BoxGeometry(0.004, 0.016, 0.004), 'blued', 0, 0.085, -0.2);
    magStraight(k, -0.03, -0.042, 0.17, 0.052, 0.028, 'amber', 0.14);
    pistolGrip(k, 0.07, -0.04, 'black', 0.11);
    k.put(profile([[0.17, 0.03], [0.46, 0.02], [0.46, -0.1], [0.42, -0.1], [0.2, -0.03], [0.17, -0.03]], 0.036, [[[0.24, 0.005], [0.42, 0.0], [0.42, -0.07], [0.38, -0.07]]]), 'black');
    k.put(box(0.012, 0.012, 0.04, 0.003), 'black', 0, 0.072, 0.05, 0, 0, 0, 'slide');
    k.guard(0, -0.045, -0.25);
    return k.finish('rifle-g5', { muzzle: V(0, 0.012, tip), ejector: V(0.03, 0.02, 0.0), action: 'bolt', rest: LONG_REST.clone(), kickBack: 0.04, sight: V(0, 0.082, 0.0) }, 0.66);
  },
  /** bullpup curto com alça longa */
  'rifle-f3'() {
    const k = new Kit();
    k.put(profile([[0.3, 0.03], [-0.24, 0.03], [-0.26, 0.0], [-0.26, -0.05], [0.0, -0.05], [0.07, -0.035], [0.3, -0.05], [0.32, -0.1], [0.36, -0.1], [0.36, 0.02]], 0.056), 'black');
    k.put(profile([[0.24, 0.03], [0.2, 0.085], [-0.18, 0.085], [-0.22, 0.03], [-0.18, 0.03], [-0.16, 0.068], [0.17, 0.068], [0.2, 0.03]], 0.026), 'black'); // alça
    k.put(box(0.06, 0.02, 0.2, 0.006), 'olive', 0, -0.01, -0.12);
    const end = barrel(k, -0.26, 0.2, 0.0095);
    const tip = muzzleDevice(k, 'flash', end, 0.0095);
    k.put(new THREE.BoxGeometry(0.004, 0.012, 0.004), 'blued', 0, 0.092, -0.17);
    magStraight(k, 0.17, -0.05, 0.13, 0.05, 0.026, 'blued', 0.08);
    pistolGrip(k, -0.04, -0.05, 'black', 0.11);
    k.put(box(0.03, 0.006, 0.05, 0.002), 'blued', 0, 0.072, 0.0, 0, 0, 0, 'slide');
    k.guard(0, -0.06, -0.15);
    return k.finish('rifle-f3', { muzzle: V(0, 0.012, tip), ejector: V(0.03, 0.0, 0.15), action: 'bolt', rest: V(0.15, -0.15, -0.36), kickBack: 0.04, sight: V(0, 0.09, 0.05) }, 0.68);
  },
  /** bullpup liso com luneta integrada e punho vertical */
  'rifle-a7'() {
    const k = new Kit();
    k.put(box(0.064, 0.09, 0.5, 0.025), 'olive', 0, -0.01, 0.06);
    k.put(profile([[-0.12, -0.05], [-0.07, -0.13], [-0.04, -0.13], [-0.02, -0.05]], 0.05, [], 0.006), 'olive'); // punho de apoio
    k.put(profile([[0.02, -0.05], [0.06, -0.15], [0.1, -0.15], [0.09, -0.05]], 0.05, [], 0.006), 'olive');      // empunhadura (guarda grande)
    k.put(box(0.008, 0.012, 0.18, 0.003), 'olive', 0, -0.145, -0.03);
    const end = barrel(k, -0.19, 0.24, 0.0095, 0.008);
    const tip = muzzleDevice(k, 'flash', end, 0.0095, 0.008);
    magStraight(k, 0.17, -0.054, 0.12, 0.05, 0.026, 'amber', 0.1);
    const sy = scope(k, 0.0, 0.035, 0.18, 0.016, 0.02);
    k.put(box(0.012, 0.012, 0.03, 0.003), 'blued', -0.035, 0.0, -0.1, 0, 0, 0, 'slide');
    k.grip(0, -0.1, 0.07); k.guard(0, -0.1, -0.095);
    return k.finish('rifle-a7', { muzzle: V(0, 0.008, tip), ejector: V(0.034, 0.0, 0.18), action: 'bolt', rest: V(0.15, -0.15, -0.36), kickBack: 0.04, sight: V(0, sy, 0.0) }, 0.66);
  },

  // ---------- Precisão
  /** ferrolho pesado: chassi oliva, cano grosso, freio de boca e bipé */
  'sniper-p338'() {
    const k = new Kit();
    k.put(cyl(0.022, 0.24, 18), 'steel', 0, 0.01, -0.02);
    k.put(box(0.054, 0.05, 0.36, 0.008), 'olive', 0, -0.03, -0.1);                   // chassi
    k.put(box(0.06, 0.05, 0.26, 0.014), 'olive', 0, -0.015, -0.4);                   // guarda-mão
    rail(k, 0.1, -0.15, 0.034);
    const end = barrel(k, -0.14, 0.62, 0.012, 0.01);
    const tip = muzzleDevice(k, 'brake', end, 0.012, 0.01);
    k.put(box(0.034, 0.07, 0.09, 0.004), 'blued', 0, -0.075, -0.02, 0, 0, 0, 'mag');
    k.magAt(0, -0.09, -0.02);
    pistolGrip(k, 0.07, -0.05, 'black', 0.11, 0.034);
    k.put(profile([[0.16, 0.03], [0.5, 0.05], [0.52, 0.05], [0.52, -0.12], [0.48, -0.12], [0.3, -0.06], [0.16, -0.06]], 0.044, [[[0.2, -0.02], [0.27, 0.0], [0.27, -0.04], [0.2, -0.04]]]), 'olive');
    k.put(box(0.046, 0.016, 0.16, 0.004), 'black', 0, 0.06, 0.38);                   // apoio de bochecha
    k.put(box(0.05, 0.17, 0.016, 0.005), 'rubber', 0, -0.035, 0.528);
    bipod(k, -0.5, -0.05);
    const sy = scope(k, -0.03, 0.04, 0.34, 0.017, 0.028);
    // ferrolho: haste + bola
    k.put(cyl(0.006, 0.05, 10), 'steel', 0.04, 0.01, 0.07, 0, Math.PI / 2, 0, 'slide');
    k.put(new THREE.SphereGeometry(0.011, 12, 8), 'black', 0.068, 0.0, 0.07, 0, 0, 0, 'slide');
    k.guard(0, -0.04, -0.4);
    return k.finish('sniper-p338', { muzzle: V(0, 0.01, tip), ejector: V(0.03, 0.02, 0.0), action: 'bolt', rest: V(0.14, -0.15, -0.38), kickBack: 0.07, sight: V(0, sy, -0.03) }, 0.6);
  },
  /** ferrolho leve de polímero preto */
  'sniper-s08'() {
    const k = new Kit();
    k.put(cyl(0.019, 0.2, 16), 'blued', 0, 0.01, -0.02);
    k.put(profile([[0.48, 0.04], [0.26, 0.012], [0.1, -0.01], [-0.48, -0.01], [-0.5, -0.04], [-0.1, -0.06], [0.05, -0.05], [0.11, -0.15], [0.15, -0.15], [0.17, -0.06], [0.4, -0.11], [0.5, -0.11]], 0.046, [[[0.1, -0.035], [0.14, -0.035], [0.15, -0.12], [0.13, -0.12]]]), 'black');
    const end = barrel(k, -0.12, 0.54, 0.009, 0.01);
    const tip = muzzleDevice(k, 'flash', end, 0.009, 0.01);
    k.put(box(0.03, 0.05, 0.08, 0.004), 'blued', 0, -0.07, -0.03, 0, 0, 0, 'mag');
    k.magAt(0, -0.08, -0.03);
    k.put(box(0.006, 0.026, 0.006, 0.002), 'steel', 0, -0.03, 0.06, 0.25);
    const sy = scope(k, -0.02, 0.03, 0.28, 0.015, 0.022);
    k.put(cyl(0.005, 0.045, 10), 'steel', 0.035, 0.01, 0.07, 0, Math.PI / 2, 0, 'slide');
    k.put(new THREE.SphereGeometry(0.009, 12, 8), 'steel', 0.06, 0.004, 0.07, 0, 0, 0, 'slide');
    k.put(box(0.05, 0.13, 0.014, 0.004), 'rubber', 0, -0.035, 0.505, -0.12);
    k.grip(0, -0.09, 0.12); k.guard(0, -0.04, -0.3);
    return k.finish('sniper-s08', { muzzle: V(0, 0.01, tip), ejector: V(0.03, 0.02, 0.0), action: 'bolt', rest: V(0.14, -0.145, -0.38), kickBack: 0.055, sight: V(0, sy, -0.02) }, 0.62);
  },
  /** semiautomático de aço com luneta, guarda-mão vazado e coronha fixa */
  'sniper-g3a'() {
    const k = new Kit();
    k.put(box(0.05, 0.07, 0.38, 0.006), 'steel', 0, -0.005, 0);
    k.put(cyl(0.03, 0.26, 16), 'black', 0, 0.0, -0.32);
    for (let i = 0; i < 6; i++) k.put(cyl(0.031, 0.012, 16), 'blued', 0, 0.0, -0.22 - i * 0.04);
    const end = barrel(k, -0.45, 0.24, 0.0105);
    const tip = muzzleDevice(k, 'flash', end, 0.0105);
    k.put(cyl(0.009, 0.1, 10), 'blued', -0.03, 0.025, -0.2);                          // tubo do manejo
    magStraight(k, -0.04, -0.04, 0.13, 0.06, 0.03, 'blued', 0.05);
    pistolGrip(k, 0.08, -0.04, 'black', 0.11);
    k.put(profile([[0.19, 0.03], [0.47, 0.04], [0.48, -0.12], [0.44, -0.12], [0.22, -0.04], [0.19, -0.04]], 0.044), 'black');
    k.put(box(0.046, 0.014, 0.14, 0.004), 'black', 0, 0.05, 0.36);
    const sy = scope(k, -0.02, 0.035, 0.3, 0.016, 0.026);
    k.put(box(0.01, 0.016, 0.02, 0.003), 'blued', -0.03, 0.025, -0.14, 0, 0, 0, 'slide');
    k.guard(0, -0.035, -0.3);
    return k.finish('sniper-g3a', { muzzle: V(0, 0.012, tip), ejector: V(0.03, 0.02, 0.02), action: 'bolt', rest: V(0.14, -0.145, -0.38), kickBack: 0.06, sight: V(0, sy, -0.02) }, 0.62);
  },

  // ---------- Submetralhadoras
  /** clássica: receptor redondo, guarda-mão fino, pente curvo e coronha de varetas */
  'smg-k5'() {
    const k = new Kit();
    k.put(box(0.044, 0.056, 0.3, 0.018), 'blued', 0, 0.0, -0.02);
    k.put(cyl(0.012, 0.2, 12), 'blued', 0, 0.034, -0.12);                           // tubo do manejo
    k.put(box(0.05, 0.05, 0.13, 0.02), 'black', 0, -0.01, -0.22);                    // guarda-mão
    const end = barrel(k, -0.285, 0.05, 0.009, 0.004);
    k.put(cyl(0.014, 0.03, 12), 'blued', 0, 0.004, end - 0.015);
    k.put(cyl(0.014, 0.02, 12), 'blued', 0, 0.042, 0.1);                             // alça de tambor
    ironSights(k, 0.1, -0.24, 0.036);
    magCurved(k, -0.04, -0.03, 0.17, 0.03, 0.03, 0.022);
    pistolGrip(k, 0.05, -0.03, 'black', 0.105);
    for (const s of [-1, 1]) k.put(cyl(0.005, 0.2, 8), 'blued', s * 0.02, 0.0, 0.22);
    k.put(box(0.05, 0.08, 0.012, 0.004), 'rubber', 0, -0.012, 0.32);
    k.put(box(0.012, 0.012, 0.024, 0.003), 'steel', -0.022, 0.034, -0.21, 0, 0, 0, 'slide');
    k.guard(0, -0.035, -0.21);
    return k.finish('smg-k5', { muzzle: V(0, 0.004, end - 0.03), ejector: V(0.026, 0.01, 0.0), action: 'bolt', rest: V(0.14, -0.13, -0.36), kickBack: 0.035, sight: V(0, 0.056, 0.1) }, 0.74);
  },
  /** calibre grosso, corpo quadrado de polímero e coronha dobrável vazada */
  'smg-u45'() {
    const k = new Kit();
    k.put(box(0.05, 0.08, 0.34, 0.01), 'black', 0, -0.006, -0.04);
    rail(k, 0.1, -0.18, 0.036);
    k.put(box(0.052, 0.012, 0.12, 0.004), 'blued', 0, -0.03, -0.14);
    const end = barrel(k, -0.21, 0.07, 0.01);
    k.put(cyl(0.014, 0.03, 12), 'blued', 0, 0.012, end - 0.015);
    ironSights(k, 0.08, -0.18, 0.04, 'black');
    magStraight(k, -0.05, -0.046, 0.16, 0.05, 0.03, 'black', 0.06);
    pistolGrip(k, 0.06, -0.046, 'black', 0.1, 0.034);
    k.put(profile([[0.13, 0.025], [0.36, 0.02], [0.37, -0.09], [0.34, -0.09], [0.16, -0.02], [0.13, -0.02]], 0.03, [[[0.18, 0.005], [0.33, 0.0], [0.33, -0.06]]]), 'black');
    k.put(box(0.01, 0.014, 0.03, 0.003), 'black', -0.028, 0.02, -0.12, 0, 0, 0, 'slide');
    k.guard(0, -0.05, -0.16);
    return k.finish('smg-u45', { muzzle: V(0, 0.012, end - 0.03), ejector: V(0.028, 0.012, 0.0), action: 'bolt', rest: V(0.14, -0.13, -0.36), kickBack: 0.04, sight: V(0, 0.062, 0.08) }, 0.74);
  },
  /** bullpup com pente de 50 por cima e empunhadura de polegar */
  'smg-p50'() {
    const k = new Kit();
    k.put(profile([[0.2, 0.02], [-0.18, 0.02], [-0.22, -0.02], [-0.2, -0.06], [-0.1, -0.06], [-0.08, -0.14], [-0.04, -0.14], [-0.02, -0.06], [0.04, -0.06], [0.1, -0.13], [0.2, -0.13], [0.22, -0.02]], 0.058, [[[-0.07, -0.06], [-0.035, -0.06], [-0.04, -0.12], [-0.06, -0.12]], [[0.04, -0.075], [0.14, -0.075], [0.16, -0.11], [0.09, -0.11]]], 0.008), 'gray');
    k.put(box(0.05, 0.026, 0.3, 0.008), 'amber', 0, 0.034, 0.0, 0, 0, 0, 'mag');      // pente translúcido em cima
    k.magAt(0, 0.04, 0.0);
    const end = barrel(k, -0.22, 0.03, 0.009, 0.0);
    k.put(cyl(0.013, 0.025, 12), 'black', 0, 0.0, end - 0.012);
    ironSights(k, 0.1, -0.19, 0.047, 'black');
    k.put(box(0.006, 0.024, 0.006, 0.002), 'steel', 0, -0.075, -0.055, 0.25);
    k.put(box(0.01, 0.01, 0.03, 0.003), 'black', 0.03, -0.01, -0.1, 0, 0, 0, 'slide');
    k.grip(0, -0.1, 0.12); k.guard(0, -0.1, -0.06);
    return k.finish('smg-p50', { muzzle: V(0, 0.0, end - 0.025), ejector: V(0, -0.06, 0.15), action: 'bolt', rest: V(0.14, -0.12, -0.34), kickBack: 0.035, sight: V(0, 0.075, 0.1) }, 0.74);
  },
  /** compacta de chapa: pente dentro da empunhadura, coronha de arame dobrada */
  'smg-m10'() {
    const k = new Kit();
    k.put(box(0.05, 0.075, 0.24, 0.004), 'blued', 0, 0.0, 0.0);
    k.put(box(0.034, 0.12, 0.05, 0.004), 'black', 0, -0.09, 0.06, -0.1);              // empunhadura
    k.put(box(0.028, 0.08, 0.04, 0.003), 'blued', 0, -0.17, 0.075, -0.1, 0, 0, 'mag');
    k.magAt(0, -0.17, 0.075);
    trigger(k, 0.03, -0.037);
    const end = barrel(k, -0.12, 0.06, 0.01, 0.012, 'steel');
    k.put(new THREE.BoxGeometry(0.006, 0.012, 0.006), 'blued', 0, 0.044, -0.1);
    k.put(box(0.02, 0.014, 0.02, 0.002), 'blued', 0, 0.044, 0.1);
    for (const s of [-1, 1]) k.put(cyl(0.004, 0.22, 6), 'steel', s * 0.03, -0.02, 0.02);
    k.put(box(0.07, 0.008, 0.008, 0.002), 'steel', 0, -0.02, -0.09);
    k.put(box(0.012, 0.012, 0.02, 0.003), 'steel', 0, 0.044, 0.0, 0, 0, 0, 'slide');
    k.grip(0, -0.1, 0.06); k.guard(0, -0.03, -0.1);
    return k.finish('smg-m10', { muzzle: V(0, 0.012, end), ejector: V(0.028, 0.015, -0.02), action: 'bolt', rest: V(0.13, -0.12, -0.33), kickBack: 0.035, sight: V(0, 0.052, 0.1) }, 0.8);
  },
  /** compacta de polímero com punho vertical e supressor */
  'smg-t9'() {
    const k = new Kit();
    k.put(box(0.046, 0.064, 0.24, 0.01), 'black', 0, 0.0, -0.01);
    rail(k, 0.09, -0.11, 0.034);
    k.put(box(0.03, 0.11, 0.046, 0.008), 'black', 0, -0.085, 0.06, -0.12);
    k.put(box(0.026, 0.08, 0.038, 0.003), 'blued', 0, -0.165, 0.075, -0.12, 0, 0, 'mag');
    k.magAt(0, -0.165, 0.075);
    trigger(k, 0.03, -0.03);
    k.put(profile([[-0.08, -0.03], [-0.07, -0.12], [-0.04, -0.12], [-0.045, -0.03]], 0.03, [], 0.005), 'black');
    const end = barrel(k, -0.13, 0.03, 0.009, 0.01);
    const tip = muzzleDevice(k, 'suppressor', end, 0.009, 0.01);
    ironSights(k, 0.07, -0.1, 0.038, 'black');
    k.put(box(0.01, 0.01, 0.024, 0.003), 'black', 0.026, 0.01, -0.06, 0, 0, 0, 'slide');
    k.grip(0, -0.09, 0.07); k.guard(0, -0.09, -0.06);
    return k.finish('smg-t9', { muzzle: V(0, 0.01, tip), ejector: V(0.026, 0.015, -0.02), action: 'bolt', rest: V(0.13, -0.12, -0.33), kickBack: 0.03, sight: V(0, 0.058, 0.07) }, 0.8);
  },

  // ---------- Escopetas
  /** escopeta de bomba de madeira */
  shotgun() {
    const k = new Kit();
    k.put(box(0.048, 0.07, 0.24, 0.006), 'blued', 0, -0.004, 0.0);
    const end = barrel(k, -0.12, 0.6, 0.0125, 0.02, 'blued');
    k.put(cyl(0.0115, 0.48, 12), 'blued', 0, -0.016, -0.36);                        // tubo
    k.put(cyl(0.013, 0.02, 12), 'steel', 0, -0.016, -0.6);
    k.put(new THREE.SphereGeometry(0.004, 8, 6), 'brass', 0, 0.036, end + 0.01);
    k.put(box(0.06, 0.054, 0.2, 0.016), 'wood', 0, -0.016, -0.3, 0, 0, 0, 'slide');  // bomba
    for (let i = 0; i < 6; i++) k.put(box(0.062, 0.006, 0.008, 0.002), 'blued', 0, -0.016, -0.23 - i * 0.026, 0, 0, 0, 'slide');
    trigger(k, 0.06, -0.035);
    k.put(profile([[0.12, 0.03], [0.12, -0.035], [0.15, -0.05], [0.2, -0.065], [0.48, -0.11], [0.48, 0.03], [0.44, 0.04], [0.25, 0.02], [0.18, -0.01]], 0.044), 'wood');
    k.put(box(0.048, 0.15, 0.016, 0.005), 'rubber', 0, -0.04, 0.487, -0.08);
    k.grip(0, -0.06, 0.18); k.guard(0, -0.045, -0.3);
    return k.finish('shotgun', { muzzle: V(0, 0.02, end), ejector: V(0.03, 0.01, -0.02), action: 'pump', rest: V(0.14, -0.15, -0.36), kickBack: 0.11, sight: V(0, 0.04, -0.1) }, 0.64);
  },
  /** escopeta automática de polímero preto com trilho e miras de anel */
  'shotgun-x12'() {
    const k = new Kit();
    k.put(box(0.05, 0.08, 0.28, 0.008), 'black', 0, -0.006, 0.0);
    rail(k, 0.12, -0.12, 0.036);
    k.put(box(0.03, 0.03, 0.02, 0.003), 'blued', 0, 0.055, 0.08);
    k.put(ring(0.009, 0.0025, 12).rotateY(Math.PI / 2), 'blued', 0, 0.074, 0.08);
    const end = barrel(k, -0.14, 0.48, 0.013, 0.02);
    k.put(cyl(0.012, 0.38, 12), 'blued', 0, -0.016, -0.33);
    k.put(box(0.06, 0.05, 0.2, 0.012), 'black', 0, -0.012, -0.25);
    k.put(box(0.016, 0.03, 0.014, 0.003), 'blued', 0, 0.045, end + 0.02);
    pistolGrip(k, 0.08, -0.046, 'black', 0.11, 0.034);
    k.put(cyl(0.015, 0.16, 12), 'blued', 0, 0.0, 0.22);
    k.put(profile([[0.2, 0.03], [0.42, 0.036], [0.42, -0.09], [0.39, -0.09], [0.3, -0.02], [0.2, -0.01]], 0.04, [slot(0.27, 0.37, 0.0, 0.02)]), 'black');
    k.put(box(0.012, 0.016, 0.03, 0.003), 'steel', 0.03, 0.006, -0.06, 0, 0, 0, 'slide');
    k.guard(0, -0.04, -0.25);
    return k.finish('shotgun-x12', { muzzle: V(0, 0.02, end), ejector: V(0.03, 0.01, -0.03), action: 'bolt', rest: V(0.14, -0.15, -0.36), kickBack: 0.09, sight: V(0, 0.074, 0.08) }, 0.64);
  },

  // ---------- Metralhadora
  /** metralhadora leve: caixa de munição, tampa de alimentação, cano com camisa vazada e bipé */
  'mg-l200'() {
    const k = new Kit();
    k.put(box(0.066, 0.09, 0.4, 0.008), 'blued', 0, -0.004, 0.0);
    k.put(box(0.07, 0.03, 0.2, 0.006), 'blued', 0, 0.052, 0.02);                    // tampa
    rail(k, 0.12, -0.08, 0.068);
    k.put(cyl(0.024, 0.28, 16), 'blued', 0, 0.01, -0.34);
    for (let i = 0; i < 7; i++) k.put(new THREE.BoxGeometry(0.05, 0.012, 0.02), 'rubber', 0, 0.022, -0.24 - i * 0.034);
    const end = barrel(k, -0.48, 0.2, 0.011, 0.01);
    const tip = muzzleDevice(k, 'flash', end, 0.011, 0.01);
    k.put(profile([[-0.08, 0.05], [-0.06, 0.12], [0.02, 0.12], [0.04, 0.05], [0.02, 0.05], [0.0, 0.1], [-0.04, 0.1], [-0.06, 0.05]], 0.016), 'black', -0.025, 0.01, -0.28, 0, 0, -Math.PI / 2); // alça de transporte, deitada de lado na camisa (não tapa a mira)
    k.put(box(0.09, 0.1, 0.13, 0.01), 'od', -0.01, -0.1, -0.06, 0, 0, 0, 'mag');      // caixa de munição
    for (let i = 0; i < 5; i++) k.put(cyl(0.004, 0.03, 6).rotateY(Math.PI / 2), 'brass', -0.045, -0.04 + i * 0.012, -0.05, 0, 0, 0, 'mag');
    k.magAt(0, -0.11, -0.06);
    pistolGrip(k, 0.1, -0.05, 'black', 0.11, 0.036);
    k.put(profile([[0.2, 0.04], [0.52, 0.03], [0.53, -0.12], [0.49, -0.12], [0.24, -0.05], [0.2, -0.05]], 0.044, [[[0.26, 0.015], [0.47, 0.005], [0.47, -0.085]]]), 'black');
    bipod(k, -0.42, -0.02);
    ironSights(k, 0.1, -0.44, 0.04);
    k.put(box(0.014, 0.02, 0.04, 0.003), 'steel', 0.038, 0.01, -0.06, 0, 0, 0, 'slide');
    k.guard(0, -0.04, -0.33);
    return k.finish('mg-l200', { muzzle: V(0, 0.01, tip), ejector: V(0.036, -0.02, 0.0), action: 'bolt', rest: V(0.15, -0.16, -0.4), kickBack: 0.05, sight: V(0, 0.072, 0.1) }, 0.6);
  },

  // ---------- Pistolas
  pistol() { return pistol('pistol', { slide: 'blued', frame: 'black', len: 0.19, h: 0.034 }); },
  'pistol-u45'() { return pistol('pistol-u45', { slide: 'steel', frame: 'black', len: 0.2, h: 0.036, suppressor: true }); },
  'pistol-f7'() { return pistol('pistol-f7', { slide: 'blued', frame: 'tan', len: 0.2, h: 0.03 }); },
  'pistol-d50'() { return pistol('pistol-d50', { slide: 'silver', frame: 'black', len: 0.25, h: 0.044, heavy: true }); },

  // ---------- Granadas
  'gren-frag'() {
    const k = new Kit();
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 12; i++) { const t = i / 12, a = -Math.PI / 2 + t * Math.PI; pts.push(new THREE.Vector2(Math.cos(a) * 0.031 * (1 - 0.12 * t), Math.sin(a) * 0.042)); }
    k.put(new THREE.LatheGeometry(pts, 20), 'od', 0, 0, 0);
    for (let i = -2; i <= 2; i++) k.put(ring(0.031 * Math.cos((i / 3) * 1.1), 0.0025, 20).rotateX(Math.PI / 2), 'od', 0, i * 0.013, 0);
    grenadeHead(k, 0.042);
    return grenade(k, 'gren-frag');
  },
  'gren-flash'() {
    const k = new Kit();
    k.put(new THREE.CylinderGeometry(0.023, 0.023, 0.1, 16), 'flash', 0, -0.006, 0);
    for (let r = 0; r < 3; r++) for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + r * 0.5;
      k.put(new THREE.CylinderGeometry(0.004, 0.004, 0.004, 8).rotateX(Math.PI / 2), 'rubber', Math.sin(a) * 0.0225, -0.03 + r * 0.025, Math.cos(a) * 0.0225, 0, a, 0);
    }
    grenadeHead(k, 0.044);
    return grenade(k, 'gren-flash');
  },
  'gren-smoke'() {
    const k = new Kit();
    k.put(new THREE.CylinderGeometry(0.029, 0.029, 0.11, 18), 'smoke', 0, -0.006, 0);
    k.put(new THREE.CylinderGeometry(0.0295, 0.0295, 0.016, 18), 'band', 0, 0.02, 0);
    k.put(new THREE.CylinderGeometry(0.0295, 0.0295, 0.006, 18), 'band', 0, -0.045, 0);
    grenadeHead(k, 0.049);
    return grenade(k, 'gren-smoke');
  },
};

interface PistolSpec { slide: Finish; frame: Finish; len: number; h: number; suppressor?: boolean; heavy?: boolean }

function pistol(id: string, s: PistolSpec): GunModel {
  const k = new Kit();
  const front = -s.len * 0.7, back = s.len * 0.3;
  // ferrolho com serrilha e janela
  k.put(box(0.03, s.h, s.len, 0.005), s.slide, 0, 0.022, (front + back) / 2, 0, 0, 0, 'slide');
  for (let i = 0; i < 7; i++) k.put(new THREE.BoxGeometry(0.0315, s.h * 0.7, 0.003), 'rubber', 0, 0.022, back - 0.012 - i * 0.007, 0, 0, 0, 'slide');
  k.put(new THREE.BoxGeometry(0.004, s.h * 0.45, 0.035), 'rubber', 0.0145, 0.03, -0.01, 0, 0, 0, 'slide');
  // miras: massa fina na frente, alça com entalhe atrás (dá para ver a massa pelo vão)
  if (s.heavy) k.put(box(0.022, 0.016, s.len * 0.95, 0.003), s.slide, 0, 0.022 + s.h / 2 + 0.006, (front + back) / 2, 0, 0, 0, 'slide');
  const sb = 0.022 + s.h / 2 + (s.heavy ? 0.013 : 0);
  k.put(new THREE.BoxGeometry(0.004, 0.009, 0.005), 'blued', 0, sb + 0.0045, front + 0.01, 0, 0, 0, 'slide');
  k.put(new THREE.BoxGeometry(0.024, 0.004, 0.007), 'blued', 0, sb + 0.002, back - 0.008, 0, 0, 0, 'slide');
  for (const x of [-1, 1]) k.put(new THREE.BoxGeometry(0.008, 0.01, 0.007), 'blued', x * 0.008, sb + 0.005, back - 0.008, 0, 0, 0, 'slide');
  // armação com trilho embaixo, empunhadura inclinada
  const fy = 0.022 - s.h / 2;
  k.put(profile([[front + 0.01, fy], [back, fy], [back + 0.012, fy - 0.012], [back + 0.03, fy - 0.11], [back - 0.02, fy - 0.116], [back - 0.04, fy - 0.03], [back - 0.07, fy - 0.03], [back - 0.075, fy - 0.006], [front + 0.01, fy - 0.014]], 0.03, [[[back - 0.068, fy - 0.006], [back - 0.044, fy - 0.006], [back - 0.044, fy - 0.026], [back - 0.068, fy - 0.026]]], 0.004), s.frame);
  k.put(box(0.005, 0.02, 0.006, 0.002), 'steel', 0, fy - 0.014, back - 0.055, 0.2);
  k.put(box(0.026, 0.01, 0.046, 0.003), 'rubber', 0, fy - 0.118, back + 0.003, -0.2, 0, 0, 'mag');
  k.magAt(0, fy - 0.09, back);
  let tip = front - 0.004;
  k.put(cyl(0.007, 0.01, 10), 'steel', 0, 0.022, front - 0.001);
  if (s.suppressor) { k.put(cyl(0.017, 0.15, 16), 'black', 0, 0.022, front - 0.078); tip = front - 0.155; }
  k.grip(0, fy - 0.06, back);
  k.guard(0, fy - 0.07, back - 0.02);
  return k.finish(id, { muzzle: V(0, 0.022, tip), ejector: V(0.02, 0.03, -0.01), action: 'slide', rest: V(0.12, -0.12, -0.34), kickBack: s.heavy ? 0.05 : 0.03, sight: V(0, sb + 0.0085, back - 0.008), aimDist: AIM_PISTOL }, 0.8);
}

/** cabeça da espoleta: tampa, alavanca (colher) e argola do pino */
function grenadeHead(k: Kit, top: number) {
  k.put(new THREE.CylinderGeometry(0.011, 0.013, 0.02, 12), 'steel', 0, top + 0.006, 0);
  k.put(profile([[0.012, top + 0.012], [-0.006, top + 0.018], [-0.022, top + 0.006], [-0.026, top - 0.05], [-0.022, top - 0.05], [-0.018, top + 0.003], [-0.006, top + 0.011], [0.012, top + 0.006]], 0.012, [], 0.001), 'steel');
  k.put(ring(0.011, 0.0018, 14), 'steel', 0.018, top + 0.01, 0.0, 0, Math.PI / 2, 0, 'slide'); // argola (o "slide" sai ao puxar o pino)
  k.grip(0, 0, 0); k.guard(0, 0.02, -0.02); k.magAt(0, 0, 0);
}

function grenade(k: Kit, id: string): GunModel {
  return k.finish(id, { muzzle: V(0, 0, 0), ejector: V(0, 0, 0), action: 'none', rest: V(0.14, -0.13, -0.3), kickBack: 0, sight: V(0, 0, 0) }, 1);
}

/** Lista de armas que têm modelo (todas do catálogo). */
export const MODEL_IDS = Object.keys(BUILDERS);

/** Monta o modelo da arma (id do catálogo). Id desconhecido cai no fuzil padrão. */
export function buildGun(id: string): GunModel {
  return (BUILDERS[id] ?? BUILDERS.rifle)();
}
