# Bibliothèque de scènes de l'app Govee (icônes) — [NON OFFICIEL]

C'est **la seule source connue des icônes** de scènes. Endpoint utilisé par l'app mobile Govee Home et, côté open
source, par govee2mqtt (`src/undoc_api.rs`) et govee-local-api (`scripts/fetch_scene_library.py`).

```
GET https://app2.govee.com/appsku/v1/light-effect-libraries?sku=H6022
En-tête requis : AppVersion: <version de l'app>   (sans lui la bibliothèque revient vide)
```
Pas de compte ni de clé. Non documenté : peut changer, être restreint ou disparaître.

> Je n'ai pas pu interroger cet endpoint depuis mon environnement (hôte bloqué, puis appel refusé par la sécurité
> de ma session). Les structures ci-dessous viennent du code et des données de test de govee2mqtt
> (`test-data/light-effect-library-h6072.json`), pas d'un appel sur les SKU de Seb.

## Structure de la réponse

```
{ "status":200, "message":"…",
  "data": { "supportSpeed":0|1,
    "categories":[ { "categoryId":12, "categoryName":"Natural",
      "scenes":[ {
        "sceneId":1606, "sceneName":"Sunrise", "analyticName":"Sunrise",
        "iconUrls":[ "<png normal>", "<png appuyé>", "<png sombre>" ],
        "sceneType":2, "sceneCode":0, "scenceCategoryId":0,
        "popUpPrompt":0, "scenesHint":"", "voiceUrl":"", "createTime":0,
        "rule":{ "minSoftVersion":"", "maxSoftVersion":"", "minHardVersion":"", … },
        "lightEffects":[ {
          "scenceParamId":1681, "scenceName":"", "sceneCode":2099, "sceneType":2,
          "scenceParam":"<base64>", "cmdVersion":0,
          "specialEffect":[], "diyEffectCode":[], "diyEffectStr":"", "rules":[],
          "speedInfo":{ "supSpeed":false, "speedIndex":0, "config":"" } } ] } ] } ] } }
```
(valeurs d'exemple : SKU H6072)

## Ce qui nous intéresse

| Champ | Usage AVANTIUM |
|---|---|
| `categoryName` | Onglets/regroupements de l'UI (Natural, Life, Festival, Emotion…) |
| `sceneName` | Libellé (anglais ; traduction FR à prévoir côté plugin) |
| `iconUrls[0..2]` | **Icône normale, état appuyé, variante thème sombre** (PNG @3x sur `d1f2504ijhdyjw.cloudfront.net`) |
| `sceneId` + `lightEffects[0].scenceParamId` | = `id` + `paramId` de l'API officielle → lancer la scène en cloud |
| `lightEffects[].sceneCode` + `scenceParam` | lancer la scène en LAN (`ptReal`) |
| plusieurs `lightEffects` | variantes d'une même scène (A, B, C…) |
| `rule` | versions firmware min/max compatibles |
| `speedInfo.supSpeed` | la scène accepte un réglage de vitesse |

Exemple d'URL d'icône (scène Sunrise) :
`https://d1f2504ijhdyjw.cloudfront.net/deals-img/08070a5ba20c0f3e11114563b931d961-new_light_btn_scenes_morning%403x.png`

## Recommandations [DÉDUIT]

- Récupérer le catalogue une fois (ou 1×/semaine), **télécharger les icônes** dans le stockage du plugin
  (`/config/.storage` ou `www/avantium/govee/`) et servir les copies locales au panneau.
- Ne garder que l'icône « sombre » et « normale » (le panneau AVANTIUM est en thème Graphite Dark).
- Droits : icônes propriété de Govee ; usage privé dans l'installation de Seb, ne pas les redistribuer dans le dépôt
  public d'un plugin.
