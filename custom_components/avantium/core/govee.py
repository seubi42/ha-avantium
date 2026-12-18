"""Govee LAN settings: IP range, device checks, the ``lan_targets`` string.

Pure computation, no Home Assistant. Used by ``modules/govee`` (Général ›
Installation › Govee) to help set the HACS "Govee Cloud Integration"
(domain ``govee``) so that the lamps are driven over the LAN.

``lan_targets`` is a comma separated list, in this order:

1. the reserved range, cut into CIDR blocks (``summarize_address_range``);
2. the addresses Govee's own scan never probes: it sweeps ``network.hosts()``
   plus the broadcast address, so the first address of every block of 4
   addresses or more (/30 and wider) is skipped. They are added as plain IPs;
3. one ``IDENTIFIER=IP!`` per device (``!`` = send without waiting for a
   reply; omitted when "direct send" is off).

The Govee identifier (8 bytes) is NOT the Wi-Fi MAC (6 bytes): never derive
one from the other.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from ipaddress import AddressValueError, IPv4Address, IPv4Network, summarize_address_range
import re
import unicodedata
from typing import Any

#: Most addresses a reserved range may hold (and the widest block Govee takes: /24).
MAX_RANGE = 256
MIN_PREFIX = 24

_HEX2 = r"[0-9A-Fa-f]{2}"
_DEVICE_ID = re.compile(rf"^{_HEX2}(?::{_HEX2}){{7}}$")
_MAC_SEP = re.compile(rf"^{_HEX2}([:-]){_HEX2}(?:\1{_HEX2}){{4}}$")
_MAC_BARE = re.compile(r"^[0-9A-Fa-f]{12}$")

OK = "ok"
EXCLUDED = "excluded"
UNKNOWN_IP = "unknown_ip"
OUT_OF_RANGE = "out_of_range"
DUPLICATE = "duplicate"
NOT_FIXED = "not_fixed"
PROBLEMS = (UNKNOWN_IP, OUT_OF_RANGE, DUPLICATE, NOT_FIXED)

STATUS_LABEL = {
    OK: "OK",
    EXCLUDED: "Exclu",
    UNKNOWN_IP: "IP inconnue",
    OUT_OF_RANGE: "IP hors plage",
    DUPLICATE: "IP en double",
    NOT_FIXED: "IP non fixe",
}


class GoveeError(ValueError):
    """A value the user typed, or a generated string, is not valid."""


# ------------------------------------------------------------------ values
def parse_ip(value: Any) -> IPv4Address:
    try:
        return IPv4Address(str(value).strip())
    except (AddressValueError, ValueError) as err:
        raise GoveeError(f"« {value} » n'est pas une adresse IPv4") from err


def is_device_id(value: Any) -> bool:
    """Govee identifier: 8 bytes, ``AA:BB:CC:DD:EE:FF:00:11``."""
    return isinstance(value, str) and bool(_DEVICE_ID.match(value.strip()))


def normalize_device_id(value: Any) -> str:
    if not is_device_id(value):
        raise GoveeError(f"« {value} » n'est pas un identifiant Govee (8 octets)")
    return value.strip().upper()


def normalize_mac(value: Any) -> str:
    """Wi-Fi MAC (6 bytes), as UniFi writes it: ``aa:bb:cc:dd:ee:ff``."""
    text = str(value or "").strip()
    if _MAC_BARE.match(text):
        text = ":".join(text[i:i + 2] for i in range(0, 12, 2))
    elif _MAC_SEP.match(text):
        text = text.replace("-", ":")
    else:
        raise GoveeError(f"« {value} » n'est pas une adresse MAC (6 octets)")
    return text.lower()


# ------------------------------------------------------------------- range
@dataclass(frozen=True)
class IpRange:
    first: IPv4Address
    last: IPv4Address

    @property
    def size(self) -> int:
        return int(self.last) - int(self.first) + 1

    def __contains__(self, ip: object) -> bool:
        try:
            address = ip if isinstance(ip, IPv4Address) else IPv4Address(str(ip))
        except (AddressValueError, ValueError):
            return False
        return self.first <= address <= self.last

    def blocks(self) -> list[IPv4Network]:
        return list(summarize_address_range(self.first, self.last))

    def missed(self) -> list[IPv4Address]:
        """Addresses Govee's scan of :meth:`blocks` never probes."""
        return missed_addresses(self.blocks())


def parse_range(first: Any, last: Any) -> IpRange:
    """The reserved range, checked: IPv4, start <= end, 256 addresses at most."""
    if not str(first or "").strip() or not str(last or "").strip():
        raise GoveeError("Indiquez la première et la dernière adresse de la plage")
    start, end = parse_ip(first), parse_ip(last)
    if start > end:
        raise GoveeError("La première adresse doit être avant la dernière")
    span = int(end) - int(start) + 1
    if span > MAX_RANGE:
        raise GoveeError(f"La plage compte {span} adresses : {MAX_RANGE} au maximum")
    return IpRange(start, end)


def missed_addresses(blocks: list[IPv4Network]) -> list[IPv4Address]:
    """``network.hosts()`` leaves out the network address of a /30 or wider
    block (and Govee only adds the broadcast): the first address is never probed."""
    return [block.network_address for block in blocks if block.prefixlen <= 30]


# ----------------------------------------------------------------- devices
@dataclass(frozen=True)
class DeviceLine:
    """One Govee device as the generator sees it."""

    device_id: str
    ip: str | None = None
    fixed: bool = False
    direct: bool = True
    excluded: bool = False


def device_statuses(devices: list[DeviceLine], ip_range: IpRange | None) -> dict[str, str]:
    """Status of each device: ok, excluded or the first problem found."""
    counts = Counter(d.ip for d in devices if d.ip and not d.excluded)
    result: dict[str, str] = {}
    for device in devices:
        if device.excluded:
            result[device.device_id] = EXCLUDED
        elif not device.ip:
            result[device.device_id] = UNKNOWN_IP
        elif ip_range is not None and device.ip not in ip_range:
            result[device.device_id] = OUT_OF_RANGE
        elif counts[device.ip] > 1:
            result[device.device_id] = DUPLICATE
        elif not device.fixed:
            result[device.device_id] = NOT_FIXED
        else:
            result[device.device_id] = OK
    return result


def status_message(status: str, ip_range: IpRange | None = None) -> str:
    """What to fix on the network side, in one sentence."""
    where = f" entre {ip_range.first} et {ip_range.last}" if ip_range else " dans la plage Govee"
    return {
        OK: "Prêt : IP fixe dans la plage.",
        EXCLUDED: "Pas de LAN pour cet appareil : il reste piloté par le cloud.",
        UNKNOWN_IP: "IP inconnue : lancez « Découvrir » ou saisissez l'IP que le réseau lui donne.",
        OUT_OF_RANGE: f"IP hors plage : dans UniFi (ou votre box), réservez-lui une IP fixe{where}, puis redémarrez la lampe.",
        DUPLICATE: "IP en double : deux appareils ont la même IP. Réservez une IP fixe différente pour chacun.",
        NOT_FIXED: "IP non fixe : elle peut changer au prochain redémarrage. Réservez-la dans UniFi (« IP fixe ») ou dans votre box, puis cochez « IP fixe » ici si UniFi n'est pas là.",
    }[status]


# -------------------------------------------------------------- lan_targets
def build_lan_targets(ip_range: IpRange, devices: list[DeviceLine]) -> str:
    """The ``lan_targets`` value. Excluded devices and devices without IP are left out."""
    blocks = ip_range.blocks()
    items = [str(b) for b in blocks]
    items += [str(ip) for ip in missed_addresses(blocks)]
    for device in devices:
        if device.excluded or not device.ip:
            continue
        device_id = normalize_device_id(device.device_id)
        ip = parse_ip(device.ip)
        items.append(f"{device_id}={ip}{'!' if device.direct else ''}")
    return ",".join(items)


def split_items(raw: Any) -> list[str]:
    """Tokens of a ``lan_targets`` value (commas, spaces, new lines), as Govee reads it."""
    if not isinstance(raw, str):
        return []
    return raw.replace(",", " ").split()


def is_off(raw: Any) -> bool:
    return isinstance(raw, str) and raw.strip().lower() == "off"


def parse_overrides(raw: Any) -> dict[str, tuple[str, bool]]:
    """``IDENTIFIER=IP[!]`` items: identifier (upper case) -> (ip, direct). Lenient."""
    result: dict[str, tuple[str, bool]] = {}
    for token in split_items(raw):
        if "=" not in token:
            continue
        device_id, _, value = token.partition("=")
        direct = value.endswith("!")
        ip = (value[:-1] if direct else value).strip()
        try:
            result[device_id.strip().upper()] = (str(IPv4Address(ip)), direct)
        except (AddressValueError, ValueError):
            continue
    return result


def validate_lan_targets(value: str, known_ids: set[str] | frozenset[str]) -> list[str]:
    """Every error of ``value`` (empty list = valid). Govee's own form is bypassed
    when Avantium writes the option, so everything is checked here: IPv4, blocks
    of /24 at most, known identifiers."""
    known = {k.upper() for k in known_ids}
    errors: list[str] = []
    seen: set[str] = set()
    for token in split_items(value):
        if "=" in token:
            device_id, _, ip = token.partition("=")
            ip = ip[:-1] if ip.endswith("!") else ip
            if not is_device_id(device_id):
                errors.append(f"{token} : identifiant Govee invalide")
            elif device_id.upper() not in known:
                errors.append(f"{token} : appareil inconnu de Govee")
            elif device_id.upper() in seen:
                errors.append(f"{token} : appareil en double")
            seen.add(device_id.upper())
            try:
                IPv4Address(ip)
            except (AddressValueError, ValueError):
                errors.append(f"{token} : IP invalide")
        elif "/" in token:
            try:
                block = IPv4Network(token, strict=True)
            except (AddressValueError, ValueError):
                errors.append(f"{token} : bloc d'adresses invalide")
                continue
            if block.prefixlen < MIN_PREFIX:
                errors.append(f"{token} : plus grand qu'un /24")
        else:
            try:
                IPv4Address(token)
            except (AddressValueError, ValueError):
                errors.append(f"{token} : IP invalide")
    return errors


def foreign_items(raw: Any, ours: str | None) -> list[str]:
    """Items of the current value that Avantium did not write (``ours`` = the
    last value it applied). ``off`` counts as foreign."""
    if is_off(raw):
        return ["off"]
    own = set(split_items(ours or ""))
    return [token for token in split_items(raw) if token not in own]


# -------------------------------------------------------------- suggestions
def _tokens(text: Any) -> set[str]:
    plain = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode().lower()
    return {t for t in re.split(r"[^a-z0-9]+", plain) if len(t) >= 2}


def name_score(device_name: str, model: str | None, client_texts: list[str]) -> float:
    """How much a network client looks like a Govee device, 0 to 1. Only for
    suggestions: never enough to link them without the user."""
    device = _tokens(device_name)
    client: set[str] = set()
    for text in client_texts:
        client |= _tokens(text)
    if not client:
        return 0.0
    score = 0.0
    if device:
        score += 0.6 * len(device & client) / len(device)
    model_token = (model or "").strip().lower()
    if model_token and (model_token in client or any(model_token in t for t in client)):
        score += 0.3
    if client & {"govee", "ihoment"}:
        score += 0.1
    return round(min(score, 1.0), 2)
