"""Installation module: is the house set up the way Avantium needs it?

First check: Zigbee2MQTT. Without its availability option, a Zigbee lamp
unplugged from the wall stays "on" in Home Assistant: Avantium keeps sending
it commands, MQTT accepts them, and nothing ever looks wrong. With it, the
lamp turns "unavailable" after a few minutes and shows as unreachable.

Zigbee2MQTT publishes its whole configuration, retained, on
``<base>/bridge/info``; this module reads it (every bridge found, any base
topic of one level) and can switch the missing options on through
``<base>/bridge/request/options``, then restart Zigbee2MQTT when it asks for
it. Everything goes through Home Assistant's own MQTT connection: without
MQTT, the page simply says Zigbee2MQTT was not found.

Administrators only.
"""

from __future__ import annotations

from collections.abc import Callable
import json
import logging
from typing import Any

from homeassistant.const import Platform
from homeassistant.core import CALLBACK_TYPE, callback
from homeassistant.helpers.entity import Entity
from homeassistant.util import dt as dt_util

from ...module import AvantiumModule

_LOGGER = logging.getLogger(__name__)

INFO_TOPIC = "+/bridge/info"
RESPONSE_TOPIC = "+/bridge/response/options"
LAST_SEEN_FORMAT = "ISO_8601"

# Options Avantium wants on, in the panel's order.
OPTIONS: dict[str, dict[str, str]] = {
    "availability": {
        "label": "Disponibilité des appareils",
        "why": "Une lampe débranchée ou hors de portée passe « indisponible » au lieu de rester allumée pour rien : Avantium la signale comme injoignable.",
        "where": "Zigbee2MQTT › Paramètres › Disponibilité › cocher « Activer », puis Enregistrer.",
    },
    "last_seen": {
        "label": "Dernière communication (last_seen)",
        "why": "Chaque appareil indique quand il a parlé pour la dernière fois : utile pour savoir depuis quand il ne répond plus.",
        "where": "Zigbee2MQTT › Paramètres › Avancé › « Last seen » sur ISO_8601, puis Enregistrer.",
    },
}


def availability_on(config: dict[str, Any]) -> bool:
    """Zigbee2MQTT 2.x: ``availability.enabled``; 1.x: ``availability: true`` or a block."""
    value = config.get("availability")
    if isinstance(value, dict):
        return bool(value.get("enabled", True))
    return bool(value)


def last_seen_on(config: dict[str, Any]) -> bool:
    value = (config.get("advanced") or {}).get("last_seen")
    return bool(value) and value != "disable"


def option_payload(option: str, version: str | None) -> dict[str, Any]:
    """What to send to ``bridge/request/options`` to switch ``option`` on."""
    if option == "availability":
        major = str(version or "2").split(".", 1)[0]
        return {"availability": True} if major in ("0", "1") else {"availability": {"enabled": True}}
    if option == "last_seen":
        return {"advanced": {"last_seen": LAST_SEEN_FORMAT}}
    raise ValueError(f"Option inconnue : {option}")


def bridge_status(base: str, info: dict[str, Any]) -> dict[str, Any]:
    """One bridge as the panel and the diagnostic report see it."""
    config = info.get("config") or {}
    checks = {"availability": availability_on(config), "last_seen": last_seen_on(config)}
    return {
        "base": base,
        "version": info.get("version"),
        "restart_required": bool(info.get("restart_required")),
        "options": [{"key": key, "ok": checks[key], **OPTIONS[key]} for key in OPTIONS],
        "ok": all(checks.values()),
    }


class InstallationModule(AvantiumModule):
    key = "installation"

    async def async_start(self) -> None:
        self._listeners: list[Callable[[], None]] = []
        self._unsubs: list[CALLBACK_TYPE] = []
        self._infos: dict[str, dict[str, Any]] = {}
        self._responses: dict[str, dict[str, Any]] = {}
        self._mqtt = False
        self._stopped = False
        self.runtime.entry.async_create_background_task(self.hass, self._async_connect(), "avantium_installation_mqtt")

    async def _async_connect(self) -> None:
        """Wait for Home Assistant's MQTT connection, if there is one, then listen."""
        if "mqtt" not in self.hass.config.components and not self.hass.config_entries.async_entries("mqtt"):
            return
        from homeassistant.components import mqtt  # noqa: PLC0415 - only with MQTT

        try:
            if not await mqtt.async_wait_for_mqtt_client(self.hass) or self._stopped:
                return
            self._unsubs.append(await mqtt.async_subscribe(self.hass, INFO_TOPIC, self._on_info, encoding="utf-8"))
            self._unsubs.append(await mqtt.async_subscribe(self.hass, RESPONSE_TOPIC, self._on_response, encoding="utf-8"))
        except Exception as err:  # noqa: BLE001 - a missing check must never stop Avantium
            _LOGGER.warning("Installation : abonnement MQTT impossible (%s)", err)
            return
        self._mqtt = True
        self._notify()

    async def async_stop(self) -> None:
        self._stopped = True
        for unsub in self._unsubs:
            unsub()
        self._unsubs.clear()
        self._listeners.clear()

    def entities(self, platform: Platform) -> list[Entity]:
        return []

    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        self._listeners.append(listener)

        def remove() -> None:
            if listener in self._listeners:
                self._listeners.remove(listener)

        return remove

    def _notify(self) -> None:
        for listener in list(self._listeners):
            listener()

    @staticmethod
    def _base(topic: str, suffix: str) -> str:
        return topic[: -len(suffix)] if topic.endswith(suffix) else topic

    @callback
    def _on_info(self, msg: Any) -> None:
        try:
            info = json.loads(msg.payload)
        except (TypeError, ValueError):
            return
        # Only Zigbee2MQTT's bridge: a config block and a version.
        if not isinstance(info, dict) or not isinstance(info.get("config"), dict) or "version" not in info:
            return
        base = self._base(msg.topic, "/bridge/info")
        self._infos[base] = info
        self._notify()

    @callback
    def _on_response(self, msg: Any) -> None:
        try:
            data = json.loads(msg.payload)
        except (TypeError, ValueError):
            return
        if not isinstance(data, dict):
            return
        base = self._base(msg.topic, "/bridge/response/options")
        ok = data.get("status") == "ok"
        self._responses[base] = {
            "ok": ok,
            "error": None if ok else str(data.get("error") or "Zigbee2MQTT a refusé le changement"),
            "restart_required": bool((data.get("data") or {}).get("restart_required")),
            "at": dt_util.now().isoformat(),
        }
        self._notify()

    def zigbee2mqtt(self) -> list[dict[str, Any]]:
        """Every Zigbee2MQTT bridge seen, with its options checked."""
        return [
            {**bridge_status(base, info), "response": self._responses.get(base)}
            for base, info in sorted(self._infos.items())
        ]

    def snapshot(self) -> dict[str, Any]:
        return {"mqtt": self._mqtt, "zigbee2mqtt": self.zigbee2mqtt()}

    async def async_update(self, changes: dict[str, Any]) -> dict[str, Any]:
        action = changes.get("action")
        base = changes.get("base")
        if base not in self._infos:
            raise ValueError("Zigbee2MQTT introuvable sur ce sujet MQTT")
        from homeassistant.components import mqtt  # noqa: PLC0415 - only with MQTT

        if action == "enable_option":
            option = changes.get("option")
            if option not in OPTIONS:
                raise ValueError(f"Option inconnue : {option}")
            payload = {"options": option_payload(option, self._infos[base].get("version"))}
            await mqtt.async_publish(self.hass, f"{base}/bridge/request/options", json.dumps(payload))
            _LOGGER.info("Installation : option %s activée sur %s", option, base)
        elif action == "restart":
            await mqtt.async_publish(self.hass, f"{base}/bridge/request/restart", "")
            _LOGGER.info("Installation : redémarrage de Zigbee2MQTT demandé (%s)", base)
        else:
            raise ValueError(f"Action inconnue : {action}")
        self._responses.pop(base, None)
        return self.snapshot()
