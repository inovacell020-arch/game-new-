# Sons gravados — origem e licença

Todos os arquivos `.ogg` desta pasta saíram de **gravações reais** com licença
**CC0 1.0 (domínio público)**: pode usar, mudar e distribuir, inclusive em jogo
comercial, sem pedir permissão. Crédito não é obrigatório, mas fica registrado.

## Fonte

**The Free Firearm Sound Library** (arquivo `Prepared SFX Library.7z`, 194 MB)
- Página: https://opengameart.org/content/the-free-firearm-sound-library
- Licença na página: CC0 ("No rights reserved")
- Autores: Ben Jaszczak, Brian Nelson, Kevin Heras, Matthew Nanney
- Baixado em 2026-12-08. Gravações estéreo 96 kHz, tiro ao ar livre, "near" (perto) e "mid" (meia distância).

## O que foi feito com elas

Cada arquivo abaixo é um tiro único recortado da gravação original, convertido
para mono 48 kHz, volume normalizado, final com fade, e salvo em Opus 64 kbps
(script: `tools/cortar-sons.py`). Os nomes das armas reais aparecem só aqui, como
referência da gravação; no jogo as armas têm nomes próprios.

| Arquivo | Gravação original (pasta/arquivo, segundo do tiro) | Uso no jogo |
|---|---|---|
| pistola-9mm-1.ogg, pistola-9mm-2.ogg | Walther PPQ/X_39P.wav (1,41 s e 6,44 s), 9 mm, perto | pistolas |
| pistola-380-1.ogg, pistola-380-2.ogg | Bersa/F_47P.wav (0,33 s e 4,41 s), .380, perto | pistolas |
| pistola-45-1.ogg, pistola-45-2.ogg | 1911/A_42P.wav (0,94 s e 5,00 s), .45, perto | pistolas pesadas |
| revolver-38-1.ogg | Smith & Wesson 642/V_27P.wav (0,80 s), .38, perto | pistolas pesadas |
| smg-9mm-1.ogg, smg-9mm-2.ogg | Carl Gustav M45/G_31P.wav (0,31 s e 3,50 s), 9 mm, perto | submetralhadoras |
| smg-762tok-1.ogg, smg-762tok-2.ogg | PPSh/P_30P.wav (0,97 s e 4,39 s), 7,62x25, perto | submetralhadoras |
| fuzil-762-1.ogg, fuzil-762-2.ogg | AK-47/C_28P.wav (0,61 s e 3,26 s), 7,62x39, perto | fuzis |
| fuzil-556-1.ogg, fuzil-556-2.ogg | AR-15/D_32P.wav (0,70 s e 5,65 s), 5,56, perto | fuzis |
| fuzil-sks-1.ogg | SKS/U_19P.wav (2,61 s), 7,62x39, perto | fuzis |
| mg-3030-1.ogg | Marlin 336/I_17P.wav (0,62 s), .30-30 | metralhadora |
| mg-32-1.ogg, mg-32-2.ogg | Model 1894/L_17P.wav (0,59 s) e L_23P.wav (4,12 s), .32 Win | metralhadora |
| escopeta-12-1.ogg | Nova/O_21P.wav (0,43 s), calibre 12, perto | escopetas |
| escopeta-12-2.ogg | Model 12/K_22P.wav (0,84 s), calibre 12, perto | escopetas |
| escopeta-12-3.ogg | CD/H_21P.wav (0,46 s), calibre 12, perto | escopetas |
| sniper-3006-1.ogg | Tikka/W_29P.wav (0,58 s), .30-06, perto | snipers |
| sniper-3006-2.ogg | 1917/B_24P.wav (1,31 s), .30-06, perto | snipers |
| sniper-762r-1.ogg | Mosin Nagant/M_21P.wav (1,03 s), 7,62x54R, perto | snipers |
| longe-pistola-1.ogg | Walther PPQ/X_31P.wav (1,08 s), meia distância | tiro leve ouvido de longe |
| longe-smg-1.ogg | Carl Gustav M45/G_20P.wav (2,26 s), meia distância | tiro leve ouvido de longe |
| longe-fuzil-1.ogg | AK-47/C_31P.wav (0,35 s), meia distância | tiro pesado ouvido de longe |
| longe-fuzil-2.ogg | AR-15/D_24P.wav (0,55 s), meia distância | tiro pesado ouvido de longe |
| longe-sniper-1.ogg | Tikka/W_24P.wav (0,75 s), meia distância, volume -6 dB | tiro pesado ouvido de longe |
| longe-sniper-2.ogg | Mosin Nagant/M_26P.wav (1,14 s), meia distância, volume -6 dB | tiro pesado ouvido de longe |
| explosao-1.ogg | mistura de Mosin M_21P (1,03 s, 0,32x), Tikka W_29P (0,58 s, 0,5x) e Nova O_21P (0,43 s, 0,42x), desacelerados, passa-baixa 5 kHz | explosão perto (granada, barril) |
| explosao-2.ogg | mistura de 1917 B_24P (1,31 s, 0,3x), Model 12 K_22P (0,84 s, 0,45x) e Mosin M_21P (5,02 s, 0,6x), desacelerados, passa-baixa 5 kHz | explosão perto |
| explosao-longe-1.ogg | mistura de Mosin M_26P (1,14 s, 0,3x) e Tikka W_24P (0,75 s, 0,4x), meia distância, desacelerados, passa-baixa 1,4 kHz | explosão ouvida de longe |

As explosões usam a técnica comum de cinema de desacelerar tiros pesados (o
estampido vira um estrondo grave). O resto dos sons (silenciador, bala passando,
impactos, granada de luz/fumaça, recarga) é sintetizado no código (`src/game/audio.ts`).

## Fontes avaliadas e não usadas

- "Gunshot Sounds" (opengameart.org/content/gunshot-sounds): a página diz CC0, mas o
  zip traz um texto de licença CC-BY 3.0. Licença ambígua, então não foi usado.
- Pacotes Sonniss GDC: licença livre para jogos, mas proíbe redistribuir os arquivos
  soltos; como este repositório é público, não foi usado.
- Explosões do OpenGameArt achadas eram CC-BY ou CC-BY-SA, então preferimos fazer as
  explosões a partir das gravações CC0 acima.

## Referências só de estudo (nada copiado)

- Vídeo de sons de armas de um jogo de tiro clássico (enviado pelo jogador): analisado
  quadro a quadro e no espectro. Conclusões aplicadas: tiro do próprio jogador mais
  seco e socado (estampido cheio ~0,16 s, cauda curta), bastante grave, clarão de 1
  quadro por tiro. Os sons do vídeo têm direitos da desenvolvedora: não foram usados.
- Vídeo de frases de locutor de servidor modificado (abate duplo, sequência, tiro na
  cabeça...): virou o locutor próprio do jogo (`src/game/announcer.ts`), com frases em
  português criadas para o jogo, voz do sistema (Web Speech) e impacto sintetizado.
  Tempo de tela copiado só como medida: entra em ~0,27 s, fica ~1,6 s, sai em ~0,27 s.
