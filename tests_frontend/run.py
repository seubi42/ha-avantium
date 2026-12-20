"""Browser tests of the Avantium panel and cards (Chrome without a screen).

    AVANTIUM_FRONTEND_FIXTURES=tests_frontend/fixtures.json pytest tests/test_frontend_fixtures.py
    python tests_frontend/run.py [--shots DIR]

Serves the panel's files and a fake `hass` (fake-hass.js) answering from the
snapshots, opens every view of the panel and every card, and fails on any
JavaScript error, an empty view, or a view that loses what was typed when the
server push reloads it (morph). Needs `pip install playwright` and Google
Chrome (or `playwright install chromium`).
"""

from __future__ import annotations

import argparse
import functools
import http.server
import os
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
STATIC = ROOT / "custom_components" / "avantium" / "panel" / "frontend"
FIXTURES = Path(os.environ.get("AVANTIUM_FRONTEND_FIXTURES", HERE / "fixtures.json"))


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):  # quiet
        pass

    def translate_path(self, path):
        path = path.split("?", 1)[0]
        if path.startswith("/avantium_static/"):
            return str(STATIC / path[len("/avantium_static/"):])
        if path.startswith("/tests/"):
            return str(HERE / path[len("/tests/"):])
        if path == "/fixtures.json":
            return str(FIXTURES)
        if path.startswith("/cards"):
            return str(HERE / "cards.html")
        return str(HERE / "panel.html")  # /avantium/... : the panel reads its route from the URL

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def serve() -> tuple[http.server.ThreadingHTTPServer, str]:
    Handler.extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}"


# Panel views: path, a text that must show up somewhere in the page.
VIEWS = [
    ("/avantium/pieces", "PRIME"),
    ("/avantium/pieces/{prime}", "Éclairage"),
    ("/avantium/pieces/{prime}/preferences", "Préférences"),
    ("/avantium/pieces?config=1", "Pièces gérées"),
    ("/avantium/pieces/{prime}/configuration?config=1", "Plage de blanc"),
    ("/avantium/pieces/{prime}/cartes?config=1", "custom:avantium"),
    ("/avantium/pieces/{prime}/historique", "Historique"),
    ("/avantium/pieces/{prime}/diagnostic?config=1", "Ce que le moteur voit"),
    ("/avantium/general", "Lumière naturelle"),
    ("/avantium/general/variateur", "Variateur"),
    ("/avantium/general/volets", "Affichage des volets"),
    ("/avantium/general/pilotage", "Sections du Pilotage"),
    ("/avantium/general/modes", "Modes"),
    ("/avantium/general/air", "air"),
    ("/avantium/general/apparence", "Apparence"),
    ("/avantium/general/zigbee", "Zigbee2MQTT"),
    ("/avantium/general/virtuel", "Lampe virtuelle 1"),
    ("/avantium/general/govee", "Plage réservée aux Govee"),
    ("/avantium/ambiances", "Ambiances"),
    ("/avantium/plan", "Plan"),
    ("/avantium/sauvegarde", "Sauvegarde"),
    ("/avantium/vegetaux", "Végétaux"),
    ("/avantium/vegetaux/plantes", "Ficus"),
]

DEEP_TEXT = """
(() => {
  const out = [];
  const walk = (n) => {
    if (n.shadowRoot) walk(n.shadowRoot);
    for (const c of n.childNodes) {
      if (c.nodeType === 3) out.push(c.textContent);
      else if (c.nodeType === 1 && c.localName !== 'style' && c.localName !== 'script') walk(c);
    }
  };
  walk(document.body);
  return out.join(' ').replace(/\\s+/g, ' ');
})()
"""

# An input (deep in the shadow DOMs) that the user is typing in, kept across a reload.
FIND_INPUT = """
(() => {
  const all = [];
  const walk = (n) => { if (n.shadowRoot) walk(n.shadowRoot); for (const c of n.children || []) { if (c.matches?.('input[type=text], input:not([type]), textarea')) all.push(c); walk(c); } };
  walk(document.body);
  const el = all.find((e) => e.offsetParent !== null && !e.disabled && !e.readOnly);
  if (!el) return false;
  el.focus(); el.value = 'texte en cours'; el.dataset.probe = '1';
  window.__probe = el;
  return true;
})()
"""


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--shots", help="folder for screenshots")
    parser.add_argument("--only", help="run the views whose path contains this text")
    args = parser.parse_args()
    if not FIXTURES.exists():
        print(f"Snapshots absents : {FIXTURES} (voir tests/test_frontend_fixtures.py)")
        return 2
    shots = Path(args.shots) if args.shots else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
    import json
    prime = json.loads(FIXTURES.read_text(encoding="utf-8"))["areas"]["prime"]
    httpd, base = serve()
    failures: list[str] = []
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch(channel="chrome")
        except Exception:  # noqa: BLE001 - no Google Chrome: Playwright's own Chromium
            browser = p.chromium.launch()
        for width, label in ((1400, "large"), (390, "telephone")):
            ctx = browser.new_context(viewport={"width": width, "height": 900}, locale="fr-FR", timezone_id="Europe/Paris", accept_downloads=True)
            for path, needle in VIEWS:
                path = path.format(prime=prime)
                if args.only and args.only not in path:
                    continue
                page = ctx.new_page()
                errors: list[str] = []
                page.on("pageerror", lambda e, errors=errors: errors.append(f"exception : {e}"))
                page.on("console", lambda m, errors=errors: errors.append(f"console : {m.text}") if m.type == "error" else None)
                page.goto(base + path)
                try:
                    page.wait_for_function("window.__test && window.__test.ready", timeout=15000)
                    page.wait_for_timeout(900)
                except Exception as err:  # noqa: BLE001
                    errors.append(f"pas prêt : {err}")
                text = page.evaluate(DEEP_TEXT) if not errors else ""
                if not errors and needle.lower() not in text.lower():
                    errors.append(f"« {needle} » introuvable (texte : {text[:160]}…)")
                # The server push must not wipe what is being typed (morph).
                if not errors and page.evaluate(FIND_INPUT):
                    for module in ("rooms", "house", "natural_light", "plants", "themes"):
                        page.evaluate(f"window.__test.push('{module}')")
                    page.wait_for_timeout(700)
                    kept = page.evaluate("window.__probe && window.__probe.isConnected && window.__probe.value === 'texte en cours'")
                    if not kept:
                        errors.append("le texte en cours a été effacé par un rechargement")
                # Rapport de diagnostic: downloaded, its findings shown.
                if not errors and path.endswith("/diagnostic?config=1"):
                    try:
                        with page.expect_download(timeout=5000) as dl:
                            page.locator("button[data-do=report]").click()
                        if not dl.value.suggested_filename.startswith("avantium-rapport-"):
                            errors.append(f"rapport : nom de fichier {dl.value.suggested_filename}")
                        page.wait_for_timeout(300)
                        if "points à vérifier" not in page.evaluate(DEEP_TEXT).lower():
                            errors.append("rapport : « Points à vérifier » absent")
                    except Exception as err:  # noqa: BLE001
                        errors.append(f"rapport : {err}")
                if not errors:
                    errors += [f"erreur envoyée au serveur : {e['message']}" for e in page.evaluate("window.__test.clientErrors")]
                if shots:
                    page.screenshot(path=str(shots / f"{label}{path.replace('/', '_').replace('?', '_')}.png"), full_page=True)
                status = "OK " if not errors else "ÉCHEC"
                print(f"{status} {label:9} {path}")
                for e in errors:
                    print(f"      {e}")
                    failures.append(f"{label} {path}: {e}")
                page.close()
            # Cards
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda e, errors=errors: errors.append(f"exception : {e}"))
            page.on("console", lambda m, errors=errors: errors.append(f"console : {m.text}") if m.type == "error" else None)
            page.goto(base + "/cards")
            try:
                page.wait_for_function("window.__test && window.__test.ready", timeout=15000)
                page.wait_for_timeout(1200)
                errors += page.evaluate("window.__test.cardErrors")
                empty = page.evaluate("""[...document.querySelectorAll('#m > *')].filter((c) => !(c.shadowRoot || c).textContent.trim() && !(c.shadowRoot || c).querySelector('svg')).map((c) => c.dataset.type)""")
                errors += [f"carte vide : {t}" for t in empty]
                page.evaluate("window.__test.push('rooms'); window.__test.push('house'); window.__test.push('plants')")
                page.wait_for_timeout(600)
            except Exception as err:  # noqa: BLE001
                errors.append(f"pas prêt : {err}")
            if shots:
                page.screenshot(path=str(shots / f"{label}_cartes.png"), full_page=True)
            print(f"{'OK ' if not errors else 'ÉCHEC'} {label:9} cartes")
            for e in errors:
                print(f"      {e}")
                failures.append(f"{label} cartes: {e}")
            page.close()
            ctx.close()
        browser.close()
    httpd.shutdown()
    print(f"\n{len(failures)} échec(s)" if failures else "\nTout est vert")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
