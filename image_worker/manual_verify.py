import argparse
import asyncio
import json
from pathlib import Path
from playwright.async_api import async_playwright

PROFILE = Path.home() / ".perchance_profile"
STATE = PROFILE / "storage_state.json"

async def main(domain: str):
    PROFILE.mkdir(parents=True, exist_ok=True)
    url = f"https://{domain}/embed#%7B%7D"
    existing = str(STATE) if STATE.exists() else None
    async with async_playwright() as p:
        browser = await p.chromium.launch(
            channel="chrome",
            headless=False,
            args=["--start-maximized", "--disable-blink-features=AutomationControlled"],
        )
        context = await browser.new_context(
            viewport={"width": 1280, "height": 900},
            storage_state=existing,
        )
        page = await context.new_page()
        await page.goto(url, wait_until="domcontentloaded", timeout=60000)
        print(f"OPEN: {url}", flush=True)
        print(f"TITLE: {await page.title()}", flush=True)

        start = await page.evaluate("""() => {
          if (typeof verifyUser !== 'function') return {available:false};
          const imageDomain = location.hostname.includes('image-generation');
          Promise.resolve().then(() => imageDomain ? verifyUser() : verifyUser(0)).catch(() => {});
          return {available:true};
        }""")
        print("VERIFY_USER:", json.dumps(start), flush=True)
        print("ACTION: Complete any human verification prompt in this one Chrome window.", flush=True)

        deadline = asyncio.get_running_loop().time() + 1800
        last = None
        while asyncio.get_running_loop().time() < deadline:
            if page.is_closed():
                print("STOPPED: verification tab was closed.", flush=True)
                break
            try:
                state = await page.evaluate("""() => {
                  const id = window.generationIdentity?.id || null;
                  const key = window.generationIdentity?.storage?.['userKey-0'] ||
                    Object.entries(localStorage).find(([k]) => k.includes('userKey-0'))?.[1] || null;
                  return {title: document.title, id, keyPresent: !!key,
                    keyLength: key ? String(key).length : 0,
                    clearance: document.cookie.includes('cf_clearance=')};
                }""")
                compact = {k:v for k,v in state.items() if k != "keyLength"}
                if compact != last:
                    print("STATUS:", json.dumps({**compact, "keyLength":state.get("keyLength")}), flush=True)
                    last = compact
                if state.get("id") and state.get("keyPresent"):
                    await context.storage_state(path=str(STATE))
                    print(f"VERIFIED: browser identity and user key captured for {domain}; merged state saved to {STATE}", flush=True)
                    print("KEEP_OPEN: This verification browser will stay open for 10 minutes.", flush=True)
                    await asyncio.sleep(600)
                    break
            except Exception as exc:
                print("POLL:", type(exc).__name__, str(exc)[:160], flush=True)
            await asyncio.sleep(2)

        await context.close()
        await browser.close()

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("domain", nargs="?", default="text-generation.perchance.org")
    args = parser.parse_args()
    asyncio.run(main(args.domain))
