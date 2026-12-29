#!/usr/bin/env python3
"""Every link and picture in the Markdown files leads somewhere, and every page and picture is used. Run: scripts/check-docs.py"""
import re, subprocess, sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
files = [root / f for f in subprocess.run(["git", "ls-files", "-co", "--exclude-standard"], cwd=root, capture_output=True, text=True, check=True).stdout.splitlines() if (root / f).exists()]
pages = [f for f in files if f.suffix == ".md"]
anchor = lambda h: re.sub(r"[^\w\- ]", "", h.strip().lower()).replace(" ", "-")
bad, used = [], set()
for page in pages:
    text = re.sub(r"```.*?```", "", page.read_text(), flags=re.S)
    for link in re.findall(r"\]\(([^)\s]+)\)", text) + re.findall(r"(?:src|srcset)=\"([^\"]+)\"", text):
        if re.match(r"[a-z]+:", link): continue
        path, _, part = link.partition("#"); target = (page.parent / path).resolve() if path else page; used.add(target)
        if not target.exists(): bad.append(f"{page.relative_to(root)}: {link} does not exist")
        elif part and part not in [anchor(h) for h in re.findall(r"^#+ (.+)$", target.read_text(), flags=re.M)]: bad.append(f"{page.relative_to(root)}: {link} has no such heading")
bad += [f"{f.relative_to(root)} is linked nowhere" for f in files if "docs" == f.relative_to(root).parts[0] and f not in used]
print("\n".join(bad) or f"{len(pages)} pages, all links lead somewhere"); sys.exit(bool(bad))
