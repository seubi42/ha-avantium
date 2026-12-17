"""Registration of the AVANTIUM admin panel in the HA sidebar."""

from __future__ import annotations

from pathlib import Path

from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant, callback

from ..const import (
    DOMAIN,
    PANEL_ELEMENT,
    PANEL_ICON,
    PANEL_TITLE,
    PANEL_URL_PATH,
    STATIC_URL,
    VERSION,
)

FRONTEND_DIR = Path(__file__).parent / "frontend"
_STATIC_REGISTERED = f"{DOMAIN}_static_registered"
_CARDS_URL = f"{DOMAIN}_cards_url"


async def async_register_panel(hass: HomeAssistant) -> None:
    """Serve the frontend files and add the sidebar entry (every user; the API filters)."""
    if not hass.data.get(_STATIC_REGISTERED):
        # Static paths cannot be removed, so they are registered once per run.
        await hass.http.async_register_static_paths(
            [StaticPathConfig(STATIC_URL, str(FRONTEND_DIR), cache_headers=False)]
        )
        hass.data[_STATIC_REGISTERED] = True

    token = await hass.async_add_executor_job(_cache_token)
    await panel_custom.async_register_panel(
        hass,
        frontend_url_path=PANEL_URL_PATH,
        webcomponent_name=PANEL_ELEMENT,
        sidebar_title=PANEL_TITLE,
        sidebar_icon=PANEL_ICON,
        # The version in the URL forces browsers to load the new code after an update.
        module_url=f"{STATIC_URL}/avantium-panel.js?v={token}",
        # Everyone sees the rooms; settings are filtered by the websocket API.
        require_admin=False,
        config={"version": VERSION},
    )
    # Own icons (sidebar entry: avantium:logo) first, then the dashboard cards:
    # loaded on every page, nothing to add in Resources.
    for old in hass.data.get(_CARDS_URL) or []:
        frontend.remove_extra_js_url(hass, old)
    urls = [f"{STATIC_URL}/cards/{name}?v={token}" for name in ("avantium-icons.js", "avantium-cards.js", "avantium-plants.js", "avantium-plan.js", "avantium-house.js")]
    for url in urls:
        frontend.add_extra_js_url(hass, url)
    hass.data[_CARDS_URL] = urls


def _cache_token() -> str:
    """Version plus latest file change: browsers reload the panel after a deploy."""
    latest = max((f.stat().st_mtime for f in FRONTEND_DIR.rglob("*.js")), default=0)
    return f"{VERSION}-{int(latest)}"


@callback
def async_unregister_panel(hass: HomeAssistant) -> None:
    frontend.async_remove_panel(hass, PANEL_URL_PATH)
    for url in hass.data.pop(_CARDS_URL, None) or []:
        frontend.remove_extra_js_url(hass, url)
