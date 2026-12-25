"""Hosted-CI browser check and genuine recording; desktop QA uses a browser."""

import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    if not os.environ.get("CI"):
        raise SystemExit(
            "This script is reserved for hosted CI; desktop interaction uses a browser."
        )
    from playwright.sync_api import sync_playwright

    directory = ROOT / ".runtime/browser"
    directory.mkdir(parents=True, exist_ok=True)
    process = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "loom.server",
            "--port",
            "8913",
            "--database",
            str(directory / "browser.sqlite3"),
        ],
        cwd=ROOT,
        stdout=subprocess.DEVNULL,
    )
    try:
        for _ in range(100):
            try:
                with urllib.request.urlopen(
                    "http://127.0.0.1:8913/api/health", timeout=1
                ):
                    break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError("Preview did not start")
        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(
                viewport={"width": 1280, "height": 900}, record_video_dir=str(directory)
            )
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto("http://127.0.0.1:8913/")
            page.get_by_role("button", name="New race", exact=True).click()
            page.get_by_role("button", name="Go", exact=True).click()
            page.get_by_role(
                "heading", name="Where it ended up", exact=True
            ).wait_for()
            page.get_by_label("Answer number", exact=True).fill("255")
            page.get_by_role("button", name="Show", exact=True).click()
            assert "|11111111⟩" in page.locator("#amplitude").inner_text()
            page.screenshot(path=str(directory / "study.png"), full_page=True)
            page.get_by_role("button", name="See the steps", exact=True).click()
            assert "124 steps" in page.locator("#details-content").inner_text()
            page.locator("#details").get_by_role("button", name="Close", exact=True).click()
            with page.expect_download() as download:
                page.get_by_role("link", name="Download", exact=True).click()
            download.value.save_as(directory / "study.json")
            study = json.loads((directory / "study.json").read_text(encoding="utf-8"))
            assert (
                study["status"] == "complete" and len(study["report"]["state"]) == 256
            )
            page.get_by_role("button", name="New race", exact=True).click()
            settings = page.locator("dialog#options")
            settings.wait_for(state="visible")
            # The wrapping label includes its select's option text; target the
            # actual control within the opened settings dialog instead.
            family = settings.locator("select#family")
            family.select_option("ghz")
            assert family.input_value() == "ghz"
            assert settings.get_by_label("Rounds", exact=True).is_disabled()
            page.get_by_role("button", name="Go", exact=True).click()
            page.get_by_role("heading", name="All or nothing", exact=True).wait_for()
            page.get_by_role(
                "heading", name="Where it ended up", exact=True
            ).wait_for()
            assert (
                page.get_by_label("Answer 00000000", exact=True)
                .inner_text()
                .endswith("50%")
            )
            assert (
                page.get_by_label("Answer 11111111", exact=True)
                .inner_text()
                .endswith("50%")
            )
            page.set_viewport_size({"width": 390, "height": 844})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            page.screenshot(path=str(directory / "mobile.png"), full_page=True)
            page.set_viewport_size({"width": 1280, "height": 900})
            page.goto("http://127.0.0.1:8913/cups/")
            page.get_by_role("button", name="Let it peek", exact=True).click()
            page.get_by_role("button", name="Lift the cup it picks (100% chance)").click()
            assert "Quack!" in page.locator("#say").inner_text()
            page.screenshot(path=str(directory / "cups.png"), full_page=True)
            assert not errors, errors
            video = page.video
            context.close()
            video.save_as(directory / "browser-run.webm")
            browser.close()
            (directory / "result.json").write_text(
                json.dumps(
                    {
                        "checks": [
                            "actual native study",
                            "exact basis selection",
                            "fusion details",
                            "native JSON download",
                            "GHZ agreement",
                            "mobile no overflow",
                        ],
                        "page_errors": errors,
                        "scope": "Actual automated hosted-CI browser run; not a recording of human development.",
                    },
                    indent=2,
                )
                + "\n",
                encoding="utf-8",
            )
    finally:
        process.terminate()
        process.wait(timeout=5)


if __name__ == "__main__":
    main()
