import * as THREE from 'three';

// Placas pintadas (só no navegador: usam <canvas> para o texto).

function textTexture(lines: { text: string; size: number; color: string }[], w: number, h: number, bg: string) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 8; g.strokeRect(10, 10, w - 20, h - 20);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  let y = h / 2 - ((lines.length - 1) * lines[0].size) / 2;
  for (const l of lines) { g.font = `700 ${l.size}px "Chakra Petch", sans-serif`; g.fillStyle = l.color; g.fillText(l.text, w / 2, y); y += l.size * 1.05; }
  // desgaste
  for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.12})`; g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 10, 1 + Math.random() * 3); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** Cria as placas. Retorna caixas de colisão finas para os tiros acertarem a placa. */
export async function addSigns(scene: THREE.Object3D): Promise<THREE.Box3[]> {
  // o texto vai para uma textura uma vez só: espera a fonte carregar (até 1,5 s)
  try { await Promise.race([document.fonts.load('700 120px "Chakra Petch"'), new Promise((r) => setTimeout(r, 1500))]); } catch { /* usa a fonte reserva */ }
  const colliders: THREE.Box3[] = [];
  const make = (tex: THREE.Texture, w: number, h: number, pos: [number, number, number], rotY: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 }));
    m.position.set(...pos); m.rotation.y = rotY; m.receiveShadow = true;
    scene.add(m);
    m.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(m).expandByScalar(0.02);
    colliders.push(b);
  };
  make(textTexture([{ text: 'ARMAZÉM 3', size: 120, color: '#f4efe6' }, { text: 'ZONA PORTUÁRIA · CARGA', size: 48, color: '#f2b233' }], 1024, 320, '#1f3a2c'), 6.4, 2, [0, 5.2, -11.72], 0);
  make(textTexture([{ text: 'STRIKE FORCE BR', size: 92, color: '#f4efe6' }, { text: 'ÁREA DE TREINAMENTO', size: 44, color: '#f2b233' }], 1024, 300, '#7a1f1f'), 5, 1.5, [0, 2.2, 39.7], Math.PI);
  make(textTexture([{ text: 'PÁTIO B', size: 140, color: '#111' }], 640, 300, '#e8c23a'), 2.4, 1.1, [39.7, 2.2, -10], -Math.PI / 2);
  return colliders;
}
