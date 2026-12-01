# Architecture du harness (g78)

Ce document décrit ce que le harness fait sur le modèle **en dehors des consignes**. Les consignes elles-mêmes sont dans `agent/APPEND_SYSTEM.md` (worker) et `agent/extensions/lib/critic_*.md` (revues). Le harness ne juge jamais le fond : il vérifie qu'un fichier existe, qu'un champ est rempli, qu'un contrôle sort 1, qu'un texte se répète. Tout le jugement passe par les consignes et par les revues.

Code : `agent/extensions/critic_gate.ts` (orchestrateur, côté worker) et `agent/extensions/lib/gate_critic.ts` (exécution d'une revue).

## La chaîne

```
worker ──► conception ──► critique 1 ──► attaquant ──► validation finale ──► fin
              │REJECT          │REJECT        │REJECT      (conception, critique 1,
              ▼                ▼              ▼             si réparés depuis leur ACCEPT)
       réparation de     réparation      réparation
       conception        des causes      des causes
```

- **Conception** : lit l'énoncé, le code et la documentation des moyens utilisés, ne lance rien. Elle juge la construction : le livrable décide-t-il avec un moyen qui suit la spécification du vrai utilisateur du résultat, ou, faute de moyen fidèle installé, écrit-il son résultat lui-même à partir d'une liste blanche ?
- **Critique 1** : contrat tiré de l'énoncé, vérifications, balayage de nombreux cas, jugé par le programme qui utilise la sortie (un navigateur).
- **Attaquant** : huit étapes, une par message, chacune fermée par un fichier (contrat, outils, collections publiques, plan, attaques, étape qui échoue, causes, rapport).
- **Réparateur** : le même modèle que le worker, qui reçoit un message de réparation à la place de tout son contexte.

## 1. Sur le worker

| Mécanisme | Ce qu'il fait | Pourquoi |
|---|---|---|
| Revue à l'arrêt | Quand le worker s'arrête, les revues partent au lieu de terminer la tâche. | Le modèle ne sait pas se critiquer lui-même. |
| Relance après interruption | Réponse coupée (limite de sortie, erreur, réponse vide) : le worker continue sans revue, jusqu'à 3 fois de suite (`GATE_RESUME_MAX`). | Une coupure technique n'est pas une fin. |
| Blocage | 3 interruptions sans aucun fichier changé (`GATE_STUCK_MAX`) : revue. | Relancer ne fait plus avancer. |
| Boucle | Les 10 derniers résultats identiques, ou les 10 dernières commandes presque identiques (`GATE_LOOP_K`) : revue. | Signal de boucle, pas une limite arbitraire. |
| Plafonds par tour | 20 000 tokens de sortie, dont 12 000 de raisonnement (`GATE_WORKER_MAX_TOKENS`, `GATE_WORKER_THINK_BUDGET`). | Une réponse sans fin bloque la session. |
| Raisonnement qui tourne en rond | Raccourci dans ce que le modèle relit de son historique (`runaway.ts`, compressibilité). | Il continue ce qu'il voit en dernier. |
| Rappel | Une ligne ajoutée à chaque résultat d'outil (`reminder.ts`, `lib/reminder.txt`). | Il raisonne à la main au lieu de vérifier. |
| Watchdog | Chaque commande bash limitée à 300 s (`watchdog.ts`). | Une commande sans fin bloque la session. |
| Mode fresh | Le message de réparation remplace tout le contexte du worker. | Un long historique noie le mandat. |
| Budget de tâche | `GATE_TASK_MAX_S` (36 000 s dans la config) et `GATE_MAX_ROUNDS` (99). | Seul garde-fou de durée, volontairement large. |

## 2. Entre le worker et les revues (orchestrateur)

| Mécanisme | Ce qu'il fait | Pourquoi |
|---|---|---|
| Tamis l'un après l'autre | Une revue ne tourne que si la précédente a accepté. | Chaque tamis est complet à son niveau. |
| Reprise au tamis qui a rejeté | Après une réparation, la passe repart du tamis qui a rejeté. | Les tamis grossiers ne repassent pas à chaque fois. |
| Validation finale | Après l'ACCEPT de l'attaquant, conception et critique 1 repassent s'ils ont été réparés depuis leur dernier ACCEPT. | Vérifie que les réparations n'ont rien cassé au-dessus. |
| Rejeu des contrôles | Tous les contrôles des causes passées sont relancés à chaque passe, sans jugement ; la stagnation est notée. | Détecte les régressions pour presque rien. |
| Validité des causes | Une cause n'est gardée que si son contrôle sort 1 sur le livrable actuel. | Un contrôle qui ne reproduit rien ne prouve rien. |
| Contrôles faux | Le réparateur les signale (`/tmp/repair_found.txt`), le critique 1 tranche avec une preuve (`wrong_checks`), le harness les retire. | Le harness ne juge pas. |
| Conflits | `/tmp/repair_conflict.txt` : la conception seule arbitre, une fois par jeu de causes ; ACCEPT → « REPAIR, CONTINUED » ; sinon le conflit va au critique 1. | Un seul arbitre par type de question. |
| Cases par niveau | Chaque revue écrit sa case (`construction`, `contract_and_sweep`, `attacks_summary`), gardée entière. Une revue reçoit les cases au-dessus comme cadre juste, la sienne comme non vérifiée, jamais celles du dessous ; le réparateur les reçoit toutes. | Le lien entre niveaux d'abstraction. |
| Atelier de l'attaquant | `/tmp/critic_work/bench` n'est jamais effacé ; `attack/` est remis à neuf à chaque attaquant. | Ne pas refaire le juge à chaque fois. |
| Graine et reprise | `GATE_BENCH_SEED` installe un livrable ou un état ; `GATE_START_REVIEW` démarre à la revue, `GATE_RESUME_STATE` à une réparation (état rechargé : cases, contrôles, causes, réparations faites). | Tester une étape sans tout refaire. |

## 3. Dans chaque revue

| Mécanisme | Ce qu'il fait | Pourquoi |
|---|---|---|
| Session à part | Sans les extensions du worker, dans un dossier remis à neuf. | Un regard indépendant. |
| Commande trop longue | Plus de `GATE_CRITIC_TOOL_S` (300 s) : pause, on lui dit pourquoi, elle continue. | Comme le watchdog. |
| Répétition | Même commande, même sortie, 3 fois : d'abord un conseil (attendre plus longtemps), ensuite un garde-fou. | Une attente qui progresse n'est pas une boucle. |
| Emballement | Raisonnement, réponse ou commande qui se répète : coupé et relancé avec la partie utile. | Même mesure que pour le worker. |
| Réponses coupées | Deux de suite : pause et conseil de produire ce contenu par un programme. | Il écrit à la main ce qu'un programme doit produire. |
| Ni verdict ni commande | Ne termine pas la revue. | Il s'arrête parfois sur une phrase. |
| Rapport forcé | Après un garde-fou, le rapport est demandé ; un REJECT compte, un ACCEPT ne vaut pas validation. | On n'accepte pas sur un travail inachevé. |
| Limites de nombre et de durée | Présentes dans le code, éteintes par la config (1 000 000). | Limites sur des signaux seulement. |

## 4. Contrôles propres à chaque revue

- **Conception** : un champ manquant est redemandé une fois ; l'ACCEPT doit découler des champs (`designAcceptOk`), sinon redemandé une fois puis retourné en REJECT (`designOverride`), et sa case est alors effacée.
- **Critique 1** : l'ACCEPT est vérifié une fois sur chaque point — champs manquants, mauvais résultats listés, cas écartés, choix fixes dans le balayage, résultats attendus tirés du livrable ou de ses bibliothèques.
- **Attaquant** : chaque étape se termine quand son fichier est complet (une situation par propriété, chaque entrée du corpus passée, chaque ligne fausse avec son cas minimal) ; les fichiers sont figés à la fin de leur étape ; l'étape 6 est jugée par le harness sur ce que la run a laissé ; chaque contrôle de cause doit sortir 1 ; une ligne fausse dans ses fichiers impose un REJECT.

## Variables d'environnement

| Variable | Rôle |
|---|---|
| `GATE_DESIGN`, `GATE_ADVERSARY` | `0` pour retirer la conception ou l'attaquant de la chaîne. |
| `GATE_MAX_ROUNDS`, `GATE_TASK_MAX_S` | Nombre de passes et budget total. |
| `GATE_MODE` | `fresh` (message de réparation à la place du contexte) ou `continue`. |
| `GATE_RESUME_MAX`, `GATE_STUCK_MAX`, `GATE_LOOP_K` | Relances, blocage, boucle. |
| `GATE_WORKER_MAX_TOKENS`, `GATE_WORKER_THINK_BUDGET` | Plafonds par tour du worker. |
| `GATE_CRITIC_TOOL_S`, `GATE_CRITIC_MAX_CALLS`, `GATE_CRITIC_MAX_MIN`, `GATE_COLL_*`, `GATE_RESEARCH_*`, `GATE_CRITIC_CAUSES_*` | Limites des revues (seule la première est active dans la config). |
| `GATE_BENCH_SEED`, `GATE_START_REVIEW`, `GATE_RESUME_STATE` | Graine, reprise à la revue, reprise à une réparation. |
| `GATE_BENCH_N`, `GATE_BENCH_ROLE`, `GATE_BENCH_FIRST` | Banc de revues seules (sans worker). |
| `GATE_SEARCH_URL` | Moteur de recherche (searxng) pour la recherche de l'attaquant. |
| `GATE_BASH_TIMEOUT_S`, `GATE_REMINDER` | Watchdog et rappel du worker. |
| `LOG_DIR` | Dossier des journaux (`critic_gate.jsonl`, `critic_gate.log`, `critic_live.jsonl`, `critic_steps.jsonl`, `critic_msgs.jsonl`). |
