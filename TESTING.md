# PerchReedsy verification

## Repeatable build and browser smoke tests

These checks do not contact Perchance and are suitable for GitHub Actions:

```bash
npm install
npx playwright install chromium
npm run build
npm test
```

The smoke test checks API health, rejects empty text and illustration requests, opens the editor in Chromium, and verifies that the Perchance writing panel opens without browser runtime errors.

## Manual live Perchance test

Perchance uses Cloudflare/Turnstile verification and does not provide a stable, documented public developer API. Live generation is therefore a manual local test, not a GitHub Actions gate. A human may need to complete the verification in the visible browser window.

In terminal 1:

```bash
cd image_worker
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
# macOS: the worker automatically uses /Applications/Google Chrome.app when present.
# Linux/Windows: install Playwright Chromium when needed:
playwright install chromium
uvicorn app:app --host 127.0.0.1 --port 8000
```

In terminal 2, from the project root:

```bash
PERCHANCE_LIVE_TEST=true npm test

# Once text generation works, also test the illustration flow:
PERCHANCE_LIVE_TEST=true PERCHANCE_IMAGE_LIVE_TEST=true npm test
```

The text-only test sends one real short text-generation request. Enabling the image flag adds a real illustration request; that flow first generates an image prompt with Perchance text and then requests an image. The worker opens a visible browser for the user to complete any verification; it does not solve CAPTCHAs automatically. Allow several minutes for manual verification and generation.

## Image generation

The illustration endpoint first asks Perchance for an image prompt, then makes a separate Perchance image-generation request. Test it only after live text generation succeeds. Generated results remain local and should be reviewed before insertion into a manuscript.

Do not expose the worker beyond `127.0.0.1`. Never put Perchance cookies, browser storage state, or credentials in source control.
