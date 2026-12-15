# Icônes des scènes Govee (originales, propres à AVANTIUM)

- `pictos/*.svg` : ~60 pictogrammes au trait (grille 24, `currentColor`), dessinés pour AVANTIUM, aucune ressource Govee.
- `scenes/<slug>.svg` : icône finale d'une scène = pictogramme + dégradé de sa palette (64×64, coins arrondis).
- `scenes-catalog.json` : par SKU, chaque scène avec `id`/`paramId` (API officielle, pour la lancer), `picto`, `palette`, `category`.
- `galerie.html` : prévisualisation ; survol = animation, clic = « scène active ».

Choix : **SVG + animation CSS** plutôt que des mini pages HTML. Un SVG s'insère tel quel dans le
web component du panneau (ou en `<img>` dans une carte Lovelace), reste net à toute taille, pèse ~1 Ko,
et l'animation vient d'une feuille CSS commune (classes `.pk-<picto>`) activée seulement sur la scène
en cours ou au survol. `prefers-reduced-motion` est respecté.

Régénérer après un nouveau `collect-govee.ps1` :
`python tools/gen-scene-icons.py data icons` (depuis specs/govee). Les correspondances nom → picto/palette
sont des règles regex en tête du script ; une scène non reconnue tombe en catégorie « Autres ».
