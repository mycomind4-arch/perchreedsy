import type { Book, Section } from '../types';

export type DiagnosticSeverity = 'info' | 'warning' | 'blocking';

export interface ManuscriptDiagnostic {
  id: string;
  sectionId: string;
  sectionTitle: string;
  severity: DiagnosticSeverity;
  category: 'structure' | 'placeholder' | 'length' | 'continuity';
  message: string;
  excerpt?: string;
}

export interface IllustrationCandidate {
  id: string;
  sectionId: string;
  sectionTitle: string;
  paragraphIndex: number;
  anchorText: string;
  reason: string;
}

export interface ManuscriptAnalysis {
  wordCount: number;
  chapterCount: number;
  emptySections: number;
  diagnostics: ManuscriptDiagnostic[];
  illustrationCandidates: IllustrationCandidate[];
  readiness: {
    manuscriptImported: 'complete';
    nonEmptyContent: 'complete' | 'needs-attention';
    structureReview: 'not-run';
    proofreading: 'not-run';
    developmentalReview: 'not-run';
    illustrations: 'not-run';
    publishingPreflight: 'not-run';
  };
}

function collectText(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const node = value as { text?: unknown; content?: unknown };
  const own = typeof node.text === 'string' ? node.text : '';
  const children = Array.isArray(node.content) ? node.content.map(collectText).filter(Boolean).join(' ') : '';
  return [own, children].filter(Boolean).join(' ');
}

function sectionText(section: Section): string {
  try {
    return collectText(JSON.parse(section.content));
  } catch {
    return section.content;
  }
}

function words(text: string): string[] {
  return text.match(/[\p{L}\p{N}’'-]+/gu) ?? [];
}

function splitParagraphs(section: Section): string[] {
  try {
    const parsed = JSON.parse(section.content) as { content?: unknown[] };
    if (!Array.isArray(parsed.content)) return sectionText(section).split(/\n{2,}/).filter(Boolean);
    return parsed.content.map((node) => collectText(node).trim()).filter(Boolean);
  } catch {
    return section.content.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  }
}

/** Fast, deterministic checks only. This deliberately does not claim to judge literary quality. */
export function analyzeManuscript(book: Book): ManuscriptAnalysis {
  const diagnostics: ManuscriptDiagnostic[] = [];
  const illustrationCandidates: IllustrationCandidate[] = [];
  let wordCount = 0;
  let emptySections = 0;
  const chapters = book.sections.filter((section) => section.type === 'chapter');

  for (const section of book.sections) {
    const text = sectionText(section);
    const count = words(text).length;
    wordCount += count;
    if (!text.trim()) {
      emptySections += 1;
      diagnostics.push({
        id: section.id + ':empty',
        sectionId: section.id,
        sectionTitle: section.title,
        severity: 'warning',
        category: 'structure',
        message: 'This section is empty.',
      });
      continue;
    }
    if (section.type === 'chapter' && count < 100) {
      diagnostics.push({
        id: section.id + ':short',
        sectionId: section.id,
        sectionTitle: section.title,
        severity: 'info',
        category: 'length',
        message: 'Short chapter or fragment — confirm whether this is intentional.',
      });
    }
    const placeholder = text.match(/\b(TODO|FIXME|TK|TBD|INSERT HERE|[Ff]ill in later)\b/);
    if (placeholder) {
      diagnostics.push({
        id: section.id + ':placeholder',
        sectionId: section.id,
        sectionTitle: section.title,
        severity: 'warning',
        category: 'placeholder',
        message: 'Possible unfinished placeholder text found.',
        excerpt: placeholder[0],
      });
    }
    const paragraphs = splitParagraphs(section);
    paragraphs.forEach((paragraph, index) => {
      // These are review candidates, not automatic decisions that an image is required.
      const visualCue = /\b(suddenly|for the first time|stood before|looked out over|towered above|the room was|the landscape|the city|the battlefield|the creature|the ship)\b/i.test(paragraph);
      if (paragraph.length >= 180 && visualCue) {
        illustrationCandidates.push({
          id: section.id + ':p' + index,
          sectionId: section.id,
          sectionTitle: section.title,
          paragraphIndex: index,
          anchorText: paragraph.slice(0, 220),
          reason: 'Visually descriptive passage that may benefit from an illustration.',
        });
      }
    });
  }

  return {
    wordCount,
    chapterCount: chapters.length,
    emptySections,
    diagnostics,
    illustrationCandidates,
    readiness: {
      manuscriptImported: 'complete',
      nonEmptyContent: wordCount > 0 ? 'complete' : 'needs-attention',
      structureReview: 'not-run',
      proofreading: 'not-run',
      developmentalReview: 'not-run',
      illustrations: 'not-run',
      publishingPreflight: 'not-run',
    },
  };
}

export type EditorialPass = 'proofread' | 'copyedit' | 'line-edit' | 'developmental' | 'continuity' | 'expand';

export function buildEditorialPrompt(input: {
  pass: EditorialPass;
  bookTitle: string;
  sectionTitle: string;
  sectionText: string;
  authorGuidance?: string;
  bookContext?: string;
}): string {
  const instructions: Record<EditorialPass, string> = {
    proofread: 'Correct spelling, grammar, punctuation, and obvious typographical errors. Preserve wording and voice wherever possible.',
    copyedit: 'Improve correctness, clarity, consistency, and sentence construction while preserving the author’s voice and meaning.',
    'line-edit': 'Improve rhythm, flow, precision, dialogue, and prose at sentence level. Do not flatten the author’s distinctive style.',
    developmental: 'Review structure, pacing, stakes, scene purpose, character motivation, and reader comprehension. Diagnose first; do not rewrite the manuscript.',
    continuity: 'Identify contradictions in names, dates, physical descriptions, locations, chronology, and established facts. Separate evidence from inference.',
    expand: 'Propose a targeted expansion that deepens the existing scene, character, setting, or explanation without adding unsupported plot facts. Return an addition proposal, not a silent replacement.',
  };
  return [
    'You are a careful professional book editor. Treat the supplied manuscript as copyrighted author-owned material.',
    'Return structured JSON with: summary, findings (array of {severity, category, explanation, quotedText}), and proposedChanges (array of {originalText, replacementText, rationale}).',
    'Do not invent facts or silently alter the author’s intent. If uncertain, flag a question instead of guessing.',
    'EDITORIAL PASS: ' + input.pass,
    'TASK: ' + instructions[input.pass],
    'BOOK: ' + input.bookTitle,
    'SECTION: ' + input.sectionTitle,
    input.authorGuidance ? 'AUTHOR GUIDANCE: ' + input.authorGuidance : '',
    input.bookContext ? 'BOOK BIBLE CONTEXT (treat inferred details as uncertain): ' + input.bookContext : '',
    'MANUSCRIPT TEXT (this section only):',
    input.sectionText,
  ].filter(Boolean).join('\n\n');
}

export function buildIllustrationPlanPrompt(bookTitle: string, sectionTitle: string, sectionText: string, visualStyle: string): string {
  return [
    'Create an illustration plan for this book passage. Do not rewrite the prose.',
    'Return JSON array items with: anchorQuote (exact short quote from the passage), sceneDescription, composition, visualStyle, aspectRatio, altText, and imagePrompt.',
    'Choose only moments that genuinely benefit from an image. Return an empty array if none do.',
    'Keep recurring character appearance and setting details consistent; never invent a named character or plot event.',
    'BOOK: ' + bookTitle,
    'SECTION: ' + sectionTitle,
    'STYLE: ' + visualStyle,
    'PASSAGE:',
    sectionText,
  ].join('\n\n');
}


export function buildBookBiblePrompt(
  bookTitle: string,
  sectionTitle: string,
  sectionText: string,
  chunkLabel: string,
): string {
  return [
    'Extract a continuity reference from this author-owned manuscript passage. Do not rewrite it.',
    'Return valid JSON only with keys: summary, characters, locations, timeline, styleGuide, openQuestions.',
    'characters: array of {name, description, certainty}; locations: array of {name, description, certainty}; certainty must be explicit or inferred.',
    'timeline: array of {event, evidence}. Evidence must be a short exact quotation from this passage.',
    'styleGuide: array of observable voice, tense, point-of-view, formatting, and recurring style facts.',
    'openQuestions: array of uncertainties or contradictions that need author review.',
    'Do not invent facts. If a detail is implied rather than directly stated, mark it inferred. Return empty arrays when there is no evidence.',
    'BOOK: ' + bookTitle,
    'SECTION: ' + sectionTitle,
    'PASSAGE CHUNK: ' + chunkLabel,
    'PASSAGE:',
    sectionText,
  ].join('\n\n');
}
