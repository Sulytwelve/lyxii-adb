# /// script
# requires-python = ">=3.10"
# dependencies = ["fonttools==4.69.1", "brotli==1.2.1"]
# ///
"""Run uv run scripts/subset-icons.py after adding icons. Keep names as literals."""
from pathlib import Path
import re

from fontTools import subset
from fontTools.ttLib import TTFont

root = Path(__file__).resolve().parents[1]
source = root / "node_modules/@fontsource-variable/material-symbols-rounded/files"
font = TTFont(source / "material-symbols-rounded-icons-fill-normal.woff2", recalcTimestamp=False)
chars = {glyph: chr(code) for code, glyph in font.getBestCmap().items() if code < 128}
literals = set()
for file in [*(root / "src").rglob("*.tsx"), root / "src/features/terminal/commands.ts"]:
    literals.update(re.findall(r"""['"]([a-z0-9_]+)['"]""", file.read_text(encoding="utf-8")))

# GSUB ligatures share the same alphabet. Limit the substitution rules first,
# then retain their variable outlines and layout data via the normal closure.
kept = set()
for lookup in font["GSUB"].table.LookupList.Lookup:
    for table in lookup.SubTable:
        rules = getattr(getattr(table, "ExtSubTable", table), "ligatures", {})
        for first, choices in list(rules.items()):
            keep = []
            for rule in choices:
                name = "".join(chars.get(g, "?") for g in [first, *rule.Component])
                if name in literals:
                    kept.add(name)
                    keep.append(rule)
            if keep:
                rules[first] = keep
            else:
                del rules[first]

if not {"folder", "download", "more_vert"}.issubset(kept):
    raise SystemExit("Check the icon font's ligature table")
subsetter = subset.Subsetter()
subsetter.populate(text=" " + "".join(sorted(kept)))
subsetter.subset(font)
font.save(root / "src/assets/symbols.woff2")
print(f"Retained {len(kept)} Material Symbols ligatures")
