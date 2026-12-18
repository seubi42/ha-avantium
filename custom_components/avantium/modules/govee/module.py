"""Govee module (Général › Installation › Govee).

Helps set the HACS "Govee Cloud Integration" (domain ``govee``) so that the
lamps are driven over the LAN: a reserved IP range, a table of the Govee
devices with their Wi-Fi MAC, IP and fixed-IP state (found in UniFi when it
is there, read only), and the ``lan_targets`` option built from them, to copy
or to apply in one click (Govee then reloads by itself).

Administrators only. Calculation in ``core/govee.py``.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
import logging
from typing import Any

from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.const import EVENT_STATE_CHANGED, Platform
from homeassistant.core import CALLBACK_TYPE, Event, callback
from homeassistant.helpers.entity import Entity
from homeassistant.util import dt as dt_util

from ...core import govee as g
from ...module import AvantiumModule
from . import sources
from .sources import LAN_TARGETS, Client, GoveeDevice

_LOGGER = logging.getLogger(__name__)

# After "Apply": how long Govee may take to come back, how often to look.
RELOAD_TIMEOUT_S = 90.0
POLL_S = 1.0
# Once loaded, time for its sensors to say how each lamp is reached.
SETTLE_S = 8.0
SUGGESTIONS = 3
MIN_SCORE = 0.2

DEVICE_KEYS = ("mac", "ip", "fixed", "direct", "excluded", "mac_source", "ip_source", "fixed_source", "online")
SOURCE_LABEL = {"unifi": "UniFi", "govee": "scan Govee", "lan_targets": "réglage Govee actuel", "manual": "saisie"}


class GoveeModule(AvantiumModule):
    key = "govee"

    async def async_start(self) -> None:
        self._listeners: list[Callable[[], None]] = []
        stored = self.runtime.store.section(self.key)
        self._first: str = str(stored.get("first") or "")
        self._last: str = str(stored.get("last") or "")
        self._entry_id: str | None = stored.get("entry_id") if isinstance(stored.get("entry_id"), str) else None
        self._devices: dict[str, dict[str, Any]] = {
            str(k).upper(): {key: v.get(key) for key in DEVICE_KEYS if key in v}
            for k, v in (stored.get("devices") or {}).items() if isinstance(v, dict)
        }
        self._previous: str | None = stored.get("previous") if isinstance(stored.get("previous"), str) else None
        self._applied: str | None = stored.get("applied") if isinstance(stored.get("applied"), str) else None
        self._suggestions: dict[str, list[dict[str, Any]]] = {}
        self._found: dict[str, str] = {}  # last discovery message per device
        self._apply: dict[str, Any] | None = None
        self._task: asyncio.Task | None = None
        self._mode_ids: set[str] = set()
        self._unsub: CALLBACK_TYPE = self.hass.bus.async_listen(
            EVENT_STATE_CHANGED, self._state_changed, event_filter=self._is_mode_sensor
        )

    async def async_stop(self) -> None:
        self._unsub()
        if self._task and not self._task.done():
            self._task.cancel()
        self._listeners.clear()

    def entities(self, platform: Platform) -> list[Entity]:
        return []

    # ------------------------------------------------------------- listeners
    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        self._listeners.append(listener)

        def remove() -> None:
            if listener in self._listeners:
                self._listeners.remove(listener)

        return remove

    def _notify(self) -> None:
        for listener in list(self._listeners):
            listener()

    @callback
    def _is_mode_sensor(self, event_data: Any) -> bool:
        return event_data.get("entity_id") in self._mode_ids

    @callback
    def _state_changed(self, _event: Event) -> None:
        self._notify()

    def _save(self) -> None:
        self.runtime.store.save_section(self.key, {
            "first": self._first, "last": self._last, "entry_id": self._entry_id,
            "devices": {k: dict(v) for k, v in sorted(self._devices.items())},
            "previous": self._previous, "applied": self._applied,
        })

    # ----------------------------------------------------------------- Govee
    def _entry(self) -> ConfigEntry | None:
        entries = sources.govee_entries(self.hass)
        return next((e for e in entries if e.entry_id == self._entry_id), None) or next(iter(entries), None)

    def _range(self) -> tuple[g.IpRange | None, str | None]:
        if not self._first and not self._last:
            return None, None
        try:
            return g.parse_range(self._first, self._last), None
        except g.GoveeError as err:
            return None, str(err)

    def _dev(self, device_id: str) -> dict[str, Any]:
        return self._devices.setdefault(device_id, {})

    def _lines(self, devices: list[GoveeDevice]) -> list[g.DeviceLine]:
        lines = []
        for device in devices:
            data = self._devices.get(device.device_id, {})
            lines.append(g.DeviceLine(
                device.device_id, data.get("ip") or None, bool(data.get("fixed")),
                data.get("direct", True) is not False, bool(data.get("excluded")),
            ))
        return lines

    def _known(self, device_id: str, devices: list[GoveeDevice]) -> GoveeDevice:
        device_id = str(device_id or "").upper()
        found = next((d for d in devices if d.device_id == device_id), None)
        if found is None:
            raise ValueError("Appareil Govee inconnu")
        return found

    def _generated(self, entry: ConfigEntry, devices: list[GoveeDevice]) -> dict[str, Any]:
        """The value to apply, and why it cannot be applied (if so)."""
        ip_range, range_error = self._range()
        lines = self._lines(devices)
        statuses = g.device_statuses(lines, ip_range)
        problems = [d for d in lines if statuses[d.device_id] in g.PROBLEMS]
        current = entry.options.get(LAN_TARGETS, "") or ""
        result: dict[str, Any] = {"value": None, "errors": [], "problems": len(problems), "can_apply": False, "reason": None}
        if ip_range is None:
            result["reason"] = range_error or "Indiquez d'abord la plage réservée aux Govee."
            return result
        try:
            value = g.build_lan_targets(ip_range, lines)
        except g.GoveeError as err:
            result["reason"] = str(err)
            return result
        result["value"] = value
        result["errors"] = g.validate_lan_targets(value, {d.device_id for d in devices})
        if result["errors"]:
            result["reason"] = "La valeur générée n'est pas valide : " + " ; ".join(result["errors"])
        elif problems:
            result["reason"] = f"{len(problems)} appareil(s) à corriger (ou à exclure) avant d'appliquer."
        elif value == current.strip():
            result["reason"] = "Govee utilise déjà cette valeur."
        elif entry.state is not ConfigEntryState.LOADED:
            result["reason"] = "Govee n'est pas chargé : appliquez quand il fonctionne."
        else:
            result["can_apply"] = True
        return result

    # ------------------------------------------------------------- discovery
    def _take(self, data: dict[str, Any], client: Client) -> None:
        data["mac"], data["mac_source"] = client.mac, "unifi"
        if client.address:
            data["ip"], data["ip_source"] = client.address, "unifi"
        data["fixed"], data["fixed_source"] = client.fixed, "unifi"
        data["online"] = client.online

    def _discover(self, device: GoveeDevice, entry: ConfigEntry) -> str:
        data = self._dev(device.device_id)
        self._suggestions.pop(device.device_id, None)
        clients = sources.unifi_clients(self.hass)
        # 1. Known MAC: UniFi by MAC.
        if data.get("mac") and clients is not None:
            client = next((c for c in clients if c.mac == data["mac"]), None)
            if client is not None:
                self._take(data, client)
                state = " (hors ligne : IP fixe d'UniFi)" if not client.online else ""
                return f"Trouvé dans UniFi par sa MAC{state}."
        # 2. An IP Govee already knows: UniFi by IP gives the MAC.
        ip, source = sources.govee_seen_ips(entry).get(device.device_id), "govee"
        if not ip and (override := g.parse_overrides(entry.options.get(LAN_TARGETS, "")).get(device.device_id)):
            ip, source = override[0], "lan_targets"
        if ip:
            client = next((c for c in clients or [] if c.ip == ip or (not c.online and c.fixed_ip == ip)), None)
            if client is not None:
                self._take(data, client)
                return f"IP connue de Govee ({SOURCE_LABEL[source]}), MAC trouvée dans UniFi."
            data["ip"], data["ip_source"] = ip, source
            if clients is None:
                return f"IP connue de Govee ({SOURCE_LABEL[source]}). Sans UniFi, vérifiez vous-même qu'elle est fixe."
            return f"IP connue de Govee ({SOURCE_LABEL[source]}), mais aucun client UniFi n'a cette IP."
        if clients is None:
            return "Govee ne connaît pas son IP et UniFi n'est pas là : saisissez la MAC et l'IP à la main."
        if data.get("mac"):
            return "Cette MAC n'est pas connue d'UniFi : vérifiez-la (étiquette ou appli Govee), ou effacez-la pour voir des propositions."
        # 3. Names that look alike: suggestions only, the user decides.
        scored = sorted(
            ((g.name_score(device.name, device.model, [c.name, c.hostname]), c) for c in clients),
            key=lambda sc: (-sc[0], sc[1].mac),
        )
        self._suggestions[device.device_id] = [
            {"mac": c.mac, "name": c.name or c.hostname or c.mac, "hostname": c.hostname, "ip": c.address,
             "fixed": c.fixed, "online": c.online, "score": score}
            for score, c in scored[:SUGGESTIONS] if score >= MIN_SCORE
        ]
        if self._suggestions[device.device_id]:
            return "Rien de sûr : choisissez le bon client UniFi parmi les propositions."
        return "Rien trouvé dans UniFi : saisissez la MAC Wi-Fi (étiquette ou appli Govee) puis relancez."

    # ----------------------------------------------------------------- apply
    async def _async_write(self, entry: ConfigEntry, value: str) -> None:
        """Write the option; Govee's update listener reloads it (only once)."""
        old_runtime = getattr(entry, "runtime_data", None)
        listening = entry.state is ConfigEntryState.LOADED
        self._apply = {"status": "reloading", "value": value, "at": dt_util.now().isoformat(), "message": None}
        self.hass.config_entries.async_update_entry(entry, options={**entry.options, LAN_TARGETS: value})
        if not listening:
            # Not loaded (failed setup): no update listener, so one reload here.
            self.hass.config_entries.async_schedule_reload(entry.entry_id)
        _LOGGER.info("Govee : option lan_targets mise à jour (%d éléments)", len(g.split_items(value)))
        self._task = self.runtime.entry.async_create_background_task(
            self.hass, self._async_wait_reload(entry, old_runtime), "avantium_govee_reload"
        )

    async def _async_wait_reload(self, entry: ConfigEntry, old_runtime: Any) -> None:
        loop = self.hass.loop
        end = loop.time() + RELOAD_TIMEOUT_S
        initial, moved = entry.state, False
        while loop.time() < end:
            await asyncio.sleep(POLL_S)
            runtime = getattr(entry, "runtime_data", None)
            moved = moved or entry.state is not initial
            if entry.state is ConfigEntryState.LOADED and runtime is not None and runtime is not old_runtime:
                break
            if moved and entry.state in (ConfigEntryState.SETUP_ERROR, ConfigEntryState.FAILED_UNLOAD):
                self._finish("error", "Govee n'a pas redémarré : voir le journal de Home Assistant. « Revenir à la valeur précédente » reste possible.")
                return
            self._notify()
        else:
            self._finish("timeout", "Govee n'est pas revenu au bout de 90 s : regardez son état dans Appareils et services.")
            return
        self._apply = {**(self._apply or {}), "status": "settling"}
        self._notify()
        await asyncio.sleep(SETTLE_S)
        self._finish("done", None)

    def _finish(self, status: str, message: str | None) -> None:
        self._apply = {**(self._apply or {}), "status": status, "message": message, "done_at": dt_util.now().isoformat()}
        self._notify()

    # ----------------------------------------------------------------- panel
    def snapshot(self) -> dict[str, Any]:
        entries = sources.govee_entries(self.hass)
        entry = self._entry()
        ip_range, range_error = self._range()
        base: dict[str, Any] = {
            "range": {
                "first": self._first, "last": self._last, "error": range_error,
                "size": ip_range.size if ip_range else None,
                "blocks": [str(b) for b in ip_range.blocks()] if ip_range else [],
                "missed": [str(ip) for ip in ip_range.missed()] if ip_range else [],
            },
            "entries": [{"entry_id": e.entry_id, "title": e.title, "state": e.state.value} for e in entries],
            "unifi": None,
            "apply": self._apply,
            "previous": self._previous,
        }
        if entry is None:
            return {**base, "govee": "missing", "devices": []}
        clients = sources.unifi_clients(self.hass)
        base["unifi"] = None if clients is None else {"clients": len(clients), "online": sum(c.online for c in clients)}
        base["entry_id"] = entry.entry_id
        if entry.state is not ConfigEntryState.LOADED and not (self._apply and self._apply["status"] in ("reloading", "settling")):
            base["govee"] = "not_loaded"
        else:
            base["govee"] = "loaded" if entry.state is ConfigEntryState.LOADED else "reloading"
        devices = sources.govee_devices(self.hass, entry)
        lines = {d.device_id: d for d in self._lines(devices)}
        statuses = g.device_statuses(list(lines.values()), ip_range)
        seen = sources.govee_seen_ips(entry)
        ip_counts: dict[str, int] = {}
        rows = []
        self._mode_ids = set()
        for device in devices:
            data = self._devices.get(device.device_id, {})
            line = lines[device.device_id]
            mode_entity, mode = sources.connection_mode(self.hass, device.device_id)
            if mode_entity:
                self._mode_ids.add(mode_entity)
            status = statuses[device.device_id]
            if line.ip and not line.excluded:
                ip_counts[line.ip] = ip_counts.get(line.ip, 0) + 1
            rows.append({
                "device_id": device.device_id, "ha_device_id": device.ha_device_id,
                "name": device.name, "model": device.model,
                "mac": data.get("mac"), "mac_source": data.get("mac_source"),
                "ip": line.ip, "ip_source": data.get("ip_source"),
                "fixed": line.fixed, "fixed_source": data.get("fixed_source"),
                "online": data.get("online"),
                "direct": line.direct, "excluded": line.excluded,
                "govee_ip": seen.get(device.device_id),
                "mode": mode, "mode_entity": mode_entity,
                "status": status, "status_label": g.STATUS_LABEL[status],
                "message": g.status_message(status, ip_range),
                "found": self._found.get(device.device_id),
                "suggestions": self._suggestions.get(device.device_id, []),
            })
        current = entry.options.get(LAN_TARGETS, "") or ""
        generated = self._generated(entry, devices)
        foreign = g.foreign_items(current, self._applied)
        return {
            **base,
            "devices": rows,
            "generated": generated,
            "current": {
                "value": current, "off": g.is_off(current), "foreign": foreign,
                "differs": generated["value"] is not None and generated["value"] != current.strip(),
            },
        }

    async def async_update(self, changes: dict[str, Any]) -> dict[str, Any]:
        action = changes.get("action")
        entry = self._entry()
        if action == "set_range":
            first, last = str(changes.get("first") or "").strip(), str(changes.get("last") or "").strip()
            if first or last:
                ip_range = g.parse_range(first, last)
                first, last = str(ip_range.first), str(ip_range.last)
            self._first, self._last = first, last
        elif action == "set_entry":
            if changes.get("entry_id") not in {e.entry_id for e in sources.govee_entries(self.hass)}:
                raise ValueError("Compte Govee introuvable")
            self._entry_id = changes["entry_id"]
        else:
            if entry is None:
                raise ValueError("L'intégration Govee n'est pas installée")
            devices = sources.govee_devices(self.hass, entry)
            if action == "set_device":
                device = self._known(changes.get("device_id"), devices)
                self._set_device(self._dev(device.device_id), changes)
            elif action == "discover":
                device = self._known(changes.get("device_id"), devices)
                self._found[device.device_id] = self._discover(device, entry)
            elif action == "discover_all":
                for device in devices:
                    if not self._devices.get(device.device_id, {}).get("excluded"):
                        self._found[device.device_id] = self._discover(device, entry)
            elif action == "confirm_match":
                device = self._known(changes.get("device_id"), devices)
                mac = g.normalize_mac(changes.get("mac"))
                client = next((c for c in sources.unifi_clients(self.hass) or [] if c.mac == mac), None)
                if client is None:
                    raise ValueError("Client UniFi introuvable")
                self._take(self._dev(device.device_id), client)
                self._suggestions.pop(device.device_id, None)
                self._found[device.device_id] = "Associé au client UniFi choisi."
            elif action == "dismiss_suggestions":
                self._suggestions.pop(str(changes.get("device_id") or "").upper(), None)
            elif action == "apply":
                await self._async_apply(entry, devices, changes)
            elif action == "revert":
                await self._async_revert(entry, changes)
            else:
                raise ValueError(f"Action inconnue : {action}")
        self._save()
        self._notify()
        return self.snapshot()

    def _set_device(self, data: dict[str, Any], changes: dict[str, Any]) -> None:
        if "mac" in changes:
            mac = str(changes.get("mac") or "").strip()
            data["mac"] = g.normalize_mac(mac) if mac else None
            data["mac_source"] = "manual" if mac else None
        if "ip" in changes:
            ip = str(changes.get("ip") or "").strip()
            data["ip"] = str(g.parse_ip(ip)) if ip else None
            data["ip_source"] = "manual" if ip else None
            data.pop("online", None)
        if "fixed" in changes:
            data["fixed"], data["fixed_source"] = bool(changes["fixed"]), "manual"
        if "direct" in changes:
            data["direct"] = bool(changes["direct"])
        if "excluded" in changes:
            data["excluded"] = bool(changes["excluded"])

    def _busy(self) -> bool:
        return bool(self._apply and self._apply.get("status") in ("reloading", "settling"))

    def _check_foreign(self, entry: ConfigEntry, changes: dict[str, Any]) -> None:
        current = entry.options.get(LAN_TARGETS, "") or ""
        if g.foreign_items(current, self._applied) and not changes.get("replace_foreign"):
            raise ValueError("La valeur actuelle de Govee contient des éléments qu'Avantium n'a pas créés : confirmez le remplacement.")

    async def _async_apply(self, entry: ConfigEntry, devices: list[GoveeDevice], changes: dict[str, Any]) -> None:
        if self._busy():
            raise ValueError("Govee est en train de redémarrer : patientez.")
        generated = self._generated(entry, devices)
        if not generated["can_apply"]:
            raise ValueError(generated["reason"] or "Rien à appliquer")
        if changes.get("value") != generated["value"]:
            raise ValueError("Les réglages ont changé entre-temps : relisez la valeur puis réessayez.")
        self._check_foreign(entry, changes)
        self._previous = entry.options.get(LAN_TARGETS, "") or ""
        self._applied = generated["value"]
        await self._async_write(entry, generated["value"])

    async def _async_revert(self, entry: ConfigEntry, changes: dict[str, Any]) -> None:
        if self._busy():
            raise ValueError("Govee est en train de redémarrer : patientez.")
        if self._previous is None:
            raise ValueError("Aucune valeur précédente à remettre")
        current = entry.options.get(LAN_TARGETS, "") or ""
        if self._previous.strip() == current.strip():
            raise ValueError("Govee utilise déjà la valeur précédente")
        if not g.is_off(self._previous) and (errors := g.validate_lan_targets(
            self._previous, {d.device_id for d in sources.govee_devices(self.hass, entry)}
        )):
            raise ValueError("La valeur précédente n'est plus valide : " + " ; ".join(errors))
        target, self._previous = self._previous, current
        await self._async_write(entry, target)
