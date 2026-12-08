import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as T from './textures';
import type { Surface } from './surfaces';
import type { Level, Props, SignSpec, BombSite, MapLook } from './level';

// Kit de montagem de mapas: as mesmas peças para todos os mapas (caixas com
// UV em metros, escadas, sacos de areia, barris, vidros, postes, cercas) e o
// fechamento comum (geometria unida por material = poucas chamadas de desenho,
// manchas de sombra de contato).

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

export function pbr(maps: T.PBRMaps, opts: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ ...maps, normalScale: new THREE.Vector2(1, 1), ...opts });
}

/**
 * Quebra a repetição da textura: escurece/clareia em manchas grandes
 * calculadas pela posição no mundo (ruído no shader, sem textura extra).
 * É o que mais tira a cara de "azulejo repetido" do chão e das paredes.
 */
export function macroVariation<M extends THREE.MeshStandardMaterial>(m: M, strength = 0.22, scale = 9): M {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uMacro = { value: new THREE.Vector2(strength, 1 / scale) };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMacroPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvMacroPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vMacroPos; uniform vec2 uMacro;
float mHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float mNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mHash(i), mHash(i + vec2(1, 0)), f.x), mix(mHash(i + vec2(0, 1)), mHash(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
{ vec2 q = (vMacroPos.xz + vMacroPos.yy * 0.7) * uMacro.y;
  float n = mNoise(q) * 0.65 + mNoise(q * 2.7 + 13.1) * 0.35;
  diffuseColor.rgb *= 1.0 + (n - 0.5) * 2.0 * uMacro.x; }`);
  };
  m.customProgramCacheKey = () => `macro-${strength}-${scale}`;
  return m;
}

const UP = new THREE.Vector3(0, 1, 0);

export class MapBuilder {
  readonly root = new THREE.Group();
  readonly colliders: THREE.Box3[] = [];
  readonly approxColliders = new Set<THREE.Box3>();
  readonly surfaces = new Map<THREE.Box3, Surface>();
  readonly shootables: THREE.Object3D[] = [];
  readonly lamps: THREE.Vector3[] = [];
  readonly pools: THREE.Vector3[] = [];
  readonly signs: SignSpec[] = [];
  readonly materials: THREE.Material[] = [];
  readonly props: Props;
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private surf = new Map<THREE.Material, Surface>();
  /** materiais que brilham (sem sombra projetada) */
  private glow = new Set<THREE.Material>();

  /** materiais comuns a todos os mapas */
  readonly m: {
    metal: THREE.MeshStandardMaterial; lamp: THREE.MeshStandardMaterial; strip: THREE.MeshStandardMaterial;
    recess: THREE.MeshStandardMaterial; sand: THREE.MeshStandardMaterial; paint: THREE.MeshStandardMaterial;
  };

  constructor(lampColor = 0xffd9a0) {
    const woodMaps = T.planks();
    this.props = {
      crates: [], barrels: [], panes: [],
      materials: {
        wood: pbr(woodMaps),
        barrel: new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.55, roughness: 0.5 }),
        glass: new THREE.MeshStandardMaterial({ color: 0x7f9fb2, metalness: 0.4, roughness: 0.06, transparent: true, opacity: 0.62, envMapIntensity: 3 }),
      },
    };
    this.m = {
      metal: this.mat(new THREE.MeshStandardMaterial({ color: 0x2b2f33, metalness: 0.8, roughness: 0.45 }), 'metal'),
      lamp: this.mat(new THREE.MeshStandardMaterial({ color: 0x222222, emissive: lampColor, emissiveIntensity: 9 }), 'metal', true),
      strip: this.mat(new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xcfe6ff, emissiveIntensity: 7 }), 'metal', true),
      recess: this.mat(new THREE.MeshStandardMaterial({ color: 0x0b0d0f, roughness: 0.9 }), 'concrete', true),
      sand: this.mat(pbr(T.fabric()), 'sand'),
      paint: this.mat(new THREE.MeshStandardMaterial({ color: 0xd9a92b, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 }), 'concrete', true),
    };
  }

  /** registra um material do mapa e o tipo de superfície (som/efeito do impacto). glow = não projeta sombra */
  mat<M extends THREE.Material>(m: M, surface: Surface, glow = false): M {
    this.surf.set(m, surface);
    if (glow) this.glow.add(m);
    this.materials.push(m);
    return m;
  }

  push(m: THREE.Material, g: THREE.BufferGeometry) {
    if (!this.parts.has(m)) this.parts.set(m, []);
    this.parts.get(m)!.push(g);
  }

  addCollider(b: THREE.Box3, s: Surface, approx = false) {
    this.colliders.push(b); this.surfaces.set(b, s);
    if (approx) this.approxColliders.add(b);
    return b;
  }

  /** caixa: x,z = centro; y = base. rotY só em múltiplos de 90° mantém o colisor exato */
  box(x: number, y: number, z: number, w: number, h: number, d: number, m: THREE.Material, tile = 2, collide = true, rotY = 0) {
    const g = boxGeo(w, h, d, tile);
    if (rotY) g.rotateY(rotY);
    g.translate(x, y + h / 2, z);
    this.push(m, g);
    if (collide) {
      g.computeBoundingBox();
      this.addCollider(g.boundingBox!.clone(), this.surf.get(m) ?? 'concrete');
    }
  }

  /**
   * Escada reta. (x,z) = pé do primeiro degrau, sobe na direção (dx,dz) (eixo X ou Z),
   * do chão y0 até y0 + n*rise. Degraus de 0,3 m (o jogador sobe até 0,45 m sem pular).
   */
  stairs(x: number, z: number, dx: number, dz: number, width: number, n: number, m: THREE.Material, y0 = 0, rise = 0.3, run = 0.4) {
    for (let s = 0; s < n; s++) {
      const cx = x + dx * (s * run + run / 2), cz = z + dz * (s * run + run / 2);
      const along = dx !== 0;
      this.box(cx, y0, cz, along ? run : width, (s + 1) * rise, along ? width : run, m, 2);
    }
  }

  /** caixa de madeira destrutível; y = base */
  crate(x: number, y: number, z: number, s: number) {
    const b = new THREE.Box3(new THREE.Vector3(x - s / 2, y, z - s / 2), new THREE.Vector3(x + s / 2, y + s, z + s / 2));
    this.addCollider(b, 'wood'); this.props.crates.push(b);
  }

  /** barril (vermelho = explode) */
  barrel(x: number, z: number, color: number, explosive = false, y = 0) {
    const r = 0.3, h = 0.9;
    const b = new THREE.Box3(new THREE.Vector3(x - r, y, z - r), new THREE.Vector3(x + r, y + h, z + r));
    this.addCollider(b, 'metal', true); this.props.barrels.push({ box: b, color, explosive });
  }

  /** vidro de janela (quebra) com fundo escuro atrás; nx/nz = direção para fora da parede */
  pane(cx: number, cy: number, cz: number, w: number, h: number, nx: number, nz: number) {
    const alongX = nz !== 0;
    const pw = alongX ? w : 0.04, pd = alongX ? 0.04 : w;
    this.box(cx + nx * 0.01, cy - h / 2, cz + nz * 0.01, alongX ? w : 0.02, h, alongX ? 0.02 : w, this.m.recess, 1, false);
    const c = new THREE.Vector3(cx + nx * 0.045, cy, cz + nz * 0.045);
    const b = new THREE.Box3().setFromCenterAndSize(c, new THREE.Vector3(pw, h, pd));
    this.addCollider(b, 'glass'); this.props.panes.push(b);
  }

  /** muro de sacos de areia (cobertura na altura da cintura); rot 0 = ao longo de X */
  sandbagWall(x: number, z: number, len: number, rot: number) {
    const g = new THREE.CapsuleGeometry(0.22, 0.4, 4, 8).rotateZ(Math.PI / 2);
    for (let row = 0; row < 3; row++) for (let i = 0; i < Math.floor(len / 0.82); i++) {
      const off = -len / 2 + i * 0.82 + (row % 2) * 0.41 + 0.4;
      const p = new THREE.Vector3(off, 0.2 + row * 0.36, 0).applyAxisAngle(UP, rot);
      const c = g.clone().scale(1, 0.75, 1.15).rotateY(rot + (Math.sin(i * 7 + row) * 0.06));
      c.translate(x + p.x, p.y, z + p.z); this.push(this.m.sand, c);
    }
    g.dispose();
    const hl = len / 2, along = Math.abs(Math.cos(rot)) > 0.5;
    this.addCollider(new THREE.Box3(new THREE.Vector3(x - (along ? hl : 0.35), 0, z - (along ? 0.35 : hl)), new THREE.Vector3(x + (along ? hl : 0.35), 1.1, z + (along ? 0.35 : hl))), 'sand', true);
  }

  /** poste com braço; a lâmpada fica a 1,1 m na direção (ax,az) */
  lampPost(x: number, z: number, h = 6.5, ax = 0, az = 1) {
    const lx = x + ax * 1.1, lz = z + az * 1.1;
    this.lamps.push(new THREE.Vector3(lx, h - 0.3, lz));
    this.box(x, 0, z, 0.22, h, 0.22, this.m.metal, 2);
    this.box(x + ax * 0.6, h - 0.1, z + az * 0.6, ax ? 1.3 : 0.16, 0.16, az ? 1.3 : 0.16, this.m.metal, 2, false);
    this.box(lx, h - 0.25, lz, 0.5, 0.12, 0.3, this.m.lamp, 1, false);
  }

  /** luminária pendurada no teto (fio + cúpula); todas de um mapa devem ter a mesma altura */
  hangingLamp(x: number, y: number, z: number, ceiling: number) {
    this.lamps.push(new THREE.Vector3(x, y, z));
    this.box(x, y + 0.2, z, 0.03, ceiling - y - 0.2, 0.03, this.m.metal, 1, false);
    this.box(x, y, z, 0.55, 0.2, 0.55, this.m.metal, 1, false);
    this.box(x, y - 0.04, z, 0.4, 0.05, 0.4, this.m.lamp, 1, false);
  }

  /** chão do mapa (plano) com textura repetindo a cada `tile` metros */
  ground(w: number, d: number, maps: T.PBRMaps, tile = 4, opts: THREE.MeshStandardMaterialParameters = {}, cx = 0, cz = 0) {
    for (const t of [maps.map, maps.normalMap, maps.roughnessMap]) t.repeat.set(w / tile, d / tile);
    const mat = macroVariation(pbr(maps, opts), 0.2, 11);
    this.materials.push(mat);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(cx, 0, cz), mat);
    mesh.receiveShadow = true;
    this.root.add(mesh); this.shootables.push(mesh);
    return mesh;
  }

  /**
   * Raios de luz falsos (poeira iluminada entrando por janelas): planos aditivos
   * com degradê, sem luz de verdade. Cada raio: topo (x,y,z), descida (dx,dz por
   * metro de queda), largura e comprimento. Um desenho para todos.
   */
  godRays(rays: { x: number; y: number; z: number; dx: number; dz: number; w: number; len: number }[], color = 0xfff0c8, opacity = 0.1) {
    if (!rays.length) return;
    const geos: THREE.BufferGeometry[] = [];
    for (const r of rays) {
      const dir = new THREE.Vector3(r.dx, -1, r.dz).normalize();
      for (const turn of [0, Math.PI / 2]) {
        const g = new THREE.PlaneGeometry(r.w, r.len).translate(0, -r.len / 2, 0);
        g.rotateY(turn);
        g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir));
        g.translate(r.x, r.y, r.z);
        geos.push(g);
      }
    }
    const n = 64, d = new Uint8Array(4 * n * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < 4; x++) { const v = Math.round(255 * Math.pow(y / (n - 1), 1.6)); d.set([v, v, v, 255], (y * 4 + x) * 4); }
    const grad = new THREE.DataTexture(d, 4, n, THREE.RGBAFormat); grad.magFilter = THREE.LinearFilter; grad.needsUpdate = true;
    const mat = new THREE.MeshBasicMaterial({ color, map: grad, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
    geos.forEach((g) => g.dispose());
    mesh.renderOrder = 3;
    this.root.add(mesh); this.materials.push(mat);
  }

  /** cilindro em pé (tanque, coluna): visual redondo, colisor quadrado inscrito (aproximado) */
  cylinder(x: number, z: number, r: number, h: number, m: THREE.Material, y = 0, seg = 20, collide = true) {
    const g = new THREE.CylinderGeometry(r, r, h, seg, 1);
    // UV em metros
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (2 * Math.PI * r) / 2, uv.getY(i) * h / 2);
    g.translate(x, y + h / 2, z);
    this.push(m, g);
    if (!collide) return;
    const k = r * 0.85;
    this.addCollider(new THREE.Box3(new THREE.Vector3(x - k, y, z - k), new THREE.Vector3(x + k, y + h, z + k)), this.surf.get(m) ?? 'metal', true);
  }

  /** cano deitado (só visual); along = 'x' ou 'z' */
  pipe(x: number, y: number, z: number, r: number, len: number, along: 'x' | 'z', m: THREE.Material) {
    const g = new THREE.CylinderGeometry(r, r, len, 10, 1, true);
    g.rotateZ(Math.PI / 2); if (along === 'z') g.rotateY(Math.PI / 2);
    g.translate(x, y, z);
    this.push(m, g);
  }

  /** placa ou pintura (desenhada no navegador depois; aqui só o lugar) */
  sign(s: SignSpec) { this.signs.push(s); }

  /** marca de ponto de bomba: letra grande pintada no chão (floorY = altura do piso, se for um palco/laje) */
  site(id: 'A' | 'B', x: number, z: number, w: number, d: number, floorY = 0): BombSite {
    const box = new THREE.Box3(new THREE.Vector3(x - w / 2, floorY, z - d / 2), new THREE.Vector3(x + w / 2, floorY + 3, z + d / 2));
    this.signs.push({ kind: 'floor', lines: [{ text: id, size: 300, color: '#e8c23a' }], bg: 'transparent', w: 3.2, h: 3.2, pos: [x, floorY + 0.015, z], rotY: 0, px: [512, 512] });
    return { id, box };
  }

  /**
   * Fecha o mapa: une a geometria estática (um mesh por material), cria as
   * sombras de contato e devolve as partes comuns do Level.
   */
  finish() {
    for (const [m, geos] of this.parts) {
      const merged = mergeGeometries(geos.map((g) => (g.index ? g.toNonIndexed() : g)));
      geos.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(merged, m);
      mesh.castShadow = !this.glow.has(m); mesh.receiveShadow = true;
      this.root.add(mesh); this.shootables.push(mesh);
    }
    this.parts.clear();

    // Sombras de contato: mancha escura suave na base de tudo que toca o chão.
    const blobs: THREE.BufferGeometry[] = [];
    const sz = new THREE.Vector3(), ct = new THREE.Vector3();
    const movable = new Set<THREE.Box3>([...this.props.crates, ...this.props.barrels.map((b) => b.box), ...this.props.panes]);
    for (const c of this.colliders) {
      if (c.min.y > 0.05 || c.min.y < -0.05 || movable.has(c)) continue;
      c.getSize(sz); c.getCenter(ct);
      if (sz.y < 0.2) continue; // degraus baixos / pisos não fazem mancha
      const g = new THREE.PlaneGeometry(sz.x + 1.1, sz.z + 1.1).rotateX(-Math.PI / 2);
      g.translate(ct.x, 0.006, ct.z); blobs.push(g);
    }
    if (blobs.length) {
      const blobMat = new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: T.softRect(), transparent: true, opacity: 0.55, depthWrite: true, depthFunc: THREE.LessDepth, polygonOffset: true, polygonOffsetFactor: -1, fog: true });
      const contact = new THREE.Mesh(mergeGeometries(blobs), blobMat);
      blobs.forEach((g) => g.dispose());
      contact.renderOrder = 1;
      this.root.add(contact);
      this.materials.push(blobMat);
    }
    return {
      root: this.root, colliders: this.colliders, approxColliders: this.approxColliders, surfaces: this.surfaces,
      shootables: this.shootables, materials: this.materials, props: this.props, lamps: this.lamps, pools: this.pools, signs: this.signs,
    };
  }
}

/** Monta o Level final a partir do kit. */
export function assemble(b: MapBuilder, rest: Omit<Level, 'root' | 'colliders' | 'approxColliders' | 'surfaces' | 'shootables' | 'materials' | 'props' | 'lamps' | 'pools' | 'signs'> & { look: MapLook }): Level {
  return { ...b.finish(), ...rest };
}
