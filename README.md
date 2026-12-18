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
| **Ambiances** | Naturel, Blanc et 32 ambiances animées (palettes douces pour les lampes couleur, scènes natives en rotation pour les modèles à effets Govee, scènes WLED effet + palette + vitesse + intensité pour les rubans WLED). Ordre réglable par pièce. |
| **Sommeil** | Coucher naturel (la lumière se réchauffe et s'éteint en 10 min), puis la présence n'allume plus rien. |
| **Réveil** | Montée progressive avant l'heure choisie, chevets d'abord ; ouverture des volets en paliers si le soleil est levé. Horaires au choix : même heure tous les jours, semaine et week-end, ou un horaire par jour (jour sans réveil possible). |
| **Modes Maison** | Présent, Absent, Vacances : pastilles en tête du panneau, carte `custom:avantium-maison-card`, entité `select.avantium_mode_maison`, action `avantium.set_mode_maison` pour les automatisations (serrure, portail…). Absent : tout s'éteint, la détection n'allume plus rien, volets fermés à la nuit tombée, ouvertures restées ouvertes signalées. Retour automatique quand une personne rentre ou qu'un capteur de retour s'active ; départ automatique en option. Vacances : date de retour et simulation de présence d'après les habitudes de chaque pièce. |
| **Volets** | Fermeture au coucher du soleil, ouverture au lever (sauf si la pièce dort), pause après une commande manuelle. |
| **Moustiquaires** | Étiquette « Avantium · Moustiquaire » : commandées à la main seulement (fiche, cartes, boutons physiques), jamais par le soleil, le Sommeil, le réveil ni les modes Maison. |
| **Habitudes de la semaine** | Planning de présence et de sommeil, utile sans capteur ou en secours d'un capteur. |
| **Cartes** | Cartes Lovelace façon Bubble Card (`custom:avantium-room-card`, `-power-`, `-presence-`, `-dimmer-`, `-lights-`, `-ambiance-`, `-covers-card`), en mode détaillé ou compact. Style réglable : un style « Maison » dans Général › Apparence (forme, fond, couleur d'accent, densité jusqu'au mode Mural), que chaque utilisateur peut remplacer par son style personnel (« Pour moi », ou le bouton palette du panneau pour les non-admins), et que chaque carte peut passer « Sur mesure » dans son éditeur ; sous-boutons au choix sur la pilule de la pièce. |
| **Piles et batteries** | Surveillance silencieuse, pièce par pièce : Avantium trouve seul les appareils qui annoncent leur batterie (y compris les entités de diagnostic, et la référence de pile de Battery Notes si elle est installée). Rien ne s'affiche tant que tout va bien ; une pastille apparaît sur la fiche, les cartes de pièce, l'écran Pièces et le plan quand une pile est à changer ou une batterie à recharger, puis disparaît d'elle-même. Dans la Configuration matérielle : pile, batterie ou ignoré, référence, seuil par appareil (seuil de la maison : 20 %), bouton « Pile changée ». Aucune notification ; pour vos automatisations : `sensor.avantium_piles_a_changer` (nombre, appareils et pièces en attributs). |
| **Appareils injoignables** | Une lampe, un capteur ou un volet d'une pièce gérée qui reste indisponible plus de 10 minutes : pastille discrète sur la fiche, les cartes et l'écran Pièces, rien de plus. `sensor.avantium_injoignables` pour vos automatisations. |
| **Qualité de l'air** | Avantium trouve seul les capteurs de chaque pièce (CO₂, COV, formaldéhyde, PM2,5, humidité, température), en préférant l'appareil dédié à l'air ; chaque mesure peut être choisie à la main dans la Configuration de la pièce. Une pastille discrète (fiche, cartes de pièce, écran Pièces, plan) montre la température et l'humidité en vert tant que tout va bien (« 21° 47% »), puis la mesure en cause en orange ou en rouge, avec un conseil (« Aérer »…). Seuils de la maison dans Général › Qualité de l'air, avec les valeurs conseillées. Un capteur à écran qui a ses propres réglages de confort (Sonoff SNZB-02D) peut recevoir les seuils d'Avantium, pièce par pièce. Option de carte `air: false` pour cacher la pastille. |
| **Végétaux** | Un mode à part, qu'on ouvre avec le bouton feuille du panneau : rien n'apparaît dans l'usage des pièces. Le plan passe en sourdine et seuls les pots de plantes ont de la couleur, avec un anneau qui se remplit selon l'humidité de la terre (vert, soif, sec, trop d'eau). Les capteurs d'humidité du sol (COOLO CS-201Z…) sont trouvés seuls et proposés ; on place chaque pot d'un appui sur le plan et on le glisse pour le déplacer. Chaque plante suit un genre (plante verte, tropicale, cactus, fleurie, aromatique) ou passe « sur mesure ». Fiche : jauge, courbe des 7 jours, air, pile, dernier arrosage (repéré seul quand l'humidité remonte d'un coup). Rappel quotidien et alerte « terre sèche » en option, `sensor.avantium_plantes_a_arroser`, carte `custom:avantium-plants-card` et option `layer: vegetaux` de la carte plan. |
| **Diagnostic** | Dans la fiche de chaque pièce (mode Configuration) : pourquoi elle fait ce qu'elle fait, ce que le moteur voit, lampes réelles contre cibles, dernières commandes, journal. |
| **Historique** | Sous-onglet de chaque pièce, pour tous : « pourquoi la lumière a fait ça ». Chaque décision avec qui a agi (automatique, à la main, commande murale), la présence, la luminosité et la lumière donnée. Gardé 48 h, même après un redémarrage. |
| **Sauvegarde** | Onglet admin : un fichier .json avec tous les réglages (pièces gérées et rôles des équipements compris), restauration en choisissant les parties, annulable une fois. Copie automatique chaque nuit (03:30) dans `/config/avantium/`, 7 gardées, restaurables depuis l'onglet. |
| **Installation** | Onglet Général › Installation : vérifie que Zigbee2MQTT a bien la disponibilité des appareils et « last_seen » activés (sinon une lampe débranchée reste « allumée » dans HA sans que rien ne le signale), les active d'un bouton, redémarre Zigbee2MQTT si besoin, et rappelle où les cocher à la main. |
| **Matériel virtuel** | Onglet Général › Installation › Matériel virtuel (admin) : de fausses lampes RGB, prises et volets à activer d'un clic, avec leur pièce, pour tester ou déboguer sans matériel. Pour Home Assistant (et pour Avantium) ce sont des appareils comme les autres. |
| **Govee en LAN** | Onglet Général › Installation › Govee (admin), pour l'intégration HACS « Govee Cloud Integration » : plage d'IP réservée aux Govee, tableau des lampes (MAC Wi-Fi, IP, IP fixe, envoi direct, mode de connexion actuel) avec un état clair par lampe (OK, IP hors plage, non fixe, en double, inconnue) et ce qu'il faut corriger côté réseau. « Découvrir » retrouve la lampe dans UniFi (lecture seule) par sa MAC ou par l'IP que Govee connaît, sinon propose des clients au nom proche, à confirmer. La page fabrique l'option `lan_targets` (plage en CIDR, adresses que le scan de Govee oublie, `IDENTIFIANT=IP!` par lampe), à copier ou à appliquer d'un clic (Govee se recharge seul), avec retour à la valeur précédente. |
| **Plan** | Dessin de la maison (murs, pièces reliées aux pièces HA, fenêtres et portes) dans l'onglet Plan, plein écran. Carte `custom:avantium-plan-card` : les pièces s'allument avec leur vraie couleur, les volets et portes sont des témoins, un appui sur une pièce ouvre sa carte Avantium, un appui long allume ou éteint, une pastille d'état s'affiche sous le nom (Réveil, Sommeil, ambiance, À la main). Bandeau résumé (allumées, occupées, ouvertures, Tout éteindre) et alertes (pièce allumée vide, fenêtre ouverte en Absent), fondu des lumières, zoom et déplacement au doigt. |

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

## Couleurs (tokens `--avantium-*`)

Le panneau, les cartes et le plan lisent leurs couleurs dans des variables CSS
communes. Sans réglage, ils gardent les couleurs ci-dessous. Pour tout
recolorer d'un seul endroit, définissez ces variables dans un thème Home
Assistant (`themes.yaml`), par exemple :

```yaml
Mon thème:
  avantium-auto: "#32845B"
  avantium-sleep: "#096DB3"
  avantium-accent: "#57B8E8"
```

| Token | Défaut | Rôle |
|---|---|---|
| `--avantium-surface` | fond de carte HA | Fond des cartes Avantium |
| `--avantium-accent` | `#ffb74d` | Accent : courbes, repères, porte ouverte |
| `--avantium-light` | `#ffcc80` | Lumière : halo d'une pièce allumée, puissance |
| `--avantium-bulb` | `#ffd54f` | Lampe allumée sans couleur connue |
| `--avantium-auto` | `#2f7d5b` | Pastilles « Auto » actives |
| `--avantium-ok` / `--avantium-ok-text` | `#66bb6a` / `#81c784` | État correct, validé |
| `--avantium-presence` / `--avantium-presence-text` | `#66bb6a` / `#81c784` | Présence détectée (sur les cartes compactes : `#34c38f`) |
| `--avantium-sleep` | `#1f6fbf` | Pastille Sommeil |
| `--avantium-bedtime` | `#64b5f6` | Coucher en cours (Diagnostic) |
| `--avantium-night` | `#7986cb` | Sommeil (Diagnostic) |
| `--avantium-wake` / `--avantium-wake-text` | `#b7791f` / `#ffb74d` | Réveil en cours |
| `--avantium-amber` | `#ffb547` | Icônes ambrées des cartes |
| `--avantium-ambiance` | `#8b6cff` | Ambiance active |
| `--avantium-battery` / `--avantium-battery-empty` | `#ffb547` / `#ff6b6b` | Pastille pile faible / presque vide |
| `--avantium-unreachable` | `#b0b3bb` | Pastille appareil injoignable (après 10 min) |
| `--avantium-air-ok` / `--avantium-air-warn` / `--avantium-air-alert` | `#66bb6a` / `#ffb547` / `#ff6b6b` | Pastille qualité de l'air |
| `--avantium-manual` | `#64b5f6` | Mode manuel, valeur figée |
| `--avantium-simulation` | `#ce93d8` | Heure simulée, thèmes |
| `--avantium-info` / `--avantium-info-text` | `#64b5f6` / `#90caf9` | Bandeaux d'information |
| `--avantium-warning` / `--avantium-warning-text` | `#ffb74d` / `#ffcc80` | Avertissements |
| `--avantium-danger` / `--avantium-danger-text` | `#ef5350` / `#ef9a9a` | Erreurs, suppression (sinon `--error-color` de HA) |
| `--avantium-covers-open` / `--avantium-covers-closed` / `--avantium-covers-muted` | `#4fc3f7` / `#3a414e` / `#8a93a3` | Volets ouverts, fermés, texte d'un volet fermé |
| `--avantium-covers` | `#64b5f6` | Icône Volets du Diagnostic |
| `--avantium-selection` | `#90caf9` | Sélection dans l'éditeur du plan, boutons de vue |
| `--avantium-now` | `#4fc3f7` | Repère « maintenant » des courbes |
| `--avantium-schedule-presence` / `--avantium-schedule-sleep` | `#4fc3f7` / `#9575cd` | Pinceaux du planning |
| `--avantium-away` / `--avantium-vacation` | `#90a4ae` / `#4fc3f7` | Modes Maison Absent et Vacances (Présent : `--avantium-ok`) |
| `--avantium-plant-ok` / `-plant-thirst` / `-plant-dry` / `-plant-wet` / `-plant-accent` | `#7bd88f` / `#ffb547` / `#ef5350` / `#4fc3f7` / `#7bd88f` | Mode Végétaux : états des pots, accent du mode |
| `--avantium-plan-wall`, `-plan-floor`, `-plan-floor-dim`, `-plan-text`, `-plan-text-lit`, `-plan-slat`, `-plan-door` | `#8b95a5`, `#1d2129`, `#191c23`, `#8b95a5`, `#e8eaed`, `#7a8496`, `#5c6575` | Dessin du plan |

Les teintes de fond (pastilles, bandeaux) sont calculées à partir de ces
couleurs. Le plan lit les tokens définis sur la page (thème HA), pas ceux
d'une seule carte.

## Trouver un bug : rapport de diagnostic

Avantium garde 48 h sur disque (`.storage/avantium.trace`, hors sauvegarde) :
chaque commande envoyée aux lampes (et son refus éventuel), chaque changement
d'état d'une lampe avec qui l'a causé (Avantium, un utilisateur, ou
l'extérieur : appareil, autre intégration, coupure), les avertissements du
serveur et les erreurs JavaScript du panneau et des cartes. Le journal des
décisions de chaque pièce est gardé 48 h lui aussi.

Bouton **Rapport de diagnostic** (Diagnostic, en mode Configuration) : télécharge
un fichier JSON avec tout cela, les réglages et l'état de chaque pièce, et
affiche les **points à vérifier** trouvés seuls (lampe allumée dans une pièce
éteinte, minuterie en retard, commandes refusées, rafales, allumages en boucle,
capteurs indisponibles…). Le même rapport sort par « Télécharger les
diagnostics » sur la page de l'intégration dans Home Assistant.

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
cohérence des numéros de version (`const.py`, `manifest.json`, `pyproject.toml`),
et le panneau ouvert dans Chrome sur un faux Home Assistant.

### Tester le panneau dans Chrome

Les données viennent de la vraie intégration (une maison de test dans pytest),
puis chaque vue et chaque carte est ouverte en grand écran et sur téléphone :
aucune erreur JavaScript, textes attendus présents, une saisie en cours non
effacée par un rafraîchissement.

```bash
pip install playwright && python -m playwright install chromium   # ou Chrome installé
AVANTIUM_FRONTEND_FIXTURES=/tmp/fixtures.json pytest -q tests/test_frontend_fixtures.py
AVANTIUM_FRONTEND_FIXTURES=/tmp/fixtures.json python tests_frontend/run.py --shots /tmp/shots
```
