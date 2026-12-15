# API LAN locale

## Partie officielle — [OFFICIEL] https://app-h5.govee.com/user-manual/wlan-guide

Prérequis : appareil en Wi-Fi dans l'app Govee Home, **switch « LAN Control » activé** dans les réglages de l'appareil
(s'il n'apparaît pas : débrancher/rebrancher, attendre ~30 min).

- Découverte : le client rejoint le multicast `239.255.255.250`, envoie sur le port **4001**
  `{"msg":{"cmd":"scan","data":{"account_topic":"reserve"}}}` et écoute les réponses sur le port **4002** :
  `ip`, `device` (identifiant), `sku`, versions BLE/Wi-Fi matérielles et logicielles.
- Commandes en UDP vers `<ip>:4003` :
  - `turn` `{"value":0|1}`
  - `brightness` `{"value":1..100}`
  - `colorwc` `{"color":{"r","g","b"},"colorTemInKelvin":0|2000..9000}` (0 = RGB pur)
  - `devStatus` `{}` → réponse `onOff`, `brightness`, `color`, `colorTemInKelvin`
- **Pas de scènes, pas de segments, pas de liste d'effets** dans la partie officielle.

Appareils de Seb présents dans la liste officielle LAN (relevée le 15/12/2026) :
H6022 (Table Lamp 2), H60A6 (Ceiling Light Pro), H1270 (Ceiling Light Ultra), et pour le 46 cm H1232/H1252/R1250
(« ceiling Light Pro ») — H1250 n'y figure pas tel quel.

## Extension non officielle `ptReal` — [NON OFFICIEL]

Même canal UDP 4003, commande `{"msg":{"cmd":"ptReal","data":{"command":["<base64>", …]}}}` : chaque élément est
une trame BLE Govee de 20 octets (19 + checksum XOR) encodée en base64. Utilisée par govee-local-api (intégration
HA officielle « Govee lights local ») et govee2mqtt.

- **Scène firmware** : `33 05 04 <code> 00…` (code 1 octet, ou 2 octets little-endian).
- **Scène avec paramètres** (la majorité des animations) : d'abord le blob `scenceParam` (base64 décodé) découpé en
  trames `a3 <index>` (en-tête `a3 00 01 <nb trames> 02`, dernière trame indexée `ff`), puis la trame d'activation
  `33 05 04 <sceneCode lo> <sceneCode hi>`. `sceneCode` et `scenceParam` viennent de la bibliothèque de l'app.
- **Couleur d'un segment** : `33 05 15 01 <r> <g> <b> 00×5 <masque segments 2 octets> 00×5`.

Conséquence [DÉDUIT] : avec le catalogue de la bibliothèque de l'app mis en cache, AVANTIUM pourrait lancer toutes les
animations **en local, sans cloud ni quota**. Risque : non documenté, peut casser avec un firmware.

## Intégration HA existante

« Govee lights local » (cœur HA, lib govee-local-api) : on/off, luminosité, couleur, et effets = scènes firmware
seulement. Un modèle non listé n'a que on/off. Utile comme référence, mais pas d'icônes ni de catalogue complet.
