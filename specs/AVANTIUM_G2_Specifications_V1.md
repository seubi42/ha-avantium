# AVANTIUM G2

## Spécifications fonctionnelles et techniques — Room Engine

| Information | Valeur |
|---|---|
| Version du document | 1.0 — proposition de référence |
| Date | 15 décembre 2026 |
| Cible | Home Assistant, intégration personnalisée Python |
| Domaine HA proposé | `avantium` |
| Interface quotidienne | Bubble Card / Graphite Dark |
| Environnement initial | Home Assistant de développement, équipements virtuels |
| Statut | Conception consolidée ; implémentation et essais à réaliser |

> **Vision :** la maison fournit le contexte, la pièce décide du confort, chaque zone lumineuse contribue à l'ambiance et l'occupant garde toujours la main.

---

## Sommaire

1. [Vision et périmètre](#1-vision-et-périmètre)
2. [Architecture](#2-architecture)
3. [Découverte des équipements](#3-découverte-des-équipements)
4. [Configuration](#4-configuration)
5. [Modèle de fonctionnement](#5-modèle-de-fonctionnement)
6. [Moteur lumineux](#6-moteur-lumineux)
7. [Présence et luminosité](#7-présence-et-luminosité)
8. [Sommeil et coucher naturel](#8-sommeil-et-coucher-naturel)
9. [Réveil naturel](#9-réveil-naturel)
10. [Volets roulants](#10-volets-roulants)
11. [Commandes et arbitrage](#11-commandes-et-arbitrage)
12. [Contrat des entités HA](#12-contrat-des-entités-ha)
13. [Actions HA](#13-actions-ha)
14. [Configuration graphique et dashboards](#14-configuration-graphique-et-dashboards)
15. [Implémentation Python](#15-implémentation-python)
16. [Environnement de développement et tests](#16-environnement-de-développement-et-tests)
17. [Roadmap et critères de livraison](#17-roadmap-et-critères-de-livraison)
18. [Décisions ouvertes et références](#18-décisions-ouvertes-et-références)

## 1. Vision et périmètre

### 1.1 Objectifs

- Fournir un moteur générique, configurable graphiquement, commun à toutes les pièces.
- Exploiter les Areas, Labels, Devices et Entity Registry de HA plutôt que coder les identifiants physiques en dur.
- Exposer des entités HA ordinaires compatibles avec Bubble Card, les automatisations YAML, les commandes physiques et les interfaces natives.
- Dissocier la température de couleur globale, le comportement de la pièce et la répartition des puissances entre les zones.
- Assurer un fonctionnement local, sans cloud supplémentaire ni protocole matériel propriétaire dans le moteur.
- Permettre l'ajout d'une pièce sans écrire de nouvelle logique métier.

### 1.2 Périmètre V1

Éclairage automatique sur présence et lux ; cycle circadien ; ambiances Naturel, Blanc et effets ; variateur général ; ratios et seuils par zone ; profil Sommeil ; coucher naturel de 10 min ; réveil naturel ; volets automatiques ; commandes physiques ; configuration globale et par pièce ; persistance et diagnostics ; environnement de simulation.

Hors V1 : chauffage, ventilation, protection thermique avancée des volets, géolocalisation, programmation complexe du réveil, synchronisation parfaite des animations entre fabricants, génération automatique de dashboards, application mobile spécifique. La structure doit permettre ces extensions sans les imposer.

### 1.3 Terminologie

| Terme | Définition |
|---|---|
| Pièce | Area HA prise en charge par AVANTIUM |
| Zone | Luminaire physique ou groupe homogène explicitement validé |
| Puissance | Consigne de luminosité en %, non puissance électrique en watts |
| Ratio | Fraction de luminosité maximale attribuée à une zone |
| Seuil | Position du variateur au-delà de laquelle une zone entre en service |
| Naturel | Blanc adaptatif suivant le cycle circadien |
| Blanc | Température de couleur commune fixe et personnalisable |
| Sommeil | Profil volontaire de la pièce, jamais déduit du coucher du soleil |
| Transition | Coucher ou réveil naturel, interruptible |

## 2. Architecture

**Choix : intégration native personnalisée Python**, et non add-on ou collection de scripts YAML dupliqués. HA demeure responsable des équipements et de leur protocole. Les automatisations YAML restent utiles pour raccourcis et scénarios extérieurs au moteur.

```mermaid
flowchart TD
  UI[Bubble Card / UI native] --> API[Entités et actions HA]
  ROT[Rotary ESPHome / sans fil] --> API
  YAML[Automatisations YAML] --> API
  REG[Areas / Labels / Entity Registry] --> DISC[Découverte et validation]
  DISC --> CONF[Configuration globale et par pièce]
  CONF --> ROOM[Contrôleurs indépendants de pièce]
  API --> ROOM
  SUN[Soleil / contexte global] --> CIR[Cycle circadien]
  CIR --> ROOM
  ROOM --> ARB[Arbitrage et calcul des consignes]
  ARB --> ADAPT[Adaptateurs HA]
  ADAPT --> LIGHT[Éclairages physiques]
  ADAPT --> COVER[Volets physiques]
  PRES[Présence / lux] --> ROOM
```

Une instance globale du moteur fournit les services communs. Chaque pièce dispose d'un contrôleur indépendant, d'une file de commandes ou d'un verrou court et d'une tâche de transition annulable. Une transition dans PRIME ne doit pas bloquer LAB.

### 2.1 Architecture de configuration proposée

Une config entry globale avec une configuration par pièce persistante, accessible depuis les options de l'intégration. Utiliser des sous-entrées HA si leur API est adaptée à la version cible ; sinon un options flow à étapes avec un stockage versionné. Ce choix technique ne doit pas changer le contrat des entités.

Pas de dépendance obligatoire à Bubble Card pour le backend. Les formulaires natifs HA constituent la première interface de configuration ; une interface riche avec onglets et tableau éditable pourra être ajoutée si nécessaire. Ne pas promettre que les formulaires natifs reproduisent pixel pour pixel les maquettes.

## 3. Découverte des équipements

### 3.1 Convention des métadonnées

L'Area définit **où** se trouve un équipement, son domaine HA définit **ce qu'il sait faire**, les Labels indiquent **son rôle**.

| Label proposé | Portée | Rôle |
|---|---|---|
| `avantium_managed` | Area | Pièce candidate à la prise en charge |
| `avantium_bedroom` | Area | Profil chambre, Sommeil et Réveil disponibles |
| `avantium_light` | Entité | Zone lumineuse candidate |
| `avantium_light_ceiling` | Entité | Plafonnier |
| `avantium_light_bedside` | Entité | Chevet |
| `avantium_light_ambient` | Entité | Bandeau / indirect |
| `avantium_light_desk` | Entité | Bureau |
| `avantium_light_decorative` | Entité | Décoration |
| `avantium_cover` | Entité | Volet candidat |
| `avantium_presence` | Entité | Présence / occupation |
| `avantium_illuminance` | Entité | Mesure en lux |
| `avantium_rotary` | Entité | Encodeur ou événement de variation |
| `avantium_rotary_button` | Entité | Bouton / gestes |
| `avantium_excluded` | Entité | Exclusion explicite, prioritaire |

Les labels sont une convention proposée, pas des labels natifs préexistants. Prévoir un assistant de création et de vérification ; ne pas créer ou modifier silencieusement les labels de l'utilisateur.

### 3.2 Algorithme de découverte

1. Lire les Areas, Device Registry, Entity Registry et labels disponibles.
2. Résoudre l'Area effective : Area de l'entité si renseignée, sinon celle de son appareil.
3. Identifier les Areas candidates par label ou sélection explicite dans le formulaire.
4. Inventorier les entités des domaines `light`, `cover`, `binary_sensor`, `sensor`, `event` et les sources de commandes configurables.
5. Proposer les entités marquées, puis présenter les autres candidates pour validation manuelle. Un domaine compatible seul ne vaut pas autorisation de pilotage.
6. Examiner les capacités réellement annoncées, unités, disponibilité, modes de couleur, liste d'effets, position des volets.
7. Exclure les entités AVANTIUM, groupes contenant des entités AVANTIUM, doublons et équipements explicitement exclus. Interdire qu'une même zone physique soit gérée par deux pièces.
8. Présenter un récapitulatif et demander validation avant toute prise en charge.
9. Mémoriser les identifiants stables de registre et résoudre les entity IDs au moment d'agir. Les renommages ne doivent pas recréer les réglages.
10. Écouter les changements de registre ou permettre un rescan ; les nouveaux équipements restent candidats jusqu'à validation. Les suppressions deviennent des références manquantes diagnostiquées.

Ne pas hériter implicitement des labels de toutes les entités d'un appareil : un appareil peut exposer plusieurs fonctions différentes. Les labels de rôle ne remplacent pas la validation des capacités. Un capteur sans registre stable nécessite une référence explicite et un avertissement.

### 3.3 Valeurs initiales par rôle

| Rôle | Ratio standard | Seuil standard | Ratio sommeil | Seuil sommeil |
|---|---:|---:|---:|---:|
| Plafonnier | 100 % | 0 % | 10 % | 70 % |
| Chevet | 50 % | 0 % | 100 % | 0 % |
| Indirect | 25 % | 0 % | 60 % | 30 % |
| Bureau | 80 % | 0 % | 0 % | 0 % |
| Décoration | 30 % | 0 % | 20 % | 50 % |

Valeurs initiales proposées, modifiables ; un rescan ne doit jamais écraser une personnalisation.

## 4. Configuration

### 4.1 Configuration globale

| Paramètre | Type | Défaut proposé |
|---|---|---|
| Cycle circadien actif | bool | Oui |
| Température de couleur éclairage minimale | K | 2200 |
| Température de couleur éclairage maximale | K | 5500 |
| Intervalle de recalcul | s | 300 |
| Variation minimale de couleur avant envoi | K | 50 |
| Durée de transition circadienne | s | 30, si supportée |
| Mode simulation / dry-run | bool | Oui en développement |
| Journalisation diagnostique | bool | Non en production |

Le soleil provient de `sun.sun` ou d'une source solaire simulée explicitement configurée. Utiliser le fuseau horaire HA et la localisation configurée dans HA, sans localisation codée en dur.

### 4.2 Configuration de chaque pièce

| Rubrique | Paramètres | Défauts proposés |
|---|---|---|
| Identification | Area, nom affiché, fonctionnalités actives | Area native |
| Éclairage | Auto, ambiance, puissance standard mémorisée | ON / Naturel / 65 % |
| Présence | Sources, règle de consolidation, délai d'entrée et d'absence | OR valide / 0 s / 120 s |
| Luminosité | Source principale, seuil, délai de stabilité | 50 lx / 5 s |
| Naturel | Écart chaud, écart froid, point de référence | 1200 K / 800 K / 60 % |
| Blanc | Température de couleur manuelle commune | 3500 K |
| Sommeil | Activable, puissance mémorisée, plafond, température de couleur | Chambre / 25 % / 15 % / 2200 K |
| Coucher | Durée, action sur volets | 10 min / fermeture si auto |
| Réveil | Activable, heure locale, durée, puissance cible | OFF initial / 07:00 / 20 min / 60 % |
| Réveil | Absence confirmée, seuil lumière utile | 10 min / à calibrer |
| Volets | Auto, offsets ouverture/fermeture, dérogation | ON / 0 min / 120 min |
| Zones | Liste validée, ratios, seuils, limites, mappings d'effets | Selon rôle |
| Commandes | Sources physiques et mapping des gestes | Configurable |

Le réveil est désactivé lors de la première installation afin de ne pas réveiller quelqu'un sans consentement. Les options sans équipement compatible ne sont pas proposées au quotidien.

### 4.3 Configuration par zone et par ambiance

Chaque zone stocke une référence d'entité stable, son rôle, son activation administrative, ses limites de luminosité, ses limites de couleur, ses ratios/seuils Standard et Sommeil, et les correspondances d'effets. Un ratio nul exclut la zone du profil actif. Les réglages restent indépendants des capacités matérielles détectées ; une limite configurée ne peut pas dépasser les capacités réelles.

Les ratios spécifiques à chaque effet sont une extension possible, pas une obligation V1. V1 conserve les deux profils Standard / Sommeil. Une ambiance concerne la pièce entière ; chaque zone compatible reçoit sa traduction locale de l'effet. Ne pas exiger une animation identique sur des lampes différentes.

## 5. Modèle de fonctionnement

Séparer les dimensions d'état au lieu de créer un énorme enum combinatoire.

| Dimension | Valeurs |
|---|---|
| Profil | `standard`, `sleep` |
| Transition | `none`, `bedtime`, `wakeup` |
| Contrôle éclairage | `auto`, `manual_on`, `manual_off` |
| Éclairage demandé | ON / OFF |
| Ambiance mémorisée | Naturel, Blanc, Spatial, Boréal, etc. |
| Autorisations | Auto éclairage, Auto volets, Réveil actif |
| Volets | Auto autorisé + dérogation temporaire indépendante |

États présentés à l'écran : Standard, Endormissement, Sommeil, Réveil. Pas de modes Jour/Soirée/Nuit imposés. L'obscurité est une condition ; la présence est une mesure ; le sommeil est une intention.

```mermaid
stateDiagram-v2
  [*] --> Standard
  Standard --> Endormissement: badge Sommeil / appui long
  Endormissement --> Sommeil: fin 10 min / reprise manuelle
  Standard --> Sommeil: sommeil immédiat
  Endormissement --> Standard: annuler / quitter sommeil
  Sommeil --> Reveil: programme autorisé
  Reveil --> Standard: fin / reprise manuelle
  Sommeil --> Standard: sortie manuelle
```

La transition d'endormissement suspend immédiatement l'allumage sur présence. La sortie de Sommeil rétablit l'éligibilité des automatismes sans rallumage forcé : réévaluer présence, lux et éventuelle dérogation manuelle.

## 6. Moteur lumineux

### 6.1 Cycle circadien global

Proposition de calcul V1, à calibrer : température de référence interpolée entre nuit chaude (2200 K), aube progressive et maximum diurne (5500 K), en utilisant les événements solaires locaux. Une courbe lissée doit monter vers le midi solaire puis redescendre jusqu'au crépuscule. La nuit reste chaude. Éviter les sauts au changement de jour ou de saison. Prévoir une courbe de secours horaire locale si les données solaires sont indisponibles, avec diagnostic explicite.

Le recalcul n'allume jamais une lampe. Il ne modifie que la température des zones déjà allumées en ambiance Naturel, hors transition et hors Sommeil. Il ne change ni puissance ni répartition. Le switch circadien global peut figer la dernière référence valide (proposition), sans convertir automatiquement les pièces en Blanc.

### 6.2 Température de couleur locale

Soient `G` la référence globale en K, `v` le variateur de pièce (0–100), `p` le point neutre (60 %), `A` l'écart chaud (1200 K) et `B` l'écart froid (800 K).

```text
si v <= p : T = G - A × (1 - v/p)
sinon      : T = G + B × (v-p)/(100-p)
```

Borner aux limites de couleur communes des zones blanches actives. Si l'intersection est vide, utiliser un repli par zone avec avertissement : l'unification exacte est physiquement impossible. Ne pas envoyer de température à une lampe non compatible. Une zone incapable de suivre la température peut conserver son blanc fixe configuré.

| Ambiance | Température / couleur | Effet du variateur |
|---|---|---|
| Naturel | Température commune calculée autour de G | Luminosité + couleur |
| Blanc | Température commune manuelle mémorisée | Luminosité uniquement |
| Spatial | Mapping d'effet par zone | Intensité uniquement |
| Boréal | Mapping d'effet par zone | Intensité uniquement |
| Cheminée / Océan / autres | Mapping d'effet par zone | Intensité uniquement |

À titre de proposition, limiter la sous-plage froide le soir si nécessaire après essais. Ce plafond supplémentaire n'a pas encore été validé. La température manuelle Blanc peut être modifiée sans effet sur Naturel.

### 6.3 Calcul des puissances

Pour chaque zone `i`, avec `v` position du variateur, `s_i` seuil (0–95 %), `r_i` ratio (0–100 %), `M` plafond du profil (100 % Standard ; 15 % Sommeil par défaut) :

```text
si éclairage OFF ou v <= s_i ou r_i = 0 : P_i = 0
sinon : P_i = M × (r_i/100) × (v-s_i)/(100-s_i)
```

Borner à la puissance maximale technique de la zone. Si la consigne est positive mais inférieure au minimum matériel, V1 conserve la zone éteinte jusqu'au seuil physique (avec petite hystérésis si nécessaire), plutôt que forcer une luminosité trop forte en Sommeil. Convertir en brightness HA 0–255 uniquement dans l'adaptateur ; 0 signifie `light.turn_off`. Les pourcentages calculés sont des consignes, pas une mesure de flux ou de consommation.

Exemple PRIME, plafond Sommeil 15 % :

| Variateur | Plafonnier | Chevet G | Chevet D | Bandeau |
|---:|---:|---:|---:|---:|
| 0 % | 0 | 0 | 0 | 0 |
| 20 % | 0 | 3 | 3 | 0 |
| 30 % | 0 | 4,5 | 4,5 | 0 |
| 50 % | 0 | 7,5 | 7,5 | 2,57 |
| 70 % | 0 | 10,5 | 10,5 | 5,14 |
| 90 % | 1 | 13,5 | 13,5 | 7,71 |
| 100 % | 1,5 | 15 | 15 | 9 |

Les chevets sont donc seuls sur les 30 premiers pour cent. Les deux profils mémorisent leurs ratios, seuils et dernière puissance indépendamment. Les valeurs techniques sont à valider sur matériel réel.

### 6.4 Effets et adaptateurs matériels

Une ambiance sélectionne un effet de pièce, pas des effets indépendants dans le dashboard. Le mapping par zone peut utiliser un effet natif HA, une couleur fixe de repli, une température de couleur cohérente ou une extinction configurée. Les zones à ratio nul restent éteintes. Si une zone est indisponible, les autres continuent.

Exemple conceptuel :

| Ambiance | Govee plafonnier | Chevet RGB | GU10 blanc uniquement |
|---|---|---|---|
| Spatial | Effet natif sélectionné | Violet fixe | Blanc chaud faible ou OFF |
| Boréal | Effet natif sélectionné | Vert/bleu fixe | Blanc chaud faible ou OFF |

Les noms exacts des effets sont récupérés du matériel puis validés, jamais supposés universels. Modifier l'intensité d'un effet sans renvoyer son nom si le matériel le permet. Si le changement de brightness réinitialise l'effet, diagnostiquer et proposer un repli explicite ; ne pas promettre la continuité d'animation.

## 7. Présence et luminosité

### 7.1 Routines

- Standard + Auto éclairage + présence confirmée + luminosité insuffisante : allumer avec l'ambiance et les réglages mémorisés.
- Absence confirmée pendant le délai configuré : éteindre en mode Auto, y compris si un réglage manuel ON était intervenu dans la session d'occupation (règle proposée).
- Sommeil ou Endormissement : aucun allumage ni extinction automatique sur présence ; les commandes volontaires restent possibles.
- Auto désactivé : pas d'action d'occupation ; le circadien continue en Naturel lorsque la lampe est allumée.
- Lux au-dessus du seuil après allumage : ne pas éteindre à cause de sa propre lumière. V1 ne réalise pas d'asservissement permanent des lux.

### 7.2 Consolidation et défaillance

Plusieurs capteurs peuvent être utilisés ; présence si au moins un capteur de présence fiable est ON, absence seulement si tous les capteurs requis sont valides et OFF pendant le délai. Un PIR seul ne prouve pas l'absence d'une personne immobile. Pour la chambre, privilégier mmWave et valider sur une personne endormie. `unknown` / `unavailable` ne valent jamais absence. Une perte de lux bloque les nouveaux allumages automatiques par défaut ; elle ne coupe pas un éclairage existant. Les commandes manuelles demeurent disponibles.

## 8. Sommeil et coucher naturel

### 8.1 Activation volontaire

Badge Sommeil, appui long du rotary, action HA ou commande globale Bonne nuit. Le coucher du soleil ne déclenche jamais Sommeil. Le profil Sommeil empêche tout allumage sur présence, y compris lorsqu'une personne endormie bouge.

### 8.2 Coucher naturel (10 min par défaut)

1. Annuler une transition en cours et mémoriser les états lumineux de départ réellement disponibles.
2. Suspendre immédiatement les automatismes de présence ; fermer les volets si Auto volets autorisé et sans blocage de sécurité.
3. Réchauffer vers la température de couleur sommeil et réduire progressivement les puissances. Faire disparaître en priorité les zones de plafond, conserver davantage les chevets.
4. Si ambiance animée, basculer vers un blanc chaud de façon compatible avec le matériel ; un effet ne se transforme pas nécessairement sans rupture.
5. Ne pas allumer une zone déjà éteinte simplement pour la transition (proposition prudente V1). Si tout est éteint, activer Sommeil immédiatement.
6. À la fin : extinction complète, profil Sommeil, transition terminée. Conserver les réglages Standard.

Implémentation : interpolation monotone des consignes depuis l'instant de départ, avec courbes distinctes par rôle. Par exemple plafond `P0 × (1-t)^2`, chevets `P0 × (1-t)`, `t` entre 0 et 1. Les courbes exactes sont ajustables après essais.

### 8.3 Reprise manuelle

Tourner le rotary ou déplacer le slider pendant le coucher annule la tâche en cours et active le profil Sommeil manuel. Utiliser une reprise cohérente de la position courante, bornée à l'amplitude nocturne ; ne pas revenir brutalement à la puissance Standard. Appui simple éteint/allume dans le profil Sommeil. Double appui : Sommeil immédiat et extinction. La transition annulée ne reprend jamais seule. Un nouveau clic volontaire peut la relancer ; la sortie explicite de Sommeil restaure le profil Standard.

## 9. Réveil naturel

### 9.1 Planification

Heure locale cible `H`, durée `D` : démarrage à `H-D`, fin à `H`. Exemple 07:00 / 20 min = 06:40. V1 quotidien lorsque activé, une seule exécution par date locale cible. Proposition : exécution seulement si Sommeil est actif au début, afin de ne pas déranger une pièce en fonctionnement normal. Une sortie volontaire de Sommeil avant l'heure annule le réveil de ce jour. Si la transition traverse minuit, rattacher l'exécution à la date du réveil.

### 9.2 Matrice de décision

| Présence | Soleil/lumière utile | Éclairage progressif | Volets si Auto |
|---|---|---|---|
| Confirmée | Non | Oui | Restent fermés |
| Confirmée | Oui | Complément si nécessaire | Ouverture progressive |
| Absence fiable | Non | Non | Restent fermés |
| Absence fiable | Oui | Non | Ouverture progressive ou remise en position normale |
| Inconnue | Quelconque | Réveil lumineux conservé par prudence | Selon soleil et sécurité |

Une absence doit être confirmée depuis 10 min (proposition). Ne jamais supprimer tout le réveil uniquement parce que la pièce est vide : à l'heure cible sortir de Sommeil, puis revenir à la logique normale de volets. Une chambre vide avant le lever du soleil garde ses volets fermés ; ils s'ouvrent ensuite lors de l'événement solaire autorisé.

Le critère initial de disponibilité de lumière naturelle est `sun.sun` au-dessus de l'horizon ; un seuil de luminosité extérieure valide peut affiner ce critère. Ne pas ouvrir avant le lever du soleil dans V1. L'éclairage intérieur seul ne suffit pas pour déduire la lumière extérieure derrière des volets fermés.

### 9.3 Exécution

- Début en lumière très chaude, à faible luminosité, avec priorité aux chevets et aux zones indirectes.
- Augmenter progressivement la luminosité et la température de couleur vers la cible de réveil ; le plafonnier peut rejoindre la transition selon la configuration. Le réveil possède sa propre amplitude, indépendante du plafond Sommeil.
- Si le soleil se lève durant le réveil, commencer l'ouverture à partir de cet instant et adapter la part artificielle sans oscillation.
- Si absence confirmée pendant le réveil, arrêter la montée lumineuse et éteindre les éclairages activés par cette routine ; garder le traitement des volets et la sortie de Sommeil à l'heure cible.
- À H : quitter Sommeil et la transition. Proposition V1 : conserver une ambiance Naturel et la lumière atteinte si l'occupant est présent, sans saut vers l'ancien réglage Standard ; si absent, laisser OFF. Respecter les seuils matériels.
- Le réveil explicite fonctionne même si Auto éclairage est désactivé. Auto volets désactivé interdit toute ouverture par la routine.
- Commande lumineuse manuelle pendant le réveil : annuler la transition, quitter Sommeil et prendre la main ; une commande de volet ne doit annuler que la partie volets (proposition).

Les moteurs doivent gérer les changements d'heure été/hiver : heure inexistante reportée au premier instant valide, heure répétée exécutée une seule fois. Politique de rattrapage après redémarrage : voir §15.

## 10. Volets roulants

Interface volontairement simple : état/position, monter, arrêter, descendre et slider si position supportée. Un volet virtuel de pièce est possible lorsque plusieurs volets sont gérés ; afficher une position moyenne seulement si toutes les positions sont connues, sinon état mixte/inconnu.

| Événement | Action automatique autorisée |
|---|---|
| Coucher du soleil + offset | Fermer, indépendamment de la présence et du sommeil |
| Lever du soleil + offset | Ouvrir si profil Standard |
| Lever du soleil en Sommeil | Maintenir fermé hors réveil programmé |
| Activation Sommeil | Fermer |
| Réveil après lever du soleil | Ouvrir progressivement |
| Réveil avant lever du soleil | Maintenir fermé |
| Auto volets OFF | Aucune action automatique |
| Commande manuelle | Exécuter si sûr, suspendre l'automatisme temporairement |

Convention HA : 0 = fermé, 100 = ouvert. Dérogation manuelle proposée de 120 min, sans désactiver définitivement Auto volets ; afficher l'état et permettre « Reprendre Auto ». Au terme, réévaluer les règles actuelles, ne pas rejouer toutes les commandes anciennes. Une fenêtre ouverte ou un obstacle signalé doit bloquer les mouvements concernés si des capteurs/protections existent. Ne pas contourner les sécurités matérielles. Ne pas commander de nombreuses positions rapprochées pendant un réveil : limiter les mouvements à quelques paliers selon le moteur, éviter les inversions fréquentes. Pour un volet sans position, ne proposer qu'une ouverture simple au moment approprié.

## 11. Commandes et arbitrage

| Priorité | Règle |
|---:|---|
| 1 | Sécurité, limites physiques et autorisations matérielles |
| 2 | Commande explicite de l'occupant (annule la transition concernée) |
| 3 | Transition volontaire Coucher/Réveil |
| 4 | Contraintes du profil Sommeil |
| 5 | Automatisme présence/lux et volets |
| 6 | Adaptation circadienne de la couleur uniquement |

La priorité manuelle n'autorise pas implicitement de dépasser les limites Sommeil ; quitter le profil explicitement si besoin. La reprise automatique de l'éclairage après dérogation manuelle doit être prévisible : OFF manuel bloque le rallumage pendant la session d'occupation ; après absence confirmée, réarmer Auto pour la prochaine entrée. ON manuel reste jusqu'à extinction volontaire ou absence confirmée si Auto est actif. Avec Auto OFF, maintenir l'état manuel.

| Geste physique | Comportement |
|---|---|
| Rotation | Ajuster la puissance générale, pas de 5 % proposé |
| Appui simple | ON/OFF sans perdre la dernière puissance non nulle |
| Appui long | Lancer le coucher naturel |
| Double appui | Sommeil immédiat |
| Boutons volet | Monter / descendre / arrêter selon mapping |

Tous les périphériques utilisent les mêmes actions. Configurer les gestes réellement supportés ; ne pas imposer un double appui à un appareil qui ne le remonte pas. Regrouper les crans rapides (150–300 ms proposé) et appliquer le dernier objectif, sans perdre les deltas cumulés. Aucun événement de capteur de présence ne doit reprendre une transition annulée.

Les changements directs sur une lampe physique depuis une autre application ne peuvent pas toujours être attribués avec certitude à un humain. V1 recommande le pilotage par les entités virtuelles AVANTIUM ; détecter les écarts externes, éviter les boucles et signaler un état divergent. Ne pas automatiquement interpréter tout `state_changed` comme commande manuelle. Prévoir une politique de resynchronisation explicite.

## 12. Contrat des entités HA

### 12.1 Convention de nommage

`<périmètre>_<domaine fonctionnel>_<fonction>_<paramètre>` ; utiliser des identifiants ASCII, stables, en minuscules. Tous les identifiants relatifs à la température lumineuse comportent `eclairage` et, de préférence, `temperature_couleur`. Ne jamais utiliser `avantium_temperature` seul, réservé conceptuellement aux ambiguïtés thermiques à éviter.

Les identifiants ci-dessous sont les IDs initiaux proposés ; HA peut les suffixer en cas de collision et l'utilisateur peut les renommer. Le moteur utilise les unique IDs stables et les références du registre, pas la reconstruction des IDs à partir des noms de pièces. Une Area renommée conserve ses réglages. Les noms affichés sont traduits en français et utilisent des unités explicites.

L'intégration crée les entités automatiquement ; aucun helper `input_*` manuel n'est requis. Une entité virtuelle de type `light` représente la pièce entière. Elle constitue avec les entités `number`, `select`, `switch`, `time`, `sensor` et `cover` le contrat public pour Bubble Card. Les réglages avancés sont classés configuration lorsque pertinent, les mesures internes diagnostic.

### 12.2 Entités globales

| Entité proposée | Accès | Unité / valeurs | Description |
|---|---|---|---|
| `switch.avantium_eclairage_circadien` | R/W | ON/OFF | Suivi global |
| `sensor.avantium_eclairage_temperature_couleur` | R | K | Référence calculée |
| `number.avantium_eclairage_temperature_couleur_min` | R/W | K | Minimum circadien |
| `number.avantium_eclairage_temperature_couleur_max` | R/W | K | Maximum circadien |
| `number.avantium_eclairage_circadien_intervalle` | R/W | s | Intervalle de recalcul |
| `sensor.avantium_eclairage_circadien_etat` | R | actif / figé / dégradé | Diagnostic |
| `sensor.avantium_pieces_gerees` | R | nombre | Inventaire |
| `binary_sensor.avantium_anomalie` | R | problème oui/non | Diagnostic global |

Entrées externes : `sun.sun` (nécessaire en fonctionnement solaire normal), capteur extérieur de lux facultatif, source solaire simulée en dev. La météo et la température extérieure sont réservées aux extensions futures ; ne pas créer de dépendance inutile.

### 12.3 Entités principales d'une pièce — exemple PRIME

| Entité proposée | Accès | Fonction |
|---|---|---|
| `light.prime_eclairage` | R/W | Luminaire virtuel, marche/arrêt et luminosité générale |
| `switch.prime_eclairage_auto` | R/W | Automatismes d'occupation |
| `switch.prime_volets_auto` | R/W | Autorisation des volets automatiques |
| `switch.prime_sommeil` | R/W | Activation du coucher naturel / sortie de Sommeil |
| `select.prime_eclairage_ambiance` | R/W | Naturel, Blanc, effets disponibles |
| `number.prime_eclairage_puissance` | R/W | Variateur du profil actif, 0–100 % |
| `number.prime_eclairage_temperature_couleur_manuelle` | R/W | Blanc fixe, K |
| `sensor.prime_eclairage_temperature_couleur_cible` | R | Température commune cible, K ; non applicable en effet |
| `sensor.prime_eclairage_etat` | R | Standard / Endormissement / Sommeil / Réveil |
| `sensor.prime_eclairage_controle` | R | Auto / Manuel ON / Manuel OFF / Transition |
| `binary_sensor.prime_presence_confirmee` | R | Présence consolidée ; indisponible si indéterminée |
| `sensor.prime_luminosite` | R | Lux consolidés |
| `binary_sensor.prime_eclairage_luminosite_insuffisante` | R | Condition d'allumage |
| `cover.prime_volets` | R/W | Volet virtuel, si équipement déclaré |
| `sensor.prime_volets_controle` | R | Auto / Manuel temporaire / Désactivé |
| `switch.prime_reveil_actif` | R/W | Réveil programmé |
| `time.prime_reveil_heure` | R/W | Heure locale cible |
| `number.prime_reveil_duree` | R/W | Minutes de transition |
| `sensor.prime_reveil_prochain` | R | Date-heure du prochain réveil |
| `sensor.prime_transition_progression` | R | % |
| `sensor.prime_transition_fin` | R | Date-heure prévue |
| `binary_sensor.prime_avantium_anomalie` | R | Diagnostic pièce |

Le switch Sommeil est ON dès l'Endormissement, afin de refléter l'intention et la suspension de l'auto. OFF annule la transition et quitte le profil. Le réveil utilise un état séparé ; l'UI affiche le profil et l'état de transition. Les fonctions absentes (volets, sommeil, réveil) ne créent pas d'entités inutiles.

### 12.4 Entités avancées de configuration par pièce

| Entité proposée | Type / plage indicative | Défaut |
|---|---|---|
| `number.prime_eclairage_puissance_standard` | 0–100 % | 65 |
| `number.prime_eclairage_puissance_sommeil` | 0–100 % | 25 |
| `number.prime_eclairage_seuil_luminosite` | 0–10000 lx | 50 |
| `number.prime_eclairage_delai_presence` | 0–60 s | 0 |
| `number.prime_eclairage_delai_absence` | 0–3600 s | 120 |
| `number.prime_eclairage_temperature_couleur_offset_chaud` | 0–3000 K | 1200 |
| `number.prime_eclairage_temperature_couleur_offset_froid` | 0–3000 K | 800 |
| `number.prime_eclairage_sommeil_temperature_couleur` | K, limites compatibles | 2200 |
| `number.prime_eclairage_sommeil_puissance_max` | 1–100 % | 15 |
| `number.prime_coucher_duree` | 1–60 min | 10 |
| `number.prime_reveil_puissance_max` | 1–100 % | 60 |
| `number.prime_reveil_delai_absence_confirmee` | 1–60 min | 10 |
| `number.prime_volets_offset_fermeture` | -120 à 120 min | 0 |
| `number.prime_volets_offset_ouverture` | -120 à 120 min | 0 |
| `number.prime_volets_delai_manuel` | 1–1440 min | 120 |

Une écriture sur la puissance du profil inactif ne commande pas les lampes. Les écritures sur les paramètres de configuration ne sont pas assimilées automatiquement à une demande d'allumage. Les paramètres peu utilisés peuvent rester dans les options plutôt que devenir des entités ; ceux requis par Bubble sont exposés.

### 12.5 Entités par zone

Exemple `prime_chevet_gauche` ; répéter automatiquement pour chaque zone validée.

| Entité proposée | Accès | Fonction |
|---|---|---|
| `number.prime_chevet_gauche_eclairage_ratio_standard` | R/W | 0–100 % |
| `number.prime_chevet_gauche_eclairage_seuil_standard` | R/W | 0–95 % |
| `number.prime_chevet_gauche_eclairage_ratio_sommeil` | R/W | 0–100 % |
| `number.prime_chevet_gauche_eclairage_seuil_sommeil` | R/W | 0–95 % |
| `sensor.prime_chevet_gauche_eclairage_puissance_cible` | R | Consigne calculée |
| `sensor.prime_chevet_gauche_eclairage_puissance_reelle` | R | Valeur remontée par le matériel, si disponible |

Les limites physiques, rôles, correspondances d'effets et références matérielles sont configurés dans les options de l'intégration. Pas de multiplication de helpers pour des constantes non exposées au dashboard. Prévoir des attributs de diagnostic limités ; éviter les gros dictionnaires changeant à chaque tick dans le recorder.

### 12.6 Contrat du luminaire virtuel

- `light.turn_on` sans brightness : restaure la dernière puissance non nulle du profil actif ; respecte les ratios, seuils et limites.
- `light.turn_on` avec brightness : commande le variateur général et reprend la main si transition active.
- `light.turn_off` : extinction sans effacer la dernière position non nulle.
- Le number de puissance à zéro éteint ; lorsqu'il remonte au-dessus de zéro, allume volontairement.
- La position du number représente la consigne du profil ; le `light` expose la luminosité générale logique, et les capteurs de zone exposent les consignes physiques. Ne pas présenter ces notions comme identiques.
- V1 : le luminaire virtuel peut annoncer seulement le mode brightness et les effets qu'il sait réellement traiter. Si la température manuelle est annoncée comme capacité, une commande `color_temp_kelvin` sélectionne Blanc, règle la température commune et respecte les restrictions Sommeil ; sinon exposer la température uniquement via le number. Ne jamais annoncer une capacité non implémentée.
- `effect_list` peut exposer les ambiances si correctement implémenté ; le `select` reste la référence explicite pour Naturel/Blanc/effets.
- L'état virtuel suit la demande de la pièce et les confirmations disponibles ; indiquer les divergences et l'indisponibilité plutôt que simuler une confirmation matérielle.

### 12.7 Exemple d'entités physiques de dev

Les IDs suivants sont fictifs, le vrai inventaire sera découvert sur le HA de dev.

| Area | Entités candidates |
|---|---|
| LAB | `light.dev_lab_ceiling`, `light.dev_lab_table`, `binary_sensor.dev_lab_presence`, `sensor.dev_lab_lux`, `sensor.dev_lab_rotary` |
| PRIME | `light.dev_prime_ceiling`, `light.dev_prime_bedside_left`, `light.dev_prime_bedside_right`, `light.dev_prime_strip`, `cover.dev_prime_shutter`, `binary_sensor.dev_prime_presence`, `sensor.dev_prime_lux` |
| HUB | `light.dev_hub`, `binary_sensor.dev_hub_presence`, `sensor.dev_hub_lux` |

## 13. Actions HA

Les actions personnalisées sont des contrats proposés à implémenter, avec schémas validés, descriptions et sélecteurs dans `services.yaml`. Cible : Area gérée ou identifiant stable de pièce résolu par le moteur. Les exemples ci-dessous utilisent l'Area ID, non son nom d'affichage.

| Action | Paramètres | Effet |
|---|---|---|
| `avantium.adjust_brightness` | `area_id`, `delta` signé | Variation cumulée et reprise manuelle |
| `avantium.set_brightness` | `area_id`, `brightness_pct` | Consigne absolue |
| `avantium.toggle_lighting` | `area_id` | Marche/arrêt |
| `avantium.set_ambiance` | `area_id`, `ambiance` | Sélection globale de pièce |
| `avantium.start_sleep` | `area_id`, `duration` min optionnelle | Coucher naturel |
| `avantium.sleep_now` | `area_id` | Sommeil immédiat |
| `avantium.stop_sleep` | `area_id` | Retour Standard |
| `avantium.start_wakeup` | `area_id`, `duration` optionnelle | Réveil volontaire immédiat, distinct du programme |
| `avantium.cancel_transition` | `area_id` | Annuler selon le type de transition |
| `avantium.resume_auto` | `area_id`, `domain` lighting/covers | Lever la dérogation concernée |
| `avantium.good_night` | liste d'Areas configurée | Coucher des chambres sélectionnées |
| `avantium.good_morning` | liste d'Areas configurée | Sortie Sommeil autorisée |
| `avantium.rescan` | `area_id` optionnel | Découverte sans prise en charge automatique |

Exemple d'appel à partir d'une automatisation ESPHome :

```yaml
action: avantium.adjust_brightness
data:
  area_id: lab
  delta: 5
```

Une commande standard HA reste possible :

```yaml
action: light.turn_on
target:
  entity_id: light.lab_eclairage
data:
  brightness_pct: 50
```

Les actions n'écrivent pas directement dans les registres ni les fichiers de stockage. Elles passent par le contrôleur de pièce. Une Area inconnue, une valeur hors plage ou une ambiance non disponible doivent retourner une erreur explicite. Les commandes groupées rapportent les erreurs par pièce.

## 14. Configuration graphique et dashboards

### 14.1 Écrans d'administration

**Configuration globale** : paramètres circadiens (courbe, min/max K, intervalle), pièces prises en charge, diagnostic, simulation et rescan. Afficher la référence de température de couleur actuelle, la source solaire, les erreurs et la version du moteur.

**Liste des pièces** : nom d'Area, fonctionnalités actives, nombre de zones/volets/capteurs, état courant, accès à la configuration. Les nouvelles pièces apparaissent comme candidates.

**Configuration d'une pièce** : rubriques Général, Éclairage, Zones, Sommeil, Réveil, Volets, Commandes, Diagnostic. Le formulaire doit permettre :

- de voir les entités découvertes, leur rôle, leur disponibilité et leurs capacités ;
- de sélectionner la source de lux et les capteurs de présence ;
- d'ajouter/exclure une zone ou de changer son rôle ;
- de modifier les ratios et seuils des deux profils ;
- d'ajuster les temporisations, sous-plages de température et puissance nocturne ;
- de définir les correspondances d'effets et les gestes des télécommandes ;
- de prévisualiser les consignes calculées sans commande physique ;
- de vérifier les paramètres et avertissements avant enregistrement.

Les formulaires de configuration sont la priorité ; une page frontend dédiée avec onglets et sliders en direct est optionnelle. Les entités de configuration restent modifiables depuis HA et Bubble.

### 14.2 Panel quotidien Bubble Card

```text
┌─────────────────────────────────────┐
│ AVANTIUM / G2              PRIME    │
│ [Présence] [18 lx]                  │
│ [Auto éclairage] [Auto volets] [☾]   │
├─────────────────────────────────────┤
│ ÉCLAIRAGE                           │
│ Ambiance : Naturel               ▾  │
│ Puissance générale           42 %   │
│ ━━━━━━━━━━━●──────────────────────  │
│ 2950 K · Circadien                  │
│ Répartition des zones            ›  │
├─────────────────────────────────────┤
│ VOLETS                              │
│ Volet PRIME · Fermé          ↑ ■ ↓  │
│ ●─────────────────────────────────  │
├─────────────────────────────────────┤
│ Réveil naturel          07:00  ON   │
│ Transition 20 min                ›  │
└─────────────────────────────────────┘
```

- Graphite Dark, fonds anthracite, badges Auto verts lorsqu'actifs, Sommeil bleu, transition violette.
- Le badge Sommeil lance une transition de 10 min. Afficher la durée restante, permettre annulation / sommeil immédiat, conserver le variateur disponible.
- Un sélecteur d'ambiance compact ouvre un pop-up (Naturel, Blanc, Spatial, Boréal, autres effets configurés).
- Le second slider de température de couleur n'apparaît qu'en Blanc. En Naturel, afficher la référence ou la cible calculée ; en effets, afficher le nom de l'effet.
- En Sommeil, masquer les ambiances et garder le variateur avec son amplitude réduite et sa répartition nocturne.
- Le pop-up des zones permet de modifier ratios et seuils, affiche consigne et retour réel, distingue le profil actif.
- Volets simples : commandes et position. Afficher Auto / dérogation, pas de tableau de réglages thermiques dans la vue principale.
- Réveil : activation, heure, durée. Le choix lumière artificielle / volets est automatique.
- Une pièce sans volet ou sans profil chambre masque les sections correspondantes.

### 14.3 Exemples Bubble Card

Extraits de principe, à vérifier avec la version installée de Bubble Card et la disposition de la vue. Pas de JavaScript métier dans Lovelace.

```yaml
type: custom:bubble-card
card_type: button
button_type: slider
entity: number.prime_eclairage_puissance
name: Puissance générale
icon: mdi:lightbulb
show_state: true
```

```yaml
type: custom:bubble-card
card_type: select
entity: select.prime_eclairage_ambiance
name: Ambiance
```

```yaml
type: conditional
conditions:
  - condition: state
    entity: select.prime_eclairage_ambiance
    state: Blanc
  - condition: state
    entity: switch.prime_sommeil
    state: 'off'
card:
  type: custom:bubble-card
  card_type: button
  button_type: slider
  entity: number.prime_eclairage_temperature_couleur_manuelle
  name: Température de couleur
  show_state: true
```

Les badges natifs avec `tap_action: toggle` et Card Mod peuvent compléter Bubble pour les états colorés. Les pop-ups et styles sont des éléments de présentation : toutes les restrictions doivent aussi être appliquées côté moteur. Le dashboard ne doit pas être indispensable au fonctionnement.

## 15. Implémentation Python

### 15.1 Organisation du dépôt

```text
avantium/
├── custom_components/avantium/
│   ├── __init__.py
│   ├── manifest.json
│   ├── config_flow.py
│   ├── const.py
│   ├── models.py
│   ├── discovery.py
│   ├── storage.py
│   ├── diagnostics.py
│   ├── services.py
│   ├── services.yaml
│   ├── engine/
│   │   ├── coordinator.py
│   │   ├── room.py
│   │   ├── arbitration.py
│   │   ├── lighting.py
│   │   ├── circadian.py
│   │   ├── presence.py
│   │   ├── sleep.py
│   │   ├── wakeup.py
│   │   └── covers.py
│   ├── adapters/
│   │   ├── light.py
│   │   ├── cover.py
│   │   └── inputs.py
│   ├── entity.py
│   ├── light.py
│   ├── cover.py
│   ├── number.py
│   ├── select.py
│   ├── switch.py
│   ├── sensor.py
│   ├── binary_sensor.py
│   ├── time.py
│   └── translations/
│       ├── en.json
│       └── fr.json
├── tests/
├── dashboards/
├── docs/
│   └── SPECIFICATIONS.md
├── hacs.json
├── pyproject.toml
└── README.md
```

### 15.2 Modèles et séparation des responsabilités

`GlobalConfig`, `RoomConfig`, `ZoneConfig`, `CoverConfig`, `EffectMapping`, `RoomRuntime`, `TransitionRuntime`, `LightingTarget` sont des modèles typés. Calculs purs sans dépendance HA pour la courbe circadienne, la température locale, la répartition des zones et l'interpolation. Adaptateurs responsables des actions HA, conversions d'unités et capacités.

Une config entry garde le contrôleur global dans les données runtime. Les plateformes d'entités observent ce contrôleur ; elles ne dupliquent pas l'état métier. Utiliser les APIs publiques HA, gérer setup/unload/reload, annuler les listeners et tâches lors du déchargement. Entités dotées de unique IDs stables. Créer un appareil virtuel de pièce dans le Device Registry, associé à l'Area correspondante si approprié, sans déplacer les appareils physiques.

### 15.3 Concurrence et performance

- Boucle événementielle async HA, aucun appel bloquant dans les callbacks.
- Un arbitre par pièce ; commandes de puissance coalescées, transitions annulables, compteur de génération pour invalider les anciens ticks.
- Ne pas conserver un verrou pendant une attente réseau ou une transition longue. Empêcher la réémission d'une ancienne consigne après la commande manuelle. Une commande matérielle déjà en vol ne peut pas toujours être annulée ; réappliquer la dernière consigne si nécessaire.
- Ne commander que les différences significatives ; comparer la consigne précédente et les retours disponibles.
- Utiliser les transitions natives si compatibles et interruptibles ; sinon paliers raisonnables. Cadence initiale proposée : 1–3 s pour les transitions lumineuses simulées, à adapter aux Govee réelles ; plusieurs minutes entre manœuvres de volets si nécessaire.
- Aucun polling à haute fréquence de tous les états HA. Abonnements aux entités pertinentes, recalcul ciblé.
- Limiter les écritures persistantes lors des rotations ; flush différé et stockage atomique via les mécanismes HA.

### 15.4 Persistance et redémarrage

Conserver configuration versionnée, réglages personnalisés, profil, ambiance, dernières puissances non nulles, état de contrôle et échéances utiles. Les valeurs d'entités dérivées sont recalculées depuis la source unique de vérité. Les config entries/options stockent la configuration ; le stockage HA dédié peut stocker les réglages runtime fréquents avec migration de schéma. Ne pas modifier directement `.storage`.

Au redémarrage :

1. Restaurer les paramètres avant d'exposer des entités disponibles.
2. Relire le registre et les états physiques ; ne pas interpréter `unknown` comme OFF.
3. Ne pas allumer ou déplacer des équipements uniquement parce que le moteur vient de démarrer. Observer et réconcilier.
4. Coucher interrompu : si échéance passée, restaurer le profil Sommeil sans rejouer une transition ; politique d'extinction au redémarrage à valider. Si échéance non passée, V1 prudente : interrompre et passer en Sommeil manuel, sans reprise spontanée.
5. Réveil interrompu : éviter de rejouer un réveil ancien. Si le créneau est encore actif, possibilité de reprendre uniquement avec une règle de rattrapage explicite ; V1 proposée : ne pas rallumer au redémarrage, terminer l'état Sommeil à l'heure prévue si nécessaire et diagnostiquer l'interruption.
6. Réévaluer les volets au prochain événement autorisé, sans mouvement surprise au démarrage.

### 15.5 Résilience et sécurité

Un équipement indisponible ne bloque pas la pièce. Erreurs isolées par zone, tentatives limitées, aucune boucle infinie. Une configuration invalide bloque seulement le sous-système concerné. Une pièce supprimée ou désactivée cesse immédiatement de recevoir des commandes ; la suppression des entités virtuelles ne modifie pas les équipements physiques.

Respect des sécurités de volets, de la limitation de puissance et des états inconnus. Installation initiale en observation/simulation, activation réelle après validation. Les données de diagnostic exportables doivent exclure secrets, adresses sensibles et identifiants d'authentification. Aucun accès réseau supplémentaire requis hors intégrations HA déjà présentes.

## 16. Environnement de développement et tests

### 16.1 Installation de dev

- Utiliser le Home Assistant de développement existant, avec ses virtual devices ; ne pas déployer sur la maison réelle avant validation.
- Identifier la version exacte de HA Core, Python et Bubble Card installés. Fixer la matrice de compatibilité dans le dépôt ; ne pas supposer que le HA de dev et celui de production sont identiques.
- Dépôt Git privé avec branches de développement, tests automatisés, versions taguées et journal des changements.
- Installer `custom_components/avantium` sur le HA de dev, redémarrer si nécessaire, ajouter l'intégration depuis les paramètres. Prévoir ensuite un packaging HACS compatible avec le mode d'accès au dépôt retenu ; l'accès à un dépôt privé n'est pas garanti par HACS sans configuration appropriée.
- Sauvegarde avant installation et procédure de retour arrière : désactiver l'intégration, décharger ses tâches, restaurer la version/configuration précédente.

### 16.2 Banc de simulation

Créer/affecter trois Areas LAB, PRIME, HUB avec des zones virtuelles et des labels. Les virtual devices existants sont le premier choix ; à défaut, des entités de test ou doubles d'adaptateur permettent de simuler les états. Ne pas attribuer aux virtual devices des capacités qu'ils n'exposent pas réellement.

| Simulation | Valeurs / comportements |
|---|---|
| Soleil | Avant lever, lever, journée, coucher, nuit |
| Présence | ON, OFF, inconnu, absence prolongée, retour |
| Lux | 10, 50, 200 lx ; indisponible ; augmentation due aux lampes |
| Lumière | Brightness seule, blanc réglable, RGB, effets, min physique, indisponibilité |
| Volet | Position 0–100, en mouvement, STOP, sans position, indisponible |
| Commandes | Rotation rapide, appui, appui long, double appui |
| Temps | Horloge injectée dans les calculs, transition accélérée, passage minuit, DST |

Le mode dry-run journalise les consignes sans envoyer d'actions physiques. Pour les essais E2E, autoriser uniquement les entités virtuelles explicitement validées. Un écran ou capteur de diagnostic affiche les consignes et les raisons de décision, par exemple `presence_dark`, `manual_override`, `sleep_block`, `sunset_close`, `wakeup_absent_skip_lights`.

### 16.3 Tests unitaires et intégration

Tests purs avec pytest ; tests d'intégration HA avec un environnement compatible et des doubles matériels. Injecter horloge et adaptateurs pour éviter d'attendre 10 ou 20 minutes en temps réel.

| ID | Cas | Résultat attendu |
|---|---|---|
| D01 | Area et label valides | Candidats découverts |
| D02 | Entité non validée / exclue | Aucune commande |
| D03 | Entité virtuelle AVANTIUM dans l'Area | Pas de récursion |
| D04 | Renommage de l'Area ou d'une zone | Réglages conservés |
| D05 | Nouveau luminaire | Proposition sans prise en charge automatique |
| L01 | Standard 80 %, ratios 100/50/25 | 80/40/20 % |
| L02 | Sommeil 30 %, plafond 15 % | Chevets 4,5 %, autres OFF |
| L03 | Sommeil 100 % | 1,5/15/15/9 % selon profils PRIME |
| L04 | Ratio 0 / seuil 95 | Aucun allumage en dessous du seuil |
| L05 | Consigne sous minimum physique | OFF ou repli configuré, pas de dépassement |
| L06 | Luminaire virtuel OFF puis ON | Dernière puissance restaurée |
| C01 | Naturel, référence change | Couleur change uniquement sur zones allumées |
| C02 | Blanc, référence change | Température manuelle inchangée |
| C03 | Effet, variation puissance | Effet conservé ou limitation diagnostiquée |
| C04 | Plages de couleurs incompatibles | Repli explicite sans erreur globale |
| P01 | Présence + lux bas | ON si Auto actif |
| P02 | Présence + lux haut | Pas d'allumage |
| P03 | Absence confirmée | OFF après délai |
| P04 | Lux monte après allumage | Pas de boucle ON/OFF |
| P05 | Présence inconnue | Pas d'absence artificielle |
| P06 | OFF manuel, présence maintenue | Pas de rallumage immédiat |
| S01 | Coucher soleil, chambre vide | Volets fermés si Auto ; Standard conservé |
| S02 | Entrée après coucher soleil | Auto éclairage normal |
| S03 | Sommeil, mouvement | Aucun allumage automatique |
| S04 | Coucher naturel complet | Extinction après 10 min |
| S05 | Rotation pendant coucher | Transition annulée, Sommeil manuel |
| S06 | Appui simple durant Sommeil | ON/OFF à amplitude nocturne |
| S07 | Deux pièces en transition | Pas d'annulation croisée |
| W01 | Réveil occupé avant lever | Lumière progressive, volets fermés |
| W02 | Réveil occupé après lever | Volets si Auto, complément lumineux |
| W03 | Réveil vide avant lever | Pas de lumière/volets, sortie Sommeil à H |
| W04 | Réveil vide après lever | Pas de lumière, ouverture si Auto, sortie Sommeil |
| W05 | Présence inconnue | Réveil lumineux conservé |
| W06 | Soleil se lève durant réveil | Ouverture à partir du lever, si autorisée |
| W07 | Auto éclairage OFF | Réveil volontaire fonctionne |
| W08 | Auto volets OFF | Aucun mouvement automatique |
| W09 | Sortie Sommeil avant réveil | Programme du jour annulé |
| W10 | Minuit / DST / redémarrage | Pas de double réveil ni ancien réveil rejoué |
| V01 | Volet en Sommeil au lever | Reste fermé hors réveil |
| V02 | Volet manuel | Dérogation et reprise explicite/échéance |
| V03 | Blocage sécurité | Mouvement interdit |
| V04 | Pas de retour de position | Pas de faux affichage ou de slider invalide |
| R01 | Rafale de crans / commandes concurrentes | Deltas conservés, dernière intention appliquée |
| R02 | Ancien tick après annulation | Aucune réapplication de consigne périmée |
| R03 | Lampe indisponible | Autres zones fonctionnelles |
| R04 | Reload / unload | Aucun listener ou tâche résiduelle |
| R05 | Redémarrage | Réglages restaurés, pas de commande surprise |
| U01 | Bubble + rotary + action HA | Même consigne et mêmes règles |
| U02 | Blanc vs Naturel vs effet | Visibilité des commandes appropriée |

### 16.4 Tests sur matériel réel

Après validation virtuelle : vérifier sur LAB les Govee et le rotary ESPHome, puis sur PRIME les chevets, plafonnier, volet et présence réelle. Mesurer délai de réaction, fréquence acceptable, minimum stable, changement d'intensité pendant effet, temps d'interruption et cohérence des retours. Tester une personne immobile/endormie avant d'activer le bypass du réveil pour absence.

## 17. Roadmap et critères de livraison

| Lot | Contenu | Validation |
|---|---|---|
| 0 — Socle | Dépôt, config flow, inventaire, mode dry-run, tests | Installation sur HA dev sans commande surprise |
| 1 — MVP éclairage | Areas/Labels, contrôleur, entités, luminaire virtuel, ratios/seuils | LAB virtuel, commandes standard HA |
| 2 — Circadien et ambiances | Naturel, Blanc, effets configurables | Calculs et réactivité, mappings matériels |
| 3 — Auto et commandes | Présence/lux, rotary, arbitrage | Pas de boucle ni de conflit |
| 4 — Sommeil | Profils, coucher 10 min, reprise manuelle | PRIME virtuel et scénarios d'annulation |
| 5 — Volets / réveil | Volets automatiques, réveil solaire, bypass lumineux | Matrice complète et tests horaires |
| 6 — UX | Options de configuration, Bubble Card, diagnostics | Panel utilisable, réglages accessibles |
| 7 — Pilote réel | LAB, puis PRIME | Mesures et calibrage réel |
| 8 — Généralisation | Autres Areas, documentation, installation versionnée | Nouvelle pièce sans code métier |

**Critères V1 :** une pièce se configure depuis HA ; ses équipements validés sont découverts sans IDs en dur ; les entités publiques sont créées automatiquement ; l'interface Bubble ne contient aucune logique métier ; les tests d'arbitrage passent ; le sommeil n'est jamais induit par la nuit ou l'absence ; les réglages survivent au redémarrage ; aucune commande physique non autorisée ; les dégradations sont diagnostiquées.

## 18. Décisions ouvertes et références

### 18.1 Décisions consolidées

- Intégration Python native, configuration globale et par Area, métadonnées HA, commandes standard.
- Naturel = circadien + sous-plage ; Blanc = couleur fixe commune ; effets = ambiance de pièce avec variation de puissance seulement.
- Variateur général, ratios et seuils par zone, profils Standard/Sommeil distincts.
- Sommeil volontaire ; coucher naturel 10 min interruptible ; présence sans allumage en Sommeil.
- Réveil naturel avec lumière artificielle ou ouverture progressive selon soleil et Auto volets ; chambre vide : bypass de l'éclairage uniquement, sortie de Sommeil maintenue.
- Coucher du soleil : fermer les volets si Auto, jamais activer Sommeil automatiquement.
- Nommage explicite `eclairage_temperature_couleur`, sans confusion avec chauffage.

### 18.2 Points à valider avant ou pendant développement

| Sujet | Proposition / incertitude |
|---|---|
| Version HA de dev | À relever ; APIs exactes à valider avant codage |
| Configuration des pièces | Config entry globale + options, sous-entrées si pertinentes |
| UI admin riche | Formulaires natifs V1, frontend dédié facultatif |
| Courbe circadienne | Valeurs 2200–5500 K et sous-plage à calibrer |
| Courbes de sommeil | 15 %, 2200 K, seuils de 30/70 % à tester |
| Politique manuelle | Dérogation par session d'occupation pour la lumière, 120 min pour les volets |
| Réveil | Démarrage uniquement en Sommeil, fin en Naturel proposés ; horaires par jour à étudier |
| Redémarrage en transition | Politique prudente proposée au §15.4, à confirmer |
| Govee | Capacités réelles, fréquence et stabilité des effets à vérifier |
| Volets | Position, STOP, sécurités et nombre acceptable de paliers |
| Capteurs | Fiabilité mmWave en sommeil et seuils lux à mesurer |
| Commandes physiques | Gestes disponibles selon matériel, mapping à configurer |
| IDs existants LAB | Migration/renommage sans casser le dashboard actuel ; aucun changement automatique |

### 18.3 Références techniques

Documentation consultée pour confirmer les mécanismes d'intégration, de configuration, d'entités et de dashboard (15 décembre 2026). Les règles métier ci-dessus sont celles de notre projet ou des propositions explicites, et non des fonctions fournies automatiquement par HA.

- [Home Assistant Contributors — Config flow](https://contributors.home-assistant.io/core/integrations/config-flow/)
- [Home Assistant Contributors — Options flow](https://contributors.home-assistant.io/core/integrations/options-flow/)
- [Home Assistant Contributors — Config entries](https://contributors.home-assistant.io/core/integrations/config-entries/)
- [Home Assistant Contributors — Entity registry](https://contributors.home-assistant.io/core/entities/registry/)
- [Home Assistant Contributors — Light entity](https://contributors.home-assistant.io/core/entities/light/)
- [Home Assistant — Light](https://www.home-assistant.io/integrations/light/)
- [Bubble Card — documentation et dépôt](https://github.com/Clooos/bubble-card)

---

**AVANTIUM G2 — fin des spécifications V1.**

Ce document constitue une base de conception et de développement, pas une intégration exécutable. Les valeurs proposées, les contrats d'actions et les IDs initiaux devront être confirmés sur le HA de dev avant toute mise en production.
