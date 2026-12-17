"""Constants shared by the room engine and its parts."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from ...core.room_light import Profile


NATUREL = "naturel"
BLANC = "blanc"
ANIMATION_TICK = timedelta(seconds=30)
SCHEDULE_TICK = timedelta(minutes=1)
CIRCADIAN_TRANSITION_S = 30
SIMULATION_TRANSITION_S = 1  # while the hour is simulated, follow it quickly
FOLLOW_GAP_S = 1.0  # natural-light updates: at most one per lamp per second (Zigbee)
TRANSITION_TICK = timedelta(seconds=20)  # one command per lamp per tick during bedtime / wake-up
JOURNAL_MAX = 200  # decisions kept per room (Historique and Diagnostic)
JOURNAL_KEEP = timedelta(hours=48)  # older lines are dropped at start-up
JOURNAL_SAVE_DELAY_S = 30  # the journal file is written at most this often
COMMANDS_MAX = 15  # last light commands kept per room
PRELIGHT_S = 0.6  # an off lamp is first lit at 1/255 in the right colour, then raised
PRELIGHT_FADE_S = 1  # soft rise to its level, once the colour is right
PRELIGHT_GAP_K = 150  # below this gap with the lamp's last known colour, it is lit directly
MIN_GAP_S = 0.4  # one command per lamp at most this often; in between, only the latest is kept

STATE_DEFAULTS: dict[str, Any] = {
    "control": "auto",
    "on": False,
    "ambiance": NATUREL,
    "profile": str(Profile.STANDARD),
    "suspended": False,
    "asleep": False,  # voluntary Sommeil (spec §8.1): presence never switches the lights on
    "wake_done": None,  # date of the last wake-up, one per day (§9.1)
    "covers_override": None,  # shutters paused by a hand until this time (§10)
    "covers_ramp": None,  # sunrise/sunset move in steps running ({kind, start}), resumed after a restart
    "t_kind": None,  # bedtime / wake-up running, kept to recover from a restart (§15.4)
    "t_end": None,
    "wake_exit_at": None,  # wake-up cut by a restart: leave Sommeil at this time, no light
    "trigger": None,  # last detector that made the room occupied ({entity_id, name, at})
}



def _duration(seconds: float) -> str:
    seconds = int(seconds)
    if seconds < 60:
        return f"{seconds} s"
    minutes, rest = divmod(seconds, 60)
    return f"{minutes} min" + (f" {rest} s" if rest else "")
