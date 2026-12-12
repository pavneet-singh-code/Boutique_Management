"""Dress parts (suit, salwar, lehenga…) and the measurements each one needs.

Every order is made of parts; every part has its own measurement card. The
labels are always shown in English and Hindi together ("Length / लंबाई").

The owner can add their own parts, and extra measurements to any part, in
Settings. Those are kept in app_settings under the key "parts" as
{"custom": [part, ...], "extra": {"<part key>": [measurement, ...]}}.
"""

import json
import re

UNITS = ("in", "cm")

# key: (English, Hindi)
MEASUREMENTS = {
    "length": ("Length", "लंबाई"),
    "chest": ("Chest", "छाती"),
    "upper_chest": ("Upper chest", "ऊपरी छाती"),
    "under_bust": ("Under bust", "नीचे छाती"),
    "waist": ("Waist", "कमर"),
    "hip": ("Hip", "हिप"),
    "shoulder": ("Shoulder", "कंधा"),
    "sleeve_length": ("Sleeve length", "बाजू लंबाई"),
    "sleeve_round": ("Sleeve round", "बाजू गोलाई"),
    "armhole": ("Armhole", "आर्महोल"),
    "neck": ("Neck", "गला"),
    "neck_front": ("Neck front", "गला आगे"),
    "neck_back": ("Neck back", "गला पीछे"),
    "thigh": ("Thigh", "जांघ"),
    "knee": ("Knee", "घुटना"),
    "calf": ("Calf", "पिंडली"),
    "mohri": ("Mohri", "मोहरी"),
    "flare": ("Flare", "घेर"),
}

TOP = ["length", "chest", "waist", "hip", "shoulder", "sleeve_length", "sleeve_round", "armhole", "neck_front", "neck_back"]

BLOUSE = [
    "length", "chest", "upper_chest", "under_bust", "waist", "shoulder",
    "sleeve_length", "sleeve_round", "armhole", "neck_front", "neck_back",
]
FLARED = ["length", "chest", "waist", "hip", "shoulder", "sleeve_length", "armhole", "neck", "flare"]

# key, English, Hindi, measurements. Every garment is its own part (even when
# the measurements are the same), so nobody mixes up a kameez and a kurti.
# Keys never change: orders keep pointing at them.
BUILT_IN = [
    ("suit", "Suit", "सूट", TOP),
    ("kameez", "Kameez", "कमीज़", TOP),
    ("kurti", "Kurti", "कुर्ती", TOP),
    ("salwar", "Salwar", "सलवार", ["length", "hip", "mohri"]),
    ("patiala", "Patiala salwar", "पटियाला सलवार", ["length", "hip", "mohri"]),
    ("farshi_salwar", "Farshi salwar", "फ़र्शी सलवार", ["length", "hip", "mohri", "flare"]),
    ("churidar", "Churidar", "चूड़ीदार", ["length", "hip", "thigh", "knee", "calf", "mohri"]),
    ("pant", "Pant", "पैंट", ["length", "waist", "hip", "thigh", "knee", "mohri"]),
    ("palazzo", "Palazzo", "प्लाज़ो", ["length", "waist", "hip", "mohri"]),
    ("lehenga", "Lehenga", "लहंगा", ["length", "waist", "hip", "flare"]),
    ("blouse", "Blouse", "ब्लाउज़", BLOUSE),
    ("choli", "Choli", "चोली", BLOUSE),
    ("anarkali", "Anarkali", "अनारकली", FLARED),
    ("gown", "Gown", "गाउन", FLARED),
    ("sharara", "Sharara", "शरारा", ["length", "waist", "hip", "knee", "flare"]),
    ("gharara", "Gharara", "गरारा", ["length", "waist", "hip", "knee", "flare"]),
    ("dupatta", "Dupatta", "दुपट्टा", []),
    ("other", "Other", "दूसरा", []),
]

SETTINGS_KEY = "parts"
KEY = re.compile(r"^[a-z0-9_]{1,40}$")


def _field(key, en, hi):
    return {"key": key, "en": en, "hi": hi}


def load_custom(db):
    """The owner's own parts and extra measurements (see module docstring)."""
    import models  # here, to avoid an import loop (models imports nothing from here)

    row = db.get(models.AppSetting, SETTINGS_KEY)
    try:
        data = json.loads(row.value) if row and row.value else {}
    except ValueError:
        data = {}
    return {"custom": data.get("custom") or [], "extra": data.get("extra") or {}}


def catalog(db):
    """Every part with its measurements: built-in ones first, then the owner's own."""
    custom = load_custom(db)

    def extra(key):  # measurements the owner added to a part, marked as such
        return [{**field, "extra": True} for field in custom["extra"].get(key, [])]

    parts = []
    for key, en, hi, fields in BUILT_IN:
        measures = [_field(f, *MEASUREMENTS[f]) for f in fields] + extra(key)
        parts.append({"key": key, "en": en, "hi": hi, "builtin": True, "fields": measures})
    for part in custom["custom"]:
        fields = [{k: v for k, v in f.items() if k != "extra"} for f in part.get("fields", [])]
        parts.append({**part, "builtin": False, "fields": fields + extra(part["key"])})
    standard = [_field(key, *names) for key, names in MEASUREMENTS.items()]
    return {"units": list(UNITS), "parts": parts, "measurements": standard}


def part_keys(db):
    return {part["key"] for part in catalog(db)["parts"]}


def unit_of(value):
    return value if value in UNITS else "in"


def pack(values, units):
    """How a measurement set is stored: {"length": {"v": "40", "u": "in"}}."""
    return {key: {"v": value, "u": unit_of(units.get(key))} for key, value in values.items()}


def unpack(raw, default="in"):
    """Stored set -> (values, units). Older sets were {"length": "40"} with one unit for all."""
    values, units = {}, {}
    for key, entry in (raw or {}).items():
        if isinstance(entry, dict):
            values[key] = str(entry.get("v", ""))
            units[key] = unit_of(entry.get("u") or default)
        else:
            values[key] = str(entry)
            units[key] = unit_of(default)
    return values, units


def clean_values(values):
    """{"length": "40½"} - text, trimmed, empty ones dropped, at most 60 of them."""
    cleaned = {}
    for key, value in (values or {}).items():
        key = str(key).strip()[:40]
        value = str(value if value is not None else "").strip()[:40]
        if key and value:
            cleaned[key] = value
        if len(cleaned) >= 60:
            break
    return cleaned


def clean_extras(extras):
    """One-off measurements on a card: [{"label": "Back slit / पीछे चाक", "value": "8"}]."""
    cleaned = []
    for extra in extras or []:
        label = str(extra.get("label") or "").strip()[:60]
        value = str(extra.get("value") or "").strip()[:40]
        if label and value:
            cleaned.append({"label": label, "value": value, "unit": unit_of(extra.get("unit"))})
    return cleaned[:20]
