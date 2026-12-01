#!/bin/bash
# First-review bench (g75): P containers in parallel; in each, N first reviews (design review + first review) of the same
# deliverable, without the adversary (GATE_ADVERSARY=0). Then score_crit.py scores every review.
# usage: bench_critic.sh ARM TASK JOB [P] [N]
#   JOB = finished job in ~/jobs whose artifacts are the deliverable
# env: DATASET (default terminal-bench/terminal-bench@4.0.0), TAG (default a), KNOWN (defects file for score_crit.py)
ARM=$1; TASK=$2; JOB=$3; P=${4:-1}; N=${5:-1}; TAG=${TAG:-a}
DATASET=${DATASET:-terminal-bench/terminal-bench@4.0.0}
D=$(dirname "$(readlink -f "$0")")
art=$(ls -d ~/jobs/$JOB/*/artifacts 2>/dev/null | head -1)
[ -d "$art" ] || { echo "artifacts introuvables pour $JOB"; exit 1; }
jobs=()
for p in $(seq 1 $P); do
  j=pc_${ARM}_${TAG}_p${p}_${TASK}; jobs+=($j)
  src=/tmp/benchseed_$j; rm -rf $src; cp -a "$art" $src; rm -rf $src/logs $src/manifest.json
  ov=/tmp/benchov_$j.yaml
  printf 'services:\n  main:\n    volumes:\n      - %s:/seed\n' "$src" > $ov
  cfg=/tmp/cfg_$j.yaml
  sed -e "/PI_STREAM_MAX_LIFETIME_MS/a\      GATE_BENCH_N: \"$N\"\n      GATE_BENCH_SEED: \"cp -a /seed/. /\"\n      GATE_ADVERSARY: \"0\"" \
      -e "/host-network.yaml/a\    - $ov" ~/tb-analysis/configs/$ARM.yaml > $cfg
  grep -q 'GATE_ADVERSARY: "0"' $cfg && grep -q "$ov" $cfg || { echo "$j: config non modifiee (voir $cfg)"; exit 1; }
  rm -rf /home/user/jobs/$j
  ( s=$SECONDS; harbor run --config $cfg --jobs-dir /home/user/jobs --job-name $j -d "$DATASET" -i "*/$TASK" > /tmp/$j.out 2>&1
    echo "$(date +%H:%M) $j rc=$? dur=$((SECONDS-s))s" ) &
  sleep 30
done
wait
python3 "$D/score_crit.py" ${KNOWN:+--known "$KNOWN"} $(for j in "${jobs[@]}"; do echo /home/user/jobs/$j; done)
