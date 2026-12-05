# PerchReedsy

PerchReedsy is a local-first illustrated book studio based on the MIT-licensed DiveJump Write editor. It combines a Reedsy-inspired manuscript workspace with an AI writing and illustration assistant powered by Cloudflare Workers AI.

## Included editor foundation

- Rich-text chapter and section editor (Tiptap)
- Batch-import DOCX (.docx), plain-text (.txt), and Markdown (.md) manuscripts into separate local projects
- Front matter, chapters, and back matter
- Multiple books with local IndexedDB persistence
- Writing goals, notes, cover art, and manuscript templates
- EPUB export and print-to-PDF
- Local project/library backup and restore

## Run locally

Requirements: Node.js 20+.

```bash
npm install
npm run dev
```

Set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (see `.env.example`) so the local API can reach Workers AI.

Open http://127.0.0.1:5173. The Vite development server proxies `/api` requests to the local Express service on port 3001.

## Text generation

Open **AI writing** in the top bar, describe the writing task, generate a draft, review it, and choose **Insert at cursor in manuscript** when you want to add it to the active section.

Generation runs on Cloudflare Workers AI. The default model is `@cf/meta/llama-3.1-8b-instruct-fp8-fast`, chosen because it is the cheapest model that still produces usable fiction. One call returns both the prose and an illustration prompt, separated by an `IMAGE_PROMPT:` line, so the illustration prompt always matches the prose that was just generated.

The model and step count are configurable through `TEXT_MODEL`, `IMAGE_MODEL` and `IMAGE_STEPS`. For better prose, set `TEXT_MODEL` to `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (roughly six times the cost per draft).

## Automatic illustrations

The writing panel prepares an illustration for a newly generated scene and shows it for review. Images are inserted only when you choose **Insert illustration at cursor**. Automatic illustrations can be switched off in the writing panel.

The default image model is `@cf/black-forest-labs/flux-1-schnell` at 1 step. A 1024x1024 image is billed at 4.80 neurons per 512x512 tile plus 9.60 per step, so 1 step costs about 58 neurons and 4 steps about 173. Workers AI includes 10,000 neurons per day, which is roughly 170 illustrations a day at 1 step.

`flux-1-schnell` produces square images only and rejects `width`/`height`. For portrait book illustrations and character-consistent edits, `@cf/black-forest-labs/flux-2-klein-4b` is cheaper per image (~105 neurons) and accepts dimensions, but it requires a `multipart/form-data` request instead of JSON, so `worker/index.ts` needs an extra branch before switching to it.

## Saving and version history

Every edit autosaves to IndexedDB one second after you stop typing. The status bar shows whether the manuscript is
saved and how long ago, so you never have to guess.

Switching sections flushes any pending edit first. Previously, text typed in the second before you clicked another
chapter was discarded; that is fixed.

Each autosave also records a version of that section. Open **History** in the status bar to browse the last 30
versions with their timestamps and word counts, and restore any of them. Restoring keeps your current text as a
version first, so a restore can be undone.

Undo (Cmd/Ctrl+Z) works within the section you are editing. For anything older, use History.

## Image storage

Illustrations are generated, stored in the `perchreedsy-images` R2 bucket, and referenced from the manuscript by a
short URL (`/api/images/<id>.jpg`). Only the URL is saved with your book, so a manuscript with thirty illustrations
stays a few kilobytes instead of tens of megabytes.

- `POST /api/images` accepts a base64 data URL and stores it (8 MB limit).
- `GET /api/images/<key>` serves it with immutable caching and ETag support.
- Images inserted with **Insert Image** are uploaded the same way instead of being embedded.

EPUB export fetches each stored image and inlines it before building the archive, so exports stay self-contained.
If object storage is ever unreachable, generation falls back to inline base64 rather than losing the image.

## Deploy to Cloudflare

`wrangler.jsonc` deploys the built SPA as static assets and routes `/api/*` to the Worker, which uses the `AI` and
`IMAGES` bindings directly.

```bash
npm run build
npx wrangler deploy
```

For local development the Vite dev server proxies `/api` to the Express service on port 3001. Express has no AI binding, so it calls the same models through the Cloudflare REST API. Set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in your environment (or `.env`) for that path to work. `npm run dev:worker` runs the Worker itself locally instead.

## Legacy Perchance bridge

`server/index.ts` still contains the original unofficial Perchance text bridge and `image_worker/` still contains the Python image worker. Both rely on browser automation and only work from a residential IP: Perchance's verification endpoint returns a Turnstile challenge to any datacenter IP, including Cloudflare. They are kept for local experimentation and are not used by the deployed Worker, which answers those routes with HTTP 410.

## Importing manuscripts

Open **Library → Import** and select a .docx, .txt, or .md manuscript. DOCX import uses Mammoth to retain semantic headings, paragraphs, basic inline formatting, lists, links, and embedded images; exact Word page layout and floating text boxes are not reproduced. Markdown headings and explicit Chapter/Part/Prologue/Epilogue headings become separate sections; paragraph order and text are preserved. Multiple files can be selected in one import. The original files are never modified. Existing .djbook/.djlib backups continue to import as before. EPUB import is the next import milestone.

## Manuscript review and illustration workflow

Use the **Review** action to see deterministic structure checks and possible visual passages. Build a persistent book bible across chapters to collect summaries, characters, locations, timeline evidence, style observations, and open questions. Developmental and continuity passes can use that saved context. AI editorial passes run on one selected section at a time; suggestions show the original and proposed wording, and only accepted changes are written into the book. The illustration planner separately proposes scene anchors and image prompts. Select **Generate and insert here** to create an illustration and insert it after the matching passage. If the exact anchor cannot be found, insertion is cancelled.

## Reedsy Studio workflow

Reedsy Studio remains the canonical place to sign in and manage your Reedsy account. PerchReedsy does not collect Reedsy credentials or automate account login. The current editor foundation supports its own project backup format plus EPUB/PDF export. DOCX import is now available through Library → Import. DOCX export and ODT support remain future compatibility work.

## Notes

- Manuscripts are stored locally in the browser. Export backups regularly.
- Workers AI usage is capped at 10,000 neurons per day on the free plan; beyond that requires the Workers Paid plan.
- Illustrations live in R2 and the manuscript stores only their URL. Cover art is still stored inline as base64.
- The included DiveJump Write source is MIT licensed; see `LICENSE`.
