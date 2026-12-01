# qwen-critic-harness — résultats

Ce dépôt montre où en est un harness d'agent construit pour faire réussir une tâche de terminal à un modèle local, **Qwen3.8-27B-INT4** (servi par vLLM, piloté par l'agent Pi), évalué avec Harbor sur Terminal-Bench 4.0, tâche `html-js-filter` : écrire un filtre qui retire le JavaScript d'un fichier HTML sans abîmer le reste.

Il ne contient que des résultats : rapports des revues, cases, messages transmis, déroulé, mesures. Le code du harness, les consignes des agents et le banc de test ne sont pas publiés ici. État au **30/11/2026**.

## L'idée

Le modèle ne sait pas juger son propre travail. Après le worker, le harness fait passer le livrable par une chaîne de revues indépendantes, des tamis du plus grossier au plus fin :

```
worker ─► conception ─► critique 1 ─► attaquant ─► validation finale ─► fin
              │ REJECT       │ REJECT      │ REJECT
              └──────────────┴─────────────┴──► réparateur ──► reprise au tamis qui a rejeté
```

- **Revue de conception** : lit le code sans rien lancer et juge la construction : avec quoi le livrable décide, et pour quel vrai utilisateur du résultat.
- **Critique 1** : fixe le contrat et balaie de nombreux cas, jugés par le programme qui utilise vraiment la sortie (ici un navigateur).
- **Attaquant** : en huit étapes, cherche les situations précises qui cassent le travail, et laisse son atelier au suivant.
- **Réparateur** : le même modèle que le worker, qui reçoit les causes, chacune avec un contrôle qui sort 1 tant qu'elle n'est pas corrigée.
- **Validation finale** : refait passer les tamis réparés depuis leur dernier ACCEPT.

Le harness ne juge jamais le fond. Il vérifie qu'un fichier existe, qu'un champ est rempli, qu'un contrôle sort 1, qu'un texte se répète ; tout le jugement vient des revues.

## Les cases

Chaque revue termine par une **case** : sa conclusion à son niveau, en quelques phrases. Une revue reçoit les cases du dessus comme justes, la sienne comme non vérifiée, jamais celles du dessous ; le réparateur les reçoit toutes.

Principe : un niveau plus bas part du principe que les niveaux du dessus ont raison. Il fait son travail, ou il rapporte une incohérence. Chaque revue cherche les angles morts de son propre niveau.

→ [La chaîne des cases de la run g77](results/g77/boxes.md) et [ce que chaque niveau a reçu](results/g77/frames.md).

## Où on en est (30/11/2026)

**Pas encore de reward de 1.** La dernière run (g77, reprise sur le livrable de g76) montre :

| | |
|---|---|
| La chaîne tient | Conception ACCEPT (5 min), critique 1 ACCEPT (1 h 02), attaquant REJECT avec 4 causes réelles (1 h 54). |
| L'attaquant voit l'angle mort du dessus | Il nomme ce que les méthodes du critique 1 ne couvraient pas (`<style>` dans SVG/MathML) et y trouve 12 variantes qui s'exécutent. |
| Le réparateur garde la construction | Les 4 causes sont corrigées, la liste blanche est gardée (en g76, faute de cadre, elle avait été retirée). Il signale ce qu'il voit hors des causes au lieu d'y toucher. |
| L'attaquant suivant va plus vite | 4 h 18 en g76, 1 h 54 puis 1 h 27 en g77, en reprenant l'atelier du précédent. |
| Ce qui reste ouvert | L'attaquant 2 trouve 2 nouvelles causes de sécurité, toutes deux dans la recopie des commentaires. La préservation ne converge pas encore. |

Détails : [déroulé de la run](results/g77/timeline.md), [mesures sur le banc local](results/bench.md).

## Contenu

```
results/
  bench.md                      fuites mesurées après coup sur un banc local (jamais vu par le modèle)
  g77/
    timeline.md                 déroulé, causes, comparaison avec g76
    boxes.md                    les cases de chaque niveau, telles qu'écrites
    frames.md                   ce que le critique 1, les attaquants et les réparateurs ont reçu
    reports/                    rapports JSON finaux : conception, critique 1, attaquants 1 et 2
    causes_adversary1.json      les 4 causes de l'attaquant 1 et leur mécanisme
    causes_adversary2.json      les 2 causes de l'attaquant 2
    repair_found_after_repair1.txt   ce que le réparateur 1 a signalé hors des causes
    events.jsonl                événements du harness (UTC)
docs/
  LESSONS.md                    ce qu'on a appris sur la façon dont le modèle suit une consigne
  CHANGELOG.md                  les versions du harness, g39 → g78
```

## Règles du projet

- **Anti-triche** : on ne lit ni le corpus, ni la fiche de la tâche, ni le vérificateur ; seul le reward est lu. Le banc local sert à mesurer et n'est jamais injecté dans une run.
- **Consignes générales seulement** : on corrige la méthode, jamais une fuite connue précise.
- **Limites sur des signaux seulement** (boucle, emballement, répétition), jamais sur un nombre d'appels ou une durée.
- **Critères fixés avant chaque test** ; on ne modifie jamais un bras en cours.
