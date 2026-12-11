# Reedsy Manuscript Recovery & Book-Finishing Roadmap

Status: planning baseline, based on a read-only review of the current `main` branch.
Target: improve the existing PerchReedsy app. Do not replace it or create a second editor.

## Product goal

Help the author recover, assess, finish, illustrate, revise, and publish books already in Reedsy Studio. Reedsy remains the account and original-source location. PerchReedsy is the private finishing workspace.

The app must support both:
- Traditional novels with occasional illustrations.
- Illustrated children's books and picture books, where image placement and text/image relationships are central.

## Current repository baseline (verified from source)

- React 19, TypeScript, Vite, Zustand, Tiptap, IndexedDB via idb-keyval.
- Multiple books and sections; section types include front matter, chapters, and back matter.
- Autosave to IndexedDB and a section history/restore workflow.
- Current project backup formats: individual `.djbook` and full-library `.djlib` JSON.
- Current manuscript exports: EPUB and print-to-PDF.
- Tiptap editor supports inline images.
- Cloudflare Worker uses Workers AI for text and image generation; image insertion is a user-approved action in the writing panel.
- Images are stored in the configured R2 bucket; manuscript content stores image URLs.
- Legacy Perchance bridge code remains in the local Express server, but the README says the deployed Worker returns HTTP 410 for those legacy routes. Do not treat Perchance as a working deployed integration.
- DOCX and ODT import/export are explicitly described as planned, not implemented.

## Non-negotiable data safety

1. Never ask for, store, or automate the user's Reedsy password or session.
2. Never overwrite or delete an original manuscript during import.
3. Import into a new PerchReedsy book by default; preserve source file name and import date.
4. Before any bulk transformation, create a recoverable snapshot/backup.
5. AI suggestions are drafts. The author must review and explicitly insert or accept them.
6. Track imported source, conversion warnings, and any content that could not be represented.
7. Keep a portable full-library backup path available and test restore, not just export.
8. Do not send manuscript text to external services unless the author explicitly invokes an AI feature.

## Phase 1 — Reedsy manuscript intake (highest priority)

Implement a dedicated **Import Manuscript** flow.

### Formats
- DOCX: primary Reedsy handoff format; import and export.
- ODT: import and export.
- EPUB: import if feasible without damaging chapter structure or image assets.
- PDF: optional reference-only intake initially; do not promise editable conversion from arbitrary PDFs.
- Existing `.djbook` and `.djlib`: retain current import/restore compatibility.

### Import behavior
- Let the user select one file or multiple manuscripts.
- Parse title, author, headings, chapters/sections, paragraphs, emphasis, links, page breaks, images, captions/alt text, and front/back matter where possible.
- Preserve chapter order and embedded images.
- Show an import preview with detected book title, section count, word count, image count, and conversion warnings.
- Require confirmation before adding the imported book to the library.
- Never silently flatten a document into one chapter.
- Keep the original uploaded file available as a source attachment or downloadable original.

### Acceptance tests
- Import at least one real Reedsy-exported DOCX with multiple chapters.
- Compare source and imported chapter count, order, text, word count, headings, and image count.
- Export the imported book back to DOCX and verify it opens in Word/LibreOffice.
- Re-import that DOCX and compare structure again.
- Test ODT round-trip separately.
- Test a picture-book manuscript with several placed images and captions.
- Test malformed/unsupported files and ensure clear errors with no partial library corruption.

## Phase 2 — Manuscript inventory and completion audit

Add a library-level **Book Status** report. It must analyze only after the user chooses a book or selects an explicit batch.

Per book, report:
- Word count and section/chapter count.
- Empty, unusually short, duplicated, or suspiciously incomplete sections.
- Placeholder text and unresolved notes/questions.
- Missing front matter/back matter elements (as suggestions, not mandatory rules).
- Illustration count and missing/broken image references.
- Structural issues such as heading gaps or sections out of order.
- A simple author-controlled status: Not started, Drafting, Needs revision, Editing, Ready to proof, Ready to publish, Published.

Do not label a book unfinished based on word count alone. Show evidence and let the author decide.

## Phase 3 — Editorial workbench

Build on the existing Tiptap editor and version history:
- Select a paragraph, scene, or chapter for AI feedback.
- Offer separate actions: critique, proofread, improve clarity, rewrite, expand, shorten, dialogue pass, continuity check.
- Present proposed changes side-by-side or as tracked suggestions.
- Accept/reject each suggestion; never silently replace manuscript text.
- Keep named snapshots before large edits and support restore.
- Preserve point of view, tense, character voice, terminology, and author style.
- Add a book-level style sheet and story bible that the author can edit.

## Phase 4 — Illustration workbench

Use the existing approved-insertion image workflow as the starting point:
- Generate an image prompt from a selected scene or passage.
- Let the author edit the prompt and choose style/aspect ratio.
- Show generated image for approval before insertion.
- Support regenerate, crop/replace, alt text, caption, and placement.
- Maintain consistent character appearance through optional approved character reference sheets.
- Keep illustrations optional for novels and first-class for picture books.
- Avoid paying for or generating images automatically without a clear author action.

## Phase 5 — Publishing and quality checks

- DOCX/ODT export with reliable heading and image handling.
- EPUB export with embedded images and metadata validation.
- Print/PDF layout preview with page size, margins, page breaks, headers/footers, and image placement.
- Cover, title page, copyright, dedication, acknowledgements, contents, author bio, and other optional front/back matter.
- Preflight report for missing images, broken links, empty sections, metadata, and export warnings.
- Export a final package plus a source backup; never treat a PDF as the only master copy.

## Repository reuse decisions

- Keep the current PerchReedsy React/Tiptap/Zustand/IndexedDB foundation.
- Study ProseCraft for useful manuscript, import/export, image, and proofreading patterns; do not wholesale replace the existing editor.
- Study Novalist for book/project organization and extension ideas, but verify maintenance and integration cost before adopting code.
- Study Kindling's editorial review and tracked-change patterns as a possible isolated feature source.
- Reuse Harper or LanguageTool for proofreading only after comparing offline/privacy behavior and license/dependency fit.
- Any copied code must retain its license notices and be reviewed for dependency, security, and compatibility impact.

## First implementation milestone

Build and test DOCX import/export as an isolated feature branch. Do not combine it with a UI redesign, AI rewrite overhaul, or publishing overhaul.

Definition of done:
- Real Reedsy DOCX imports into a new book without modifying the source.
- Chapter order, headings, paragraphs, basic formatting, and images survive.
- Import preview and warnings are visible.
- DOCX export opens correctly in common office software.
- Automated tests cover representative files and malformed input.
- Existing `.djbook`, `.djlib`, EPUB, PDF, autosave, and restore workflows still pass.

## Working rule

Inspect existing code and dependencies before adding a library. Keep changes small, testable, reversible, and documented. No rebuild from scratch.
