# corta tiros únicos das gravações e salva em opus mono 48 kHz
# Uso: extraia 'Prepared SFX Library.7z' (ver public/sons/CREDITOS.md) em /tmp/snd/ffl e rode: python3 tools/cortar-sons.py
import subprocess, json, sys
L = '/tmp/snd/ffl/Prepared SFX Library/'
OUT = '/home/user/game/public/sons/'
# (saída, arquivo, início do tiro em s, duração)
CUTS = [
 # pistolas
 ('pistola-9mm-1', 'Walther PPQ/X_39P.wav', 1.405, 1.3), ('pistola-9mm-2', 'Walther PPQ/X_39P.wav', 6.443, 1.3),
 ('pistola-380-1', 'Bersa/F_47P.wav', 0.333, 1.2), ('pistola-380-2', 'Bersa/F_47P.wav', 4.408, 1.2),
 ('pistola-45-1', '1911/A_42P.wav', 0.94, 1.6), ('pistola-45-2', '1911/A_42P.wav', 5.0, 1.6),
 ('revolver-38-1', 'Smith & Wesson 642/V_27P.wav', 0.804, 1.6),
 # submetralhadoras
 ('smg-9mm-1', 'Carl Gustav M45/G_31P.wav', 0.309, 1.1), ('smg-9mm-2', 'Carl Gustav M45/G_31P.wav', 3.5, 1.1),
 ('smg-762tok-1', 'PPSh/P_30P.wav', 0.967, 1.1), ('smg-762tok-2', 'PPSh/P_30P.wav', 4.385, 1.1),
 # fuzis
 ('fuzil-762-1', 'AK-47/C_28P.wav', 0.61, 1.6), ('fuzil-762-2', 'AK-47/C_28P.wav', 3.256, 1.6),
 ('fuzil-556-1', 'AR-15/D_32P.wav', 0.703, 1.5), ('fuzil-556-2', 'AR-15/D_32P.wav', 5.646, 1.5),
 ('fuzil-sks-1', 'SKS/U_19P.wav', 2.613, 1.6),
 # metralhadora (calibre de fuzil, mais encorpado)
 ('mg-3030-1', 'Marlin 336/I_17P.wav', 0.618, 1.6), ('mg-32-1', 'Model 1894/L_17P.wav', 0.594, 1.6), ('mg-32-2', 'Model 1894/L_23P.wav', 4.122, 1.6),
 # escopetas
 ('escopeta-12-1', 'Nova/O_21P.wav', 0.43, 2.0), ('escopeta-12-2', 'Model 12/K_22P.wav', 0.841, 2.0), ('escopeta-12-3', 'CD/H_21P.wav', 0.463, 2.0),
 # snipers
 ('sniper-3006-1', 'Tikka/W_29P.wav', 0.577, 2.6), ('sniper-762r-1', 'Mosin Nagant/M_21P.wav', 1.032, 2.6), ('sniper-3006-2', '1917/B_24P.wav', 1.307, 2.6),
 # distantes (gravação de meia distância: menos estalo, mais eco)
 ('longe-pistola-1', 'Walther PPQ/X_31P.wav', 1.084, 2.2), ('longe-smg-1', 'Carl Gustav M45/G_20P.wav', 2.258, 2.2),
 ('longe-fuzil-1', 'AK-47/C_31P.wav', 0.354, 2.6), ('longe-fuzil-2', 'AR-15/D_24P.wav', 0.55, 2.6),
 ('longe-sniper-1', 'Tikka/W_24P.wav', 0.754, 3.0), ('longe-sniper-2', 'Mosin Nagant/M_26P.wav', 1.136, 3.0),
]
def enc(name, filt, inputs):
    args = ['ffmpeg','-v','error','-y']
    for i in inputs: args += i
    args += ['-filter_complex', filt, '-map', '[o]', '-ac','1','-ar','48000','-c:a','libopus','-b:a','64k','-application','audio', OUT+name+'.ogg']
    subprocess.run(args, check=True)
for name, f, t, d in CUTS:
    s = max(0, t-0.004)
    fo = d*0.45
    enc(name, f'[0:a]pan=mono|c0=0.5*c0+0.5*c1,afade=t=out:st={d-fo}:d={fo}:curve=exp,loudnorm=I=-14:TP=-1:LRA=11:linear=true,alimiter=limit=0.95,asetpts=N/SR/TB[o]',
        [['-ss',str(s),'-t',str(d),'-i',L+f]])
# explosões: tiro de fuzil pesado desacelerado (técnica clássica de som de cinema)
def slowed(f, t, d, rate):
    return ['-ss',str(max(0,t-0.004)),'-t',str(d),'-i',L+f], rate
EX = [
 ('explosao-1', [('Mosin Nagant/M_21P.wav',1.032,1.6,0.32),('Tikka/W_29P.wav',0.577,1.6,0.5),('Nova/O_21P.wav',0.43,1.4,0.42)], 5000, 4.0),
 ('explosao-2', [('1917/B_24P.wav',1.307,1.6,0.3),('Model 12/K_22P.wav',0.841,1.4,0.45),('Mosin Nagant/M_21P.wav',5.018,1.6,0.6)], 5000, 4.0),
 ('explosao-longe-1', [('Mosin Nagant/M_26P.wav',1.136,1.8,0.3),('Tikka/W_24P.wav',0.754,1.8,0.4)], 1400, 5.0),
]
for name, parts, lp, dur in EX:
    inputs=[]; chains=[]
    for i,(f,t,d,r) in enumerate(parts):
        inputs.append(['-ss',str(max(0,t-0.004)),'-t',str(d),'-i',L+f])
        chains.append(f'[{i}:a]pan=mono|c0=0.5*c0+0.5*c1,asetrate={int(96000*r)},aresample=48000[p{i}]')
    mix=''.join(f'[p{i}]' for i in range(len(parts)))
    filt=';'.join(chains)+f';{mix}amix=inputs={len(parts)}:normalize=0:duration=longest,lowpass=f={lp},afade=t=out:st={dur*0.4}:d={dur*0.6}:curve=exp,atrim=0:{dur},loudnorm=I=-12:TP=-1:LRA=11:linear=true,alimiter=limit=0.95[o]'
    enc(name, filt, inputs)
# tiros de sniper de meia distância vêm muito altos: -6 dB
for n in ('longe-sniper-1', 'longe-sniper-2'):
    subprocess.run(['ffmpeg','-v','error','-y','-i',OUT+n+'.ogg','-af','volume=0.5','-c:a','libopus','-b:a','64k',OUT+n+'.tmp.ogg'], check=True)
    import os; os.replace(OUT+n+'.tmp.ogg', OUT+n+'.ogg')
