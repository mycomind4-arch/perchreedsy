import type { Book, Section } from '../types';

function id(): string {
  return globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function titleFromFilename(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Imported manuscript';
}

function paragraph(text: string) {
  return { type: 'paragraph', content: text ? [{ type: 'text', text }] : [] };
}

function toEditorDocument(lines: string[]) {
  return JSON.stringify({ type: 'doc', content: lines.map(paragraph) });
}

function splitManuscript(source: string, markdown: boolean): Array<{ title: string; paragraphs: string[] }> {
  const chapters: Array<{ title: string; paragraphs: string[] }> = [];
  let current = { title: 'Manuscript', paragraphs: [] as string[] };
  const flush = () => {
    if (current.paragraphs.length || chapters.length === 0) chapters.push(current);
  };
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  for (const raw of lines) {
    const line = raw.trim();
    const heading = markdown ? line.match(/^#{1,2}\s+(.+)$/) : null;
    const chapterHeading = line.match(/^(chapter|part|prologue|epilogue)\s+([\wIVXLC.-]+)?\s*[:—-]?\s*(.*)$/i);
    const isHeading = heading || chapterHeading;
    if (isHeading) {
      if (current.paragraphs.length || chapters.length === 0) flush();
      current = { title: heading ? heading[1].trim() : line, paragraphs: [] };
      continue;
    }
    if (!line) continue;
    if (markdown && /^([-*_])\1{2,}$/.test(line)) continue;
    const clean = markdown
      ? line.replace(/^[-*+]\s+/, '').replace(/^\d+[.)]\s+/, '').replace(/\*\*(.*?)\*\*/g, '$1').replace(/\*(.*?)\*/g, '$1').replace(/__(.*?)__/g, '$1').replace(/_(.*?)_/g, '$1')
      : line;
    current.paragraphs.push(clean);
  }
  if (current.paragraphs.length || chapters.length === 0) flush();
  return chapters.filter((chapter) => chapter.paragraphs.length > 0 || chapters.length === 1);
}

/** Import plain-text or Markdown manuscripts without changing the source file. */
export async function importManuscriptFile(file: File): Promise<Book> {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension !== 'txt' && extension !== 'md' && extension !== 'markdown') {
    throw new Error('Supported manuscript formats in this importer are .txt and .md. DOCX/EPUB import is a separate parser milestone.');
  }
  const source = await file.text();
  if (!source.trim()) throw new Error('The manuscript file is empty.');
  const parts = splitManuscript(source, extension !== 'txt');
  if (!parts.length) throw new Error('No manuscript text could be found.');
  const now = new Date().toISOString();
  const title = titleFromFilename(file.name);
  const sections: Section[] = parts.map((part, index) => ({
    id: id(),
    type: 'chapter',
    title: part.title === 'Manuscript' ? title : part.title,
    content: toEditorDocument(part.paragraphs),
    order: index,
    notes: [],
  }));
  return {
    id: id(),
    title,
    author: '',
    template: 'reedsy',
    sections,
    coverImage: null,
    paragraphIndent: true,
    chapterNumbers: true,
    dailyGoal: 1000,
    wordCountGoal: 80000,
    goalHistory: [],
    createdAt: now,
    updatedAt: now,
  };
}
