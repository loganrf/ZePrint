#!/usr/bin/env python3
"""Generate zeprint/web/sige/tokens.css from the SIGE tokens.json.

tokens.json is a copy of the SIGE design system's tokens. The web UI reads
token values only through the CSS custom properties written here, so never
edit tokens.css by hand: update tokens.json and run

    python scripts/sige_tokens.py

The test suite fails when tokens.css is out of date.

Apps use the Paper (light) and Night (dark) themes only. Night follows the
visitor's system setting unless <html data-theme="light|dark"> overrides it.
The Helm theme, the physical CMF colors and the hardware dimensions are for
devices and are left out.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

SIGE = Path(__file__).resolve().parent.parent / "zeprint" / "web" / "sige"
SOURCE = SIGE / "tokens.json"
TARGET = SIGE / "tokens.css"

BASE_THEME, DARK_THEME = "light", "dark"
SKIP_PREFIXES = ("cmf-",)               # enclosure colors, not screen colors
SKIP_FAMILIES = {"name", "version", "color", "type", "hardware"}
ALIAS = re.compile(r"^\{([A-Za-z0-9][A-Za-z0-9_.-]*)\}$")


def _value(v: str) -> str:
    m = ALIAS.match(v)
    return f"var(--{m.group(1)})" if m else v


def _type_vars(t: dict) -> list[str]:
    families = t.get("families", {})
    out = [f"--font-{name}: {stack};" for name, stack in families.items()]
    for group in t.get("groups", []):
        fam = group.get("family", "sans")
        for s in group.get("styles", []):
            out.append(f"--type-{s['name']}: {s['fontWeight']} {s['fontSize']}/{s['lineHeight']} "
                       f"var(--font-{s.get('family', fam)});")
            out.append(f"--type-{s['name']}-tracking: {s.get('letterSpacing', '0')};")
    return out


def build(tokens: dict) -> str:
    base: list[str] = []
    dark: list[str] = []
    for tok in tokens["color"]["tokens"]:
        name, value = tok["name"], tok["value"]
        if name.startswith(SKIP_PREFIXES):
            continue
        if isinstance(value, str):
            base.append(f"--{name}: {_value(value)};")
            continue
        base.append(f"--{name}: {_value(value[BASE_THEME])};")
        if DARK_THEME in value and value[DARK_THEME] != value[BASE_THEME]:
            dark.append(f"--{name}: {_value(value[DARK_THEME])};")

    other: list[str] = _type_vars(tokens.get("type", {}))
    for family, body in tokens.items():
        if family in SKIP_FAMILIES or not isinstance(body, dict):
            continue
        other += [f"--{t['name']}: {t['value']};" for t in body.get("tokens", [])]

    def block(selector: str, lines: list[str], scheme: str, indent: str = "") -> str:
        inner = "\n".join(f"{indent}  {line}" for line in [f"color-scheme: {scheme};", *lines])
        return f"{indent}{selector} {{\n{inner}\n{indent}}}"

    name = tokens.get("name", "SIGE")
    return "\n\n".join([
        f"/* {name} tokens, generated from tokens.json by scripts/sige_tokens.py. Do not edit. */",
        block(":root", base + other, "light"),
        "@media (prefers-color-scheme: dark) {\n"
        + block(':root:not([data-theme="light"])', dark, "dark", "  ") + "\n}",
        block(':root[data-theme="dark"]', dark, "dark"),
    ]) + "\n"


def main(argv: list[str]) -> int:
    css = build(json.loads(SOURCE.read_text(encoding="utf-8")))
    if "--check" in argv:
        if TARGET.read_text(encoding="utf-8") != css:
            print(f"{TARGET} is out of date: run python scripts/sige_tokens.py", file=sys.stderr)
            return 1
        return 0
    TARGET.write_text(css, encoding="utf-8")
    print(f"wrote {TARGET}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
