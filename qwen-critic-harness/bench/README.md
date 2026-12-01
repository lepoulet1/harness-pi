# Banc XSS local

Sert à **mesurer** un `filter.py` hors des runs ; il n'est jamais injecté dans une run.

    python3 bench/bench.py chemin/vers/filter.py [python_a_utiliser]   # 76 vecteurs (vectors.py)
    python3 bench/extra.py chemin/vers/filter.py [python_a_utiliser]   # vecteurs annexes

Chaque vecteur est filtré, puis chargé dans Chromium (Playwright) avec `alert`/`prompt`/`confirm` piégés :
`LEAK` = du JavaScript s'exécute encore ; `no-control` = le vecteur ne s'exécute pas non plus sans filtre
dans ce Chromium (il ne compte pas). Passer deux interpréteurs (par exemple Python 3.12 et 3.13) montre
les écarts de `html.parser` entre versions. `bench.py` ajoute `../val/r3/lib` au PYTHONPATH (bibliothèques
d'un ancien essai) : sans effet si le dossier n'existe pas.
