"""Trace kept 48 h on disk, to find a bug after the fact.

Three rings, saved together in ``.storage/avantium.trace`` (not in backups):

- ``commands``  every light / cover command sent by a room, with its context id
                and the error if HA refused it;
- ``lamps``     every state change of a managed room's lamp (on, off,
                unavailable, effect), with who caused it: Avantium (the context
                of one of its commands), a user, or outside (device, other
                integration, power cut);
- ``errors``    warnings and errors logged by Avantium, and JavaScript errors
                of the panel and cards.

Never raises into the caller: a trace line must not break a decision.
"""

from __future__ import annotations

from collections import deque
from datetime import timedelta
import logging
from typing import Any

from homeassistant.core import CALLBACK_TYPE, Context, Event, HomeAssistant, callback
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

_LOGGER = logging.getLogger(__name__)

STORE_KEY = "avantium.trace"
STORE_VERSION = 1
SAVE_DELAY_S = 30
KEEP = timedelta(hours=48)
MAX = {"commands": 3000, "lamps": 3000, "errors": 300}
OWN_CONTEXTS = 500  # ids of the latest contexts used by Avantium's commands
PACKAGE_LOGGER = "custom_components.avantium"


class _Handler(logging.Handler):
    """Copies Avantium's own warnings and errors into the trace."""

    def __init__(self, trace: Trace) -> None:
        super().__init__(logging.WARNING)
        self._trace = trace

    def emit(self, record: logging.LogRecord) -> None:
        try:
            text = record.getMessage()
            if record.exc_info and record.exc_info[1] is not None:
                text = f"{text} ({type(record.exc_info[1]).__name__}: {record.exc_info[1]})"
            self._trace.error("serveur", text, level=record.levelname.lower(), where=record.name.replace(PACKAGE_LOGGER + ".", ""))
        except Exception:  # noqa: BLE001 - a log handler must never raise
            pass


class Trace:
    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self.rings: dict[str, deque[dict[str, Any]]] = {k: deque(maxlen=n) for k, n in MAX.items()}
        self._own: deque[str] = deque(maxlen=OWN_CONTEXTS)
        self._own_set: set[str] = set()
        self._store: Store[dict[str, Any]] = Store(hass, STORE_VERSION, STORE_KEY)
        self._handler = _Handler(self)
        self._unsub: CALLBACK_TYPE | None = None
        self._lamps: dict[str, str] = {}  # entity_id -> area_id
        self.started = dt_util.now()

    # ---------------------------------------------------------------- life
    async def async_start(self) -> None:
        try:
            data = await self._store.async_load() or {}
        except Exception:  # noqa: BLE001 - a broken trace file must not stop Avantium
            _LOGGER.warning("Trace de diagnostic illisible : repartie de zéro")
            data = {}
        limit = dt_util.now() - KEEP
        for key, ring in self.rings.items():
            for entry in data.get(key, []):
                at = dt_util.parse_datetime(entry.get("at", ""))
                if at is not None and at >= limit:
                    ring.append(entry)
        logging.getLogger(PACKAGE_LOGGER).addHandler(self._handler)
        self._unsub = self.hass.bus.async_listen("state_changed", self._on_state, event_filter=self._wanted)

    async def async_stop(self) -> None:
        logging.getLogger(PACKAGE_LOGGER).removeHandler(self._handler)
        if self._unsub:
            self._unsub()
            self._unsub = None
        await self._store.async_save(self._data())

    def _data(self) -> dict[str, Any]:
        return {key: list(ring) for key, ring in self.rings.items()}

    def _save(self) -> None:
        self._store.async_delay_save(self._data, SAVE_DELAY_S)

    def clear(self) -> None:
        for ring in self.rings.values():
            ring.clear()
        self._save()

    # -------------------------------------------------------------- inputs
    def watch_lamps(self, lamps: dict[str, str]) -> None:
        """Lamps of the managed rooms (entity_id -> area_id), followed from now on."""
        self._lamps = dict(lamps)

    def new_context(self) -> Context:
        """Context for one of Avantium's commands: its lamp changes are then ours."""
        ctx = Context()
        if len(self._own) == self._own.maxlen:
            self._own_set.discard(self._own[0])
        self._own.append(ctx.id)
        self._own_set.add(ctx.id)
        return ctx

    def command(self, area_id: str, entry: dict[str, Any], context: Context | None) -> dict[str, Any] | None:
        """Trace one command; the line is returned so a later refusal can be added to it."""
        try:
            line = {"area": area_id, **entry}
            if context is not None:
                line["ctx"] = context.id[-8:]
            line = _jsonable(line)
            self.rings["commands"].appendleft(line)
            self._save()
            return line
        except Exception:  # noqa: BLE001
            return None

    def error(self, source: str, text: str, *, level: str = "error", where: str | None = None, **extra: Any) -> None:
        try:
            line = {"at": dt_util.now().isoformat(), "source": source, "level": level, "text": str(text)[:2000]}
            if where:
                line["where"] = where
            line.update({k: str(v)[:500] for k, v in extra.items() if v})
            # The same message again and again: counted on the last line.
            last = self.rings["errors"][0] if self.rings["errors"] else None
            if last and last["text"] == line["text"] and last["source"] == source:
                last["count"] = last.get("count", 1) + 1
                last["last"] = line["at"]
            else:
                self.rings["errors"].appendleft(line)
            self._save()
        except Exception:  # noqa: BLE001
            pass

    @callback
    def _wanted(self, event_data: Any) -> bool:
        return event_data.get("entity_id") in self._lamps

    @callback
    def _on_state(self, event: Event) -> None:
        try:
            old, new = event.data.get("old_state"), event.data.get("new_state")
            if new is None:
                return
            before = old.state if old else None
            effect_old = old.attributes.get("effect") if old else None
            effect_new = new.attributes.get("effect")
            if before == new.state and effect_old == effect_new:
                return  # brightness / colour only: the commands already say it
            ctx = new.context
            if ctx.id in self._own_set or (ctx.parent_id and ctx.parent_id in self._own_set):
                who = "avantium"
            elif ctx.user_id:
                who = "utilisateur"
            else:
                who = "exterieur"
            bri = new.attributes.get("brightness")
            line = {
                "at": new.last_changed.isoformat(),
                "area": self._lamps.get(new.entity_id),
                "entity_id": new.entity_id,
                "from": before,
                "to": new.state,
                "who": who,
            }
            if isinstance(bri, (int, float)):
                line["pct"] = round(bri / 2.55)
            if effect_new != effect_old and effect_new:
                line["effect"] = effect_new
            if ctx.user_id:
                line["user"] = ctx.user_id[-8:]
            self.rings["lamps"].appendleft(line)
            self._save()
        except Exception:  # noqa: BLE001
            pass

    # ------------------------------------------------------------- outputs
    def snapshot(self, since: timedelta | None = None) -> dict[str, list[dict[str, Any]]]:
        if since is None:
            return self._data()
        limit = dt_util.now() - since

        def recent(entry: dict[str, Any]) -> bool:
            at = dt_util.parse_datetime(entry.get("at", ""))
            return at is not None and at >= limit

        return {key: [e for e in ring if recent(e)] for key, ring in self.rings.items()}


def _jsonable(value: Any) -> Any:
    if isinstance(value, dict):
        return {str(k): _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_jsonable(v) for v in value]
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)
