"""The web UI's SIGE assets: generated tokens, local files only, known icons."""
import importlib.util
import re
from importlib import resources
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = Path(str(resources.files("zeprint").joinpath("web")))


def _sige_tokens():
    spec = importlib.util.spec_from_file_location("sige_tokens", ROOT / "scripts" / "sige_tokens.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_tokens_css_is_generated_from_tokens_json():
    mod = _sige_tokens()
    assert mod.main(["--check"]) == 0, "run: python scripts/sige_tokens.py"
    css = (WEB / "sige" / "tokens.css").read_text()
    assert "--paper: #f6f3ee;" in css and '[data-theme="dark"]' in css
    assert "--font-sans:" in css and "--type-ui:" in css and "--control-h: 40px;" in css


def test_page_loads_only_local_files(client):
    html = client.get("/").text
    refs = re.findall(r'<(?:link|script|img)\b[^>]*?(?:href|src)="([^"]+)"', html)
    refs += re.findall(r'<use href="([^"#]+)#', html)
    css = (WEB / "style.css").read_text() + (WEB / "sige" / "fonts.css").read_text()
    refs += ["sige/" + u for u in re.findall(r"url\(([^)]+)\)", (WEB / "sige" / "fonts.css").read_text())]
    assert "http" not in "".join(refs) and "url(http" not in css and "@import" not in css
    for ref in set(refs):
        r = client.get("/" + ref)
        assert r.status_code == 200, ref
    assert client.get("/sige/fonts/archivo-latin-wght-normal.woff2").headers["content-type"] == "font/woff2"


def test_every_icon_used_is_in_the_sprite():
    sprite = (WEB / "sige" / "icons.svg").read_text()
    have = set(re.findall(r'<symbol id="sige-([a-z0-9-]+)"', sprite))
    js = (WEB / "app.js").read_text()
    html = (WEB / "index.html").read_text()
    used = set(re.findall(r'icon\("([a-z0-9-]+)"', js))
    used |= set(re.findall(r"#sige-([a-z0-9-]+)", html))
    block = re.search(r"const LABEL_ICONS = \{(.*?)\};", js, re.S).group(1)
    used |= set(re.findall(r':\s*"([a-z0-9-]+)"', block))
    assert used and used <= have, used - have
    labels = set(re.findall(r"\b([a-z]+):", block))
    assert {"satellite", "tides", "topo", "weather", "address", "image", "test"} <= labels
