# AVANTIUM G2

Moteur d'automatismes de pièces pour Home Assistant : la maison fournit le
contexte, la pièce décide du confort, chaque zone lumineuse contribue à
l'ambiance et l'occupant garde toujours la main.

Spécification : [`specs/AVANTIUM_G2_Specifications_V1.md`](specs/AVANTIUM_G2_Specifications_V1.md).
Architecture du code : [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## État

| Lot | Contenu | État |
|---|---|---|
| 1 | Socle de l'intégration, panneau admin, **Lumière naturelle** (circadien global) | en test |

## Installation sur le HA de test

1. Ouvrir une fois `\\homeassistant.local\config` dans l'explorateur Windows (mémoriser la connexion).
2. Depuis la racine du dépôt : `.\tools\deploy.ps1`
3. Redémarrer HA (automatique si un jeton longue durée est dans `HA_TOKEN` ou `tools\.ha-token`, fichier ignoré par git).
4. Paramètres › Appareils et services › Ajouter une intégration › **AVANTIUM**.
5. Le panneau **AVANTIUM** apparaît dans la barre latérale des administrateurs.

## Tests

```bash
python -m venv .venv && . .venv/bin/activate   # Linux, WSL ou Docker
pip install -r requirements_test.txt home-assistant-frontend
pytest
```
