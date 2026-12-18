# Architecture d'AVANTIUM

## Vue d'ensemble

```
custom_components/avantium/
├── __init__.py          Démarrage / arrêt de l'intégration
├── manifest.json        Déclaration HA (domaine, dépendances, version)
├── const.py             Constantes partagées
├── config_flow.py       Installation (une seule instance)
├── runtime.py           Le "moteur" chargé : stockage + liste des modules
├── module.py            Contrat commun à tous les modules fonctionnels
├── storage.py           Réglages persistants (.storage/avantium.settings)
├── entity.py            Base commune des entités (IDs, appareil virtuel)
├── websocket.py         API du panneau, droits vérifiés par module
├── light.py · sensor.py · switch.py · number.py · select.py
│                        Plateformes HA : collectent les entités des modules
├── core/                Calculs purs, sans Home Assistant
│   ├── circadian.py     Courbe de la lumière naturelle
│   ├── solar.py         Position du soleil (astral)
│   ├── color.py         Kelvin → RGB / hex / mired
│   ├── discovery.py     Pièces : rôles proposés, contrôles
│   ├── room_light.py    Variateur : puissance par lampe, température locale
│   ├── themes.py        Thèmes : quoi envoyer à chaque lampe (plan)
│   ├── schedule.py      Habitudes de la semaine (présence, sommeil)
│   ├── batteries.py     Piles et batteries : statut, seuil, pastille
│   ├── air.py           Qualité de l'air : mesures, seuils, pastille
│   └── govee.py         Govee en LAN : plage, états, option lan_targets
├── modules/             Une fonctionnalité = un sous-dossier
│   ├── natural_light/
│   │   ├── module.py    Logique HA : minuterie, publication, aperçu
│   │   ├── settings.py  Réglages, bornes et validation
│   │   └── entities.py  Entités exposées
│   ├── rooms/           Pièces : registres HA, étiquettes, validation
│   │   └── engine.py    Moteur d'une pièce (présence, lux, ambiance)
│   └── themes/          Liste globale des thèmes (admin)
├── panel/               Panneau "AVANTIUM" de la barre latérale
│   ├── __init__.py      Enregistrement (tous les utilisateurs)
│   └── frontend/        Web components JS, sans build ni dépendance
│       ├── avantium-panel.js        Coquille : en-tête + onglets
│       ├── tabs/natural-light.js    Onglet Lumière naturelle
│       ├── tabs/rooms.js            Onglet Pièces (liste, fiche, assistant)
│       ├── tabs/themes.js           Onglet Thèmes (liste, éditeur)
│       ├── cards/avantium-cards.js  Cartes pour les tableaux de bord
│       └── components/              Graphique, styles et couleurs partagés
└── translations/        fr / en
```

## Les quatre couches

1. **`core/` : le calcul pur.** Aucune dépendance à HA. On lui donne une date,
   une position et des réglages, il rend une température. C'est ce qui est
   testé le plus finement, et ce que réutiliseront les pièces (température
   locale, répartition des zones, courbes de coucher et de réveil).
2. **`modules/` : les fonctionnalités.** Chaque module possède ses réglages,
   son état, ses entités et son API de panneau. Il respecte le contrat de
   `module.py` : `async_start`, `async_stop`, `entities`, `snapshot`,
   `async_update`, `preview`. Le runtime ne connaît que ce contrat.
3. **Les entités HA.** Elles ne stockent rien : elles lisent l'état de leur
   module et se rafraîchissent quand il les prévient. Une seule source de vérité.
4. **Le panneau.** Il ne fait aucun calcul métier. Il demande au module un
   instantané (`snapshot`) et lui envoie des changements par websocket.

```mermaid
flowchart LR
  SUN[Position HA + astral] --> CORE[core/circadian]
  CORE --> MOD[modules/natural_light]
  STORE[(.storage)] <--> MOD
  MOD --> ENT[Entités HA]
  MOD <-->|websocket admin| PANEL[Panneau AVANTIUM]
  ENT --> BUBBLE[Bubble Card / automatisations]
```

## Ajouter une fonctionnalité

1. Créer `modules/<nom>/` avec une classe qui hérite de `AvantiumModule`.
2. L'ajouter à `MODULE_TYPES` dans `runtime.py`.
3. Ajouter son onglet ou sa carte dans `panel/frontend/`.

Rien d'autre n'est à modifier : stockage, plateformes et websocket sont génériques.

## Lumière naturelle

**Calcul.** La température suit l'élévation du soleil, rapportée à
l'élévation maximale du jour :

- sous le crépuscule civil (−6°), c'est la nuit : température minimale ;
- entre −6° et le midi solaire, la progression `x` va de 0 à 1 (adoucie au départ) et la
  température monte de `min` à `max` selon `x^γ` ;
- l'après-midi est le symétrique, piloté par le vrai soleil.

Comme la courbe est normalisée par le midi du jour, elle atteint le maximum
chaque jour, été comme hiver, et ne fait aucun saut d'un jour à l'autre.

| Réglage | Effet |
|---|---|
| Température de nuit / de midi | Bornes de la courbe (écart minimal 500 K) |
| Forme : douce / équilibrée / dynamique | `γ` = 1,8 / 1,0 / 0,55, appliqué après un adoucissement `x²(2−x)` qui évite tout angle au sortir de la nuit |
| Décalage du matin / du soir | Décale la montée ou la descente (positif = plus tard), fondu sur ±1 h autour de midi |
| Intervalle de recalcul | Période de la minuterie |
| Variation minimale | La référence n'est republiée que si elle bouge d'au moins cette valeur |

**Modes.**

- **Automatique** : la référence suit la courbe. Option **heure réelle**
  ou **heure simulée** (curseur 00:00–23:55 et raccourcis aube, lever, midi…) :
  la référence publiée correspond alors à l'heure choisie, pour voir les lampes
  suivre. La simulation vit en mémoire uniquement : un redémarrage de HA revient
  toujours à l'heure réelle.
- **Manuel** : la référence est fixée à une température (1500–6500 K, préréglages
  Bougie → Froid). Passer en manuel sans préciser de valeur fige la référence
  actuelle.

Ce module n'allume ni n'éteint jamais une lampe.

**Entités**

| Entité | Rôle |
|---|---|
| `sensor.avantium_eclairage_temperature_couleur` | Référence en K. Attributs : `rgb_color`, `hex_color`, `mired`, `phase`… |
| `sensor.avantium_eclairage_circadien_etat` | automatique / manuel / simulation / dégradé (diagnostic) |
| `switch.avantium_eclairage_circadien` | ON : automatique · OFF : manuel (fige la valeur actuelle) |
| `number.avantium_eclairage_temperature_couleur_manuelle` | Température du mode manuel |
| `number.avantium_eclairage_temperature_couleur_min` / `_max` | Bornes |
| `number.avantium_eclairage_circadien_decalage_matin` / `_soir` | Décalages |
| `number.avantium_eclairage_circadien_intervalle` / `_variation_min` | Avancé |
| `select.avantium_eclairage_circadien_forme` | Forme de courbe |

## Pièces

Module `modules/rooms/`, logique pure dans `core/discovery.py`.

- **Convention** : la *pièce* HA dit où est l'équipement (pièce de l'entité,
  sinon de son appareil), le *domaine* dit ce qu'il sait faire, l'*étiquette*
  dit son rôle. Sans étiquette, AVANTIUM **propose** un rôle (nom, type,
  classe d'appareil) avec un niveau de confiance : sûr, à vérifier, à préciser.
- **Étiquettes** : 14 étiquettes standard HA (« AVANTIUM · Pièce gérée »,
  « AVANTIUM · Chevet »…), créées par l'assistant si elles manquent. Les ids
  de la spec (`avantium_managed`, `avantium_light_bedside`…) sont reconnus si
  on les a créés à la main. Changer un rôle ne touche jamais aux autres
  étiquettes de l'entité.
- **Validation** : valider une pièce mémorise ses équipements confirmés
  (`.storage/avantium.settings`, section `rooms`). Si l'un change ensuite, la
  pièce repasse « à revalider ». Une pièce sans lampe confirmée ne peut pas
  être validée.
- **Contrôles avant activation** (`room_checks`) : bloquant (aucune lampe),
  conseils (équipements non confirmés, pas de présence, détecteur de mouvement
  seul, lampes sans blanc réglable, indisponibles, chambre sans volet).
- **Fiche pièce en 3 onglets** : Pilotage (état en direct et commandes de
  test), Configuration matérielle (équipements et rôles), Préférences.
- **Préférences** (stockées par pièce, section `rooms.prefs`) : variateur et
  couleur (point neutre 60 %, écart chaud 1200 K, écart froid 800 K, spec
  §6.2), répartition des lampes (part et seuil par lampe, Standard et Sommeil,
  valeurs par défaut du rôle tant qu'on n'y touche pas, spec §3.3 et §6.3),
  sommeil, réveil (désactivé par défaut), présence et luminosité.
- **Variateur du Pilotage** : action `dimmer` calculée côté serveur avec
  `core/room_light.py` (puissance de chaque lampe et température), le niveau
  est mémorisé par profil.
- Entités : `sensor.avantium_pieces_gerees`, `sensor.avantium_piles_a_changer`,
  `sensor.avantium_injoignables` (appareil indisponible depuis 10 min, `unreachable.py`).
- Rafraîchissement (v0.52.0) : le panneau et les cartes suivent l'avis
  `avantium/module/subscribe` ; une relecture de secours toutes les 2 min
  seulement (`components/shared.js`, `ModuleStore`). Les vues se mettent à
  jour par `morph()`, jamais par `innerHTML`.
- Essai d'ambiance (v0.52.0) : `themes` › `try_theme` {area_id, theme}
  montre un brouillon 2 min (`RoomEngine.async_try_theme`), puis la pièce
  revient à son état ; un geste sur la pièce arrête l'essai.
- Le panneau passe par
  `avantium/module/update` avec `{"action": ...}` : `create_labels`,
  `manage_area`, `set_bedroom`, `apply_labels`, `assign_entity` (range une entité dans la pièce, en changeant sa pièce HA si besoin, et lui donne son rôle), `validate_room`.

## Moteur de pièce

`modules/rooms/engine.py` : un `RoomEngine` par pièce gérée, créé et retiré
avec elle. Son état (`rooms.state`) survit aux redémarrages.

- **État** : contrôle `auto` | `manuel`, allumé, ambiance, profil
  (`standard` | `sommeil`), suspension.
- **Auto** : présence et assez sombre (seuil de lux) → allumage après le délai
  de présence ; absence → extinction après le délai d'absence. La lumière du
  jour n'éteint jamais. Éteindre à la main pendant une présence suspend
  l'allumage automatique jusqu'à la prochaine absence.
- **Manuel** : rien d'automatique, l'ambiance et la lumière naturelle restent
  appliquées aux lampes allumées.
- **Ambiances** : Naturel (variateur + lumière naturelle, spec §6), Blanc
  (température fixe `white_kelvin`), puis les thèmes.
- **Adresses du panneau** (`panel/frontend/components/route.js`) : `/avantium/pieces[/<pièce>[/<sous-onglet>]]`,
  `/avantium/general[/<sous-onglet>]`, `/avantium/themes`, `/avantium/plan`. Retour arrière, rechargement et
  clic milieu / Ctrl+clic (nouvel onglet) sur les onglets, les pièces et les sous-onglets.
- **Plage de blanc** (par pièce, `range_min_k` / `range_max_k`) : toute
  température envoyée aux lampes de la pièce y est bornée (`room_kelvin`, et le
  coucher naturel), quelle que soit l'ambiance, puis chaque lampe reste bornée à
  sa propre plage. Par défaut la plage complète (1500–6500 K) ; la page Pièce
  propose la plage commune aux lampes (`white_common` du snapshot), où toutes
  donnent le même blanc.
- **Lumière naturelle** : à chaque nouvelle référence, seules les températures
  des lampes allumées changent (transition 30 s, 1 s quand l'heure est simulée, avec le niveau redonné pour qu'une ampoule Zigbee ne reste pas bloquée à mi-chemin), jamais leur état. Au plus une commande par lampe et par seconde, et aucune si sa température (bornée à sa plage) ne change pas.
- **Entités par pièce** (un appareil « Pièce » par pièce) :
  `light.<pièce>_eclairage` (luminaire virtuel, luminosité = niveau du
  variateur), `select.<pièce>_eclairage_ambiance`, `switch.<pièce>_eclairage_auto`.
  Elles apparaissent et disparaissent avec la gestion de la pièce
  (`runtime.setup_platform` garde l'ajout des plateformes).
- Actions du panneau : `power`, `room_control` (`control`, `ambiance`,
  `profile`), `dimmer`.

## Habitudes de la semaine

`core/schedule.py` (pur). Par pièce, deux calques `presence` et `sleep` :
pour chaque jour, des plages en minutes `[début, fin)` par demi-heure. Une
nuit qui passe minuit = deux plages sur deux jours. Modèles : semaine de
travail (par défaut), télétravail, heures des repas, vide.

- **Sans capteur**, choix « Planning » (`set_presence` avec `"planning"`) : la
  présence suit le calque présence. Le moteur se réévalue chaque minute quand
  une plage commence ou finit.
- **Avec capteur**, une fois le planning enregistré (`schedule_assist`) :
  délai d'extinction multiplié (`schedule_absence_factor`, ×3 par défaut)
  pendant une plage habituelle ; capteur indisponible → le planning décide.
- **Chambre** (`schedule_sleep_profile`) : allumage automatique en profil
  Sommeil pendant les heures de sommeil, Standard sinon.
- Action `set_schedule` (ouverte aux utilisateurs) ; la fiche pièce expose
  `schedule`, `schedule_saved`, `schedule_now` (état et prochain changement).

## Coucher et réveil naturels

Réservés aux pièces marquées « chambre ». Le calcul pur est dans `core/transitions.py` (`bedtime_frame`, `wakeup_frame`, `wakeup_window`), le pilotage dans `modules/rooms/engine.py` (`async_start_sleep`, `async_clock`, `phase()`).

- **Coucher** : la pastille Sommeil (ou `switch.<pièce>_sommeil`) lance une descente de `sleep_duration_min` (10 min) : la lumière se réchauffe, le plafonnier baisse plus vite (P0×(1-t)²) que les chevets (P0×(1-t)). À la fin, tout est éteint et la pièce reste en Sommeil : la présence n'allume plus rien. Toucher au variateur arrête la descente (Sommeil manuel).
- **Réveil** : désactivé par défaut (`switch.<pièce>_reveil_actif`). Démarre `wakeup_duration_min` avant `wakeup_time`, seulement si la pièce dort, chaud sur les chevets, le plafonnier rejoint en fin de montée, jusqu'à `wakeup_power`. À l'heure, la pièce sort du Sommeil en Naturel. Toucher à la lumière arrête le réveil.
- **Simulation** : l'horloge des transitions est celle de l'onglet Lumière naturelle (`natural.now()`). Déplacer l'heure simulée fait avancer le coucher et le réveil ; revenir avant le début du réveil rendort la pièce pour le rejouer.
- **Préférences** : chaque bloc a un bouton « Par défaut » (action `reset_prefs` avec les clés du bloc, ou `zones` pour la répartition).
- **Ordre des ambiances** : par pièce (action `set_ambiance_order`, donnée `ambiance_order`). Vide = Naturel, Blanc et récentes ; sinon les 5 premières de l'ordre sont les tuiles de la carte (l'ambiance active reste visible), le reste est dans « Autres ».

## Thèmes

`core/themes.py` (pur) + `modules/themes/` (stockage, admin uniquement).

- Un thème = nom, icône `mdi:`, couleur, et une règle par famille de lampe :
  - **modèles** (modèle d'appareil HA, ex. Govee `H6022`) : scènes natives de
    la liste `effect_list` de la lampe, tirées au hasard, changées toutes les
    N minutes ; seuls les noms présents sur la lampe sont envoyés ;
  - **lampes couleur** : palette de 1 à 8 couleurs, chaque lampe décalée de
    ses voisines, fondu optionnel (une commande par lampe et par période,
    30 s minimum, pour ménager le Zigbee) ;
  - **lampes blanches** : température fixe ou éteintes.
- `plan(theme, lampe, …)` dit quoi envoyer ; le moteur fait tourner les
  effets et les palettes (tick de 30 s).
- Trois thèmes par défaut (Spatial, Cheminée, Océan), restaurables.
- Actions : `save_theme`, `delete_theme`, `move_theme`, `restore_defaults`.
  `families` liste les lampes à effets des pièces gérées, par modèle.

## Cartes pour les tableaux de bord

`panel/frontend/cards/avantium-cards.js`, chargé sur toutes les pages par
`frontend.add_extra_js_url` (rien à ajouter dans Ressources). Le Pilotage du
panneau est construit avec ces mêmes cartes.

| Carte | Contenu |
| --- | --- |
| `custom:avantium-room-card` | pastilles, Éclairage (variateur + lampes), Ambiances (détaillé) ou pilule variateur (compact) |
| `custom:avantium-power-card` | pastilles Allumé / Auto éclairage / Sommeil (détaillé) ou bulle Auto avec interrupteur (compact) |
| `custom:avantium-ambiance-card` | tuiles : Naturel, Blanc, ambiances récentes de la pièce, « Autres » en popup |
| `custom:avantium-dimmer-card` | variateur (barre à glisser), bouton vers la popup des lampes |
| `custom:avantium-presence-card` | pastille présence ; popup Capteur / Présent / Pièce vide / Planning |
| `custom:avantium-lights-card` | ligne de résumé (détaillé) ou pastilles de lampes ; popup : intensité et blanc par lampe, Standard / Sommeil |
| `custom:avantium-badges-card` | les badges de la room-card (présence, lux, Auto, air, piles…) + ligne d'explication (détaillé) ou badges seuls (compact) ; `marche: true` ajoute Allumé / Éteint, `air: false` retire l'air |
| `custom:avantium-room-badges` | les mêmes badges, à mettre dans la rangée **badges** d'une vue HA (`window.customBadges`) |

```yaml
type: custom:avantium-room-card
area: prime          # id de la pièce HA
mode: compact        # compact | detaille
name: Chambre        # facultatif
icon: mdi:bed        # facultatif
show: [power, dimmer]  # room-card détaillée : blocs affichés
badges: false        # room-card détaillée sans ses badges (mis ailleurs avec avantium-badges-card)
```

- Un **magasin partagé** (`roomStore`) lit le module `rooms` une fois pour
  toutes les cartes, se recharge quand une entité de pièce change ou toutes
  les 30 s, et reçoit directement le résultat des actions.
- **Compact** : pilule façon Bubble Card ; sur la carte variateur et la carte
  pièce, glisser sur la pilule règle le niveau, l'icône allume ou éteint.
- **Style** (v0.10) : façon Bubble Card, sans bordures. Aplats sombres
  arrondis, couleur seulement pour l'actif : vert Auto, bleu Sommeil, violet
  ambiance choisie, teinte de la lumière sur les barres. Titres de section avec
  un trait.
- **Popups** : `<dialog>` natif (couche supérieure, donc pas coupé par le
  tableau), rendu à part de la carte et pas rafraîchi pendant un glissé.
- **Ambiances récentes** : le module `rooms` garde les 4 dernières ambiances
  choisies par pièce (`recent_ambiances`), quelle que soit l'origine du choix.
- **Présence manuelle** : Présent / Pièce vide / Planning remplacent le
  capteur tant qu'on ne revient pas sur « Capteur » (`present: null`).
- Éditeur visuel (`avantium-card-editor`) : pièce, mode, nom, icône, blocs.
- Les autres cartes ont aussi leur éditeur visuel, dans `cards/avantium-editors.js` (chargé à la demande par `getConfigElement`) : Plan (titre, étage, Lumières/Végétaux, noms, niveau, bandeau, gestion des pots), Maison (présentation, nom, pastilles en icônes), Plantes (titre, pièce, toutes ou celles qui ont soif). Chaque champ a une phrase d'explication ; une option laissée à sa valeur par défaut sort du YAML. Styles communs : `EDITOR_STYLES` (avantium-cards.js).
- Les actions sont celles du panneau, donc permises aux non-admins.

## Volets

Règles pures dans `core/covers.py` (événements lever/coucher avec décalages, `crossed`, `desired`, paliers du réveil), pilotage par pièce dans `modules/rooms/covers.py` (`RoomCovers`, attaché au moteur de la pièce, sur l'horloge d'Avantium donc simulable).

Lever et coucher peuvent se faire en crans (`ramp_position`) : `covers_open_steps` / `covers_close_steps` (1 à 10) répartis sur `covers_open_duration_min` / `covers_close_duration_min`. Ouvrir en 3 crans = 33 %, 67 %, 100 %, au début, au milieu et à la fin de la durée. Une main sur le volet, le Sommeil ou une reprise annulent la rampe en cours ; un volet sans position fait un seul mouvement au premier cran.

- Coucher du soleil + décalage : fermeture, quelle que soit la présence. Lever + décalage : ouverture, sauf si la pièce dort (elle attend le réveil).
- Sommeil : fermeture (réglable). Réveil : ouverture en 4 paliers (25/50/75/100 %) seulement si le soleil est levé ; volet sans position : une ouverture simple.
- Main sur un volet (commande du panneau, d'une carte, ou mouvement non commandé par Avantium) : pause de `covers_override_min` (120 min). À la fin, ou sur « Reprendre », la règle du moment s'applique ; les événements passés ne sont jamais rejoués. Rien ne bouge au démarrage.
- Entité `switch.<pièce>_volets_auto` (si la pièce a des volets), carte `custom:avantium-covers-card`, bloc Volets dans la carte de pièce et dans les Préférences. Actions : `cover` (`service`, `entity_id`, `position`), `resume_covers`.
- Pas de capteur de fenêtre ou d'obstacle géré pour l'instant (spec §10) : à ajouter avec un rôle dédié.


## Moustiquaires

- Rôle `screen` (étiquette `avantium_screen`, « Avantium · Moustiquaire »), famille `Kind.SCREEN` : une entité `cover` que rien n'automatise. `modules/rooms/screens.py` (`RoomScreens`) : commandes seulement, pas de pause, pas d'état. Un nom contenant « moustiquaire » est proposé dans ce rôle.
- Hors des volets : ni soleil, ni Sommeil, ni réveil, ni modes Maison ; bouger une moustiquaire ne met pas l'automatisme des volets en pause et ne compte pas dans leur position moyenne.
- Snapshot `engine.screens` (`entities`, `position`). Action `screen` (`service`, `entity_id`, `position`). Commandes physiques `screens_toggle`, `screens_open`, `screens_close`. Cartes : lignes « Moustiquaires » sous les volets (carte de pièce, popup et carte Volets), pilule ↑ ↓ en compact quand la pièce n'a que des moustiquaires.
- Matériel virtuel : `moustiquaire_1` et `moustiquaire_2` (même moteur que les volets).
## Ouvertures et serrures

Rôles `opening` (binary_sensor door / window / opening / garage_door) et `lock` (domaine lock), famille `security`, étiquettes « AVANTIUM · Ouverture » et « AVANTIUM · Serrure ». Témoins seulement : rien n'est piloté. Dans la vue Cartes de l'onglet Pièces, un cadenas fermé quand tout est clos et verrouillé, ouvert (orange, avec le nombre) sinon ; le détail est dans l'infobulle.

## Plan

Module `modules/plan` + `core/plan.py` (validation pure). Un plan gardé par Avantium (`.storage`), jamais dans le YAML d'une carte : `floors`, une liste d'étages (ou de plans), chacun avec `id`, `name`, `width`, `height`, `grid`, `walls` (x1, y1, x2, y2), `rooms` (polygone + `area_id` HA, nom facultatif), `openings` (`window` | `door`, centre, `length`, `angle`, `entity` facultative : volet pour une fenêtre, capteur d'ouverture pour une porte, `flip`), `lights` (point x, y + `entity` light facultative). Lecture pour tous (carte), écriture admin : `set_plan`, `import_plan` (texte YAML ou JSON collé).

- Éditeur : `panel/frontend/tabs/plan.js` (onglet Plan, admin) : étages (pastilles, + pour en ajouter, nom et suppression dans le panneau de droite), Sélection, Mur (clics enchaînés), Pièce (rectangle glissé ou coins cliqués), Fenêtre et Porte (clic sur un mur), Lampe (clic dans une pièce), grille aimantée (Alt : libre), annuler/rétablir, plein écran, importer/exporter.
- Carte : `panel/frontend/cards/avantium-plan.js` (`custom:avantium-plan-card`, chargée comme les autres cartes ; `floor:` pour fixer un étage, sinon des onglets quand il y en a plusieurs). Dans l'onglet Pièces, la vue « Plan » (choix Cartes / Plan mémorisé, proposé dès qu'un plan a des pièces) affiche cette carte ; « Ouvrir la pièce » y ouvre la fiche directement (événement `avantium-open-room`). Pièce gérée allumée : dégradé radial de la couleur appliquée, intensité selon le niveau ; si des lampes sont posées dans la pièce, la lumière part de chacune (couleur et intensité réelles de la lampe, ou de la pièce sans entité), découpée à la forme de la pièce. Fenêtre : bleu ciel épais sur la part ouverte, tablier gris à lamelles sur la part fermée, pourcentage côté pièce quand le volet est entre les deux (même code couleur que les cartes : ouvert = bleu ciel #4fc3f7, fermé = ardoise, partiel = bleu sur la part ouverte ; la pastille ronde des volets se remplit de bas en haut). Porte : ambre si son capteur est ouvert. Témoins seulement (lampes comprises) ; un appui sur une pièce ouvre la carte pièce en popup et « Ouvrir la pièce » mène à `/avantium?room=<area_id>`.
- La carte se redessine dans sa propre racine et garde la popup : déplacer un `<dialog>` modal ouvert le ferme. L'onglet Pièces ne se redessine pas tant que la popup du plan est ouverte.
- Le plan de la maison de Seb a été converti une fois depuis Easy Floorplan : `specs/plan-maison.yaml` (à coller dans Importer).

## Diagnostic

Sous-onglet « Diagnostic » de la fiche d'une pièce (mode Configuration, admin), module `modules/diagnostic` (aucun réglage, aucune entité). Il lit `RoomEngine.diagnostic()` de chaque pièce gérée et le panneau l'interroge toutes les 2 s :

- décision et raison, phase (Standard, coucher, sommeil, réveil), mode, ambiance, profil ;
- entrées : présence et sa source (capteur, main, planning, secours), lux contre le seuil, habitudes de la semaine, minuterie en cours, prochain réveil ;
- lampes : état réel à côté de la cible calculée (écart signalé, lampe indisponible en rouge) ;
- capteurs bruts, 15 dernières commandes `light.*` (avec les refus de HA), journal des 200 dernières décisions.

Le journal est alimenté par `_journal()`, appelé à chaque notification du moteur : il compare l'état (allumé, mode, ambiance, profil, sommeil, transition, raison) au précédent et note chaque différence. Action : `clear_journal`.

## Historique

Sous-onglet « Historique » de la fiche d'une pièce gérée, pour **tous les utilisateurs** (`panel/frontend/tabs/history.js`, commande websocket `avantium/room/history`, lecture seule). Il montre le même journal que le Diagnostic, en langage clair, groupé par jour, filtrable (Lumière, Modes, Volets).

- Chaque ligne (`RoomReport._log`) porte un contexte `ctx` : ce que le moteur voyait à ce moment, calculé sans jamais lever d'erreur : `on`, `control`, `presence` et `source`, `lux` et `threshold`, `level`, `ambiance`, `kelvin` (si allumé), `sleep`, et `who` (`auto`, `user`, `geste` quand une commande murale agit : `RoomCommands` pose `engine._via`).
- Persistance : `.storage/avantium.journal`, séparé des réglages (il change souvent et ne fait pas partie d'une sauvegarde). Écrit au plus toutes les 30 s et à l'arrêt ; relu au démarrage en gardant 48 h (`JOURNAL_KEEP`), 200 lignes par pièce (`JOURNAL_MAX`). Un fichier abîmé est ignoré.

## Sauvegarde

Onglet « Sauvegarde » (admin), module `modules/backup` (aucune entité) :

- `export` : fichier JSON `{"format": "avantium-backup", "format_version": 1, "version", "exported_at", "summary", "sections"}`. `sections` reprend les parties du store (`rooms`, `natural_light`, `themes`, `plan`, `house`, `plants`, `govee` ; les réglages jamais modifiés sont écrits avec leurs valeurs par défaut) plus `labels` : pièces gérées, chambres et rôles des équipements, qui vivent dans les étiquettes HA.
- `inspect` : vérifie le fichier (`check_backup`, message clair sinon) et résume ce qu'il contient, avec les pièces absentes de ce Home Assistant.
- `restore` (`parts` au choix ; les étiquettes suivent la partie Pièces) : les réglages actuels sont mis de côté (`.storage/avantium.backup_previous`), le store est réécrit puis **gelé** (`AvantiumStore.async_replace` : les modules encore en marche ne peuvent plus écrire par-dessus), les étiquettes sont reposées (`RoomsModule.restore_labels`, entités et pièces absentes ignorées et listées), puis l'entrée est rechargée.
- `undo` : remet les réglages mis de côté, une fois.

## Installation

Famille « Installation » de l'onglet Général (admin), sous-onglet Zigbee2MQTT (`panel/frontend/tabs/installation.js`), module `modules/installation` (aucune entité) :

- Lit, par la connexion MQTT de HA, la configuration que Zigbee2MQTT publie (retenue) sur `+/bridge/info` : version, `availability` (2.x : `availability.enabled` ; 1.x : `availability: true` ou un bloc), `advanced.last_seen`, `restart_required`. Un sujet de base sur un seul niveau ; sans MQTT (`after_dependencies`), la page dit simplement que Zigbee2MQTT n'est pas détecté.
- `enable_option` (`availability` ou `last_seen`) publie sur `<base>/bridge/request/options` ; `restart` publie sur `<base>/bridge/request/restart`. Seule une base déjà vue est acceptée. La réponse de `<base>/bridge/response/options` (refus, redémarrage nécessaire) est montrée telle quelle.
- Pourquoi : sans la disponibilité, une lampe débranchée reste « on » dans HA, les commandes MQTT réussissent quand même, et rien ne la signale. Le rapport de diagnostic reprend la liste (`zigbee2mqtt`) et ajoute « Disponibilité Zigbee2MQTT désactivée » et « Zigbee2MQTT attend un redémarrage ».

### Matériel virtuel

Sous-onglet « Matériel virtuel » de la même famille (`panel/frontend/tabs/virtual.js`), module `modules/virtual` : un catalogue fixe de 4 lampes RGB (HS + blanc 2000–6500 K, transitions acceptées), 3 prises (`switch`, classe `outlet`) et 3 volets (`cover`, classe `shutter`, position, 20 s pour une course complète) à activer un par un, pour tester sans matériel.

- Chaque élément est une vraie entité HA avec **son propre appareil** (fabricant Avantium, modèle « … virtuel(le) »), son état restauré au redémarrage (`RestoreEntity`). On le met dans une pièce depuis la page ou dans HA, comme un vrai.
- Les unique_id commencent par `virtual_` : `const.platform_of(entry)` les rapporte comme intégration `avantium_virtual`, donc les pièces, l'air, les végétaux, les piles et les ambiances les traitent comme du matériel ordinaire (les autres entités Avantium restent ignorées). Toute nouvelle vérification « entité à nous ? » doit passer par `platform_of`.
- Désactivé : entité et appareil retirés des registres ; la pièce de l'appareil est gardée dans le store (`virtual.areas`) et reposée (`suggested_area`) à la réactivation.

### Govee

Sous-onglet « Govee » de la même famille (`panel/frontend/tabs/govee.js`), module `modules/govee` (aucune entité), calcul pur dans `core/govee.py`. But : que l'intégration HACS « Govee Cloud Integration » (domaine `govee`, lasswellt/govee-homeassistant) pilote les lampes en LAN, grâce à son option `lan_targets`.

- **Plage** (`govee.first` / `govee.last` dans le store) : IPv4, début ≤ fin, 256 adresses au plus.
- **Appareils** : lus dans le registre HA, identifiants `("govee", "<8 octets>")`, le `…_hub` ignoré. Par appareil (`govee.devices`) : MAC Wi-Fi, IP, IP fixe, envoi direct (`!`, coché par défaut), exclu, et d'où vient chaque valeur (UniFi, scan Govee, réglage Govee, saisie). Mode de connexion actuel = capteur Govee d'unique_id `<identifiant>_connection_mode`.
- **États** (`core.govee.device_statuses`) : OK, IP inconnue, hors plage, en double, non fixe (dans cet ordre), exclu ; chaque problème a sa phrase (`status_message`).
- **Découvrir** (`modules/govee/sources.py`, lecture seule) : 1) MAC connue → client UniFi par MAC ; 2) sinon IP vue par Govee (`entry.runtime_data._lan_devices`, privé : lu défensivement) ou présente dans `lan_targets` → client UniFi par IP, d'où la MAC ; 3) sinon suggestions par ressemblance des noms (`name_score`), jamais associées sans l'utilisateur. UniFi : `runtime_data.api.clients` (en ligne) puis `api.clients_all` (tous les connus, chargé au démarrage de UniFi) pour un client hors ligne, dont on prend l'IP fixe. Sans UniFi : étape Govee et saisie manuelle.
- **`lan_targets`** (`build_lan_targets`) : la plage en CIDR (`summarize_address_range`), puis la 1re adresse de chaque bloc /30 ou plus grand (le scan de Govee parcourt `hosts()` + broadcast et ne la sonde jamais), puis `IDENTIFIANT=IP[!]` par appareil non exclu. L'identifiant Govee (8 octets) n'est pas la MAC Wi-Fi (6 octets).
- **Appliquer** : refusé si un appareil non exclu a un problème, si rien ne change ou si Govee n'est pas chargé ; tout est revalidé (`validate_lan_targets` : IPv4, blocs /24 au plus, identifiants connus), car écrire l'option contourne le formulaire de Govee. Une valeur actuelle `off` ou avec des éléments qu'Avantium n'a pas écrits (`govee.applied`) demande une confirmation (`replace_foreign`). `async_update_entry(entry, options={**entry.options, "lan_targets": …})` : les autres options sont gardées et Govee se recharge seul par son update listener (seulement si les options changent) ; Avantium ne relance rien, sauf si Govee n'était pas chargé (pas de listener : un rechargement planifié). Une tâche attend que l'entrée soit rechargée (90 s au plus), puis `apply.status` = `done` et la page affiche le mode réel de chaque lampe. Avec `!`, Govee ne lit jamais la lampe : son capteur ne passe à `lan` qu'à la première commande envoyée.
- **Retour arrière** : la valeur remplacée est gardée (`govee.previous`) ; « Revenir à la valeur précédente » la remet (et garde celle qu'elle remplace).
- **Coupure** : les lampes Govee sont indisponibles 15 à 25 s pendant le rechargement ; le moteur de pièce les saute, renvoie la lumière de la pièce à leur retour (ou éteint une lampe revenue allumée dans une pièce éteinte), et la pastille « injoignable » n'arrive qu'après 10 min.
- Sauvegarde : partie « Govee (réseau) ».

## Robustesse

- **Redémarrage pendant un coucher ou un réveil** (spec §15.4) : le moteur garde `t_kind` et `t_end` dans son état. Au démarrage, rien n'est rejoué : coucher interrompu → Sommeil (manuel si l'échéance n'était pas passée) ; réveil interrompu → pas de rallumage, sortie du Sommeil à l'heure prévue (`wake_exit_at`), réveil du jour marqué comme fait. Le Diagnostic le note dans le journal.
- **Lampe indisponible** : ignorée par l'application, les transitions et les animations ; le reste de la pièce fonctionne.
- **Débit Zigbee** : une commande directe par lampe au plus toutes les 0,4 s ; entre deux, seule la dernière consigne est gardée puis envoyée (variateur glissé, rafales). Les pas des transitions et de la lumière naturelle sont déjà espacés par leur propre minuterie.
- **Pièce supprimée** dans HA : moteur arrêté, entités retirées, et toutes ses données (préférences, planning, état, ordre, récents) effacées.
- **Volets** : rien ne bouge au démarrage ; les événements passés ne sont jamais rejoués.

## Intégration continue

`.github/workflows/tests.yml` : pytest avec Home Assistant (versions figées dans `requirements_test.txt`), `ruff --select F,E9` sur l'intégration, `node --check` sur le JavaScript, validité des JSON et même numéro de version dans `const.py`, `manifest.json` et `pyproject.toml`. `hacs.json` permet l'installation comme dépôt personnalisé HACS.

## Sécurité

- Le panneau est visible par tous : l'onglet Pièces est l'écran d'utilisation.
  Lumière naturelle, Diagnostic, Sauvegarde et le mode « Configuration » sont
  réservés aux administrateurs. L'Historique d'une pièce est lisible par tous.
- Le filtrage est fait **côté serveur** (`websocket.py`) : chaque module
  déclare ce qu'un non-admin peut lire (`user_readable`) et les actions qu'il
  peut envoyer (`user_actions`). Pièces : lecture, variateur, préférences,
  répartition, présence manuelle. Tout le reste (étiquettes, pièces gérées,
  validation, réglages de la lumière naturelle, aperçu) répond `unauthorized`.
- Les entités de réglage restent des entités HA ordinaires : HA n'a pas de
  droits par entité, un utilisateur non admin peut donc les modifier depuis un
  dashboard s'il y a accès. On peut les masquer de ses tableaux de bord.

## Tests

- `tests/test_core_circadian.py` : calcul pur (nuit, midi, monotonie, saisons, heure d'été, nuit polaire, décalages, formes).
- `tests/test_integration.py` : intégration chargée dans un vrai HA de test
  (entités, services, panneau admin, websocket, refus non-admin, rechargement, déchargement).

Le framework de test HA tourne sous Linux : sous Windows, passer par WSL ou Docker.

## Déploiement

`tools/deploy.ps1` copie le composant sur le partage Samba, vérifie la
configuration et redémarre HA si `HA_TOKEN` est défini. Le cache du navigateur
est contourné automatiquement : l'URL du panneau porte la date de modification
des fichiers JS.


## Réglages par défaut de la maison

Les préférences des pièces sont rangées en blocs (`PREF_GROUPS` dans `core/room_light.py` : variateur, sommeil, réveil, présence, volets). La maison a ses valeurs par défaut (`house` dans le stockage du module Pièces, réglées dans l'onglet Général, un sous-onglet par famille : Lumière naturelle (réglages de la courbe en accordéon fermé), Variateur, Sommeil et réveil, Présence, Volets ; dernier sous-onglet mémorisé ; `<avantium-house-prefs section=…>` n'affiche que ses blocs ; par les actions `set_house_prefs` / `reset_house_prefs`). Chaque pièce suit la maison bloc par bloc, sauf les blocs « sur mesure » (`custom`, action `set_custom`). Changer un réglage d'un bloc dans une pièce le passe sur mesure, en partant des valeurs de la maison. La puissance mémorisée, la répartition des lampes, le blanc, le planning et l'ordre des ambiances restent propres à chaque pièce. À la première lecture, les blocs déjà modifiés d'une pièce deviennent sur mesure, pour ne rien perdre.

## Commandes physiques (v0.25.0)

- Une commande = une entité `event` (ESPHome, Matter, Zigbee…) étiquetée « AVANTIUM · Commande » dans la pièce.
- `core/commands.py` : catalogue d'actions et mapping par défaut (appui = allumer/éteindre, double = ambiance suivante, long = sommeil, rotation = plus/moins fort, relâchés = rien).
- `modules/rooms/commands.py` (`engine.controls`) : écoute les entités, applique l'action, garde le dernier geste reçu (mode apprentissage) et l'écrit au journal.
- Mapping par commande enregistré par le module des pièces (action `set_command`), modifiable dans la popup « Actions » de la Configuration.

## Pourcentage des volets sur le plan

Le pourcentage est posé à distance fixe du bord du mur (texte compris). Par fenêtre, l'éditeur propose « Pourcentage de l'autre côté » (`label_flip`) et « Distance du pourcentage » (`label_gap`).

## Allumage automatique (v0.27.0)

Bloc de Préférences « allumage » (Maison ou Sur mesure) : `lux_threshold` (déplacé depuis Présence), `auto_power_order` (priorités parmi `last`, `time`, `lux` : la première source disponible décide, `last` répond toujours), `auto_power_time_curve` (points [minute, %], bouclée à minuit, heure simulée comprise) et `auto_power_lux_curve` (points [lx, %], plate au-delà des extrémités). Calcul pur : `core/room_light.auto_power` / `curve_value`. Le moteur garde la valeur dans `state.auto_level` jusqu'à l'extinction ou un réglage du variateur ; profil Standard seulement. Éditeur : `panel/frontend/components/curve-edit.js` (points à glisser, ajouter, retirer ; point bleu = valeur actuelle).

## Découpage des gros fichiers (v0.27.1)

Sans changement de comportement (111 tests identiques, écrans comparés pixel à pixel avant/après) :

- `modules/rooms/engine.py` garde le cœur (état, allumer/éteindre, ambiances, animations) ; les parties sont des mixins de `RoomEngine` : `engine_presence.py` (présence, lux, règles auto), `engine_sleep.py` (coucher et réveil), `engine_output.py` (commandes aux lampes, cadence, « couleur d'abord »), `engine_report.py` (journal, Diagnostic, snapshot), `engine_const.py` (constantes).
- `panel/frontend/tabs/rooms.js` garde le cœur de l'onglet (chargement, événements, navigation) ; les vues sont des classes de méthodes recopiées sur son prototype : `rooms-usage.js` (cartes, plan, Pilotage), `rooms-config.js` (équipements, commandes, assistant), `rooms-prefs.js` (Préférences, allumage, volets, planning) ; `rooms-shared.js` (constantes, helpers) et `rooms-styles.js` (CSS).

## Piles et batteries

Règles pures dans `core/batteries.py`, suivi dans `modules/rooms/module.py`
(section « batteries »). Rien n'est à étiqueter : chaque entité qui parle d'une
batterie est trouvée, entités de diagnostic comprises (`sensor` classe
`battery` = niveau, `binary_sensor` `battery` = faible, `battery_charging` =
en charge ; avec Battery Notes, `*_battery_type` = référence et
`*_battery_last_replaced` = date). Les entités d'un même appareil forment un
seul élément, rangé dans la pièce de l'entité ou de son appareil.

- **Statut** : le niveau prime sur le drapeau « faible ». `bas` au seuil ou en
  dessous (seuil maison 20 %, réglable de 5 à 60 %, ou seuil propre à
  l'appareil), `vide` à 5 % ou moins, `charge`, `ok`, `inconnu`. Hystérésis de
  3 points : une alerte ne cesse qu'au-dessus du seuil + 3.
- **Type** : `pile` (à changer), `batterie` (à recharger) ou `ignore`. Deviné
  (appareil qui annonce sa charge ou référence rechargeable = batterie,
  `mobile_app` = ignoré, sinon pile), modifiable par l'admin (`set_battery`).
- **« Pile changée »** (`battery_replaced`, ouvert à tous) : note la date et
  cache la pastille jusqu'au prochain état annoncé par l'appareil. Un niveau
  qui remonte d'au moins 30 points note aussi la date tout seul.
- **Pastille** : `battery_alert` dans chaque pièce du snapshot (`None` tant que
  tout va bien), affichée sur la carte de pièce (puce en détaillé, sous-bouton
  en tête de la pilule compacte, popup « Piles et batteries »), l'en-tête de la
  fiche, l'écran Pièces (et son bandeau résumé) et le plan. Aucune
  notification : les changements d'état des entités suivies rafraîchissent
  seulement le panneau et les cartes.

## Qualité de l'air

Règles pures dans `core/air.py`, suivi dans `modules/rooms/air.py` (mixin
`AirMixin` du module rooms, section « air » du stockage).

- **Capteurs** : `sensor` hors entités de configuration et de diagnostic, par
  classe (`carbon_dioxide`, `volatile_organic_compounds[_parts]`, `pm25`,
  `humidity`, `temperature`) ; le formaldéhyde n'a pas de classe et se
  reconnaît au nom (`formald`, `hcho`, `ch2o`). Une mesure par pièce : choix à
  la main (`set_air_sensor`, `none` = non suivie), sinon un capteur de la pièce,
  l'appareil qui mesure le plus de choses sur l'air d'abord. Unités ramenées à
  celles des seuils (°F, mg/m³, ppm…) ; un COV sans unité est un indice 0-500.
- **Seuils** (`set_air_settings`, `reset_air_settings`, admin) : orange et
  rouge, des deux côtés pour l'humidité et la température. Valeurs conseillées
  dans `DEFAULTS`. Hystérésis par mesure (`MARGINS`) : un niveau ne cesse
  qu'une fois la valeur repassée de ce pas sous le seuil.
- **Pastille** : `air.summary` de chaque pièce (`None` sans capteur) : niveau,
  mesure montrée (la pire, sinon celle choisie dans Général, température et humidité ensemble par
  défaut, `climate`), conseils. Le serveur ne prévient le panneau que quand un niveau
  change ; les valeurs sont lues en direct dans `hass.states` par les cartes
  (`airBubble` dans `cards/avantium-cards.js`).
- **Écran du capteur** (`set_air_sync`, par pièce) : les entités `number`
  `*comfort_humidity_min/max` et `*comfort_temperature_min/max` de l'appareil
  qui mesure l'humidité ou la température reçoivent les seuils orange, à
  chaque changement de seuil et au démarrage.
- **Affichage** (v0.51.0) : la popup d'air montre une jauge par mesure
  (`airScale`, `airGauge`) ; toucher une ligne la déplie avec la courbe 24 h
  sur les bandes de couleur (`airChart`, historique HA mis en cache 2 min).
  Carte `custom:avantium-air-card` (bloc `air`). Dans Général, les seuils se
  règlent par des poignées sur l'échelle, avec la valeur de chaque pièce.

## Végétaux (v0.47.0)

Un module à part (`modules/plants`, règles pures dans `core/plants.py`) : rien n'apparaît dans l'usage des pièces. Le bouton feuille de l'en-tête du panneau bascule en mode Végétaux (`/avantium/vegetaux`, puis `/plantes` et `/reglages` pour les admins) : accent vert, onglets propres, barre des modes Maison cachée. Hors du mode, seul un compteur sur la feuille dit combien de plantes ont soif.

- **Plante** : nom, capteur (`sensor` d'humidité du sol, classe `moisture` en % ; jamais un `binary_sensor`, la fuite d'eau a la même classe), genre (`profile`) ou seuils sur mesure (`custom`), position sur un étage du plan (`floor`, `x`, `y`, gardés par le module plantes, pas dans le plan), 12 derniers arrosages. Pièce : celle où le pot est dessiné, sinon celle du capteur.
- **Seuils** (`thirst`, `dry`, `wet`, `cold`) : statut `dry` ≤ sec, `thirst` ≤ soif, `wet` ≥ trop d'eau, sinon `ok` ; marge de 2 points pour sortir d'un statut. Cinq genres par défaut, modifiables et restaurables (`set_profile`, `reset_profiles`).
- **Arrosage** : une hausse d'au moins 15 points en moins d'une heure, pas plus d'un toutes les 3 h.
- **Repos** (v0.51.0, réglage `rest_hours`, 24 h par défaut, 0 à 72) : après un arrosage, un sol détrempé donne le statut `watered` (« Vient d'être arrosée », vert) au lieu de `wet` ; `rest_until` dans l'instantané.
- **Capteurs** : tous trouvés seuls ; ceux qui ne sont dans aucun pot sont proposés (`candidates`), à ajouter ou ignorer (`ignore_sensor`). Les autres entités de l'appareil (température et humidité de l'air, pile, `number.*_soil_warning`) sont reprises seules. Un capteur en pot sort de la qualité de l'air des pièces (`plant_devices()`, lu par `AirMixin._collect_air`).
- **Rappels** (`set_settings`) : notification quotidienne à l'heure choisie s'il y a des plantes à arroser (coupée par défaut), notification dès qu'une plante passe « sèche » (une fois), recopie du seuil soif dans le `soil_warning` du capteur (option). `sensor.avantium_plantes_a_arroser` (noms en attributs).
- **Droits** : lecture pour tous ; ajout, déplacement et réglages pour les admins (`add_plant`, `update_plant`, `remove_plant`).
- **Panneau** : `tabs/plants.js`. **Cartes** : `cards/avantium-plants.js` (store, pot SVG, fiche `<avantium-plant-sheet>`, `custom:avantium-plants-card`) ; la carte plan avec `layer: vegetaux` affiche les pots (le panneau ajoute `manage: true` : ajouter, placer, glisser). La courbe des 7 jours vient de l'historique de HA (`history/history_during_period`).
- Sauvegarde : partie « Végétaux ».
