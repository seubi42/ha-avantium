"""Ambiances supplied with Avantium (the ``themes`` module seeds them).

Each one follows the same recipe:

* **rgb**: a palette for any colour lamp, with a slow cross-fade (one
  command per lamp per period at most, kind to Zigbee);
* **white**: white-only lamps stay warm, or go off when white would spoil it;
* **wled**: WLED strips play native WLED scenes (effect + palette + speed +
  intensity) in random rotation. Names are WLED's own (FX.cpp and
  JSON_palette_names): 1D effects only, no 2D matrix or audio-reactive ones.
  An effect missing from an older WLED is skipped, like a Govee scene;
* **models**: Govee lamps play their own scenes in random rotation. Scene
  names come from Seb's lamps (specs/govee/data: H6022 and H1270 through the
  cloud API, H60A6 from the app catalogue). A name a lamp does not have is
  simply skipped, so a rule never breaks a lamp.

Ids are stable: they are stored in rooms (order, hidden list) and in the
list of ambiances already proposed (new ones are added once, never again
after a delete).
"""

from __future__ import annotations

from typing import Any

# WLED scenes per ambiance: (effect, palette, speed, intensity).
# "Default" palette = the effect's own; effects such as Breathe, Candle, Solid
# or Halloween Eyes use the primary colour, which Avantium takes from the
# ambiance's palette.
WLED_SCENES: dict[str, list[tuple[str, str, int, int]]] = {
    "spatial": [("Twinklefox", "Semi Blue", 60, 140), ("Noise Pal", "Atlantica", 40, 128), ("Meteor", "Semi Blue", 60, 128)],
    "cheminee": [("Fire 2012", "Fire", 110, 160), ("Fire Flicker", "Lava", 80, 128), ("Candle Multi", "Fire", 96, 200)],
    "miami": [("Colorwaves", "Retro Clown", 120, 128), ("Pride 2015", "Orange & Teal", 100, 128), ("Dancing Shadows", "Magred", 90, 128)],
    "ocean": [("Pacifica", "Ocean", 80, 128), ("Colorwaves", "Ocean", 60, 128), ("Ripple", "Atlantica", 60, 100)],
    "foret": [("Noise Pal", "Forest", 40, 128), ("Fairytwinkle", "Rivendell", 60, 128), ("Colortwinkles", "Forest", 60, 128)],
    "aurore_boreale": [("Aurora", "Aurora", 60, 128), ("Colorwaves", "Aurora 2", 40, 128), ("Flow", "Aurora", 40, 128)],
    "riviere": [("Lake", "Breeze", 60, 128), ("Flow", "Ocean", 50, 128), ("Pacifica", "Ocean", 50, 128)],
    "ciel_nuages": [("Color Clouds", "Breeze", 40, 128), ("Noise Pal", "Cloud", 30, 128), ("Lake", "Cloud", 40, 128)],
    "desert": [("Noise Pal", "Orangery", 30, 128), ("Flow", "Yellowout", 30, 128), ("Colorwaves", "Autumn", 40, 128)],
    "volcan": [("Fire 2012", "Lava", 160, 200), ("Fire Flicker", "Lava", 120, 160), ("Meteor", "Lava", 100, 160)],
    "aquarium": [("Pacifica", "Ocean", 70, 128), ("Ripple", "Atlantica", 80, 128), ("Dancing Shadows", "Ocean", 60, 128)],
    "lever_soleil": [("Colorwaves", "Sunset 2", 30, 128), ("Flow", "Orangery", 30, 100), ("Noise Pal", "Yellowout", 25, 128)],
    "coucher_soleil": [("Colorwaves", "Sunset", 40, 128), ("Noise Pal", "Sunset 2", 30, 128), ("Palette", "Sunset", 30, 128)],
    "nuit_etoilee": [("Twinklefox", "April Night", 50, 128), ("Twinklecat", "Semi Blue", 50, 128), ("Fairytwinkle", "Atlantica", 40, 100)],
    "pluie": [("Rain", "Breeze", 100, 128), ("Drip", "Ocean", 80, 100), ("Ripple", "Semi Blue", 60, 128)],
    "orage": [("Lightning", "Default", 140, 200), ("Rain", "Semi Blue", 160, 160)],
    "printemps": [("Fairytwinkle", "Sakura", 60, 128), ("Colortwinkles", "Pastel", 60, 128), ("Noise Pal", "Sakura", 40, 128)],
    "ete": [("Colorwaves", "Beach", 80, 128), ("Ripple", "Beach", 80, 128), ("Palette", "Splash", 60, 128)],
    "automne": [("Noise Pal", "Autumn", 40, 128), ("Colortwinkles", "Autumn", 50, 128), ("Flow", "Autumn", 30, 128)],
    "hiver": [("Twinklefox", "Icefire", 50, 128), ("Colortwinkles", "Icefire", 50, 128), ("Noise Pal", "Icefire", 30, 128)],
    "zen": [("Breathe", "Default", 30, 128), ("Noise Pal", "Rivendell", 20, 128), ("Palette", "Landscape", 20, 128)],
    "cocooning": [("Candle", "Default", 60, 100), ("Noise Pal", "Orangery", 15, 128)],
    "romantique": [("Candle Multi", "Magred", 80, 128), ("Colorwaves", "Pink Candy", 40, 128), ("Breathe", "Default", 40, 128)],
    "cinema": [("Solid", "Default", 128, 128), ("Noise Pal", "Semi Blue", 10, 128)],
    "veilleuse": [("Candle", "Default", 40, 80)],
    "fete": [("Fireworks", "Party", 128, 128), ("Juggle", "Party", 128, 128), ("Popcorn", "Party", 128, 128), ("Bpm", "Party", 128, 128)],
    "neon": [("Scanner Dual", "Magenta", 128, 128), ("Colorwaves", "Hult 64", 80, 128), ("Sinelon Dual", "Cyane", 128, 128)],
    "arc_en_ciel": [("Pride 2015", "Rainbow", 80, 128), ("Colorloop", "Default", 60, 128), ("Palette", "Rainbow", 60, 128)],
    "noel": [("Twinklefox", "Jul", 60, 128), ("Xmas Twinkle", "Jul", 60, 128), ("Running", "Jul", 40, 128), ("Fairytwinkle", "Grintage", 60, 128)],
    "sucre_orge": [("Running", "Rewhi", 80, 128), ("Saw", "Rewhi", 60, 128), ("Twinklefox", "Rewhi", 60, 128)],
    "halloween": [("Halloween Eyes", "Default", 128, 128), ("Candle Multi", "Orangery", 100, 180), ("Colortwinkles", "Toxy Reaf", 80, 128)],
    "chefs_doeuvre": [("Colorwaves", "Sunset 2", 30, 128), ("Noise Pal", "Atlantica", 25, 128), ("Flow", "Yellowout", 25, 128)],
    "paques": [("Colortwinkles", "Pastel", 60, 128), ("Fairytwinkle", "Fairy Reaf", 60, 128), ("Palette", "Pastel", 30, 128)],
}


def wled_rule(theme_id: str, rotate: int = 10) -> dict[str, Any]:
    """WLED rule supplied for an ambiance (empty for an unknown id)."""
    return {
        "scenes": [{"effect": e, "palette": p, "speed": s, "intensity": i} for e, p, s, i in WLED_SCENES.get(theme_id, [])],
        "rotate_min": rotate,
    }


def _amb(theme_id: str, name: str, icon: str, color: str, colors: list[str], period: int,
         white: int | None, h6022: list[str], h1270: list[str], h60a6: list[str],
         rotate: int = 10, animate: bool = True) -> dict[str, Any]:
    models = [
        {"model": model, "effects": effects, "rotate_min": rotate}
        for model, effects in (("H6022", h6022), ("H1270", h1270), ("H60A6", h60a6))
        if effects
    ]
    return {
        "id": theme_id, "name": name, "icon": icon, "color": color, "enabled": True,
        "rgb": {"colors": colors, "animate": animate, "period_s": period},
        "white": {"kelvin": white or 2700, "off": white is None},
        "models": models,
        "wled": wled_rule(theme_id, rotate),
    }


DEFAULT_THEMES: list[dict[str, Any]] = [
    # --- the first four (kept as they were)
    _amb("spatial", "Spatial", "mdi:rocket-launch-outline", "#7c4dff",
         ["#5b2cff", "#9c4dff", "#2a1b80"], 90, None,
         ["Venus", "Uranus", "Jupiter", "Milky Way"],
         ["Space", "Nebula", "Milky Way", "Planet", "Vast Cosmos"], [], rotate=10),
    _amb("cheminee", "Cheminée", "mdi:fireplace", "#ff7a1a",
         ["#ff6a00", "#ff8f1f", "#c43d00"], 60, 2000,
         ["Fire"], ["Fire", "Flame", "Winter Cottage"], [], rotate=20),
    _amb("miami", "Miami", "mdi:palm-tree", "#ff2d95",
         ["#ff2d95", "#00e5ff", "#ff8a3d", "#8a2be2", "#ffd23f"], 30, None,
         ["Aurora", "Sunset Glow", "Rainbow", "Dreamlike"],
         ["Neon City", "Cyber", "Sunset Beach", "Aurora", "Dance Party", "Sunset Glow"], [], rotate=2),
    _amb("ocean", "Océan", "mdi:waves", "#1e88e5",
         ["#0077be", "#00a3cc", "#004e7c"], 90, None,
         ["Ocean", "Wave", "Lake"], ["Ocean", "Waterfall", "River", "Jellyfish"], ["Ocean", "Wave"], rotate=15),
    # --- nature
    _amb("foret", "Forêt", "mdi:forest", "#43a047",
         ["#2e7d32", "#66bb6a", "#9ccc65", "#1b5e20"], 120, 2700,
         ["Forest", "Mountain Forest", "Firefly"], ["Forest", "Grassland", "Hills"],
         ["Forest", "Firefly", "Grassland"], rotate=15),
    _amb("aurore_boreale", "Aurore boréale", "mdi:shimmer", "#26c6da",
         ["#00e5a0", "#26c6da", "#7c4dff", "#1de9b6"], 60, None,
         ["Aurora", "Sky"], ["Aurora", "Glacier", "Snowy Mountain", "Night"], ["Aurora"], rotate=10),
    _amb("riviere", "Rivière", "mdi:waterfall", "#29b6f6",
         ["#4fc3f7", "#0288d1", "#80deea", "#26a69a"], 90, 4000,
         ["Lake", "Wave"], ["Waterfall", "River", "Lotus Pond"], ["Clear lake", "Stream", "Wave"], rotate=15),
    _amb("ciel_nuages", "Ciel et nuages", "mdi:weather-partly-cloudy", "#90caf9",
         ["#90caf9", "#e3f2fd", "#64b5f6", "#bbdefb"], 150, 5000,
         ["Sky", "Dreamlike", "Dreamland"],
         ["Cumulus", "Cirrocumulus", "Altocumulus", "Floating Mist", "Summer"],
         ["Colorful Clouds", "Blue Sky & White Clouds", "Skyline"], rotate=20),
    _amb("desert", "Désert", "mdi:cactus", "#e0a050",
         ["#e6a04f", "#c96a2b", "#f3cf8a", "#a0522d"], 120, 2700,
         ["Desert", "Karst Cave"], ["Desert", "Delicate Arch", "The Pyramids", "Sunlit Golden Mountain", "Sunset"],
         ["Desert"], rotate=20),
    _amb("volcan", "Volcan", "mdi:volcano-outline", "#e53935",
         ["#d50000", "#ff3d00", "#ff9100", "#5d1000"], 45, None,
         ["Fire"], ["Solar flare", "Fire", "Flame"], ["Volcano"], rotate=10),
    _amb("aquarium", "Aquarium", "mdi:fishbowl-outline", "#00acc1",
         ["#00838f", "#00bcd4", "#ff8a65", "#004d60"], 90, None,
         ["Fish tank", "Goldfish"], ["Goldfish", "Jellyfish"], ["Clear lake", "Stream"], rotate=15),
    # --- times of day and weather
    _amb("lever_soleil", "Lever de soleil", "mdi:weather-sunset-up", "#ffb74d",
         ["#ff8a65", "#ffb74d", "#ffe0b2", "#ff7043"], 180, 3000,
         ["Sunrise", "Morning"], ["Sunrise", "Morning", "Morning Mist"], ["Sunrise", "Morning"], rotate=20),
    _amb("coucher_soleil", "Coucher de soleil", "mdi:weather-sunset-down", "#ff7043",
         ["#ff5722", "#ff9800", "#e91e63", "#7b1fa2"], 120, 2200,
         ["Sunset", "Sunset Glow"], ["Sunset", "Sunset Glow", "Sunset Tide", "Sunset Beach", "Windmill"],
         ["Sunset", "Sunset Glow", "Sunset B", "Twilight", "Dusk"], rotate=15),
    _amb("nuit_etoilee", "Nuit étoilée", "mdi:star-shooting-outline", "#3949ab",
         ["#1a237e", "#3949ab", "#5c6bc0", "#0d1b4c"], 150, None,
         ["Starry Sky", "Night", "Firefly"], ["Starry Night", "Night", "Moonlight Sprinkles"], ["Night"], rotate=20),
    _amb("pluie", "Jour de pluie", "mdi:weather-pouring", "#78909c",
         ["#546e7a", "#78909c", "#4fc3f7", "#37474f"], 120, 4000,
         ["Raining"], ["Rain", "Sprinkle", "Sunny Rain", "Heavy Rain"], ["Cloudy Day", "Thick Fog"], rotate=20),
    _amb("orage", "Orage", "mdi:weather-lightning-rainy", "#5c6bc0",
         ["#283593", "#5c6bc0", "#b0bec5", "#1a1f4c"], 30, None,
         ["Raining"], ["Thunderstorm", "Cumulonimbus", "Heavy Rain"], ["Lightning"], rotate=5),
    # --- seasons
    _amb("printemps", "Printemps", "mdi:flower", "#f48fb1",
         ["#f8bbd0", "#aed581", "#fff59d", "#f48fb1"], 120, 3500,
         ["Spring", "Cherry blossoms", "Falling Petals", "Spring Wind"], ["Spring", "Flower Field", "Lotus Pond", "Sunflower"],
         ["Spring", "Dandelion", "Flower Field"], rotate=15),
    _amb("ete", "Été", "mdi:sunglasses", "#ffca28",
         ["#ffca28", "#ff7043", "#29b6f6", "#ffee58"], 90, 4000,
         ["Summer"], ["Summer", "Sunny Beach", "Sunshine", "Sunny", "Ocean", "Sunflower"], ["Summer", "Sunny", "Green Wheat Field"], rotate=15),
    _amb("automne", "Automne", "mdi:leaf-maple", "#ef6c00",
         ["#bf360c", "#ef6c00", "#ffb300", "#6d4c41"], 120, 2400,
         ["Fall"], ["Fall", "Falling Leaves", "Windmill", "Sunset"], ["Fall", "Cornfield", "Haystack", "Rustling leaves"], rotate=15),
    _amb("hiver", "Hiver", "mdi:snowflake", "#81d4fa",
         ["#e1f5fe", "#81d4fa", "#b3e5fc", "#4fc3f7"], 150, 5000,
         ["Winter", "Snow flake", "Snow House"], ["Winter", "Accumulated Snow", "Snowy Mountain", "Winter Cottage", "Lunar Eclipse"],
         ["Winter"], rotate=15),
    # --- moods
    _amb("zen", "Zen", "mdi:meditation", "#81c784",
         ["#a5d6a7", "#80cbc4", "#c5e1a5"], 240, 2700,
         ["Breathe", "Healing", "Soothing"], ["Meditation", "Soothing", "Peaceful", "Slow Edge"],
         ["Meditation", "Relax", "Peaceful", "Soothing"], rotate=30),
    _amb("cocooning", "Cocooning", "mdi:coffee-outline", "#ffab70",
         ["#ff9e57", "#ffcc80", "#d9825b"], 300, 2200,
         ["Leisure", "Accompany", "Dreamland"], ["Winter Cottage", "Beachside Cottage", "Peaceful", "Windmill"],
         ["Mild", "Care", "Herbal", "Sweet"], rotate=30),
    _amb("romantique", "Romantique", "mdi:heart-outline", "#e91e63",
         ["#e91e63", "#ad1457", "#ff80ab", "#7b1fa2"], 120, 2200,
         ["Valentine's Day", "Heartbeat", "Mother's Hug"], ["Romantic", "Mother's Bloom"],
         ["Valentine's Day", "Unspoken Love", "Passion", "Mother's Hug"], rotate=15),
    _amb("cinema", "Cinéma", "mdi:movie-open-outline", "#3f51b5",
         ["#1a237e", "#311b92", "#0d47a1"], 300, None,
         ["Mysterious", "Night"], ["Night", "Mysterious"], ["Night", "Blue"], rotate=60),
    _amb("veilleuse", "Veilleuse", "mdi:lightbulb-night-outline", "#ff8f00",
         ["#ff6f00", "#ff8f00"], 600, 1800,
         ["Night Light"], [], ["Night Light"], rotate=120, animate=False),
    # --- party
    _amb("fete", "Fête", "mdi:party-popper", "#ff4081",
         ["#ff4081", "#7c4dff", "#00e5ff", "#ffea00", "#76ff03"], 30, None,
         ["Joyful", "Graffiti", "Swing", "Rubik's Cube"], ["Party", "Dance Party", "Carnival", "Fireworks"],
         ["Carnival", "Graffiti", "Rainbow Circle"], rotate=3),
    _amb("neon", "Néon", "mdi:city-variant-outline", "#d500f9",
         ["#d500f9", "#00e5ff", "#ff1744", "#651fff"], 45, None,
         ["Interlaced", "Gradient", "Smudge"], ["Cyber", "Neon City", "Greedy Snake", "Rings"],
         ["Color Split", "Ribbon"], rotate=5),
    _amb("arc_en_ciel", "Arc-en-ciel", "mdi:looks", "#ab47bc",
         ["#f44336", "#ff9800", "#ffeb3b", "#4caf50", "#2196f3", "#9c27b0"], 45, None,
         ["Rainbow", "Gradient"], ["Rainbow"], ["Rainbow", "Rainbow Circle"], rotate=10),
    # --- showpieces: the "art" scenes of the Ceiling Light Ultra (H1270), drawn
    # on its pixel matrix (famous paintings and landscapes). They are the
    # lamp's most spectacular scenes; the other lamps get their closest moods.
    _amb("chefs_doeuvre", "Chefs-d'œuvre", "mdi:palette-outline", "#f2b134",
         ["#f2b134", "#1f3b73", "#e07b28", "#4a7fb5"], 120, 2700,
         ["Starry Sky", "Sunset Glow", "Dreamlike"],
         ["Sunlit Golden Mountain", "Windmill", "Starry Night", "Sunflower", "Mona Lisa", "The Pyramids"],
         ["Illumination", "Sunset Glow", "Twilight"], rotate=10),
    # --- holidays
    _amb("noel", "Noël", "mdi:pine-tree", "#c62828",
         ["#c62828", "#2e7d32", "#ffd54f", "#ffffff"], 60, 2400,
         ["Christmas", "Classic Christmas", "Christmas Tree", "Christmas Baubles", "Christmas Eve",
          "Christmas Wreath", "Gingerbread Man", "Christmas Stocking", "Santa Claus", "Snow House"],
         ["Christmas", "Christmas B", "Christmas Bell", "Driving Santa", "Christmas Wreath", "Christmas Gift", "Gift Box"],
         ["Christmas", "Christmas B"], rotate=10),
    _amb("sucre_orge", "Sucre d'orge", "mdi:candycane", "#ef5350",
         ["#e53935", "#ffffff", "#ef9a9a"], 45, 3000,
         ["Candy Cane", "Candy Cane B", "Christmas Stripe", "Christmas Stripe B", "Christmas Stripe C", "Christmas Stripe D"],
         ["Candy Cane"], ["Christmas B"], rotate=10),
    _amb("halloween", "Halloween", "mdi:halloween", "#ff6d00",
         ["#ff6d00", "#6a1b9a", "#76ff03", "#311b92"], 45, None,
         ["Halloween", "Ghost", "Grim Graveyard", "Poison", "Lightning Bats", "Halloween Witches", "Pumpkin Spice"],
         ["Halloween", "Pumpkin"], ["Halloween", "Halloween B"], rotate=5),
    _amb("paques", "Pâques", "mdi:egg-easter", "#ce93d8",
         ["#ce93d8", "#fff59d", "#a5d6a7", "#81d4fa", "#f8bbd0"], 90, 3500,
         ["Easter Egg", "Spring"], ["Easter Egg", "Spring"], ["Easter", "Spring"], rotate=15),
]

DEFAULT_IDS: list[str] = [t["id"] for t in DEFAULT_THEMES]


def effect_keys(themes: list[dict[str, Any]]) -> set[str]:
    """« id|MODEL|effect » for every Govee effect of these ambiances."""
    return {f"{t['id']}|{r['model']}|{e}" for t in themes for r in t.get("models", []) for e in r.get("effects", [])}


# Effects added to supplied ambiances after v0.58 (Seb's favourite scenes of
# the Ceiling Light Ultra, sorted by their colours, 17/12). Stores older than
# the `seeded_effects` list get them once; later additions need no entry here:
# any supplied effect missing from `seeded_effects` is proposed once.
EFFECTS_ADDED_0_59: set[str] = {
    "miami|H1270|Sunset Glow", "aurore_boreale|H1270|Night", "ciel_nuages|H1270|Summer",
    "desert|H1270|Sunset", "coucher_soleil|H1270|Windmill", "printemps|H1270|Sunflower",
    "ete|H1270|Ocean", "ete|H1270|Sunflower", "automne|H1270|Windmill", "automne|H1270|Sunset",
    "hiver|H1270|Lunar Eclipse", "cocooning|H1270|Windmill",
}
# Removed once from stored copies (Night is sky blue: wrong for the Veilleuse).
EFFECTS_REMOVED_0_59: set[str] = {"veilleuse|H1270|Night"}
