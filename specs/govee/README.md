# Govee — API, scènes et icônes pour AVANTIUM

Recherche du 15/12/2026. But : savoir ce que le plugin AVANTIUM peut lire et piloter sur les lampes Govee
de Seb, en particulier les **scènes / animations et leurs icônes**, pour les proposer dans une UI premium.

## Fichiers

| Fichier | Contenu |
|---|---|
| [appareils.md](appareils.md) | Les 4 appareils : SKU, capacités, scènes connues, LAN |
| [api-cloud-officielle.md](api-cloud-officielle.md) | Govee Developer API (OpenAPI v2, clé requise) : endpoints, capacités, limites |
| [api-lan.md](api-lan.md) | API LAN locale officielle (UDP) + extension non officielle `ptReal` pour les scènes |
| [bibliotheque-scenes-non-officielle.md](bibliotheque-scenes-non-officielle.md) | Endpoint de l'app Govee qui donne **les icônes** des scènes |
| [tools/collect-govee.ps1](tools/collect-govee.ps1) | Script à lancer par Seb pour récupérer les données réelles de ses appareils |

Légende utilisée partout : **[OFFICIEL]** = doc Govee publiée ; **[NON OFFICIEL]** = rétro-ingénierie
(bibliothèques open source) ; **[DÉDUIT]** = notre interprétation, à vérifier sur les vrais appareils.

## En bref

1. **L'API officielle ne fournit pas d'icônes.** [OFFICIEL] Elle donne la liste des scènes (nom + `paramId`/`id`),
   les scènes DIY, les segments, la musique, et permet de les déclencher. Clé API gratuite à demander dans l'app Govee.
2. **Les icônes existent** dans l'endpoint interne de l'app Govee
   `GET https://app2.govee.com/appsku/v1/light-effect-libraries?sku=<SKU>` [NON OFFICIEL] : pour chaque scène,
   3 PNG (normal, appuyé, mode sombre) hébergés sur CloudFront, plus la catégorie (Natural, Life, Festival…).
   Pas de clé nécessaire, mais non documenté, peut changer ou être coupé à tout moment.
3. **Le contrôle LAN local** [OFFICIEL] est disponible pour les 4 appareils (si le SKU réel est bien dans la liste),
   mais l'API LAN officielle ne fait que on/off, luminosité, couleur/température et état. Les scènes en local passent
   par la commande non officielle `ptReal` (trames BLE encapsulées), utilisée par l'intégration HA « Govee lights local ».
4. **Les vrais SKU de Seb restent à confirmer** : plusieurs variantes régionales existent (ex. 46 cm = H1250 en
   boutique EU, mais la liste LAN cite H1252 / R1250). Le script `collect-govee.ps1` les lira depuis son compte.

## Recommandation d'architecture (pour un futur module AVANTIUM « Ambiances Govee ») [DÉDUIT]

- **Catalogue** : construire le catalogue de scènes par SKU à partir de l'API officielle (`/device/scenes`,
  `/device/diy-scenes`), enrichi si possible des icônes et catégories de la bibliothèque de l'app, mis en cache
  localement (icônes téléchargées dans le dossier du plugin, pour ne pas dépendre du CDN au rendu).
- **Pilotage** : cloud officiel (`/device/control`, `dynamic_scene`) pour les scènes ; LAN pour le reste
  (on/off, luminosité, couleur, température : réactif, sans quota, utile au circadien).
- **Repli** : si la bibliothèque non officielle échoue, afficher la scène avec une icône générique par catégorie.
- **Quotas** [OFFICIEL] : 30 req/min/appareil
  pour `/device/scenes` → catalogue à mettre en cache (rafraîchi 1×/jour au plus).

## Ce qui manque / prochaines étapes

- La **clé API Govee** de Seb (app Govee Home › Profil › Réglages › Apply for API Key). À ne jamais committer.
- Lancer `tools/collect-govee.ps1` pour figer les SKU réels, les capacités et les listes de scènes dans `data/`.
- Activer le **switch LAN** de chaque lampe dans l'app Govee (Réglages de l'appareil).

## Sources

- Govee Developer Platform : https://developer.govee.com/reference/get-you-devices ,
  https://developer.govee.com/reference/control-you-devices , https://developer.govee.com/reference/get-light-scene ,
  https://developer.govee.com/docs/support-product-model
- Guide LAN officiel : https://app-h5.govee.com/user-manual/wlan-guide
- Fiches produit : https://us.govee.com/products/led-table-lamp-2 , https://eu.govee.com/products/govee-46cm-ceiling-light-pro ,
  https://eu.govee.com/products/govee-38cm-rgbicww-smart-ceiling-light-pro , https://eu.govee.com/products/govee-53cm-smart-ceiling-light-ultra
- Non officiel : https://github.com/Galorhallen/govee-local-api (lib de l'intégration HA « Govee lights local »),
  https://github.com/wez/govee2mqtt (`src/undoc_api.rs`, `src/ble.rs`)
- HA : https://www.home-assistant.io/integrations/govee_light_local/
