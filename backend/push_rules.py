"""Which NWS alerts trigger a push notification, and when an update escalates.

Pure functions, no I/O. The single place that decides:

- ``qualifies(event, severity)``: warnings, watches, advisories and emergencies
  qualify; the low-value products in ``EXCLUDED_EVENTS`` (and any other
  statement/outlook/message) do not, unless NWS rates them Severe or Extreme.
- ``is_warning(event)``: on a device's first poll for a location, only active
  warnings are sent (watches/advisories already in effect are recorded silently).
- ``escalated(previous, current)``: whether an update to an alert that was
  already sent should notify again.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Mapping, Optional

# Never notify for these unless severity is Severe/Extreme. Some do not end in
# Warning/Watch/Advisory and would be excluded anyway; they are listed so the
# decision is explicit and tested.
EXCLUDED_EVENTS: frozenset[str] = frozenset(
    {
        "Special Weather Statement",
        "Hazardous Weather Outlook",
        "Air Quality Alert",
        "Air Stagnation Advisory",
        "Rip Current Statement",
        "Beach Hazards Statement",
        "Short Term Forecast",
        "Hydrologic Outlook",
        "Marine Weather Statement",
        "Small Craft Advisory",
        "Brisk Wind Advisory",
        "Low Water Advisory",
        "Administrative Message",
        "Test Message",
    }
)

# Events that qualify despite not ending in one of the qualifying suffixes.
EXTRA_EVENTS: frozenset[str] = frozenset(
    {
        "Evacuation Immediate",
        "Civil Emergency Message",
        "Local Area Emergency",
        "Law Enforcement Warning",
    }
)

SEVERE_SEVERITIES: frozenset[str] = frozenset({"Severe", "Extreme"})

# Event level by suffix: higher = more urgent.
LEVEL_ADVISORY = 1
LEVEL_WATCH = 2
LEVEL_WARNING = 3
LEVEL_EMERGENCY = 4

# Within a level, the hazard decides (SVR -> TOR is an escalation).
_HAZARD_RANK: Mapping[str, int] = {
    "Tornado": 5,
    "Extreme Wind": 5,
    "Hurricane": 4,
    "Storm Surge": 4,
    "Severe Thunderstorm": 3,
    "Flash Flood": 3,
    "Tropical Storm": 3,
    "Blizzard": 2,
    "Ice Storm": 2,
    "Snow Squall": 2,
    "Winter Storm": 2,
}

# Impact-based warning tags. Unknown / absent / BASE = 0.
_THREAT_RANK: Mapping[str, int] = {
    "CONSIDERABLE": 1,
    "DESTRUCTIVE": 2,
    "CATASTROPHIC": 2,
}
THREAT_KEYS: tuple[str, ...] = (
    "tornadoDamageThreat",
    "thunderstormDamageThreat",
    "flashFloodDamageThreat",
)
# "RADAR INDICATED" -> "OBSERVED" (a confirmed tornado) also escalates.
_DETECTION_RANK: Mapping[str, int] = {"POSSIBLE": 0, "RADAR INDICATED": 1, "OBSERVED": 2}


def event_level(event: str) -> int:
    e = event.strip()
    if e.endswith("Emergency") or e == "Evacuation Immediate":
        return LEVEL_EMERGENCY
    if e.endswith("Warning"):
        return LEVEL_WARNING
    if e.endswith("Watch"):
        return LEVEL_WATCH
    if e.endswith("Advisory") or e in EXTRA_EVENTS:
        return LEVEL_ADVISORY
    return 0


def hazard_rank(event: str) -> int:
    e = event.strip()
    for prefix, rank in _HAZARD_RANK.items():
        if e.startswith(prefix):
            return rank
    return 1


def event_score(event: str) -> tuple[int, int]:
    return (event_level(event), hazard_rank(event))


def qualifies(event: str, severity: Optional[str]) -> bool:
    if severity in SEVERE_SEVERITIES:
        return True
    if event in EXCLUDED_EVENTS:
        return False
    return event in EXTRA_EVENTS or event_level(event) >= LEVEL_ADVISORY


def is_warning(event: str) -> bool:
    return event_level(event) >= LEVEL_WARNING


def threat_rank(value: Optional[str]) -> int:
    return _THREAT_RANK.get((value or "").strip().upper(), 0)


def detection_rank(value: Optional[str]) -> int:
    return _DETECTION_RANK.get((value or "").strip().upper(), 0)


@dataclass(frozen=True)
class AlertState:
    """What a user has been notified about for one alert chain (max so far)."""

    event: str
    score: tuple[int, int]
    threats: dict[str, int] = field(default_factory=dict)
    detection: int = 0

    @classmethod
    def of(cls, event: str, parameters: Mapping[str, Optional[str]]) -> "AlertState":
        return cls(
            event=event,
            score=event_score(event),
            threats={k: threat_rank(parameters.get(k)) for k in THREAT_KEYS},
            detection=detection_rank(parameters.get("tornadoDetection")),
        )

    def merge(self, other: "AlertState") -> "AlertState":
        """Element-wise max, so a dip and a return to the same level is not new."""
        top = other if other.score > self.score else self
        return AlertState(
            event=top.event,
            score=top.score,
            threats={
                k: max(self.threats.get(k, 0), other.threats.get(k, 0)) for k in THREAT_KEYS
            },
            detection=max(self.detection, other.detection),
        )

    def to_json(self) -> dict:
        return {
            "event": self.event,
            "score": list(self.score),
            "threats": dict(self.threats),
            "detection": self.detection,
        }

    @classmethod
    def from_json(cls, raw: Mapping) -> "AlertState":
        score = raw.get("score") or [0, 0]
        return cls(
            event=str(raw.get("event") or ""),
            score=(int(score[0]), int(score[1])),
            threats={k: int((raw.get("threats") or {}).get(k, 0)) for k in THREAT_KEYS},
            detection=int(raw.get("detection") or 0),
        )


def escalated(previous: AlertState, current: AlertState) -> bool:
    """True if *current* (an update of an alert already notified) is worse.

    Escalation: a more severe event (watch -> warning, SVR -> TOR), a higher
    damage-threat tag (CONSIDERABLE -> CATASTROPHIC / DESTRUCTIVE), or a tornado
    going from radar-indicated to observed. Extensions, expirations, text
    corrections and downgrades do not re-notify.
    """
    if current.score > previous.score:
        return True
    if any(current.threats.get(k, 0) > previous.threats.get(k, 0) for k in THREAT_KEYS):
        return True
    return current.detection > previous.detection
