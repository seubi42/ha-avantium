"""Contract of an AVANTIUM feature module.

A module is one self-contained feature: natural light today, rooms, sleep or
shutters tomorrow. Each module owns its settings, its runtime state, its
entities and its panel API. The runtime only starts, stops and collects them,
so adding a feature never means touching the others.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import TYPE_CHECKING, Any

from homeassistant.const import Platform
from homeassistant.helpers.entity import Entity

if TYPE_CHECKING:
    from .runtime import AvantiumRuntime


class AvantiumModule(ABC):
    """Base class of every feature module."""

    #: Stable key, used for storage, websocket commands and the panel tab.
    key: str
    #: Non-admin users may read the snapshot (default: administrators only).
    user_readable: bool = False
    #: ``changes["action"]`` values non-admin users may send (everyday use).
    user_actions: frozenset[str] = frozenset()
    #: Actions done for the sender: the websocket adds ``changes["user_id"]``.
    user_scoped_actions: frozenset[str] = frozenset()

    def allowed(self, is_admin: bool, changes: dict[str, Any] | None = None) -> bool:
        """Can this user read (``changes`` is None) or apply ``changes``?"""
        if is_admin:
            return True
        if changes is None:
            return self.user_readable
        return changes.get("action") in self.user_actions

    def __init__(self, runtime: AvantiumRuntime) -> None:
        self.runtime = runtime
        self.hass = runtime.hass

    @abstractmethod
    async def async_start(self) -> None:
        """Load settings, compute an initial state, start timers."""

    @abstractmethod
    async def async_stop(self) -> None:
        """Cancel every timer and listener."""

    @abstractmethod
    def entities(self, platform: Platform) -> list[Entity]:
        """Entities this module exposes on ``platform``."""

    @abstractmethod
    def snapshot(self) -> dict[str, Any]:
        """Everything the panel needs to draw this module's tab."""

    @abstractmethod
    async def async_update(self, changes: dict[str, Any]) -> dict[str, Any]:
        """Apply settings changes from the panel, return the new snapshot."""

    def for_user(self, snapshot: dict[str, Any], user_id: str | None) -> dict[str, Any]:
        """The snapshot as seen by one user (default: the same for everyone)."""
        return snapshot

    def preview(self, changes: dict[str, Any]) -> dict[str, Any]:
        """Snapshot with unsaved changes applied (live preview in the panel)."""
        raise NotImplementedError
