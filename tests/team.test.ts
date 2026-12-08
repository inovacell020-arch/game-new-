import { describe, expect, it } from 'vitest';
import { DEFAULT_TEAM, TEAMS, parseTeam, rivalOf } from '../src/core/team';

describe('times', () => {
  it('lê o time salvo e ignora valor estranho', () => {
    expect(parseTeam('serpentes')).toBe('serpentes');
    expect(parseTeam('nao-existe')).toBe(DEFAULT_TEAM);
    expect(parseTeam(null)).toBe(DEFAULT_TEAM);
  });
  it('o rival é sempre o outro time', () => {
    for (const t of TEAMS) expect(rivalOf(t.id).id).not.toBe(t.id);
  });
});
