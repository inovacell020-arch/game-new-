@echo off
chcp 65001 >nul
title Strike Force BR - Servidor pela internet
cd /d "%~dp0"
echo.
echo  ======================================================
echo     STRIKE FORCE BR - jogar com amigo em OUTRA CASA
echo  ======================================================
echo.
echo  Este modo cria um link pela internet (tunel gratuito da Cloudflare).
echo  Quem tiver o link consegue abrir o jogo enquanto esta janela estiver aberta.
echo  Mande o link so para quem voce quer que jogue.
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo  Falta instalar o Node.js ^(programa gratuito que roda o servidor^).
  echo  Vou abrir o site: baixe a versao "LTS", instale e rode este arquivo de novo.
  start "" https://nodejs.org/pt
  pause
  exit /b 1
)

if not exist ferramentas\cloudflared.exe (
  echo  [0/3] Baixando o programa do tunel ^(cloudflared, oficial da Cloudflare, so na primeira vez^)...
  if not exist ferramentas mkdir ferramentas
  curl -L --fail -o ferramentas\cloudflared.exe https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe
  if errorlevel 1 goto erro
)

if not exist node_modules (
  echo  [1/3] Baixando o que o jogo precisa ^(so na primeira vez, leva alguns minutos^)...
  call npm install --no-audit --no-fund
  if errorlevel 1 goto erro
) else (
  echo  [1/3] Pacotes ja instalados.
)

echo  [2/3] Montando o jogo...
call npm run build
if errorlevel 1 goto erro
call npm run build:server
if errorlevel 1 goto erro

echo  [3/3] Ligando o servidor e o link pela internet...
echo  O navegador abre sozinho quando o servidor ficar pronto ^(uns 15 segundos^).
echo  Depois aparece aqui o LINK PARA O SEU AMIGO.
echo.
set SFBR_ABRIR=1
set SFBR_TUNEL=%~dp0ferramentas\cloudflared.exe
node dist-server/main.js
echo.
echo  O servidor parou.
pause
exit /b 0

:erro
echo.
echo  Algo deu errado. Tire um print desta janela e mande na conversa do projeto.
pause
exit /b 1
