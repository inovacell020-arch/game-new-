import { describe, expect, it } from 'vitest';
import { CATALOG } from '../src/core/catalog';
import { GRENADES, WEAPONS, zoneDamage } from '../src/core/weapons';
import { MODEL_IDS } from '../src/game/gunModels';

describe('Armas do jogo (vindas do catálogo)', () => {
  it('toda arma de fogo do catálogo é jogável e toda granada tem regra', () => {
    for (const e of CATALOG) {
      if (e.slot === 'grenade') { expect(GRENADES[e.id]?.fuse).toBeGreaterThan(0); continue; }
      const w = WEAPONS[e.id];
      expect(w, e.id).toBeDefined();
      expect(w.magSize).toBe(e.stats.mag);
      expect(w.damage).toBe(e.stats.damage);
      expect(w.fireInterval).toBeCloseTo(60 / e.stats.fireRate);
      expect(w.reserve).toBeGreaterThan(0);
      expect(w.speed).toBeGreaterThan(0.8); expect(w.speed).toBeLessThanOrEqual(1);
      expect(w.slot).toBe(e.slot === 'primary' ? 1 : 2);
    }
  });
  it('toda arma do catálogo tem modelo 3D', () => {
    for (const e of CATALOG) expect(MODEL_IDS, e.id).toContain(e.id);
  });
  it('submetralhadoras são automáticas; escopetas, precisão e pistolas não', () => {
    for (const w of Object.values(WEAPONS)) {
      if (w.cls === 'smg' || w.cls === 'rifle' || w.cls === 'mg') expect(w.automatic, w.id).toBe(true);
      if (w.cls === 'shotgun' || w.cls === 'sniper' || w.cls === 'pistol') expect(w.automatic, w.id).toBe(false);
    }
  });
  it('precisão: luneta aproxima e só acerta bem mirando', () => {
    for (const w of Object.values(WEAPONS).filter((x) => x.cls === 'sniper')) {
      expect(w.scoped).toBe(true);
      expect(w.zoom).toBeGreaterThanOrEqual(3);
      expect(w.aimSpread).toBeLessThan(w.spread / 20);
    }
    // um tiro no peito da pesada derruba (100 de vida)
    expect(zoneDamage('sniper-p338', 'torso')).toBeGreaterThanOrEqual(100);
  });
  it('escopetas soltam vários bagos e cabeça dá mais dano', () => {
    expect(WEAPONS.shotgun.pellets).toBe(9);
    expect(WEAPONS['shotgun-x12'].pellets).toBeGreaterThan(1);
    expect(zoneDamage('smg-k5', 'head')).toBeGreaterThan(zoneDamage('smg-k5', 'torso'));
    expect(zoneDamage('rifle', 'leg')).toBeLessThan(zoneDamage('rifle', 'torso'));
  });
});
