// Pega bugs de animação do personagem do lobby sem precisar de WebGL:
// braço atravessando o peito e mão que não alcança a arma (fica "solta").
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CATALOG } from '../src/core/catalog';
import { ACTIONS, ACTION_ORDER } from '../src/lobby/pose';
import { Rig } from '../src/lobby/rig';

// tronco (colete + roupa) no espaço do tronco, um pouco encolhido (tolerância)
// colete de verdade (0.48 x 0.40 x 0.32, centro em y 1.2) e roupa por baixo até o ombro
const TORSO = new THREE.Box3(new THREE.Vector3(-0.24, 1.0, -0.16), new THREE.Vector3(0.24, 1.4, 0.16));
const ARM_R = 0.045; // meia largura do braço (0.11) menos um pouco de folga
const REACH = 0.66 + 0.02; // braço + antebraço (+ folga)

function rng(seed: number) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

/** Menor distância entre um segmento e a caixa (amostrado). */
function clearance(a: THREE.Vector3, b: THREE.Vector3, from = 0): number {
  let min = Infinity;
  const p = new THREE.Vector3();
  for (let i = 0; i <= 24; i++) {
    const t = from + (1 - from) * (i / 24);
    p.lerpVectors(a, b, t);
    min = Math.min(min, TORSO.containsPoint(p) ? -1 : TORSO.distanceToPoint(p));
  }
  return min;
}

const primaries = CATALOG.filter((e) => e.slot === 'primary');

describe('personagem do lobby: braços não atravessam o corpo', () => {
  for (const e of primaries) {
    it(e.id, { timeout: 30000 }, () => {
      const problems = new Set<string>();
      for (const seed of [7, 1234]) for (const action of [null, ...ACTION_ORDER]) {
        const rig = new Rig(rng(seed + e.id.length));
        rig.setWeapon(e);
        if (action) rig.choreo.play(action); else rig.choreo.play('scan');
        const dur = (action ? ACTIONS[action].duration : 0) + 1.5;
        for (let t = 0; t < dur; t += 1 / 30) {
          rig.animate(1 / 30, t);
          if (t < 0.4) continue; // molas assentando na largada
          rig.arms.forEach((arm, i) => {
            const name = `${action ?? 'parado'} ${i === 0 ? 'mão do gatilho' : 'mão de apoio'}`;
            if (clearance(arm.shoulder, arm.elbow, 0.15) < ARM_R) problems.add(`${name}: braço no peito`);
            if (clearance(arm.elbow, arm.target) < ARM_R) problems.add(`${name}: antebraço no peito`);
            if (arm.target.distanceTo(arm.shoulder) > REACH) problems.add(`${name}: não alcança`);
          });
        }
        rig.dispose();
      }
      if (problems.size) throw new Error([...problems].join(" | "));
      expect(problems.size).toBe(0);
    });
  }
});
