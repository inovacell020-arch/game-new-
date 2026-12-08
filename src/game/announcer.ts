// Locutor de abates: frase grande no meio da tela, voz e um "impacto" sonoro.
// Ideia inspirada nos servidores modificados de jogos de tiro antigos (abate duplo,
// sequência sem morrer, tiro na cabeça), mas com frases e sons próprios do jogo:
// nenhuma gravação de terceiros. A voz é a do próprio sistema (Web Speech,
// preferindo português do Brasil); sem voz no navegador, fica o texto e o impacto.
//
// Tempo de tela medido na referência: aparece em ~0,27 s, fica ~1,6 s, some em ~0,27 s.

/** Janela para somar abates seguidos (abate duplo, triplo...) */
export const MULTI_WINDOW = 4;

export interface Callout {
  /** texto da tela (e o que a voz fala) */
  text: string;
  /** 1 = comum ... 5 = máximo (cor, tamanho e peso do impacto) */
  level: 1 | 2 | 3 | 4 | 5;
}

const MULTI: Record<number, Callout> = {
  2: { text: 'Abate duplo', level: 2 },
  3: { text: 'Abate triplo', level: 3 },
  4: { text: 'Quatro de uma vez', level: 4 },
  5: { text: 'Esquadrão no chão', level: 5 },
};
const STREAK: Record<number, Callout> = {
  3: { text: 'Em sequência', level: 2 },
  5: { text: 'Ninguém segura', level: 3 },
  7: { text: 'Dominando a área', level: 4 },
  10: { text: 'Lenda do batalhão', level: 5 },
  15: { text: 'Força total', level: 5 },
};

/** Conta abates e decide o que anunciar (sem tela nem som: testável). */
export class KillStreak {
  private streak = 0;
  private multi = 0;
  private lastKill = -Infinity;
  private firstDone = false;

  /** abate confirmado em `now` segundos */
  kill(now: number, head: boolean): Callout | null {
    this.multi = now - this.lastKill <= MULTI_WINDOW ? this.multi + 1 : 1;
    this.lastKill = now;
    this.streak++;
    const first = !this.firstDone;
    this.firstDone = true;
    // prioridade: vários de uma vez > sequência sem morrer > cabeça > primeiro da partida
    if (this.multi >= 2) return MULTI[Math.min(5, this.multi)];
    if (STREAK[this.streak]) return STREAK[this.streak];
    if (head) return { text: 'Na cabeça', level: 1 };
    if (first) return { text: 'Primeiro abate', level: 1 };
    return null;
  }

  /** morreu: zera a sequência */
  died() { this.streak = 0; this.multi = 0; this.lastKill = -Infinity; }
}

export class Announcer {
  private readonly box: HTMLElement;
  private voice?: SpeechSynthesisVoice;
  /** volume da voz (0 desliga) */
  volume = 0.9;

  constructor(parent: HTMLElement, private readonly sting: (level: number) => void) {
    this.box = document.createElement('div');
    this.box.id = 'callout';
    this.box.setAttribute('aria-live', 'polite');
    parent.append(this.box);
    if (typeof speechSynthesis !== 'undefined') {
      const pick = () => {
        const all = speechSynthesis.getVoices();
        this.voice = all.find((v) => v.lang === 'pt-BR' && /male|daniel|antonio|felipe/i.test(v.name))
          ?? all.find((v) => v.lang === 'pt-BR') ?? all.find((v) => v.lang.startsWith('pt'));
      };
      pick();
      speechSynthesis.addEventListener?.('voiceschanged', pick);
    }
  }

  show(c: Callout) {
    const b = this.box;
    b.textContent = c.text;
    b.dataset.level = String(c.level);
    b.getAnimations().forEach((a) => a.cancel());
    b.animate([
      { opacity: 0, transform: 'translate(-50%, 0) scale(1.35)', filter: 'blur(3px)' },
      { opacity: 1, transform: 'translate(-50%, 0) scale(1)', filter: 'blur(0)', offset: 0.12 },
      { opacity: 1, transform: 'translate(-50%, 0) scale(1)', offset: 0.85 },
      { opacity: 0, transform: 'translate(-50%, 0) scale(0.96)' },
    ], { duration: 2150, easing: 'ease-out', fill: 'forwards' });
    this.sting(c.level);
    this.say(c);
  }

  private say(c: Callout) {
    if (typeof speechSynthesis === 'undefined' || this.volume <= 0) return;
    try {
      speechSynthesis.cancel(); // fala nova corta a anterior (nada de fila atrasada)
      const u = new SpeechSynthesisUtterance(c.text + '!');
      if (this.voice) u.voice = this.voice;
      u.lang = this.voice?.lang ?? 'pt-BR';
      u.pitch = 0.45;              // voz grave de locutor
      u.rate = 0.92 + c.level * 0.02;
      u.volume = this.volume;
      speechSynthesis.speak(u);
    } catch { /* sem voz: fica o texto e o impacto */ }
  }
}
