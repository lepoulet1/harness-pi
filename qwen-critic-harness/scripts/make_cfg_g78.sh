#!/bin/bash
# g78 : ~/tb-analysis/configs/m060_g78.yaml (depuis m060_g77.yaml, seul le nom du bras change) et m060_g78_resume.yaml : la meme,
# reprise a la 2e reparation de la run g77 (etat du harness reconstruit depuis ses logs : g78_resume_state.json). La graine est
# construite depuis ~/tb-analysis/snap_g77 : /app/filter.py (r3), /tmp/critic_work (atelier, corpus, controles), le fichier d'etat.
C=~/tb-analysis/configs; SN=~/tb-analysis/snap_g77; SD=~/pi-overlay/seeds/g78; D=$(dirname "$(readlink -f "$0")")
for f in m060_g78.yaml m060_g78_resume.yaml; do [ -f $C/$f ] && { echo "$f existe deja"; exit 1; }; done
echo "e3a9f606911ad5eb1eefd5c5b117cbde  $SN/filter_at_stop.py" | md5sum -c || exit 1
rm -rf $SD && mkdir -p $SD/app $SD/tmp
cp $SN/filter_at_stop.py $SD/app/filter.py && chmod 644 $SD/app/filter.py
tar xzf $SN/critic_work.tgz -C $SD/tmp critic_work || exit 1
cp $D/g78_resume_state.json $SD/tmp/g78_resume_state.json
chmod 755 $SD $SD/app $SD/tmp
echo "--- graine :"; ls $SD $SD/tmp; du -sh $SD/tmp/critic_work; ls $SD/tmp/critic_work
echo "--- dependances des controles :"; grep -rhoE "chromium|playwright|puppeteer|nvm|node |html5lib|bs4|lxml" $SD/tmp/critic_work/checks | sort | uniq -c
printf 'services:\n  main:\n    volumes:\n      - %s:/seed:ro\n' "$(readlink -f $SD)" > ~/pi-overlay/seeds/g78.yaml
sed -e 's#m060_g77#m060_g78#g' $C/m060_g77.yaml > $C/m060_g78.yaml
sed -e "/PI_STREAM_MAX_LIFETIME_MS/a\      GATE_RESUME_STATE: \"/tmp/g78_resume_state.json\"\n      GATE_BENCH_SEED: \"cp -a /seed/. / \&\& (apt-get update -qq \&\& DEBIAN_FRONTEND=noninteractive apt-get install -y -qq chromium) > /tmp/seed_apt.log 2>\&1; command -v chromium\"" \
    -e "/host-network.yaml/a\    - $(readlink -f ~/pi-overlay/seeds/g78.yaml)" $C/m060_g78.yaml > $C/m060_g78_resume.yaml
echo "--- m060_g78_resume.yaml :"; grep -nE 'm060_g|GATE_RESUME|GATE_BENCH_SEED|GATE_START|seeds' $C/m060_g78_resume.yaml
grep -q m060_g77 $C/m060_g78.yaml && { echo "ERREUR : il reste m060_g77"; exit 1; }
[ $(grep -c 'GATE_RESUME_STATE' $C/m060_g78_resume.yaml) = 1 ] && [ $(grep -c 'GATE_BENCH_SEED: "cp -a /seed/. / && (apt-get' $C/m060_g78_resume.yaml) = 1 ] \
  && grep -q "seeds/g78.yaml" $C/m060_g78_resume.yaml && ! grep -q GATE_START_REVIEW $C/m060_g78_resume.yaml && ! grep -q GATE_RESUME $C/m060_g78.yaml \
  && echo "CONFIG g78 OK" || echo "ERREUR : config de reprise incomplete"
