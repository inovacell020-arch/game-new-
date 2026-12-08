// Senha nunca é guardada: só um "hash" lento (PBKDF2-SHA256 com sal aleatório).
// Quem abrir o armazenamento do navegador não descobre a senha a partir dele.

/** Recomendação atual da OWASP para PBKDF2-SHA256. Guardado por conta: dá para subir no futuro. */
export const PBKDF2_ITERATIONS = 600_000;

const enc = new TextEncoder();

export function toHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export function fromHex(s: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})*$/.test(s)) throw new Error('hex inválido');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function randomHex(bytes: number): string {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** crypto.subtle só existe em https/localhost. Pela rede de casa (http://192.168…) usa a versão em JS. */
const subtle = (): SubtleCrypto | null => globalThis.crypto?.subtle ?? null;
const noble = () => Promise.all([import('@noble/hashes/pbkdf2.js'), import('@noble/hashes/sha2.js')]);

export async function hashPassword(password: string, saltHex: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const pw = enc.encode(password.normalize('NFKC'));
  const salt = fromHex(saltHex);
  const s = subtle();
  if (!s) {
    const [{ pbkdf2Async }, { sha256 }] = await noble();
    // asyncTick: devolve o controle ao navegador de vez em quando (a tela não trava)
    return toHex(await pbkdf2Async(sha256, pw, salt, { c: iterations, dkLen: 32, asyncTick: 25 }));
  }
  const key = await s.importKey('raw', pw as BufferSource, 'PBKDF2', false, ['deriveBits']);
  const bits = await s.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256);
  return toHex(new Uint8Array(bits));
}

export async function sha256Hex(text: string): Promise<string> {
  const s = subtle();
  if (!s) { const [, { sha256 }] = await noble(); return toHex(sha256(enc.encode(text))); }
  return toHex(new Uint8Array(await s.digest('SHA-256', enc.encode(text))));
}

/** Compara sem parar no primeiro caractere diferente. */
export function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
