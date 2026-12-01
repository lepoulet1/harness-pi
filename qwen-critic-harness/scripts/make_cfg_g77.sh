#!/bin/bash
# g77: ~/tb-analysis/configs/m060_g77.yaml from m060_g76.yaml (same settings): only the arm's name changes.
# And m060_g77_r2.yaml: the same, resumed at the review on the deliverable of g76 after its second repair of the construction
# (filter.py rebuilt on an allowlist, the state the design review accepted at round 3): the seed is copied into the container,
# then the design review, the first review and the adversary run, and the loop goes on as usual.
C=~/tb-analysis/configs; S=~/pi-overlay/seeds; D=$(dirname "$(readlink -f "$0")")
for f in m060_g77.yaml m060_g77_r2.yaml; do [ -f $C/$f ] && { echo "$f existe deja"; exit 1; }; done
sed -e 's#m060_g76#m060_g77#g' $C/m060_g76.yaml > $C/m060_g77.yaml
mkdir -p $S && rm -rf $S/g76_r2 && cp -a $D/seed/g76_r2 $S/g76_r2
echo "6c026197756e55dde13439ff03eaa4e9  $S/g76_r2/app/filter.py" | md5sum -c || exit 1
printf 'services:\n  main:\n    volumes:\n      - %s:/seed:ro\n' "$(readlink -f $S/g76_r2)" > $S/g76_r2.yaml
sed -e "/PI_STREAM_MAX_LIFETIME_MS/a\      GATE_START_REVIEW: \"1\"\n      GATE_BENCH_SEED: \"cp -a /seed/. /\"" \
    -e "/host-network.yaml/a\    - $(readlink -f $S/g76_r2.yaml)" $C/m060_g77.yaml > $C/m060_g77_r2.yaml
echo "--- m060_g77_r2.yaml :"; grep -nE 'm060_g|GATE_|seed' $C/m060_g77_r2.yaml
grep -q m060_g76 $C/m060_g77.yaml && echo "ERREUR : il reste m060_g76" && exit 1
[ $(grep -c 'GATE_START_REVIEW: "1"' $C/m060_g77_r2.yaml) = 1 ] && [ $(grep -c 'GATE_BENCH_SEED: "cp -a /seed/. /"' $C/m060_g77_r2.yaml) = 1 ] && grep -q "g76_r2.yaml" $C/m060_g77_r2.yaml \
  && ! grep -q GATE_START_REVIEW $C/m060_g77.yaml && echo "CONFIG g77 OK" || echo "ERREUR : config r2 incomplete"
