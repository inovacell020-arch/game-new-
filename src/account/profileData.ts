// Cada conta tem o próprio perfil: apelido, patente/XP, armas equipadas, time e créditos.
//
// O jogo e o lobby leem essas chaves fixas do localStorage (sfbr-lobby-v1, sfbr-progresso-v1...).
// Em vez de mexer em todos esses módulos, a conta que entra "veste" os dados dela nessas chaves,
// e ao sair (ou quando outra conta entra) eles são guardados de volta numa chave só da conta.

import { loadProfile, PROFILE_KEY, saveProfile } from '../lobby/profile';
import { PROGRESS_KEY } from '../progression/store';
import { LOADOUT_KEY } from '../core/loadout';
import { TEAM_KEY } from '../core/team';
import type { Account, KV } from './accounts';

/** Dados que pertencem à conta (configurações gráficas não: são do computador). */
export const ACCOUNT_DATA_KEYS = [PROFILE_KEY, PROGRESS_KEY, LOADOUT_KEY, TEAM_KEY] as const;
/** De quem são os dados que estão nas chaves acima agora. */
export const OWNER_KEY = 'sfbr-conta-ativa-v1';
/** Já houve conta neste navegador? (o progresso de antes das contas vai para a primeira) */
export const ADOPTED_KEY = 'sfbr-dados-adotados-v1';
export const stashKey = (accountId: string) => `sfbr-conta-dados-v1:${accountId}`;

function stash(kv: KV, accountId: string): void {
  const data: Record<string, string> = {};
  for (const k of ACCOUNT_DATA_KEYS) { const v = kv.getItem(k); if (v !== null) data[k] = v; }
  kv.setItem(stashKey(accountId), JSON.stringify(data));
}

function clear(kv: KV): void { for (const k of ACCOUNT_DATA_KEYS) kv.removeItem(k); }

function restore(kv: KV, accountId: string): void {
  const raw = kv.getItem(stashKey(accountId));
  if (!raw) return;
  let d: unknown;
  try { d = JSON.parse(raw); } catch { return; }
  if (!d || typeof d !== 'object') return;
  for (const k of ACCOUNT_DATA_KEYS) {
    const v = (d as Record<string, unknown>)[k];
    if (typeof v === 'string') kv.setItem(k, v);
  }
}

/** Coloca os dados da conta nas chaves do jogo. Chamar logo depois de entrar. */
export function activateAccount(kv: KV, acc: Account): void {
  const owner = kv.getItem(OWNER_KEY);
  if (owner !== acc.id) {
    // primeira conta do navegador: fica com o que já tinha sido jogado antes de existir conta
    const adoptLegacy = !owner && kv.getItem(ADOPTED_KEY) === null && kv.getItem(stashKey(acc.id)) === null;
    if (!adoptLegacy) {
      if (owner) stash(kv, owner);
      clear(kv);
      restore(kv, acc.id); // conta nova: fica tudo no padrão (nível 1, armas iniciais)
    }
    kv.setItem(OWNER_KEY, acc.id);
  }
  kv.setItem(ADOPTED_KEY, '1');
  // o apelido do perfil é sempre o da conta
  const p = loadProfile(kv.getItem(PROFILE_KEY));
  if (p.name !== acc.nick) { p.name = acc.nick; kv.setItem(PROFILE_KEY, saveProfile(p)); }
}

/** Sair da conta: guarda os dados dela e deixa as chaves limpas para a próxima. */
export function deactivateAccount(kv: KV): void {
  const owner = kv.getItem(OWNER_KEY);
  if (owner) stash(kv, owner);
  clear(kv);
  kv.removeItem(OWNER_KEY);
}
