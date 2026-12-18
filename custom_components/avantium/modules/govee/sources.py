"""What Govee and UniFi know, read defensively. Read only: nothing here writes.

- Govee (HACS ``govee``, lasswellt/govee-homeassistant): devices from the
  device registry, identifiers ``("govee", "<8 bytes>")`` (the ``…_hub``
  device is left out); the IPs its LAN scan found in
  ``entry.runtime_data._lan_devices`` (private: may disappear, the page works
  without it; its ``.mac`` field is NOT the Wi-Fi MAC); the "Connection mode"
  sensor (unique id ``<identifier>_connection_mode``).
- UniFi (core ``unifi``): ``entry.runtime_data.api.clients`` = clients online
  now; ``api.clients_all`` = every known client, loaded when UniFi starts,
  used for a client that is offline. Not the ``device_tracker`` entities
  (disabled by default).
"""

from __future__ import annotations

from dataclasses import dataclass
import logging
from typing import Any

from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er

from ...core import govee as g

_LOGGER = logging.getLogger(__name__)

GOVEE = "govee"
UNIFI = "unifi"
LAN_TARGETS = "lan_targets"


@dataclass
class GoveeDevice:
    device_id: str  # Govee identifier, upper case
    ha_device_id: str
    name: str
    model: str | None


@dataclass
class Client:
    mac: str
    name: str
    hostname: str
    ip: str | None
    fixed_ip: str | None
    use_fixedip: bool
    online: bool
    last_seen: int | None

    @property
    def address(self) -> str | None:
        """Where it is now, or (offline) where its fixed IP puts it."""
        if self.online and self.ip:
            return self.ip
        return self.fixed_ip if self.use_fixedip and self.fixed_ip else self.ip

    @property
    def fixed(self) -> bool:
        """A fixed IP is set in UniFi and it is the address the client has."""
        address = self.address
        return bool(self.use_fixedip and self.fixed_ip and address == self.fixed_ip)


# ------------------------------------------------------------------ Govee
def govee_entries(hass: HomeAssistant) -> list[ConfigEntry]:
    return hass.config_entries.async_entries(GOVEE)


def govee_devices(hass: HomeAssistant, entry: ConfigEntry) -> list[GoveeDevice]:
    result: list[GoveeDevice] = []
    for device in dr.async_entries_for_config_entry(dr.async_get(hass), entry.entry_id):
        ident = next(
            (i[1] for i in device.identifiers if i[0] == GOVEE and not i[1].endswith("_hub") and g.is_device_id(i[1])),
            None,
        )
        if ident is None:
            continue
        result.append(GoveeDevice(ident.upper(), device.id, device.name_by_user or device.name or ident, device.model))
    return sorted(result, key=lambda d: d.name.lower())


def govee_seen_ips(entry: ConfigEntry) -> dict[str, str]:
    """IPs Govee's LAN transport holds, by identifier (private data: may be empty)."""
    try:
        lan = getattr(getattr(entry, "runtime_data", None), "_lan_devices", None) or {}
        return {str(k).upper(): str(v.ip) for k, v in dict(lan).items() if getattr(v, "ip", None)}
    except Exception:  # noqa: BLE001 - private structure of another integration
        _LOGGER.debug("Govee : IP vues par le scan illisibles", exc_info=True)
        return {}


def connection_mode(hass: HomeAssistant, device_id: str) -> tuple[str | None, str | None]:
    """(entity_id, state) of the device's "Connection mode" sensor."""
    entity_id = er.async_get(hass).async_get_entity_id("sensor", GOVEE, f"{device_id}_connection_mode") \
        or er.async_get(hass).async_get_entity_id("sensor", GOVEE, f"{device_id.lower()}_connection_mode")
    if entity_id is None:
        return None, None
    state = hass.states.get(entity_id)
    return entity_id, state.state if state else None


# ------------------------------------------------------------------ UniFi
def _text(raw: dict[str, Any], key: str) -> str:
    value = raw.get(key)
    return str(value).strip() if value else ""


def unifi_clients(hass: HomeAssistant) -> list[Client] | None:
    """Every UniFi client known, online ones first; None without UniFi loaded."""
    apis = []
    for entry in hass.config_entries.async_entries(UNIFI):
        if entry.state is not ConfigEntryState.LOADED:
            continue
        api = getattr(getattr(entry, "runtime_data", None), "api", None)
        if api is not None:
            apis.append(api)
    if not apis:
        return None
    found: dict[str, Client] = {}
    for api in apis:
        for attr, online in (("clients_all", False), ("clients", True)):  # online wins
            try:
                values = list(getattr(api, attr).values())
            except Exception:  # noqa: BLE001 - missing or not loaded
                continue
            for item in values:
                raw = dict(getattr(item, "raw", None) or {})
                try:
                    mac = g.normalize_mac(raw.get("mac") or getattr(item, "mac", ""))
                except g.GoveeError:
                    continue
                known = found.get(mac)
                if not online and known is not None:
                    continue
                # An online record without the fixed-IP fields keeps those of the full list.
                fixed_from = raw if "use_fixedip" in raw or known is None else {
                    "use_fixedip": known.use_fixedip, "fixed_ip": known.fixed_ip,
                }
                found[mac] = Client(
                    mac=mac,
                    name=_text(raw, "name") or (known.name if known else ""),
                    hostname=_text(raw, "hostname") or (known.hostname if known else ""),
                    ip=_text(raw, "ip") or _text(raw, "last_ip") or None,
                    fixed_ip=_text(fixed_from, "fixed_ip") or None,
                    use_fixedip=bool(fixed_from.get("use_fixedip")),
                    online=online,
                    last_seen=raw.get("last_seen") if isinstance(raw.get("last_seen"), int) else None,
                )
    return sorted(found.values(), key=lambda c: (not c.online, c.mac))
