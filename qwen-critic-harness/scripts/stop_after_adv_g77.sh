#!/bin/bash
# g77 : attend la fin du 2e attaquant (le message de reparation, une validation finale ou la fin), sauvegarde l'etat
# pour reprendre (filter.py, /tmp/critic_work, repair_found/conflict, logs du job sans verifier/), puis arrete la run.
J=/home/user/jobs/p4_m060_g77_r2_html-js-filter; S=~/tb-analysis/snap_g77; L=$S/stop.log
mkdir -p $S
g=$(ls $J/*/agent/critic_gate.jsonl 2>/dev/null | head -1)
[ -f "$g" ] || { echo "$(date +%H:%M) critic_gate.jsonl introuvable" >> $L; exit 1; }
cnt() { grep -cE "\"ev\":\"($1)\"" $g; }
r0=$(cnt repair_message); f0=$(cnt final_validation)
echo "$(date +%H:%M) attente (repair_message=$r0, final_validation=$f0)" >> $L
until [ $(cnt repair_message) -gt $r0 ] || [ $(cnt final_validation) -gt $f0 ] || [ $(cnt end) -gt 0 ]; do
  pgrep -f "[h]arbor run" >/dev/null || { echo "$(date +%H:%M) harbor ne tourne plus" >> $L; break; }
  sleep 15
done
C=$(docker ps -q | head -1)
echo "$(date +%H:%M) declenche ; conteneur $C ; $(docker ps --format '{{.ID}} {{.Names}}' | tr '\n' ' ')" >> $L
tail -3 $g | cut -c1-300 >> $L
if [ -n "$C" ]; then
  docker exec $C md5sum /app/filter.py >> $L 2>&1
  docker cp $C:/app/filter.py $S/filter_at_stop.py >> $L 2>&1
  docker exec $C sh -c 'cd /tmp && tar czf - critic_work $(ls repair_found.txt repair_conflict.txt 2>/dev/null)' > $S/critic_work.tgz 2>> $L
  ls -la $S >> $L
fi
pkill -INT -f "[h]arbor run"
for i in $(seq 1 40); do pgrep -f "[h]arbor run" >/dev/null || break; sleep 15; done
pgrep -f "[h]arbor run" >/dev/null && { echo "$(date +%H:%M) harbor toujours la : pkill -TERM" >> $L; pkill -TERM -f "[h]arbor run"; sleep 30; }
echo "$(date +%H:%M) harbor arrete ; conteneurs restants : $(docker ps -q | tr '\n' ' ')" >> $L
tar czf $S/p4_g77_logs.tgz --exclude='*/verifier' --exclude='*/verifier/*' -C /home/user/jobs p4_m060_g77_r2_html-js-filter >> $L 2>&1
echo "$(date +%H:%M) fini : $(ls $S | tr '\n' ' ')" >> $L
