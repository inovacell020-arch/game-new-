import * as THREE from 'three';
import type { SignSpec } from './level';

// Placas pintadas (só no navegador: usam <canvas> para o texto).

function textTexture(lines: { text: string; size: number; color: string }[], w: number, h: number, bg: string) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  const paint = bg === 'transparent'; // pintura no chão: só o texto, gasto
  if (!paint) {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 8; g.strokeRect(10, 10, w - 20, h - 20);
  } else {
    g.strokeStyle = lines[0].color; g.lineWidth = 14; g.globalAlpha = 0.85; g.strokeRect(24, 24, w - 48, h - 48);
  }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  let y = h / 2 - ((lines.length - 1) * lines[0].size) / 2;
  for (const l of lines) { g.font = `700 ${l.size}px "Chakra Petch", sans-serif`; g.fillStyle = l.color; g.fillText(l.text, w / 2, y); y += l.size * 1.05; }
  // desgaste
  if (paint) {
    // tinta gasta: apaga pedaços do desenho
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(0,0,0,${0.3 + Math.random() * 0.7})`; g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 14, 1 + Math.random() * 5); }
    g.globalCompositeOperation = 'source-over';
  } else for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.12})`; g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 10, 1 + Math.random() * 3); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** Cria as placas e pinturas do mapa. Retorna caixas de colisão finas para os tiros acertarem as placas (pinturas no chão não têm). */
export async function addSigns(scene: THREE.Object3D, specs: readonly SignSpec[]): Promise<THREE.Box3[]> {
  if (!specs.length) return [];
  // o texto vai para uma textura uma vez só: espera a fonte carregar (até 1,5 s)
  try { await Promise.race([document.fonts.load('700 120px "Chakra Petch"'), new Promise((r) => setTimeout(r, 1500))]); } catch { /* usa a fonte reserva */ }
  const colliders: THREE.Box3[] = [];
  for (const s of specs) {
    const tex = textTexture(s.lines, s.px[0], s.px[1], s.bg);
    const floor = s.kind === 'floor';
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, ...(s.glow ? { emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 1.6 } : {}), polygonOffset: true, polygonOffsetFactor: -2, transparent: floor, depthWrite: !floor });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), mat);
    m.position.set(...s.pos);
    if (floor) { m.rotation.set(-Math.PI / 2, 0, s.rotY); m.renderOrder = 1; }
    else m.rotation.y = s.rotY;
    m.receiveShadow = true;
    scene.add(m);
    if (floor) continue;
    m.updateMatrixWorld(true);
    colliders.push(new THREE.Box3().setFromObject(m).expandByScalar(0.02));
  }
  return colliders;
}
