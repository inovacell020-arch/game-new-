import { describe, expect, it } from 'vitest';
import { CATALOG, catalogEntry } from '../src/core/catalog';
import { DEFAULT_LOADOUT, parseLoadout } from '../src/core/loadout';

describe('Catálogo e equipamento', () => {
  it('ids únicos e números válidos', () => {
    expect(new Set(CATALOG.map((e) => e.id)).size).toBe(CATALOG.length);
    for (const e of CATALOG) {
      expect(e.stats.recoil).toBeGreaterThanOrEqual(0); expect(e.stats.recoil).toBeLessThanOrEqual(1);
      expect(e.stats.mobility).toBeGreaterThanOrEqual(0); expect(e.stats.mobility).toBeLessThanOrEqual(1);
      expect(e.stats.mag).toBeGreaterThan(0);
    }
    expect(CATALOG.filter((e) => e.cls === 'smg').length).toBeGreaterThanOrEqual(5);
    expect(catalogEntry('gren-smoke')?.slot).toBe('grenade');
  });
  it('carrega o padrão quando não há nada ou está quebrado', () => {
    expect(parseLoadout(null)).toEqual(DEFAULT_LOADOUT);
    expect(parseLoadout('{oops')).toEqual(DEFAULT_LOADOUT);
  });
  it('aceita uma escolha válida e rejeita campo a campo o que não vale', () => {
    expect(parseLoadout(JSON.stringify({ primary: 'smg-k5', secondary: 'pistol-d50', grenades: ['gren-smoke', 'gren-smoke'] })))
      .toEqual({ primary: 'smg-k5', secondary: 'pistol-d50', grenades: ['gren-smoke', 'gren-smoke'] });
    const bad = parseLoadout(JSON.stringify({ primary: 'pistol', secondary: 'nada', grenades: ['gren-frag', 'gren-frag', 'gren-frag'] }));
    expect(bad).toEqual(DEFAULT_LOADOUT);
  });
});
