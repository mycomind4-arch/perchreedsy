# PerchReedsy

PerchReedsy is a local-first illustrated book studio based on the MIT-licensed DiveJump Write editor. It combines a Reedsy-inspired manuscript workspace with an optional Perchance writing assistant.

## Included editor foundation

- Rich-text chapter and section editor (Tiptap)
- Front matter, chapters, and back matter
- Multiple books with local IndexedDB persistence
- Writing goals, notes, cover art, and manuscript templates
- EPUB export and print-to-PDF
- Local project/library backup and restore

## Run locally

Requirements: Node.js 20+, Python 3.11+, and Google Chrome or Playwright Chromium. On macOS, the local worker automatically uses the installed Google Chrome app when available.

```bash
npm install
npx playwright install chromium

# On macOS 13, use installed Chrome for the Node smoke test if bundled Chromium is unsupported:
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm test

# In a second terminal:
cd image_worker
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
# The worker uses system Google Chrome on macOS when available.
# On Linux/Windows, install the Playwright browser if it is not already installed:
playwright install chromium
uvicorn app:app --host 127.0.0.1 --port 8000

# Back in the project root:
npm run dev
```

Open http://127.0.0.1:5173. The Vite development server proxies `/api` requests to the local Express service on port 3001.

## Perchance text generation

Open **Perchance AI** in the top bar, describe the writing task, generate a draft, review it, and choose **Insert at cursor in manuscript** when you want to add it to the active section.

Before the first generation, open **Perchance AI** and use **Connect text**. A single visible Chrome window opens for Perchance's normal browser verification. Complete any human check there, return to the writing panel, and select **Check connections**. Repeat with **Connect images** before using automatic illustrations. The verification state is saved locally; normal generation requests reuse it and do not open temporary browser windows.

The text adapter forwards prompts to the local Python worker, which uses the unofficial `perchance-python` client. Perchance does not document this as a stable public developer API. It may change, impose rate limits, or require interactive verification. The app does not ask for a Perchance password or API key.

The bridge binds only to `127.0.0.1`; do not expose it publicly. Generated text is not inserted automatically.

## Automatic Perchance illustrations

The writing panel can automatically prepare an illustration prompt from a newly generated scene, then send it to the local image worker. Images are shown for review and are inserted only when you choose **Insert illustration at cursor**.

The same worker handles both text and image generation. Start it in a second terminal:

```bash
cd image_worker
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
playwright install chromium
uvicorn app:app --host 127.0.0.1 --port 8000
```

Keep it running at `http://127.0.0.1:8000` while using PerchReedsy. The app sends generated scene prompts to its `/v1/images/generations` endpoint. The worker uses the unofficial `perchance-python` client; this can stop working if Perchance changes its site or verification. It reads the saved local browser session and does not open a new Chrome window for each generation.

The illustration flow uses a second Perchance text request to write the image prompt, then an image-generation request. It runs after the prose has appeared, so you can review or insert the text while the image is being prepared. Automatic illustrations can be switched off in the writing panel.

## Reedsy Studio workflow

Reedsy Studio remains the canonical place to sign in and manage your Reedsy account. PerchReedsy does not collect Reedsy credentials or automate account login. The current editor foundation supports its own project backup format plus EPUB/PDF export. DOCX/ODT import-export is a planned bridge milestone so manuscripts can move between Reedsy Studio and PerchReedsy more conveniently.

## Notes

- Manuscripts are stored locally in the browser. Export backups regularly.
- Perchance availability and rate limits are controlled by Perchance.
- The included DiveJump Write source is MIT licensed; see `LICENSE`.
