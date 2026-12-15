# Govee Developer API (OpenAPI « v2 ») — [OFFICIEL]

- Base : `https://openapi.api.govee.com`
- En-têtes : `Content-Type: application/json`, `Govee-API-Key: <clé>`
- Clé : gratuite, demandée dans l'app Govee Home (Profil › Réglages › Apply for API Key), reçue par e-mail.
  Govee a publié en 2026 un avis de sécurité sur la gestion des clés : ne jamais la committer, la stocker dans le
  config entry HA (champ masqué).
- Doc : https://developer.govee.com/reference/get-you-devices (et pages voisines). Instantané de la page scènes : 06/07/2026.

## Endpoints

| Méthode | Chemin | Rôle |
|---|---|---|
| GET | `/router/api/v1/user/devices` | Appareils du compte + leurs capacités (`sku`, `device`, `deviceName`, `capabilities[]`) |
| POST | `/router/api/v1/device/state` | État courant (valeur de chaque capacité) |
| POST | `/router/api/v1/device/control` | Envoyer une commande (une capacité) |
| POST | `/router/api/v1/device/scenes` | Scènes dynamiques (`lightScene`) du SKU |
| POST | `/router/api/v1/device/diy-scenes` | Scènes DIY créées par l'utilisateur (`diyScene`) |
| — | Subscribe device event (MQTT) | Événements poussés (capteurs surtout) |

Corps des POST : `{"requestId": "<uuid>", "payload": {"sku": "H6022", "device": "AA:BB:..."}}`
(+ `"capability": {...}` pour `control`).

## Capacités (type `devices.capabilities.<x>`, instance)

| Type | Instances | Intérêt pour AVANTIUM |
|---|---|---|
| `on_off` | `powerSwitch` | base |
| `range` | `brightness` (1-100 %) | base |
| `color_setting` | `colorRgb` (entier 0xRRGGBB), `colorTemperatureK` (plage par SKU) | circadien |
| `segment_color_setting` | `segmentedColorRgb`, `segmentedBrightness` | effets par zone (STRUCT : `segment[]`, `rgb` / `brightness`) |
| `dynamic_scene` | `lightScene`, `diyScene`, `snapshot` | **les animations** |
| `music_setting` | `musicMode` | mode musique (STRUCT : mode, sensibilité, auto-color) |
| `toggle` | `gradientToggle`, `nightlightToggle`… | dégradé, veilleuse |
| `mode` | `presetScene`, `nightlightScene`… | scènes « statiques » de certains SKU |
| `work_mode` | `workMode` | appareils non-lumière surtout |

Les paramètres sont décrits par `dataType` : `ENUM` (`options[{name, value}]`), `INTEGER` (`range{min,max,precision}`,
`unit`) ou `STRUCT` (`fields[]`). **Le plugin doit lire ces descriptions plutôt que coder les SKU en dur.**

## Scènes

Réponse de `/device/scenes` (extrait du format) :
```json
{"requestId":"…","msg":"success","code":200,
 "payload":{"sku":"H6057","device":"…","capabilities":[{
   "type":"devices.capabilities.dynamic_scene","instance":"lightScene",
   "parameters":{"dataType":"ENUM","options":[
     {"name":"Sunrise","value":{"paramId":<int>,"id":<int>}}, …]}}]}}
```
Lancer une scène :
```json
{"requestId":"…","payload":{"sku":"H6057","device":"…","capability":{
  "type":"devices.capabilities.dynamic_scene","instance":"lightScene",
  "value":{"paramId":<int>,"id":<int>}}}}
```
- `id` = `sceneId` et `paramId` = `scenceParamId` de la bibliothèque de l'app (voir
  bibliotheque-scenes-non-officielle.md) → **jointure possible pour récupérer les icônes**. [DÉDUIT de govee2mqtt,
  qui reconstruit la liste officielle à partir de la bibliothèque avec exactement ces deux champs]
- DIY : `diy_color_setting` / `diyScene`, options `{name, value:<int>}`, lancées via `dynamic_scene`/`diyScene`.
- `snapshot` : instantanés enregistrés dans l'app.
- **Aucun champ icône, image, couleur d'aperçu ni catégorie** dans les réponses officielles.
- [NON OFFICIEL, constaté par govee2mqtt] Pour certains SKU la liste officielle est incomplète ou vide ;
  govee2mqtt la complète avec la bibliothèque de l'app.

## Limites de débit

| Endpoint | Limite |
|---|---|
| `/user/devices` | 30 / min / compte |
| `/device/control` | 12 / s / compte (rafale 80), 2 / s / appareil (rafale 6) |
| `/device/state` | 30 / min / appareil |
| `/device/scenes` | 30 / min / appareil |

HTTP 401 = clé invalide, 429 = quota dépassé.
