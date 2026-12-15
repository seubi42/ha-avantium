# Les 4 appareils de Seb

> SKU à confirmer avec `tools/collect-govee.ps1` (le SKU réel figure dans la réponse de `/user/devices`
> et dans la réponse LAN `scan`). Les variantes Hxxxx / Rxxxx / H8xxx sont des déclinaisons régionales.

## Synthèse

| Appareil | SKU probable | API cloud (liste officielle) | LAN officiel | Matter | Scènes app (marketing) |
|---|---|---|---|---|---|
| Govee Table Lamp 2 | **H6022** | ✅ listé | ✅ H6022 | ✅ | 60-64+ |
| Govee 46cm Ceiling Light Pro | **H1250** (fiche EU) — variantes H1252 / R1250 | ⚠️ non listé* | ⚠️ H1252/R1250 listés, H1250 non | ✅ | non indiqué |
| Govee 38cm RGBICWW Smart Ceiling Light Pro | **H60A6** ✅ confirmé (étiquette H60A6301-YZ-EU, 15/12) | ⚠️ non listé* | ✅ H60A6 | ✅ | 66-70+ |
| Govee 53cm Smart Ceiling Light Ultra | **H1270** | ⚠️ non listé* | ✅ H1270 | ✅ | 100 |

\* La page « Supported Product Models » de Govee n'a pas été mise à jour depuis plusieurs mois (série H60xx s'arrête
à H60A1, aucune série H1xxx). [DÉDUIT] En pratique l'API renvoie tout appareil du compte qui déclare des capacités ;
c'est le script qui tranchera.

## Détail par appareil

### Govee Table Lamp 2 — H6022
- [OFFICIEL fiche produit] RGB + blanc 2700-6500 K, gradation 1-100 %, 60+ scènes animées, DIY, Matter, Alexa/Google.
- [OFFICIEL] Présent dans la liste API cloud et dans la liste LAN (« Govee Table Lamp 2 »).
- [NON OFFICIEL govee-local-api] Pas de segments déclarés en LAN. Scènes « firmware » jouables en LAN (code 1 octet) :
  Rainbow 42, Forest 44, Ocean 43, Wave 46, Snow flake 41, Fire 40, White Light 99, Reading 35, Night Light 38,
  Joyful 45, Starry Sky 47. Les autres scènes de l'app nécessitent un bloc de paramètres (`scenceParam`).

### Govee 46cm Ceiling Light Pro — H1250 ?
- [OFFICIEL fiche EU] 4800 lm, 200 LED, lumière principale + rétroéclairage (backlight), 2700-6500 K continu,
  effets « graffiti » DIY, Matter. La fiche liste seulement Bluetooth comme protocole, ce qui contredit la liste LAN
  (Wi-Fi requis) : [DÉDUIT] vérifier dans l'app si le switch LAN existe.
- [OFFICIEL] Liste LAN : « Govee ceiling Light Pro » = H1232, H1252, R1250 (pas H1250).
- [NON OFFICIEL] govee-local-api connaît H1250 ; scènes firmware : White Light 99, Illumination 25.
  Les scènes animées passent par paramètres → à lister via l'API cloud.

### Govee 38cm RGBICWW Smart Ceiling Light Pro — H60A6
- SKU confirmé par l'étiquette de la lampe de Seb : « H60A6301-YZ-EU » (variante européenne de H60A6).
- [NON OFFICIEL, catalogue de l'app récupéré par Seb le 15/12, `data/app-library_H60A6.json`] **86 scènes** en 5 catégories Govee : Natural 25, Festival 10, Soothing 24, Life 21, Zootopia 2 (6). Chaque scène a `sceneId` + `scenceParamId` (= `id`/`paramId` de l'API officielle, à confirmer quand la lampe sera sur le compte).
- [OFFICIEL fiche EU] 120+ segments lumineux (133 LED), 66+ scènes, modes musique, DreamView, Wi-Fi + BLE, Matter.
- [OFFICIEL] Liste LAN : « Govee Ceiling Light Pro » H60A6.
- [NON OFFICIEL] LAN limité à 2700-6500 K (firmware 1.00.41), pas de segments pilotables en LAN dans la lib.
  Scènes firmware : White Light 99, Illumination 25, Blue Sky & White Clouds 66, Relax 60, Peaceful 61, Radiance 62,
  Ribbon 63, Garden 65, Sunset 64, Color Split 70, Clear lake 71.

### Govee 53cm Smart Ceiling Light Ultra — H1270
- [OFFICIEL fiche EU] Matrice de 616 pixels, 5000 lm, IRC 95, 100 scènes, 144 combinaisons lumière principale ×
  rétroéclairage, DaySync (température auto), AI Lighting Bot 2.0 / texte → effet, dessin pixel par pixel, Matter.
- [OFFICIEL] Liste LAN : « Govee Ceiling Light Ultra » H1270.
- [NON OFFICIEL] Scène firmware : White Light 99 uniquement → toutes les animations reposent sur des paramètres
  (effets pixel) ; seule l'API cloud ou `ptReal` + `scenceParam` peut les jouer.

## Ce que chaque canal sait faire, pour ces lampes

| Fonction | API cloud officielle | LAN officiel | LAN `ptReal` (non off.) | Matter (HA) |
|---|---|---|---|---|
| On/off, luminosité | ✅ | ✅ | ✅ | ✅ |
| Couleur RGB / température | ✅ | ✅ | ✅ | ✅ |
| Liste des scènes (noms) | ✅ `/device/scenes` | ❌ | ❌ (catalogue à part) | ❌ |
| Lancer une scène | ✅ | ❌ | ✅ (code + params) | ❌ |
| Icônes des scènes | ❌ | ❌ | ❌ | ❌ |
| Scènes DIY de l'utilisateur | ✅ `/device/diy-scenes` | ❌ | ❌ | ❌ |
| Segments | ✅ si la capacité est déclarée | ❌ | ✅ (certains SKU) | ❌ |
| Mode musique | ✅ `music_setting` | ❌ | — | ❌ |
| État de la scène active | ⚠️ partiel (`/device/state`) | ❌ | ❌ | ❌ |
