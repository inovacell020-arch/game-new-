# Strike Force BR

FPS tático para navegador (PC). Feito com **Three.js 0.187 + TypeScript + Vite**.

## Rodar no seu computador

Precisa do [Node.js 20 ou mais novo](https://nodejs.org).

```bash
npm install
npm run dev        # abre em http://localhost:5173
```

## Comandos

| Comando | O que faz |
| --- | --- |
| `npm run dev` | servidor de desenvolvimento com recarga automática |
| `npm test` | testes de lógica (física do jogador, arma, mapa, configurações) |
| `npm run test:e2e` | testes no navegador (abre o jogo, anda, atira, checa memória) |
| `npm run build` | checa os tipos e gera a versão final em `dist/` |
| `npm run check` | roda tudo acima, em ordem |

Para os testes no navegador, instale o Chrome uma vez com `npx playwright install chrome`.

## Controles

`W A S D` andar · `Shift` correr · `Espaço` pular · `C` agachar · mouse mira e atira · `R` recarrega · `Esc` pausa · `G` mostra/esconde o painel gráfico.

## Como está organizado

```
src/
  core/      lógica pura, sem gráficos (testada): física do jogador, arma, configurações
  world/     mapa "Porto" e texturas procedurais
  render/    renderizador, céu, sol, sombra e pós-processamento
  game/      arma na tela: modelo, recuo, clarão, som e marcas de tiro
  main.ts    junta tudo: entrada, HUD, painel e loop do jogo
tests/       testes de lógica (Vitest)
e2e/         testes no navegador (Playwright)
```

## Desempenho (medido)

Mesmo teste nas duas versões: Chrome sem placa de vídeo (renderização por software), 3 vistas fixas, 1280×720.

| Versão | Tempo por quadro |
| --- | --- |
| Primeira versão (padrão Alto, AO + bloom + SMAA, resolução 1,5x) | 871 ms |
| Padrão novo (Médio: sem pós-processamento, MSAA, céu pré-calculado) | 244 ms (3,6x mais rápido) |

Numa placa de vídeo de verdade os números são muito menores; a proporção é o que importa.

## Decisões técnicas

- **Arte 100% original e gerada por código.** Nenhum arquivo de imagem ou modelo de terceiros: download pequeno e sem problema de licença.
- **Física em passo fixo (1/120 s).** O jogo se comporta igual a 30 ou 240 FPS e não atravessa paredes quando o FPS cai.
- **Céu pré-calculado.** O shader do céu (com nuvens) é desenhado uma vez num cubemap e reaproveitado.
- **Resolução automática.** Baixa a resolução quando o quadro passa de 16,7 ms e volta a subir quando sobra tempo; se a resolução não for o gargalo (tela de 30/50 Hz), desliga sozinha.
- **Pós-processamento só quando vale.** Baixo/Médio desenham direto com MSAA; bloom a partir do Alto, AO só no Ultra.
- **Sombra do sol estática.** O mapa é pequeno, então uma sombra de alta resolução cobre tudo e só é recalculada quando o sol muda.
- **Poucas chamadas de desenho.** Geometria do mapa unida por material, contêineres e marcas de tiro com instâncias. Marcas de tiro têm limite fixo (128), então o FPS não cai com o tempo.
- **Configurações salvas com validação.** Valor estranho no `localStorage` volta ao padrão em vez de quebrar o jogo.
- **Rapier ficou para depois.** O controlador de personagem do Rapier 0.21 afundava o jogador no chão nos testes; a colisão própria em caixas é menor, determinística e testada. Rapier volta quando houver objetos com física (granadas, caixas que caem).
