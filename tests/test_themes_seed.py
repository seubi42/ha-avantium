"""Effects added to supplied ambiances reach a stored copy once."""

from __future__ import annotations

import copy

from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.avantium.const import DOMAIN, STORAGE_KEY
from custom_components.avantium.core.theme_defaults import DEFAULT_IDS, DEFAULT_THEMES, EFFECTS_ADDED_0_59


def _v058_themes() -> list[dict]:
    """Supplied ambiances as a v0.58 store holds them."""
    themes = copy.deepcopy(DEFAULT_THEMES)
    for key in EFFECTS_ADDED_0_59:
        theme_id, model, effect = key.split("|")
        rule = next(r for t in themes if t["id"] == theme_id for r in t["models"] if r["model"] == model)
        rule["effects"].remove(effect)
    veilleuse = next(t for t in themes if t["id"] == "veilleuse")
    veilleuse["models"].insert(1, {"model": "H1270", "effects": ["Night"], "rotate_min": 120})
    return themes


async def _start(hass: HomeAssistant, hass_storage, themes_section: dict) -> dict:
    hass_storage[STORAGE_KEY] = {"version": 1, "minor_version": 1, "key": STORAGE_KEY, "data": {"themes": themes_section}}
    entry = MockConfigEntry(domain=DOMAIN, title="AVANTIUM", data={})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry.runtime_data.modules["themes"]


def _rule(module, theme_id: str, model: str):
    return next((r for r in module.get(theme_id)["models"] if r["model"] == model), None)


async def test_old_store_gets_new_effects_once(hass: HomeAssistant, hass_storage) -> None:
    themes = _v058_themes()
    ete = next(t for t in themes if t["id"] == "ete")
    ete["models"] = [r for r in ete["models"] if r["model"] != "H1270"]  # deleted by the user
    module = await _start(hass, hass_storage, {"themes": themes, "seeded": DEFAULT_IDS})
    assert "Windmill" in _rule(module, "cocooning", "H1270")["effects"]
    assert "Lunar Eclipse" in _rule(module, "hiver", "H1270")["effects"]
    assert _rule(module, "ete", "H1270") is None  # a deleted rule stays deleted
    assert _rule(module, "veilleuse", "H1270") is None  # Night removed, empty rule dropped
    assert "cocooning|H1270|Windmill" in module._seeded_effects


async def test_removed_effect_does_not_come_back(hass: HomeAssistant, hass_storage) -> None:
    themes = copy.deepcopy(DEFAULT_THEMES)
    rule = next(r for t in themes if t["id"] == "cocooning" for r in t["models"] if r["model"] == "H1270")
    rule["effects"].remove("Windmill")
    seeded_effects = sorted({f"{t['id']}|{r['model']}|{e}" for t in DEFAULT_THEMES for r in t["models"] for e in r["effects"]})
    module = await _start(hass, hass_storage, {"themes": themes, "seeded": DEFAULT_IDS, "seeded_effects": seeded_effects})
    assert "Windmill" not in _rule(module, "cocooning", "H1270")["effects"]
