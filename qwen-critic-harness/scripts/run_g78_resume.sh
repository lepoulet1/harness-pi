#!/bin/bash
# g78 : reprise de la run g77 a sa 2e reparation (le worker recoit le message de reparation, puis attaquant, validation finale, reward), html-js-filter.
# On ne lit que reward.txt du verificateur.
L=~/tb-analysis/run_g78.log; J=p4_m060_g78_resume_html-js-filter
echo "$(date +%H:%M) depart" >> $L
pgrep -f "[h]arbor run" >/dev/null && { echo "$(date +%H:%M) un harbor tourne deja, abandon" >> $L; exit 1; }
nvidia-smi --query-compute-apps=pid --format=csv,noheader | grep -q . && ! curl -sf localhost:8000/v1/models >/dev/null && { echo "$(date +%H:%M) GPU occupe sans vLLM pret, abandon" >> $L; exit 1; }
curl -sf localhost:8000/v1/models >/dev/null || bash ~/vllm-relaunch/start.sh imend
until curl -sf localhost:8000/v1/models >/dev/null; do sleep 30; done; echo "$(date +%H:%M) vLLM pret" >> $L
[ -d /home/user/jobs/$J ] && { echo "$(date +%H:%M) $J existe deja, abandon" >> $L; exit 1; }
s=$SECONDS
harbor run --config ~/tb-analysis/configs/m060_g78_resume.yaml --jobs-dir /home/user/jobs --job-name $J -d terminal-bench/terminal-bench@4.0.0 -i "*/html-js-filter" > /tmp/$J.out 2>&1
rc=$?
g=$(ls /home/user/jobs/$J/*/agent/critic_gate.jsonl 2>/dev/null | head -1)
sd=$(grep -h '"ev":"bench_seed"' "$g" 2>/dev/null | grep -o '"rc":[0-9]*')
echo "$(date +%H:%M) $J rc=$rc seed{$sd} dur=$((SECONDS-s))s reward=$(cat /home/user/jobs/$J/*/verifier/reward.txt 2>/dev/null | head -1 || echo NA)" >> $L
pgrep -f "[h]arbor run" >/dev/null || { P=$(ss -tlnp | grep ':8000 ' | grep -o 'pid=[0-9]*' | cut -d= -f2); [ -n "$P" ] && kill $P; echo "$(date +%H:%M) vLLM arrete" >> $L; }
