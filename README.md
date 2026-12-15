# Avantium

[![Tests](https://github.com/seubi42/ha-avantium/actions/workflows/tests.yml/badge.svg)](https://github.com/seubi42/ha-avantium/actions/workflows/tests.yml)

Moteur d'automatismes de pièces pour Home Assistant. La maison fournit le
contexte, chaque pièce décide de son confort, et l'occupant garde toujours la main.

Tout se configure avec les **pièces** et les **étiquettes** standard de Home
Assistant : Avantium découvre les lampes, capteurs et volets de chaque pièce,
propose un rôle pour chacun, et crée lui-même les étiquettes manquantes.

## Ce que fait Avantium

| Fonction | En bref |
|---|---|
| **Lumière naturelle** | Une température de couleur de référence qui suit le soleil (courbe lissée, réglable, simulable). |
| **Moteur de pièce** | Allumage sur présence et luminosité, extinction après absence, mode Auto ou Manuel, luminaire virtuel `light.<pièce>_eclairage`. |
| **Variateur** | Une seule position pilote toutes les lampes : part et seuil par lampe, température locale autour de la lumière naturelle, bornée à la plage de blanc de la pièce (plage commune aux lampes en un clic). |
| **Ambiances** | Naturel, Blanc et thèmes animés (palettes douces pour les lampes couleur, scènes natives en rotation pour les modèles à effets). Ordre réglable par pièce. |
| **Sommeil** | Coucher naturel (la lumière se réchauffe et s'éteint en 10 min), puis la présence n'allume plus rien. |
| **Réveil** | Montée progressive avant l'heure choisie, chevets d'abord ; ouverture des volets en paliers si le soleil est levé. |
| **Volets** | Fermeture au coucher du soleil, ouverture au lever (sauf si la pièce dort), pause après une commande manuelle. |
| **Habitudes de la semaine** | Planning de présence et de sommeil, utile sans capteur ou en secours d'un capteur. |
| **Cartes** | Cartes Lovelace façon Bubble Card (`custom:avantium-room-card`, `-power-`, `-presence-`, `-dimmer-`, `-lights-`, `-ambiance-`, `-covers-card`), en mode détaillé ou compact. |
| **Diagnostic** | Dans la fiche de chaque pièce (mode Configuration) : pourquoi elle fait ce qu'elle fait, ce que le moteur voit, lampes réelles contre cibles, dernières commandes, journal. |
| **Plan** | Dessin de la maison (murs, pièces reliées aux pièces HA, fenêtres et portes) dans l'onglet Plan, plein écran. Carte `custom:avantium-plan-card` : les pièces s'allument avec leur vraie couleur, les volets et portes sont des témoins, un appui sur une pièce ouvre sa carte Avantium. |

Le panneau **Avantium** (barre latérale) est ouvert à tous pour l'usage des
pièces et leurs préférences ; la configuration (pièces, équipements, thèmes,
lumière naturelle, diagnostic) est réservée aux administrateurs, contrôle fait
côté serveur.

## Installation

### Avec HACS (dépôt personnalisé)

1. HACS › menu ⋮ › **Dépôts personnalisés** › `https://github.com/seubi42/ha-avantium`, catégorie **Intégration**.
2. Installer **Avantium**, puis redémarrer Home Assistant.
3. Paramètres › Appareils et services › Ajouter une intégration › **Avantium**.

### À la main

Copier `custom_components/avantium` dans le dossier `config/custom_components`
de Home Assistant, redémarrer, puis ajouter l'intégration comme ci-dessus.

### Déploiement de développement (Windows)

1. Ouvrir une fois `\\homeassistant.local\config` dans l'explorateur (mémoriser la connexion).
2. Depuis la racine du dépôt : `.\tools\deploy.ps1`.
3. Le redémarrage de HA est automatique si un jeton longue durée est dans `HA_TOKEN` ou `tools\.ha-token` (ignoré par git).
4. Recharger la page du panneau avec Ctrl+F5.

## Premiers pas

1. Panneau Avantium › **Pièces** › interrupteur **Configuration** (en haut à droite) › assistant : il crée les étiquettes et propose un rôle pour chaque équipement.
2. Ajouter une pièce à Avantium et valider ses équipements.
3. Dans la fiche de la pièce : **Pilotage** pour l'utiliser, **Préférences** pour régler variateur, sommeil, réveil, volets et habitudes, **Cartes** pour copier une carte dans un tableau.
4. Onglet **Lumière naturelle** : glisser l'heure simulée pour voir la journée défiler (coucher, réveil et volets suivent cette heure).

## Développement

- Architecture du code : [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
- Spécification : [`specs/AVANTIUM_G2_Specifications_V1.md`](specs/AVANTIUM_G2_Specifications_V1.md).

```bash
python -m venv .venv && . .venv/bin/activate   # Linux, WSL ou Docker (Python 3.13)
pip install -r requirements_test.txt
pytest
```

Les tests tournent aussi sur GitHub à chaque push (`.github/workflows/tests.yml`) :
pytest avec Home Assistant, erreurs Python, syntaxe JavaScript, JSON et
cohérence des numéros de version (`const.py`, `manifest.json`, `pyproject.toml`).
