#!/usr/bin/env python3
"""Fill in who publishes Rookery, everywhere it is needed.

    python3 scripts/set-details.py --author "Your Name" --source https://github.com/you/rookery

Add --email you@example.com to show an address on the Guide page as well.
Run it again to change a detail. It updates publisher.js, COPYRIGHT.txt and
PRIVACY.md, and the submission guide next to this folder if there is one.
"""
import argparse
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
PUBLISHER = ROOT / "publisher.js"
DOCUMENTS = (ROOT / "COPYRIGHT.txt", ROOT / "PRIVACY.md", ROOT.parent / "START-HERE.md")
FIELD = r"^  {}: ('(?:[^'\\]|\\.)*'|\"(?:[^\"\\]|\\.)*\"),$"


def current(text: str, name: str) -> str:
    match = re.search(FIELD.format(name), text, re.M)
    if not match:
        sys.exit(f"publisher.js has no readable {name} line.")
    raw = match.group(1)
    return json.loads(raw) if raw.startswith('"') else raw[1:-1]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--author", help="the name in the copyright notice")
    parser.add_argument("--email", help="optional: a contact address to show on the Guide page")
    parser.add_argument("--source", help="the public GitHub repository")
    given = {name: value.strip() for name, value in vars(parser.parse_args()).items() if value}
    if not given:
        parser.error("give at least one of --author, --email or --source")
    if "email" in given and not re.fullmatch(r"[^\s@<>\"']+@[^\s@<>\"']+\.[^\s@<>\"']+", given["email"]):
        sys.exit("That does not look like an email address.")
    if "source" in given:
        given["source"] = given["source"].rstrip("/").removesuffix(".git")
        if not re.fullmatch(r"https://github\.com/[\w.-]+/[\w.-]+", given["source"]):
            sys.exit("The source link should look like https://github.com/you/rookery")
    if any(re.search(r"[\r\n{}]", value) for value in given.values()):
        sys.exit("Details must be a single line without braces.")

    script = PUBLISHER.read_text(encoding="utf-8")
    documents = {path: path.read_text(encoding="utf-8") for path in DOCUMENTS if path.is_file()}
    for name, value in given.items():
        old = current(script, name)
        script = re.sub(FIELD.format(name), lambda _: f"  {name}: {json.dumps(value, ensure_ascii=False)},", script, flags=re.M)
        for path, text in documents.items():
            text = text.replace("{{" + name.upper() + "}}", value)
            if old and old != value:
                text = re.sub(rf"(?<!\w){re.escape(old)}(?!\w)", lambda _: value, text)
            documents[path] = text
    PUBLISHER.write_text(script, encoding="utf-8")
    for path, text in documents.items():
        path.write_text(text, encoding="utf-8")

    missing = [name for name in ("author", "source") if not current(script, name)]
    print("Updated: " + ", ".join(given))
    print("Still missing: " + ", ".join(missing) if missing else "All details are set. Next: python3 scripts/package.py")


if __name__ == "__main__":
    main()
