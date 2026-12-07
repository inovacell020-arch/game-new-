// Configurações gráficas e de controle, com validação do que vem do
// localStorage (dado salvo nunca pode quebrar o jogo).

export const SHADOW_RES = [2048, 4096] as const;

export interface Settings {
  /** preset atual, ou 'Personalizado' quando o jogador mexeu em opções soltas */
  preset: PresetName | typeof CUSTOM;
  shadows: boolean;
  shadowRes: (typeof SHADOW_RES)[number];
  ao: boolean;
  bloom: boolean;
  smaa: boolean;
  fog: boolean;
  /** limite de pixel ratio (escala de resolução) */
  maxDpr: number;
  /** baixa a resolução sozinho para manter 60 FPS */
  autoRes: boolean;
  /** cor de cinema (menos saturada, quente), vinheta, granulado e poeira no ar */
  cinematic: boolean;
  sunElevation: number;
  sunAzimuth: number;
  exposure: number;
  envIntensity: number;
  fov: number;
  sensitivity: number;
}

export const PRESETS = {
  Baixo: { shadows: true, shadowRes: 2048, ao: false, bloom: false, smaa: false, maxDpr: 0.75 },
  Médio: { shadows: true, shadowRes: 2048, ao: false, bloom: false, smaa: false, maxDpr: 1 },
  Alto: { shadows: true, shadowRes: 4096, ao: false, bloom: true, smaa: true, maxDpr: 1 },
  Ultra: { shadows: true, shadowRes: 4096, ao: true, bloom: true, smaa: true, maxDpr: 1.5 },
} as const satisfies Record<string, Partial<Settings>>;
export type PresetName = keyof typeof PRESETS;
export const CUSTOM = 'Personalizado' as const;

/** Opções que fazem parte de um preset (mexer nelas vira 'Personalizado'). */
export const QUALITY_KEYS = ['shadows', 'shadowRes', 'ao', 'bloom', 'smaa', 'maxDpr'] as const;

export const DEFAULT_SETTINGS: Settings = {
  preset: 'Médio', ...PRESETS.Médio, autoRes: true, cinematic: true,
  fog: true, sunElevation: 38, sunAzimuth: 140, exposure: 0.85, envIntensity: 0.8, fov: 78, sensitivity: 0.0022,
};

/** Faixas válidas dos números (mesmas do painel). */
export const RANGES: Partial<Record<keyof Settings, [number, number]>> = {
  maxDpr: [0.5, 2], sunElevation: [2, 70], sunAzimuth: [0, 360], exposure: [0.4, 2],
  envIntensity: [0, 2], fov: [60, 100], sensitivity: [0.0008, 0.005],
};

function valid<K extends keyof Settings>(key: K, v: unknown): v is Settings[K] {
  const def = DEFAULT_SETTINGS[key];
  if (key === 'preset') return v === CUSTOM || (typeof v === 'string' && Object.hasOwn(PRESETS, v));
  if (key === 'shadowRes') return (SHADOW_RES as readonly unknown[]).includes(v);
  if (typeof def !== typeof v) return false;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return false;
    const r = RANGES[key];
    if (r && (v < r[0] || v > r[1])) return false;
  }
  return true;
}

export function loadSettings(raw: string | null): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS };
  if (!raw) return out;
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return out; }
  if (!data || typeof data !== 'object') return out;
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    const v = (data as Record<string, unknown>)[key];
    if (valid(key, v)) (out as unknown as Record<string, unknown>)[key] = v;
  }
  return out;
}

export function applyPreset(s: Settings, name: PresetName): Settings {
  return { ...s, ...PRESETS[name], preset: name };
}

/** Nome do preset que bate exatamente com as opções atuais, ou 'Personalizado'. */
export function matchPreset(s: Settings): Settings['preset'] {
  for (const [name, p] of Object.entries(PRESETS) as [PresetName, Partial<Settings>][]) {
    if (QUALITY_KEYS.every((k) => p[k] === s[k])) return name;
  }
  return CUSTOM;
}
