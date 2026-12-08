import { describe, expect, it } from 'vitest';
import { ACCOUNTS_KEY, AccountStore, REMEMBER_MS, SESSION_KEY, SHORT_MS, TAG_RE, cleanEmail, cleanTag, type KV } from '../src/account/accounts';
import { hashPassword, sameHex } from '../src/account/password';
import { ACCOUNT_DATA_KEYS, OWNER_KEY, activateAccount, deactivateAccount } from '../src/account/profileData';
import { PROFILE_KEY } from '../src/lobby/profile';
import { PROGRESS_KEY } from '../src/progression/store';

const mem = (): KV & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};

function setup() {
  const local = mem(), session = mem();
  let t = 1_000_000;
  const store = new AccountStore({ local, session, now: () => t, iterations: 1000 });
  return { local, session, store, tick: (ms: number) => { t += ms; } };
}
const reg = (s: AccountStore, over: Partial<Parameters<AccountStore['register']>[0]> = {}) =>
  s.register({ email: 'Biel@Gmail.com ', nick: 'Biel', password: 'segredo1', confirm: 'segredo1', remember: true, ...over });

describe('senha', () => {
  it('hash PBKDF2 conhecido (vetor RFC 6070 adaptado a SHA-256) e comparação', async () => {
    // PBKDF2-HMAC-SHA256("password", "salt", 1, 32)
    const salt = Buffer.from('salt').toString('hex');
    expect(await hashPassword('password', salt, 1)).toBe('120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b');
    expect(sameHex('ab', 'ab')).toBe(true);
    expect(sameHex('ab', 'ac')).toBe(false);
    expect(sameHex('ab', 'abc')).toBe(false);
  });
});

describe('cadastro', () => {
  it('cria conta, já entra, e não guarda a senha em lugar nenhum', async () => {
    const { local, session, store } = setup();
    const r = await reg(store);
    expect(r).toMatchObject({ ok: true, account: { email: 'biel@gmail.com', nick: 'Biel' } });
    const everything = [...local.m.values(), ...session.m.values()].join('\n');
    expect(everything).not.toContain('segredo1');
    expect(await store.current()).toMatchObject({ nick: 'Biel' });
  });
  it('valida cada campo com mensagem no campo certo', async () => {
    const { store } = setup();
    expect(await reg(store, { email: 'nao-e-email' })).toMatchObject({ ok: false, field: 'email' });
    expect(await reg(store, { nick: 'ab' })).toMatchObject({ ok: false, field: 'nick' });
    expect(await reg(store, { nick: '<script>' })).toMatchObject({ ok: false, field: 'nick' });
    expect(await reg(store, { password: '123', confirm: '123' })).toMatchObject({ ok: false, field: 'password' });
    expect(await reg(store, { password: '      ', confirm: '      ' })).toMatchObject({ ok: false, field: 'password' });
    expect(await reg(store, { confirm: 'outra123' })).toMatchObject({ ok: false, field: 'confirm' });
    expect(await store.count()).toBe(0);
  });
  it('e-mail e apelido não repetem (apelido sem diferenciar maiúsculas)', async () => {
    const { store } = setup();
    await reg(store);
    expect(await reg(store, { nick: 'Outro' })).toMatchObject({ ok: false, field: 'email' });
    expect(await reg(store, { email: 'x@y.com', nick: 'BIEL' })).toMatchObject({ ok: false, field: 'nick' });
    expect(await store.count()).toBe(1);
  });
  it('cada conta ganha um ID público de 8 dígitos, único e que não muda', async () => {
    const { local, store } = setup();
    for (let i = 0; i < 20; i++) await reg(store, { email: `p${i}@x.com`, nick: `Player${i}` });
    const tags = store.directory().map((a) => a.tag);
    for (const t of tags) expect(t).toMatch(TAG_RE);
    expect(new Set(tags).size).toBe(20);
    // conta salva antes de existir ID: ganha um e ele fica gravado
    const raw = JSON.parse(local.getItem(ACCOUNTS_KEY)!);
    delete raw.accounts[0].tag;
    raw.accounts[1].tag = raw.accounts[2].tag; // repetido também é corrigido
    local.setItem(ACCOUNTS_KEY, JSON.stringify(raw));
    const fixed = store.directory().map((a) => a.tag);
    expect(new Set(fixed).size).toBe(20);
    expect(store.directory().map((a) => a.tag)).toEqual(fixed);
    expect(cleanTag(' #4821 3907 ')).toBe('48213907');
    expect(cleanTag('0123')).toBeNull();
  });
  it('cleanEmail', () => {
    expect(cleanEmail('  A@B.com ')).toBe('a@b.com');
    expect(cleanEmail('a@b')).toBeNull();
    expect(cleanEmail('a b@c.com')).toBeNull();
  });
});

describe('entrar e lembrar login', () => {
  it('entra com e-mail ou apelido; senha errada dá a mesma mensagem que conta inexistente', async () => {
    const { store } = setup();
    await reg(store);
    await store.logout();
    expect(await store.current()).toBeNull();
    expect(await store.login('BIEL@gmail.com', 'segredo1', false)).toMatchObject({ ok: true });
    expect(await store.login('biel', 'segredo1', false)).toMatchObject({ ok: true });
    const wrong = await store.login('biel', 'errada', false);
    const none = await store.login('ninguem', 'errada', false);
    expect(wrong).toMatchObject({ ok: false, field: 'login' });
    expect(none).toEqual(wrong);
  });
  it('lembrar: token no localStorage por 30 dias; sem lembrar: sessionStorage por 12 h', async () => {
    const a = setup();
    await reg(a.store, { remember: true });
    expect(a.local.getItem(SESSION_KEY)).not.toBeNull();
    expect(a.session.getItem(SESSION_KEY)).toBeNull();
    expect(a.local.getItem(SESSION_KEY)).not.toContain('segredo1');
    a.tick(REMEMBER_MS - 1000);
    expect(await a.store.current()).not.toBeNull();
    a.tick(2000);
    expect(await a.store.current()).toBeNull();

    const b = setup();
    await reg(b.store, { remember: false });
    expect(b.local.getItem(SESSION_KEY)).toBeNull();
    expect(b.session.getItem(SESSION_KEY)).not.toBeNull();
    b.tick(SHORT_MS + 1);
    expect(await b.store.current()).toBeNull();
  });
  it('token adulterado ou de sessão encerrada não entra', async () => {
    const { local, store } = setup();
    await reg(store);
    const s = JSON.parse(local.getItem(SESSION_KEY)!);
    local.setItem(SESSION_KEY, JSON.stringify({ ...s, token: 'f'.repeat(64) }));
    expect(await store.current()).toBeNull();
    local.setItem(SESSION_KEY, JSON.stringify(s));
    expect(await store.current()).not.toBeNull();
    await store.logout();
    local.setItem(SESSION_KEY, JSON.stringify(s)); // token velho copiado de volta
    expect(await store.current()).toBeNull();
  });
  it('dados corrompidos não quebram', async () => {
    const { local, store } = setup();
    local.setItem(ACCOUNTS_KEY, '{lixo');
    local.setItem(SESSION_KEY, 'lixo');
    expect(await store.count()).toBe(0);
    expect(await store.current()).toBeNull();
    expect(await reg(store)).toMatchObject({ ok: true });
  });
  it('trocar apelido respeita as regras e outras contas', async () => {
    const { store } = setup();
    const a = await reg(store);
    await reg(store, { email: 'b@b.com', nick: 'Outro' });
    if (!a.ok) throw new Error();
    expect(await store.rename(a.account.id, 'outro')).toMatchObject({ ok: false, field: 'nick' });
    expect(await store.rename(a.account.id, 'Gabriel')).toMatchObject({ ok: true, account: { nick: 'Gabriel' } });
    expect(await store.login('gabriel', 'segredo1', false)).toMatchObject({ ok: true });
  });
});

describe('perfil por conta', () => {
  const A = { id: 'a', tag: '11111111', email: 'a@a.com', nick: 'Alfa' }, B = { id: 'b', tag: '22222222', email: 'b@b.com', nick: 'Bravo' };
  it('primeira conta fica com o progresso de antes; a segunda começa do zero; cada uma volta com o seu', () => {
    const kv = mem();
    kv.setItem(PROGRESS_KEY, '{"xp":5000}');
    activateAccount(kv, A);
    expect(kv.getItem(PROGRESS_KEY)).toBe('{"xp":5000}');
    expect(JSON.parse(kv.getItem(PROFILE_KEY)!).name).toBe('Alfa');

    activateAccount(kv, B); // outra conta entra no mesmo navegador
    expect(kv.getItem(PROGRESS_KEY)).toBeNull();
    expect(JSON.parse(kv.getItem(PROFILE_KEY)!).name).toBe('Bravo');
    kv.setItem(PROGRESS_KEY, '{"xp":10}');

    deactivateAccount(kv);
    for (const k of ACCOUNT_DATA_KEYS) expect(kv.getItem(k)).toBeNull();
    expect(kv.getItem(OWNER_KEY)).toBeNull();

    activateAccount(kv, A);
    expect(kv.getItem(PROGRESS_KEY)).toBe('{"xp":5000}');
    activateAccount(kv, B);
    expect(kv.getItem(PROGRESS_KEY)).toBe('{"xp":10}');
  });
});

describe('sessões em várias abas', () => {
  it('token vencido desta aba não apaga o login lembrado; sair desta aba não apaga o lembrado', async () => {
    const { local, session, store, tick } = setup();
    await reg(store, { remember: false });          // aba com sessão curta
    tick(SHORT_MS - 1000);
    await store.login('biel', 'segredo1', true);    // outra janela entra lembrando
    session.setItem(SESSION_KEY, JSON.stringify({ id: 'x', token: 'a'.repeat(64) })); // aba com token velho
    expect(await store.current()).toMatchObject({ nick: 'Biel' });
    expect(local.getItem(SESSION_KEY)).not.toBeNull();
    expect(session.getItem(SESSION_KEY)).toBeNull();
  });
  it('senha e confirmação iguais em formas Unicode diferentes são aceitas', async () => {
    const { store } = setup();
    expect(await reg(store, { password: 'café123', confirm: 'café123' })).toMatchObject({ ok: true });
  });
});

describe('sem crypto.subtle (jogo aberto pelo IP da rede, http)', () => {
  it('a versão em JS dá o mesmo hash e o cadastro/entrada funcionam', async () => {
    const salt = Buffer.from('salt').toString('hex');
    const viaSubtle = await hashPassword('password', salt, 1000);
    const real = globalThis.crypto.subtle;
    Object.defineProperty(globalThis.crypto, 'subtle', { value: undefined, configurable: true });
    try {
      expect(await hashPassword('password', salt, 1000)).toBe(viaSubtle);
      const { store } = setup();
      expect(await reg(store)).toMatchObject({ ok: true });
      expect(await store.current()).toMatchObject({ nick: 'Biel' });
      expect(await store.login('biel', 'segredo1', true)).toMatchObject({ ok: true });
    } finally {
      Object.defineProperty(globalThis.crypto, 'subtle', { value: real, configurable: true });
    }
  });
});
