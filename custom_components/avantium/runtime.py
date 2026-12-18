"""Runtime of a loaded Avantium config entry: storage plus feature modules."""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .module import AvantiumModule
from .modules.backup import BackupModule
from .modules.diagnostic import DiagnosticModule
from .modules.govee import GoveeModule
from .modules.house import HouseModule
from .modules.installation import InstallationModule
from .modules.natural_light import NaturalLightModule
from .modules.plan import PlanModule
from .modules.plants import PlantsModule
from .modules.rooms import RoomsModule
from .modules.themes import ThemesModule
from .modules.virtual import VirtualModule
from .storage import AvantiumStore

# Registered feature modules, in panel tab order.
# The house mode starts first: the rooms read it from their very first decision.
MODULE_TYPES: tuple[type[AvantiumModule], ...] = (
    HouseModule, NaturalLightModule, RoomsModule, ThemesModule, DiagnosticModule, PlanModule, PlantsModule, BackupModule,
    InstallationModule, VirtualModule, GoveeModule,
)


class AvantiumRuntime:
    """Owns the store and the modules of the single Avantium entry."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        self.hass = hass
        self.entry = entry
        self.store = AvantiumStore(hass)
        self.modules: dict[str, AvantiumModule] = {}
        # Entities created after setup (a room added to Avantium) go through
        # the platform's add callback; before the platform is ready they wait.
        self._adders: dict[Platform, AddEntitiesCallback] = {}
        self._pending: dict[Platform, list[Entity]] = {}

    async def async_setup(self) -> None:
        await self.store.async_load()
        for module_type in MODULE_TYPES:
            module = module_type(self)
            await module.async_start()
            self.modules[module.key] = module

    async def async_unload(self) -> None:
        for module in self.modules.values():
            await module.async_stop()
        await self.store.async_flush()

    def setup_platform(self, platform: Platform, async_add_entities: AddEntitiesCallback) -> None:
        """Called by each platform: adds current entities, keeps the callback."""
        self._adders[platform] = async_add_entities
        async_add_entities(self.entities(platform))

    def async_add_entities(self, platform: Platform, entities: list[Entity]) -> None:
        if not entities:
            return
        if adder := self._adders.get(platform):
            adder(entities)
        else:
            self._pending.setdefault(platform, []).extend(entities)

    def take_pending(self, platform: Platform) -> list[Entity]:
        return self._pending.pop(platform, [])

    def entities(self, platform: Platform) -> list[Entity]:
        result: list[Entity] = []
        for module in self.modules.values():
            result.extend(module.entities(platform))
        return result + self.take_pending(platform)


type AvantiumConfigEntry = ConfigEntry[AvantiumRuntime]
