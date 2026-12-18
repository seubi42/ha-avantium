"""Général › Installation › Govee: devices, UniFi lookup, apply and revert of lan_targets.

Govee and UniFi are faked with config entries shaped like the real ones
(registry identifiers, ``runtime_data``). Fictitious MAC, identifiers and IPs only.
"""

from __future__ import annotations

from datetime import timedelta
from types import SimpleNamespace

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    MockModule,
    async_fire_time_changed,
    async_mock_service,
    mock_integration,
)
from homeassistant.util import dt as dt_util

from custom_components.avantium.modules.govee import module as govee_module

from .test_engine import _setup
from .test_integration import entry  # noqa: F401
from .test_rooms import _ws as _rooms_ws, house  # noqa: F401

ID_A = "AA:BB:CC:DD:EE:FF:00:11"
ID_B = "AA:BB:CC:DD:EE:FF:00:22"
MAC_A = "02:00:00:00:00:0a"
MAC_B = "02:00:00:00:00:0b"
RANGE = ("192.0.2.150", "192.0.2.175")
BASE = "192.0.2.150/31,192.0.2.152/29,192.0.2.160/28,192.0.2.152,192.0.2.160"


@pytest.fixture(autouse=True)
def fast_reload(monkeypatch):
    monkeypatch.setattr(govee_module, "POLL_S", 0.01)
    monkeypatch.setattr(govee_module, "SETTLE_S", 0)


class FakeGovee:
    """A Govee entry: two lamps, a hub, the Connection mode sensors and the
    update listener of the real integration (reload only on an options change)."""

    def __init__(self, hass: HomeAssistant, options: dict | None = None) -> None:
        self.hass = hass
        self.reloads = 0
        self.entry = MockConfigEntry(domain="govee", title="Govee", options={"poll_interval": 60, **(options or {})})
        self.entry.add_to_hass(hass)
        dev = dr.async_get(hass)
        ent = er.async_get(hass)
        for ident, name, model in ((ID_A, "Plafonnier Salon", "H1270"), (ID_B, "Lampe de table", "H6022")):
            device = dev.async_get_or_create(config_entry_id=self.entry.entry_id, identifiers={("govee", ident)}, name=name, model=model)
            ent.async_get_or_create("sensor", "govee", f"{ident}_connection_mode", device_id=device.id,
                                    config_entry=self.entry, suggested_object_id=f"{name}_connection_mode")
        dev.async_get_or_create(config_entry_id=self.entry.entry_id, identifiers={("govee", f"{self.entry.entry_id}_hub")}, name="Govee hub")
        self.lan = {ID_A: SimpleNamespace(ip="192.0.2.150", mac="ignored")}
        self._load()
        self.entry.add_update_listener(self._listener)

    def _load(self) -> None:
        self.entry.runtime_data = SimpleNamespace(_lan_devices=dict(self.lan), options_snapshot=dict(self.entry.options))
        self.entry.mock_state(self.hass, ConfigEntryState.LOADED)
        self.set_modes("mqtt")

    def set_modes(self, mode: str) -> None:
        for ident in (ID_A, ID_B):
            entity_id = er.async_get(self.hass).async_get_entity_id("sensor", "govee", f"{ident}_connection_mode")
            self.hass.states.async_set(entity_id, mode)

    async def _listener(self, hass, entry) -> None:
        if entry.runtime_data.options_snapshot == dict(entry.options):
            return
        self.reloads += 1
        entry.mock_state(hass, ConfigEntryState.NOT_LOADED)
        self._load()
        self.set_modes("lan")


def fake_unifi(hass: HomeAssistant, online: list[dict], known: list[dict] | None = None) -> MockConfigEntry:
    def handler(rows):
        return {r["mac"]: SimpleNamespace(raw=r, mac=r["mac"]) for r in rows}

    async def _unload(_hass, _entry):
        return True

    mock_integration(hass, MockModule("unifi", async_unload_entry=_unload))  # no aiounifi needed
    entry = MockConfigEntry(domain="unifi", title="UniFi")
    entry.add_to_hass(hass)
    entry.runtime_data = SimpleNamespace(api=SimpleNamespace(clients=handler(online), clients_all=handler((known or []) + online)))
    entry.mock_state(hass, ConfigEntryState.LOADED)
    return entry


async def _ws(client, **msg):
    await client.send_json_auto_id(msg)
    return await client.receive_json()


async def _update(client, ok=True, **changes):
    msg = await _ws(client, type="avantium/module/update", module="govee", changes=changes)
    assert msg["success"] is ok, msg
    return msg["result"] if ok else msg["error"]["message"]


async def _snap(client):
    msg = await _ws(client, type="avantium/module/get", module="govee")
    assert msg["success"], msg
    return msg["result"]


def _row(snap, ident):
    return next(d for d in snap["devices"] if d["device_id"] == ident)


async def test_without_govee(hass: HomeAssistant, entry, hass_ws_client) -> None:  # noqa: F811
    client = await hass_ws_client(hass)
    snap = await _snap(client)
    assert snap["govee"] == "missing" and snap["devices"] == []
    assert await _update(client, False, action="discover_all") == "L'intégration Govee n'est pas installée"
    # The range can be set before Govee is there, and it is checked.
    snap = await _update(client, action="set_range", first=RANGE[0], last=RANGE[1])
    assert snap["range"]["blocks"] == ["192.0.2.150/31", "192.0.2.152/29", "192.0.2.160/28"]
    assert "256 au maximum" in await _update(client, False, action="set_range", first="198.51.100.0", last="198.51.101.0")


async def test_not_loaded(hass: HomeAssistant, entry, hass_ws_client) -> None:  # noqa: F811
    govee = MockConfigEntry(domain="govee", title="Govee")
    govee.add_to_hass(hass)
    govee.mock_state(hass, ConfigEntryState.SETUP_ERROR)
    client = await hass_ws_client(hass)
    assert (await _snap(client))["govee"] == "not_loaded"


async def test_devices_without_unifi(hass: HomeAssistant, entry, hass_ws_client) -> None:  # noqa: F811
    govee = FakeGovee(hass)
    client = await hass_ws_client(hass)
    await _update(client, action="set_range", first=RANGE[0], last=RANGE[1])
    snap = await _snap(client)
    assert snap["govee"] == "loaded" and snap["unifi"] is None
    assert [d["device_id"] for d in snap["devices"]] == [ID_B, ID_A]  # hub left out, sorted by name
    a = _row(snap, ID_A)
    assert a["govee_ip"] == "192.0.2.150" and a["mode"] == "mqtt" and a["status"] == "unknown_ip"

    # Discover: Govee's IP is taken, no MAC without UniFi.
    snap = await _update(client, action="discover", device_id=ID_A)
    a = _row(snap, ID_A)
    assert a["ip"] == "192.0.2.150" and a["ip_source"] == "govee" and a["mac"] is None
    assert a["status"] == "not_fixed" and "Sans UniFi" in a["found"]
    snap = await _update(client, action="discover", device_id=ID_B)
    assert "à la main" in _row(snap, ID_B)["found"]

    # By hand: MAC, IP, fixed. Wrong values are refused.
    assert "MAC" in await _update(client, False, action="set_device", device_id=ID_A, mac=ID_A)
    assert "IPv4" in await _update(client, False, action="set_device", device_id=ID_A, ip="192.0.2.300")
    snap = await _update(client, action="set_device", device_id=ID_A, mac="02-00-00-00-00-0A", fixed=True)
    assert _row(snap, ID_A)["mac"] == MAC_A and _row(snap, ID_A)["status"] == "ok"
    snap = await _update(client, action="set_device", device_id=ID_B, ip="192.0.2.150", fixed=True)
    assert _row(snap, ID_B)["status"] == "duplicate"
    assert not snap["generated"]["can_apply"] and "à corriger" in snap["generated"]["reason"]
    snap = await _update(client, action="set_device", device_id=ID_B, excluded=True)
    assert snap["generated"]["value"] == f"{BASE},{ID_A}=192.0.2.150!"
    assert snap["generated"]["can_apply"] and snap["current"]["differs"]
    snap = await _update(client, action="set_device", device_id=ID_A, direct=False)
    assert snap["generated"]["value"].endswith(f"{ID_A}=192.0.2.150")
    assert govee.reloads == 0


async def test_discovery_with_unifi(hass: HomeAssistant, entry, hass_ws_client) -> None:  # noqa: F811
    FakeGovee(hass)
    fake_unifi(hass, online=[
        {"mac": MAC_A, "name": "", "hostname": "ihoment_H1270_X", "ip": "192.0.2.150", "use_fixedip": True, "fixed_ip": "192.0.2.150"},
        {"mac": "02:00:00:00:00:99", "name": "Imprimante", "ip": "192.0.2.20"},
    ], known=[
        {"mac": MAC_B, "name": "Lampe de table", "use_fixedip": True, "fixed_ip": "192.0.2.151", "last_seen": 1},
    ])
    client = await hass_ws_client(hass)
    await _update(client, action="set_range", first=RANGE[0], last=RANGE[1])

    # Step 2: the IP Govee found gives the MAC.
    snap = await _update(client, action="discover", device_id=ID_A)
    a = _row(snap, ID_A)
    assert (a["mac"], a["ip"], a["fixed"], a["status"]) == (MAC_A, "192.0.2.150", True, "ok")
    assert snap["unifi"] == {"clients": 3, "online": 2}

    # Step 3: names only suggest, nothing is linked.
    snap = await _update(client, action="discover", device_id=ID_B)
    b = _row(snap, ID_B)
    assert b["mac"] is None and b["ip"] is None
    assert b["suggestions"][0]["mac"] == MAC_B and not b["suggestions"][0]["online"]
    assert "Imprimante" not in [s["name"] for s in b["suggestions"]]
    snap = await _update(client, action="confirm_match", device_id=ID_B, mac=MAC_B)
    b = _row(snap, ID_B)
    assert (b["mac"], b["ip"], b["fixed"], b["online"], b["suggestions"]) == (MAC_B, "192.0.2.151", True, False, [])

    # Step 1: a known MAC is looked up again (offline: its fixed IP).
    snap = await _update(client, action="discover_all")
    assert "hors ligne" in _row(snap, ID_B)["found"] and _row(snap, ID_B)["status"] == "ok"
    assert snap["generated"]["value"] == f"{BASE},{ID_B}=192.0.2.151!,{ID_A}=192.0.2.150!"


async def test_apply_keeps_options_reloads_once_and_reverts(hass: HomeAssistant, entry, hass_ws_client) -> None:  # noqa: F811
    govee = FakeGovee(hass, options={"lan_targets": ""})
    client = await hass_ws_client(hass)
    await _update(client, action="set_range", first=RANGE[0], last=RANGE[1])
    await _update(client, action="set_device", device_id=ID_A, ip="192.0.2.150", fixed=True)
    snap = await _update(client, action="set_device", device_id=ID_B, ip="192.0.2.151", fixed=True, direct=False)
    value = snap["generated"]["value"]
    assert value == f"{BASE},{ID_B}=192.0.2.151,{ID_A}=192.0.2.150!"

    assert "changé" in await _update(client, False, action="apply", value=value + ",x")
    snap = await _update(client, action="apply", value=value)
    assert snap["apply"]["status"] in ("reloading", "settling", "done")
    await hass.async_block_till_done(wait_background_tasks=True)
    assert govee.entry.options == {"poll_interval": 60, "lan_targets": value}  # other options kept
    assert govee.reloads == 1
    snap = await _snap(client)
    assert snap["apply"]["status"] == "done"
    assert {d["mode"] for d in snap["devices"]} == {"lan"}
    assert snap["previous"] == "" and snap["current"]["foreign"] == [] and not snap["current"]["differs"]
    assert not snap["generated"]["can_apply"] and "déjà" in snap["generated"]["reason"]

    # Back to the previous value: one more reload, and the way back again.
    await _update(client, action="revert")
    await hass.async_block_till_done(wait_background_tasks=True)
    assert govee.entry.options["lan_targets"] == "" and govee.reloads == 2
    snap = await _snap(client)
    assert snap["previous"] == value and snap["generated"]["can_apply"]


async def test_foreign_value_needs_confirmation(hass: HomeAssistant, entry, hass_ws_client) -> None:  # noqa: F811
    govee = FakeGovee(hass, options={"lan_targets": "off"})
    client = await hass_ws_client(hass)
    await _update(client, action="set_range", first=RANGE[0], last=RANGE[1])
    await _update(client, action="set_device", device_id=ID_A, ip="192.0.2.150", fixed=True)
    snap = await _update(client, action="set_device", device_id=ID_B, excluded=True)
    assert snap["current"]["off"] and snap["current"]["foreign"] == ["off"]
    value = snap["generated"]["value"]
    assert "confirmez" in await _update(client, False, action="apply", value=value)
    assert govee.entry.options["lan_targets"] == "off"
    await _update(client, action="apply", value=value, replace_foreign=True)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert govee.entry.options["lan_targets"] == value and govee.reloads == 1


async def test_reload_that_never_ends(hass: HomeAssistant, entry, hass_ws_client, monkeypatch) -> None:  # noqa: F811
    monkeypatch.setattr(govee_module, "RELOAD_TIMEOUT_S", 0.05)
    govee = FakeGovee(hass)
    govee._listener = None
    govee.entry.update_listeners.clear()  # the reload never comes
    client = await hass_ws_client(hass)
    await _update(client, action="set_range", first=RANGE[0], last=RANGE[1])
    await _update(client, action="set_device", device_id=ID_A, ip="192.0.2.150", fixed=True)
    snap = await _update(client, action="set_device", device_id=ID_B, excluded=True)
    await _update(client, action="apply", value=snap["generated"]["value"])
    await hass.async_block_till_done(wait_background_tasks=True)
    snap = await _snap(client)
    assert snap["apply"]["status"] == "timeout" and "90 s" in snap["apply"]["message"]


async def test_admin_only(hass: HomeAssistant, entry, hass_ws_client, hass_admin_user) -> None:  # noqa: F811
    FakeGovee(hass)
    hass_admin_user.groups = []
    client = await hass_ws_client(hass)
    msg = await _ws(client, type="avantium/module/get", module="govee")
    assert not msg["success"] and msg["error"]["code"] == "unauthorized"
    msg = await _ws(client, type="avantium/module/update", module="govee", changes={"action": "revert"})
    assert not msg["success"] and msg["error"]["code"] == "unauthorized"


async def test_backup_has_govee_settings(hass: HomeAssistant, entry, hass_ws_client) -> None:  # noqa: F811
    FakeGovee(hass)
    client = await hass_ws_client(hass)
    await _update(client, action="set_range", first=RANGE[0], last=RANGE[1])
    await _update(client, action="set_device", device_id=ID_A, ip="192.0.2.150", fixed=True)
    msg = await _ws(client, type="avantium/module/update", module="backup", changes={"action": "export"})
    assert msg["success"], msg
    backup = msg["result"]["backup"]
    assert backup["sections"]["govee"]["first"] == RANGE[0]
    assert backup["summary"]["govee_devices"] == 1 and "govee" in backup["summary"]["parts"]


async def test_room_survives_the_reload_gap(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    """Govee reloading = its lamps unavailable for ~20 s: the room carries on,
    sends its light again when the lamp is back, and never flags it unreachable."""
    on = async_mock_service(hass, "light", "turn_on")
    off = async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "off", {"device_class": "occupancy"})
    prime, ids = await _setup(hass, house, client)
    await _rooms_ws(client, action="power", area_id=prime.id, on=True)
    await hass.async_block_till_done()
    lamp = ids["bedside"]
    attrs = {"supported_color_modes": ["color_temp"], "brightness": 100, "friendly_name": "Chevet"}
    hass.states.async_set(lamp, "on", attrs)
    await hass.async_block_till_done()
    count = len(on)
    hass.states.async_set(lamp, "unavailable", {"friendly_name": "Chevet"})
    freezer.tick(timedelta(seconds=25))
    async_fire_time_changed(hass, dt_util.utcnow())
    await hass.async_block_till_done()
    hass.states.async_set(lamp, "on", attrs)
    await hass.async_block_till_done()
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=2))
    await hass.async_block_till_done()
    assert [c for c in on[count:] if c.data["entity_id"] == lamp]  # light sent again
    assert hass.states.get("light.prime_eclairage").state == "on"
    assert entry.runtime_data.modules["rooms"].unreachable_room(prime.id) == []

    # Room off: a lamp coming back lit is switched off.
    await _rooms_ws(client, action="power", area_id=prime.id, on=False)
    await hass.async_block_till_done()
    hass.states.async_set(lamp, "off", attrs)
    await hass.async_block_till_done()
    freezer.tick(timedelta(seconds=30))
    async_fire_time_changed(hass, dt_util.utcnow())
    await hass.async_block_till_done()
    count = len(off)
    hass.states.async_set(lamp, "unavailable", {})
    await hass.async_block_till_done()
    hass.states.async_set(lamp, "on", attrs)
    await hass.async_block_till_done()
    assert [c for c in off[count:] if c.data["entity_id"] == lamp]
