import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS, PRESETS, loadSettings, applyPreset, matchPreset } from '../src/core/settings';

describe('Configurações gráficas', () => {
  it('sem nada salvo usa o padrão', () => {
    expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  it('JSON quebrado não derruba o jogo', () => {
    expect(loadSettings('{oops')).toEqual(DEFAULT_SETTINGS);
  });

  it('ignora chaves desconhecidas e valores de tipo errado ou fora da faixa', () => {
    const s = loadSettings(JSON.stringify({ hack: 1, shadows: 'sim', exposure: 99, fov: 90, shadowRes: 333 }));
    expect('hack' in s).toBe(false);
    expect(s.shadows).toBe(DEFAULT_SETTINGS.shadows);
    expect(s.exposure).toBe(DEFAULT_SETTINGS.exposure);
    expect(s.shadowRes).toBe(DEFAULT_SETTINGS.shadowRes);
    expect(s.fov).toBe(90);
  });

  it('preset muda só o que é de qualidade e mantém controles do jogador', () => {
    const s = { ...DEFAULT_SETTINGS, fov: 95, sensitivity: 0.003 };
    const low = applyPreset(s, 'Baixo');
    expect(low.preset).toBe('Baixo');
    expect(low.ao).toBe(false);
    expect(low.fov).toBe(95);
    expect(low.sensitivity).toBe(0.003);
    for (const p of Object.keys(PRESETS)) expect(applyPreset(s, p as keyof typeof PRESETS).preset).toBe(p);
  });

  it('nome de preset herdado do JavaScript (toString, __proto__) é rejeitado', () => {
    for (const bad of ['toString', 'constructor', '__proto__', 'hasOwnProperty'])
      expect(loadSettings(JSON.stringify({ preset: bad })).preset).toBe(DEFAULT_SETTINGS.preset);
    expect(loadSettings(JSON.stringify({ preset: 'Personalizado' })).preset).toBe('Personalizado');
  });

  it('mexer numa opção solta vira Personalizado; voltar ao valor do preset volta o nome', () => {
    const s = applyPreset(DEFAULT_SETTINGS, 'Alto');
    expect(matchPreset({ ...s, bloom: false })).toBe('Personalizado');
    expect(matchPreset({ ...s })).toBe('Alto');
    expect(matchPreset(applyPreset(s, 'Baixo'))).toBe('Baixo');
  });
});
