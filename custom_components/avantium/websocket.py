"""Websocket API used by the Avantium panel.

Administrators can do everything. Other users only get what each module
declares for everyday use (reading rooms, dimmer, room preferences…): the
check is done here, on the server, not only by hiding buttons.
"""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback

from .const import DOMAIN
from .module import AvantiumModule

_REGISTERED = f"{DOMAIN}_websocket_registered"
PUSH_GAP_S = 0.5  # at most two "changed" pushes a second per subscription


@callback
def async_register_websocket_commands(hass: HomeAssistant) -> None:
    """Register the commands once per HA run (they survive entry reloads)."""
    if hass.data.get(_REGISTERED):
        return
    hass.data[_REGISTERED] = True
    websocket_api.async_register_command(hass, ws_info)
    websocket_api.async_register_command(hass, ws_module_get)
    websocket_api.async_register_command(hass, ws_module_subscribe)
    websocket_api.async_register_command(hass, ws_module_update)
    websocket_api.async_register_command(hass, ws_module_preview)
    websocket_api.async_register_command(hass, ws_room_history)
    websocket_api.async_register_command(hass, ws_client_error)


def _unauthorized(connection, msg) -> None:
    connection.send_error(msg["id"], "unauthorized", "Réservé aux administrateurs")


def _module(hass: HomeAssistant, connection, msg) -> AvantiumModule | None:
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    if not entries:
        connection.send_error(msg["id"], "not_loaded", "Avantium n'est pas chargé")
        return None
    module = entries[0].runtime_data.modules.get(msg["module"])
    if module is None:
        connection.send_error(msg["id"], "unknown_module", f"Module inconnu : {msg['module']}")
    return module


@websocket_api.websocket_command({vol.Required("type"): "avantium/info"})
@callback
def ws_info(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """Version, modules this user can read, and whether they are an admin."""
    from .const import VERSION

    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    admin = connection.user.is_admin
    modules = (
        [key for key, module in entries[0].runtime_data.modules.items() if module.allowed(admin)]
        if entries else []
    )
    connection.send_result(msg["id"], {"version": VERSION, "modules": modules, "is_admin": admin})


@websocket_api.websocket_command(
    {vol.Required("type"): "avantium/module/get", vol.Required("module"): str}
)
@callback
def ws_module_get(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    if module := _module(hass, connection, msg):
        if not module.allowed(connection.user.is_admin):
            _unauthorized(connection, msg)
            return
        connection.send_result(msg["id"], module.for_user(module.snapshot(), connection.user.id))


@websocket_api.websocket_command(
    {vol.Required("type"): "avantium/module/subscribe", vol.Required("module"): str}
)
@callback
def ws_module_subscribe(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """Tell the panel and the cards when a module's data changed, so they reload it.

    Only a bare "changed" event is sent, at most twice a second: the client then
    asks for the snapshot it is allowed to read. The first change goes out at
    once (no waiting); the ones that follow within half a second are merged.
    """
    module = _module(hass, connection, msg)
    if module is None:
        return
    if not module.allowed(connection.user.is_admin):
        _unauthorized(connection, msg)
        return
    add_listener = getattr(module, "add_listener", None)
    if add_listener is None:
        connection.send_error(msg["id"], "not_supported", "Ce module ne signale pas ses changements")
        return
    pending: list[Any] = []
    last = [0.0]

    @callback
    def _send() -> None:
        pending.clear()
        last[0] = hass.loop.time()
        connection.send_message(websocket_api.event_message(msg["id"], {"changed": True}))

    @callback
    def _changed() -> None:
        if pending:
            return
        wait = last[0] + PUSH_GAP_S - hass.loop.time()
        if wait <= 0:
            _send()
        else:
            pending.append(hass.loop.call_later(wait, _send))

    remove = add_listener(_changed)

    @callback
    def _unsubscribe() -> None:
        remove()
        for handle in pending:
            handle.cancel()
        pending.clear()

    connection.subscriptions[msg["id"]] = _unsubscribe
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): "avantium/module/update",
        vol.Required("module"): str,
        vol.Required("changes"): dict,
    }
)
@websocket_api.async_response
async def ws_module_update(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    if module := _module(hass, connection, msg):
        if not module.allowed(connection.user.is_admin, msg["changes"]):
            _unauthorized(connection, msg)
            return
        changes = msg["changes"]
        if changes.get("action") in module.user_scoped_actions:
            # Always the sender's own id, never one sent by the client.
            changes = {**changes, "user_id": connection.user.id}
        try:
            result = await module.async_update(changes)
        except ValueError as err:
            connection.send_error(msg["id"], "invalid", str(err))
            return
        connection.send_result(msg["id"], module.for_user(result, connection.user.id) if isinstance(result, dict) else result)


@websocket_api.require_admin
@websocket_api.websocket_command(
    {
        vol.Required("type"): "avantium/module/preview",
        vol.Required("module"): str,
        vol.Required("changes"): dict,
    }
)
@callback
def ws_module_preview(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """Curve with unsaved changes: the panel redraws while a slider moves."""
    if module := _module(hass, connection, msg):
        try:
            result = module.preview(msg["changes"])
        except ValueError as err:
            connection.send_error(msg["id"], "invalid", str(err))
            return
        connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {vol.Required("type"): "avantium/room/history", vol.Required("area_id"): str}
)
@callback
def ws_room_history(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """A room's Historique ("pourquoi la lumière a fait ça"), for every user."""
    module = _module(hass, connection, {**msg, "module": "rooms"})
    if module is None:
        return
    if not module.allowed(connection.user.is_admin):
        _unauthorized(connection, msg)
        return
    try:
        connection.send_result(msg["id"], module.history(msg["area_id"]))
    except ValueError as err:
        connection.send_error(msg["id"], "not_managed", str(err))


@websocket_api.websocket_command(
    {
        vol.Required("type"): "avantium/diagnostic/client_error",
        vol.Required("message"): str,
        vol.Optional("where"): str,
        vol.Optional("stack"): str,
        vol.Optional("page"): str,
    }
)
@callback
def ws_client_error(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    """A JavaScript error of the panel or a card, kept in the diagnostic trace (any user)."""
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    diagnostic = entries[0].runtime_data.modules.get("diagnostic") if entries else None
    trace = getattr(diagnostic, "trace_log", None)
    if trace is not None:
        trace.error("panneau", msg["message"][:1000], where=msg.get("where"), stack=msg.get("stack", "")[:1500],
                    page=msg.get("page"), admin="oui" if connection.user.is_admin else "non")
    connection.send_result(msg["id"])
