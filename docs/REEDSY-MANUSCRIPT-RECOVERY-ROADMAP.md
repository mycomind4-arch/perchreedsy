# Reedsy Manuscript Recovery & Book-Finishing Roadmap

Status: implementation baseline based on source review of PerchReedsy.
Target: improve the existing PerchReedsy app. Do not replace it or create a second editor.

## Product goal

Help the author recover, assess, finish, illustrate, revise, and publish books already in Reedsy Studio. Reedsy remains the account and original-source location. PerchReedsy is the private finishing workspace.

Support both traditional novels with occasional illustrations and illustrated children's/picture books where image placement and text/image relationships are central.

## Current repository baseline

- React 19, TypeScript, Vite, Zustand, Tiptap, IndexedDB via idb-keyval.
- Multiple books and sections; section types include front matter, chapters, and back matter.
- Autosave to IndexedDB and section history/restore.
- Current project backup formats: individual `.djbook` and full-library `.djlib` JSON.
- Current manuscript exports: EPUB and print-to-PDF.
- Tiptap editor supports inline images.
- Cloudflare Worker uses Workers AI for text and image generation; image insertion is user-approved.
- Images are stored in the configured R2 bucket; manuscript content stores image URLs.
- Legacy Perchance bridge code remains in the local Express server; the deployed Worker returns HTTP 410 for those legacy routes. Do not treat Perchance as a working deployed integration.

## Non-negotiable data safety

1. Never ask for, store, or automate the user's Reedsy password, cookies, or session token.
2. Never overwrite or delete an original Reedsy manuscript during import.
3. Import into a new PerchReedsy book by default. Generate a fresh local book ID so imports cannot overwrite an existing book.
4. Before any bulk transformation, create a recoverable snapshot/backup.
5. AI suggestions are drafts. The author must review and explicitly insert or accept them.
6. Track source, capture date, conversion warnings, and content that could not be represented.
7. Keep portable `.djbook` and `.djlib` backup paths available and test restore.
8. Do not send manuscript text to external services unless the author explicitly invokes an AI feature.

## Phase 1 — Reedsy manuscript intake (highest priority)

### Verified Reedsy intake assumptions

- Reedsy's normal Studio export flow documents EPUB 3 and print PDF.
- Reedsy separately documents a Word backup action under Bookshelf → Manage → Exports → Back Up. Availability may differ by account or current UI; this is optional and must never be a prerequisite.
- Do not claim that a normal DOCX export is available to every user.
- Do not assume a public Reedsy bookshelf API or build against undocumented private endpoints.
- PDF is a reference/reading copy initially, not a reliable editable manuscript source.

### Reedsy Bridge browser companion

The first implementation lives in `reedsy-bridge/` as a Chrome Manifest V3 extension.

- User signs into Reedsy directly in Chrome. The extension does not request credentials, cookies, broad host access, or background access.
- User clicks the extension action to inspect the currently visible Reedsy page.
- It can list visible same-site links as navigation hints; the user opens each book/chapter manually.
- User explicitly captures the open chapter. It reads visible editor content only after that click.
- Multiple captured chapters are accumulated locally in extension storage until the user builds a `.djbook` file.
- The generated file uses PerchReedsy's existing book/section JSON structure and imports through Library → Import.
- Captures are local to the browser. No server upload or automatic Reedsy navigation occurs.
- Chapter capture is one chapter at a time. The extension must not claim that it can bulk-read the entire private library.
- Image URLs may remain Reedsy-authenticated or otherwise inaccessible outside Reedsy. This must be surfaced as a limitation; verify image portability before promising preservation.
- Reedsy may change its editor DOM. Selectors are best-effort and must fail clearly rather than silently produce empty or partial books.

### Other intake paths

- EPUB: next preferred automated import path; preserve spine order, chapter structure, metadata, and image assets.
- Optional Word backup: support only if the user can actually access it in their Reedsy account.
- ODT: consider after a real sample file is available.
- PDF: reference-only initially; do not promise faithful editable conversion from arbitrary PDFs.
- Existing `.djbook` and `.djlib`: retain compatibility.

### Import behavior and acceptance tests

- Preview detected title, author, section count, word count, image count, and warnings before committing a book.
- Preserve chapter order, paragraphs, basic emphasis, links, and images where recoverable.
- Never silently flatten a multi-chapter book into one section.
- Generate a new ID for each import; do not overwrite an existing library item on ID collision.
- Test with at least one real Reedsy manuscript and compare chapter order, text, word count, headings, and images.
- Test malformed/unsupported files and ensure no partial library corruption.
- Verify all image URLs remain accessible after import; if not, provide a clear re-add/relink path.

## Phase 2 — Manuscript inventory and completion audit

Add a library-level Book Status report, only after the user selects a book or explicit batch.

Per book, report word count, section/chapter count, empty or unusually short sections, duplicated or placeholder text, unresolved notes, optional front/back matter suggestions, illustration count, broken image references, and structural issues. Status is author-controlled. Do not label a book unfinished based on word count alone.

## Phase 3 — Editorial workbench

Build on the existing Tiptap editor and version history:
- Separate actions for critique, proofread, clarity, rewrite, expand, shorten, dialogue, and continuity.
- Present proposed changes as reviewable suggestions.
- Accept/reject each suggestion; never silently replace manuscript text.
- Named snapshots before large edits and restore support.
- Author-editable style sheet and story bible.

## Phase 4 — Illustration workbench

Use the existing approved-insertion image workflow:
- Generate a prompt from selected text; allow editing before generation.
- Show image for approval before insertion.
- Support regenerate, crop/replace, alt text, caption, and placement.
- Optional character reference sheets for consistency.
- Keep illustrations optional for novels and first-class for picture books.
- Never spend image-generation credits automatically.

## Phase 5 — Publishing and quality checks

- Reliable EPUB export with embedded images and metadata validation.
- Print/PDF layout preview with page size, margins, page breaks, headers/footers, and image placement.
- Optional DOCX/ODT export only after a concrete format requirement and implementation are validated.
- Preflight report for missing images, broken links, empty sections, metadata, and export warnings.
- Final package plus source backup; never treat PDF as the only master copy.

## Repository reuse decisions

- Keep the current PerchReedsy React/Tiptap/Zustand/IndexedDB foundation.
- Study ProseCraft for manuscript, image, proofreading, and import/export patterns; do not wholesale replace the editor.
- Study Novalist for book organization and extension ideas after checking maintenance and integration cost.
- Study Kindling's editorial review and tracked-change patterns as an isolated feature source.
- Any copied code must retain license notices and be reviewed for dependency, security, and compatibility impact.

## Working rule

Inspect existing code and dependencies before adding a library. Keep changes small, testable, reversible, and documented. No rebuild from scratch. Never claim a browser integration, import, test, or deployment works until verified against a real Reedsy page and sample manuscript.
