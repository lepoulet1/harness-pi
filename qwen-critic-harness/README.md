# qwen-critic-harness

Un harness d'agent autour de Pi (`@earendil-works/pi-coding-agent`) pour faire réussir des tâches de terminal à un modèle local, **Qwen3.8-27B-INT4** servi par vLLM, évalué avec Harbor sur Terminal-Bench 4.0 (tâche de travail : `html-js-filter`).

Le modèle ne sait pas juger son propre travail. Le harness ajoute donc, après le worker, une chaîne de revues indépendantes — des tamis du plus grossier au plus fin — et un réparateur qui reçoit leurs causes :

1. **la revue de conception** lit le code et juge la construction (avec quoi le livrable décide, et pour quel utilisateur réel du résultat) ;
2. **le critique 1** fixe le contrat et balaie de nombreux cas, jugés par le programme qui utilise la sortie ;
3. **l'attaquant** cherche, en huit étapes, les situations précises qui cassent le travail ;
4. **la validation finale** refait passer les tamis du dessus sur l'état final.

Chaque niveau écrit une « case » (sa conclusion en quelques phrases), que le harness transmet comme cadre aux niveaux du dessous et au réparateur. Le détail des mécanismes est dans [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), l'histoire des versions dans [`docs/CHANGELOG.md`](docs/CHANGELOG.md), et le carnet de bord complet (leçons sur le modèle, décisions, journal des runs) dans [`docs/CARNET.md`](docs/CARNET.md).

État : **g78**, au 30/11/2026. Pas encore de reward de 1 ; la dernière run (g77) a montré une chaîne stable et un réparateur qui garde la construction, avec un dernier mécanisme de fuite ouvert (la recopie des commentaires).

## Arborescence

```
agent/                    le bras, monté dans le conteneur comme ~/.pi/agent
  APPEND_SYSTEM.md        consignes ajoutées au prompt système du worker
  settings.json           réglages de Pi (modèle, budgets de raisonnement, compaction)
  models.json             fournisseur vLLM local (clé masquée)
  extensions/
    critic_gate.ts        orchestrateur : revues, réparations, cases, conflits, reprise
    observer.ts           journal des événements de Pi, sans effet
    reminder.ts           rappel ajouté à chaque résultat d'outil du worker
    watchdog.ts           limite de durée des commandes bash du worker
    lib/
      gate_critic.ts      exécution d'une revue (conception, critique 1, attaquant)
      critic_design.md    consignes de la revue de conception
      critic_system.md    consignes du critique 1
      critic_adversary.md consignes de l'attaquant
      runaway.ts          détection du texte qui se répète
      reminder.txt        texte du rappel
scripts/                  configs et lanceurs Harbor (g77, g78), arrêt avec sauvegarde
  resume/g78_resume_state.json   exemple d'état pour une reprise à la réparation
tools/
  tbdash.py               tableau de bord web des runs (port 8765)
  bench/                  banc de revues seules (bench_critic.sh, score_crit.py)
bench/                    banc XSS local (76 vecteurs + annexes), pour mesurer seulement
tests/                    tests hors ligne avec un faux Pi
docs/                     architecture, historique, carnet de bord
```

## Installation sur le serveur

Le serveur fait tourner vLLM (port 8000), Harbor et Docker. Un bras est un dossier `~/pi-overlay/runs/<bras>/` dont `agent/` est monté dans le conteneur de la tâche ; les configs Harbor sont dans `~/tb-analysis/configs/`.

```bash
R=~/pi-overlay/runs
cp -a $R/m060_g77 $R/m060_g78                         # ou un bras existant comme modèle
sed -i 's#m060_g77#m060_g78#g' $R/m060_g78/host-network.yaml
cp -a agent/. $R/m060_g78/agent/
bash scripts/make_cfg_g78.sh                          # crée m060_g78.yaml et m060_g78_resume.yaml
~/tb-analysis/tools/check_arm.sh m060_g78
nohup bash scripts/run_g78_resume.sh >/dev/null 2>&1 &
```

`make_cfg_g78.sh` et `run_g78_resume.sh` supposent l'arborescence du serveur d'origine (`~/tb-analysis`, `~/pi-overlay`, `/home/user/jobs`, `~/vllm-relaunch/start.sh`) et, pour la reprise, la sauvegarde `~/tb-analysis/snap_g77` produite par `scripts/stop_after_adv_g77.sh`.

## Tests

```bash
npm i -g typescript        # tsc
bash tests/run_tests.sh    # compile le harness contre le faux Pi, puis lance les scénarios
```

Les scénarios couvrent l'ordre des tamis, la validation finale, les cases par niveau, les conflits, l'atelier de l'attaquant, ce que chaque revue reçoit et la reprise à une réparation. Le faux Pi (`tests/node_modules/@earendil-works/pi-coding-agent`) rejoue des réponses scriptées ; les erreurs de types sur les modules de Node sont attendues (pas de `@types/node`).

## Règles du projet

- **Anti-triche** : on ne lit ni le corpus, ni la fiche de la tâche, ni le vérificateur ; le dossier `verifier/` est exclu des archives, et seul `reward.txt` est lu. Le banc XSS local sert à mesurer et n'est jamais injecté dans une run.
- **Consignes générales seulement** : on corrige la méthode, jamais une fuite connue précise.
- **Limites sur des signaux seulement** (boucle, emballement, répétition), jamais sur un nombre d'appels ou une durée.
- **Critères fixés avant chaque test** ; on ne modifie jamais un bras en cours.
