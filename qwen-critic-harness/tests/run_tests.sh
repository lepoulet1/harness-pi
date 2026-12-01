#!/bin/bash
# Compile the harness (agent/extensions) against the fake Pi of tests/node_modules, then run every test scenario.
# Needs node and tsc (npm i -g typescript). Type errors about node's types are expected and ignored (no @types/node).
cd "$(dirname "$0")" || exit 1
rm -rf out
tsc --outDir out --rootDir ../agent/extensions --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
    ../agent/extensions/critic_gate.ts stub.d.ts > /dev/null 2>&1
cp ../agent/extensions/lib/*.md out/lib/ || { echo "build failed"; exit 1; }
fail=0
run() { local out; out=$(timeout 600 node "$@" 2>&1); local f; f=$(echo "$out" | grep -E "FAILS:|ERR" | tail -1)
  echo "$* -> ${f:-no FAILS line}"; echo "$f" | grep -q "FAILS: 0" || fail=1; }
for sc in K L M N P; do run flow_g77.test.js $sc; done
run reviews_bench.test.js
run resume.test.js
for sc in A B C D E; do node flow_g76.test.js $sc > /dev/null 2>&1 && echo "flow_g76.test.js $sc -> ran" || { echo "flow_g76.test.js $sc -> error"; fail=1; }; done
[ $fail = 0 ] && echo "ALL OK" || echo "SOME FAILED"
