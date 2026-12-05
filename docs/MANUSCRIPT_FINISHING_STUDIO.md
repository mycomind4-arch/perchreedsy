# Manuscript finishing studio — implementation notes

## Product contract

PerchReedsy is being extended from a local-first book editor into a manuscript finishing and publishing studio. The author remains in control: source manuscripts are imported as new projects, editorial work is proposed as reviewable changes, and no AI operation silently replaces the source.

## Current milestone

- Add credential-free manuscript import for DOCX, plain text, and Markdown.
- Preserve paragraph order and split explicit chapter/part/prologue/epilogue headings into sections.
- Keep the original file untouched; imports create a separate PerchReedsy project.
- Add a deterministic manuscript diagnostic layer before relying on AI judgements.
- Add author-approved AI editorial passes and an anchored illustration planning/generation flow.
- Prepare illustration opportunities as anchored suggestions, not automatic destructive insertions.

## Next import adapters

1. DOCX: use Mammoth (mwilliamson/mammoth.js, BSD-2-Clause) for semantic DOCX-to-HTML conversion. Sanitize converted HTML before passing it to Tiptap. Mammoth explicitly does not reproduce exact page layout and does not sanitize input; retain its license notice.
2. EPUB: use a maintained ZIP/XML parser and parse the OPF spine plus XHTML; preserve embedded images and reading order. Do not flatten EPUB to plain text.
3. ODT: add a dedicated ODT parser only after round-trip fixtures exist.
4. Reedsy: use user-exported files. Do not request Reedsy passwords, automate sign-in, or claim an official API.

## Editorial workflow

- Proofread, copyedit, line edit, developmental review, continuity review, expansion, and publication QA are distinct passes.
- Every proposal carries the section context, quoted original wording, rationale, and replacement text. The current UI accepts changes only when the original wording can be located safely within one editor text run.
- The UI must show before/after text and require explicit acceptance. Store accepted edits as new versions.
- Expansion is opt-in and always shown as an addition or replacement proposal.
- Build and persist a draft cross-chapter book bible from the manuscript: section summaries, characters, locations, timeline evidence, style observations, and open questions. Distinguish explicit facts from model inferences, require author verification before treating facts as canon, and feed the saved bible into developmental and continuity passes.
- Long manuscripts are processed by section-sized chunks with rolling summaries and named entities, not by truncating the book to its final few thousand characters. The current book-bible builder processes chapter chunks sequentially and persists the aggregate locally.

## Illustration workflow

- First produce an illustration plan for a selected section: nearby text anchor, scene summary, suggested placement, style, aspect ratio, and prompt. This is section-scoped today; whole-book batch planning remains future work.
- Generate images on explicit author action and independently from prose editing.
- Insert only after author approval, immediately after the matching paragraph anchor; if the exact anchor is not found, cancel insertion. Replace, move, regenerate, and richer image management remain future work.
- Use a visual bible for recurring characters, locations, period details, palette, and medium.
- Existing Workers AI FLUX integration is the current provider. Perchance routes in the existing Worker return HTTP 410 and must not be presented as working.

## Publishing

- Keep the existing EPUB and PDF pathways while the shared PDF engine is developed separately.
- Reuse that PDF engine through a stable export adapter once its public interface is settled; do not create a competing PDF subsystem.
- Add EPUB validation, image/alt-text checks, front/back matter checks, and a preflight report before claiming publication readiness.

## Public code and license policy

- Prefer dependencies with permissive licenses and clear maintenance.
- Mammoth is BSD-2-Clause and is a suitable DOCX conversion candidate, subject to sanitization and preserving notices.
- Do not copy AGPL/GPL/BSL source into this MIT-licensed codebase without a deliberate licensing decision. Prefer implementing compatible ideas or using separately licensed components.
- Keep third-party notices in NOTICE.md and review transitive licenses before shipping.

## Acceptance criteria

- Import creates a separate book and never overwrites an existing project.
- Chapter headings and paragraph order survive import fixtures.
- Original source file remains unchanged.
- Every AI edit is previewable, reversible, and author-approved.
- Illustration plans point to stable section/text anchors and generation failures do not affect manuscript content.
- Readiness indicators are based on explicit checks and show unknown when a check has not run.