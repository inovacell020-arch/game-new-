import * as THREE from 'three';
import { boxGeo, type Props } from './level';

// Objetos que quebram: caixas de madeira (estouram), barris (tombam) e vidros
// (estilhaçam). Cada tipo é UMA InstancedMesh (um desenho só).
// Os colisores são os mesmos objetos Box3 da lista que a física usa: quebrar
// remove a caixa da lista; tombar ou cair altera a caixa no lugar.

export type PropKind = 'crate' | 'barrel' | 'glass';

interface Entry {
  kind: PropKind;
  index: number;
  hp: number;
  box: THREE.Box3;
  /** barril vermelho: explode em vez de tombar */
  explosive?: boolean;
}

/** raio (m) e dano máximo da explosão de um barril */
export const EXPLOSION_RADIUS = 4.5;
const EXPLOSION_DAMAGE = 160;

export interface BreakEvent {
  /** 'explosion' = barril vermelho explodiu */
  kind: PropKind | 'explosion';
  /** centro do objeto quando quebrou */
  center: THREE.Vector3;
  size: THREE.Vector3;
  /** direção do tiro */
  dir: THREE.Vector3;
}

const HP: Record<PropKind, number> = { crate: 100, barrel: 60, glass: 1 };
const BARREL_R = 0.3, BARREL_H = 0.9, TIP_TIME = 0.45;

interface Tipping { e: Entry; t: number; axis: THREE.Vector3; pivot: THREE.Vector3; base: THREE.Vector3 }
interface Falling { e: Entry; v: number; oldTop: number }

export class Destructibles {
  readonly root = new THREE.Group();
  private byBox = new Map<THREE.Box3, Entry>();
  private crates: THREE.InstancedMesh;
  private barrels: THREE.InstancedMesh;
  private panes: THREE.InstancedMesh;
  private tipping: Tipping[] = [];
  /** explosões em cadeia esperando o atraso (um barril acende o vizinho) */
  private chain: { box: THREE.Box3; t: number; from: THREE.Vector3 }[] = [];
  private falling: Falling[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  /** algo mudou de forma desde a última leitura (a sombra estática precisa ser refeita) */
  private dirty = false;
  /** chamado quando algo quebra/tomba (efeitos e som ficam com quem chama) */
  onBreak: (e: BreakEvent) => void = () => {};
  /** caixa do jogador (para não tombar um barril dentro dele) */
  playerBox: () => THREE.Box3 | null = () => null;

  constructor(private colliders: THREE.Box3[], props: Props) {
    const { crates, barrels, panes, materials } = props;
    this.crates = new THREE.InstancedMesh(boxGeo(1, 1, 1, 1), materials.wood, Math.max(1, crates.length));
    this.barrels = new THREE.InstancedMesh(this.barrelGeo(), materials.barrel, Math.max(1, barrels.length));
    this.panes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), materials.glass, Math.max(1, panes.length));
    for (const im of [this.crates, this.barrels]) { im.castShadow = true; im.receiveShadow = true; }
    this.crates.count = crates.length; this.barrels.count = barrels.length; this.panes.count = panes.length;
    this.root.add(this.crates, this.barrels, this.panes);

    crates.forEach((b, i) => { this.add('crate', i, b); this.placeBox(this.crates, i, b); });
    const c = new THREE.Color();
    barrels.forEach(({ box, color }, i) => {
      this.add('barrel', i, box);
      if (props.barrels[i].explosive) this.byBox.get(box)!.explosive = true;
      this.barrels.setColorAt(i, c.setHex(color));
      this.placeBarrel(i, box.getCenter(this.v), this.q.identity());
    });
    panes.forEach((b, i) => { this.add('glass', i, b); this.placeBox(this.panes, i, b); });
    for (const im of [this.crates, this.barrels, this.panes]) im.computeBoundingSphere();
  }

  private barrelGeo() {
    // barril com aros: cilindro + dois anéis, unidos numa geometria só
    const g = new THREE.CylinderGeometry(BARREL_R, BARREL_R, BARREL_H, 18, 4);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      // aros salientes em 1/4 e 3/4 da altura
      if (Math.abs(Math.abs(y) - BARREL_H / 4) < 0.01) {
        const k = 1.04; pos.setX(i, pos.getX(i) * k); pos.setZ(i, pos.getZ(i) * k);
      }
    }
    g.computeVertexNormals();
    return g;
  }

  private add(kind: PropKind, index: number, box: THREE.Box3) {
    this.byBox.set(box, { kind, index, hp: HP[kind], box });
  }

  private placeBox(im: THREE.InstancedMesh, i: number, b: THREE.Box3) {
    im.setMatrixAt(i, this.m.compose(b.getCenter(this.v), this.q.identity(), b.getSize(this.s)));
    im.instanceMatrix.needsUpdate = true;
  }

  private placeBarrel(i: number, center: THREE.Vector3, q: THREE.Quaternion) {
    this.barrels.setMatrixAt(i, this.m.compose(center, q, this.s.set(1, 1, 1)));
    this.barrels.instanceMatrix.needsUpdate = true;
  }

  private hide(im: THREE.InstancedMesh, i: number) {
    im.setMatrixAt(i, this.m.makeScale(0, 0, 0));
    im.instanceMatrix.needsUpdate = true;
  }

  private removeCollider(b: THREE.Box3) {
    const i = this.colliders.indexOf(b);
    if (i >= 0) this.colliders.splice(i, 1);
    this.byBox.delete(b);
  }

  /** este colisor é um objeto destrutível? */
  has(box: THREE.Box3 | null): box is THREE.Box3 { return !!box && this.byBox.has(box); }
  kindOf(box: THREE.Box3 | null): PropKind | null { return (box && this.byBox.get(box)?.kind) ?? null; }

  /** Aplica dano de um tiro. Retorna true se o objeto quebrou/tombou agora. */
  hit(box: THREE.Box3, dir: THREE.Vector3, damage: number): boolean {
    const e = this.byBox.get(box);
    if (!e || e.hp <= 0) return false;
    e.hp -= damage;
    if (e.hp > 0) return false;
    const ev: BreakEvent = { kind: e.kind, center: box.getCenter(new THREE.Vector3()), size: box.getSize(new THREE.Vector3()), dir: dir.clone() };
    if (e.explosive) {
      ev.kind = 'explosion';
      this.hide(this.barrels, e.index);
      this.removeCollider(box);
      this.dirty = true;
      this.onBreak(ev);
      this.blast(ev.center);
      return true;
    }
    if (e.kind === 'crate') {
      this.hide(this.crates, e.index);
      this.removeCollider(box);
      this.dropAbove(box);
    } else if (e.kind === 'glass') {
      this.hide(this.panes, e.index);
      this.removeCollider(box);
    } else if (!this.tip(e, dir)) {
      // sem espaço para tombar: continua em pé e quase caindo (próximo tiro tenta de novo)
      e.hp = 1;
      return false;
    }
    this.dirty = true;
    this.onBreak(ev);
    return true;
  }

  /** dano de explosão em tudo por perto; barris vermelhos atingidos explodem logo depois */
  private blast(center: THREE.Vector3) {
    const p = new THREE.Vector3();
    for (const e of [...this.byBox.values()]) {
      if (e.hp <= 0) continue;
      const d = e.box.distanceToPoint(center);
      if (d > EXPLOSION_RADIUS) continue;
      if (this.blocked(center, e.box.getCenter(p))) continue; // parede no meio protege
      const dmg = EXPLOSION_DAMAGE * (1 - d / EXPLOSION_RADIUS);
      const dir = e.box.getCenter(p).sub(center).setY(0);
      if (dir.lengthSq() < 1e-6) dir.set(1, 0, 0);
      dir.normalize();
      if (e.explosive && e.hp - dmg <= 0) {
        // atraso curto: a cadeia de explosões fica visível
        if (!this.chain.some((c) => c.box === e.box)) this.chain.push({ box: e.box, t: 0.12 + Math.random() * 0.15, from: center.clone() });
      } else this.hit(e.box, dir, dmg);
    }
  }

  /** algo fixo (parede, contêiner) entre a explosão e o alvo? destrutíveis não bloqueiam */
  private blocked(from: THREE.Vector3, to: THREE.Vector3) {
    const dir = to.clone().sub(from), len = dir.length();
    if (len < 1e-4) return false;
    const ray = new THREE.Ray(from, dir.divideScalar(len)), hit = new THREE.Vector3();
    for (const c of this.colliders) {
      if (this.byBox.has(c) || c.containsPoint(from)) continue;
      if (ray.intersectBox(c, hit) && hit.distanceTo(from) < len - 0.05) return true;
    }
    return false;
  }

  /** caixas apoiadas em cima da que sumiu caem até o novo apoio */
  private dropAbove(gone: THREE.Box3) {
    for (const e of this.byBox.values()) {
      if (e.kind !== 'crate' || this.falling.some((f) => f.e === e)) continue;
      const b = e.box;
      if (Math.abs(b.min.y - gone.max.y) > 0.05) continue;
      if (b.max.x <= gone.min.x || b.min.x >= gone.max.x || b.max.z <= gone.min.z || b.min.z >= gone.max.z) continue;
      this.falling.push({ e, v: 0, oldTop: b.max.y });
    }
  }

  /** topo mais alto embaixo da caixa (chão, outro colisor ou a cabeça do jogador) */
  private supportBelow(b: THREE.Box3) {
    let top = 0, byPlayer = false;
    const under = (c: THREE.Box3) => c.max.y <= b.min.y + 0.01 && !(c.max.x <= b.min.x || c.min.x >= b.max.x || c.max.z <= b.min.z || c.min.z >= b.max.z);
    for (const c of this.colliders) if (c !== b && under(c) && c.max.y > top) top = c.max.y;
    const pb = this.playerBox();
    if (pb && under(pb) && pb.max.y > top) { top = pb.max.y; byPlayer = true; }
    return { top, byPlayer };
  }

  private tip(e: Entry, dir: THREE.Vector3) {
    const b = e.box;
    const c = b.getCenter(new THREE.Vector3());
    // tenta tombar para o lado do tiro; se não houver espaço, tenta os outros lados
    // (o colisor deitado continua alinhado aos eixos)
    const sides: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    sides.sort((a, z) => (z[0] * dir.x + z[1] * dir.z) - (a[0] * dir.x + a[1] * dir.z));
    const pb = this.playerBox();
    for (const [sx, sz] of sides) {
      // deitado: vai da borda onde gira (c ± R) até c ± (R + H) no sentido da queda
      const lo = (s: number, v: number) => (s > 0 ? v + BARREL_R : s < 0 ? v - BARREL_R - BARREL_H : v - BARREL_R);
      const hi = (s: number, v: number) => (s > 0 ? v + BARREL_R + BARREL_H : s < 0 ? v - BARREL_R : v + BARREL_R);
      const lying = new THREE.Box3(new THREE.Vector3(lo(sx, c.x), 0, lo(sz, c.z)), new THREE.Vector3(hi(sx, c.x), BARREL_R * 2, hi(sz, c.z)));
      if (pb && overlap(pb, lying)) continue;
      if (this.colliders.some((o) => o !== b && overlap(o, lying))) continue;
      b.copy(lying);
      e.hp = 0;
      // gira em torno da borda de baixo do lado para onde cai
      const pivot = new THREE.Vector3(c.x + sx * BARREL_R, 0, c.z + sz * BARREL_R);
      const axis = new THREE.Vector3(sz, 0, -sx); // up × direção
      this.tipping.push({ e, t: 0, axis, pivot, base: new THREE.Vector3(c.x, BARREL_H / 2, c.z) });
      return true;
    }
    return false; // sem espaço: fica em pé, amassado
  }

  /** Anima tombos e quedas. Retorna true se a sombra do mapa precisa ser refeita. */
  update(dt: number): boolean {
    const moving = this.tipping.length > 0 || this.falling.length > 0;
    for (let k = this.chain.length - 1; k >= 0; k--) {
      const c = this.chain[k];
      c.t -= dt;
      if (c.t > 0) continue;
      this.chain.splice(k, 1);
      const dir = c.box.getCenter(new THREE.Vector3()).sub(c.from).setY(0).normalize();
      this.hit(c.box, dir, 1e6);
    }
    for (let k = this.tipping.length - 1; k >= 0; k--) {
      const tp = this.tipping[k];
      tp.t = Math.min(TIP_TIME, tp.t + dt);
      const x = tp.t / TIP_TIME;
      const ang = (Math.PI / 2) * x * x; // acelera como queda
      this.q.setFromAxisAngle(tp.axis, ang);
      const p = this.v.copy(tp.base).sub(tp.pivot).applyQuaternion(this.q).add(tp.pivot);
      // deitado: o eixo fica a BARREL_R do chão
      p.y = Math.max(p.y, BARREL_R);
      this.placeBarrel(tp.e.index, p, this.q);
      if (tp.t >= TIP_TIME) this.tipping.splice(k, 1);
    }
    for (let k = this.falling.length - 1; k >= 0; k--) {
      const f = this.falling[k], b = f.e.box;
      if (!this.byBox.has(b)) { this.falling.splice(k, 1); continue; } // quebrou no ar
      // o apoio é recalculado a cada quadro: pode ter quebrado ou o jogador pode estar embaixo
      const sup = this.supportBelow(b);
      f.v += 18 * dt;
      const dy = Math.max(0, Math.min(f.v * dt, b.min.y - sup.top));
      b.min.y -= dy; b.max.y -= dy;
      if (dy > 0) this.placeBox(this.crates, f.e.index, b);
      if (b.min.y <= sup.top + 1e-6) f.v = 0;
      // apoiada no jogador: continua na lista e cai quando ele sair de baixo
      if (b.min.y <= sup.top + 1e-6 && !sup.byPlayer) {
        this.falling.splice(k, 1);
        // o que estava em cima desta caixa cai também
        this.dropAbove(new THREE.Box3(b.min.clone(), b.max.clone().setY(f.oldTop)));
      }
    }
    const d = this.dirty || moving;
    this.dirty = false;
    return d;
  }

  dispose() {
    for (const im of [this.crates, this.barrels, this.panes]) { im.geometry.dispose(); im.dispose(); }
  }
}

function overlap(a: THREE.Box3, b: THREE.Box3) {
  const e = 1e-4;
  return a.min.x < b.max.x - e && a.max.x > b.min.x + e && a.min.y < b.max.y - e && a.max.y > b.min.y + e && a.min.z < b.max.z - e && a.max.z > b.min.z + e;
}
