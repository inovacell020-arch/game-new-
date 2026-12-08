@echo off
chcp 65001 >nul
title Strike Force BR - Servidor online
cd /d "%~dp0"
echo.
echo  ============================================
echo     STRIKE FORCE BR - servidor para jogar online
echo  ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo  Falta instalar o Node.js ^(programa gratuito que roda o servidor^).
  echo  Vou abrir o site: baixe a versao "LTS", instale e rode este arquivo de novo.
  start "" https://nodejs.org/pt
  pause
  exit /b 1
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

echo  [3/3] Ligando o servidor...
echo.
echo  Se o Windows perguntar sobre o Firewall, marque "Redes privadas" e clique em Permitir.
echo  Seu amigo abre no navegador dele o endereco "Amigo na mesma rede" que aparece abaixo.
echo.
echo  O navegador abre sozinho quando o servidor ficar pronto (uns 15 segundos).
set SFBR_ABRIR=1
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
