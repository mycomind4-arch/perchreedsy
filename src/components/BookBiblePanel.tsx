import { useState } from 'react';
import { BookOpenCheck, Loader2, RefreshCw } from 'lucide-react';
import { useBookStore } from '../store/bookStore';
import { buildBookBiblePrompt } from '../lib/manuscript-analysis';
import type { BookBible } from '../types';

type Extracted = {
  summary?: string;
  characters?: Array<{ name?: string; description?: string; certainty?: string }>;
  locations?: Array<{ name?: string; description?: string; certainty?: string }>;
  timeline?: Array<{ event?: string; evidence?: string }>;
  styleGuide?: string[];
  openQuestions?: string[];
};

function collectText(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const node = value as { text?: unknown; content?: unknown };
  const own = typeof node.text === 'string' ? node.text : '';
  const children = Array.isArray(node.content) ? node.content.map(collectText).join(' ') : '';
  return [own, children].filter(Boolean).join(' ');
}

function getSectionText(content: string): string {
  try { return collectText(JSON.parse(content)); } catch { return content; }
}

function chunkText(text: string, limit = 6500): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + limit, text.length);
    if (end < text.length) {
      const boundary = text.lastIndexOf(' ', end);
      if (boundary > start + Math.floor(limit * 0.65)) end = boundary + 1;
    }
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks;
}

function parseExtract(raw: string): Extracted {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The model did not return structured book facts.');
  return JSON.parse(raw.slice(start, end + 1)) as Extracted;
}

function mergeNamed<T extends { name: string; description: string; firstSeenIn: string; certainty: 'explicit' | 'inferred' }>(
  list: T[],
  item: T,
): T[] {
  const index = list.findIndex((entry) => entry.name.toLowerCase() === item.name.toLowerCase());
  if (index < 0) return [...list, item];
  const next = [...list];
  const existing = next[index];
  next[index] = {
    ...existing,
    description: [existing.description, item.description].filter(Boolean).filter((value, i, values) => values.indexOf(value) === i).join(' '),
    certainty: existing.certainty === 'explicit' || item.certainty === 'explicit' ? 'explicit' : 'inferred',
  };
  return next;
}

export default function BookBiblePanel() {
  const { book, setBookBible } = useBookStore();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState('');

  const buildBible = async () => {
    const sections = book.sections
      .filter((section) => section.type === 'chapter')
      .map((section) => ({ section, text: getSectionText(section.content).trim() }))
      .filter((item) => item.text.length > 0);
    if (!sections.length) { setError('There are no non-empty chapters to analyze.'); return; }

    const tasks = sections.flatMap(({ section, text }) =>
      chunkText(text).map((chunk, index, all) => ({ section, chunk, label: (index + 1) + ' of ' + all.length })),
    );
    setRunning(true);
    setError('');
    setProgress({ done: 0, total: tasks.length });

    const summaries: BookBible['sectionSummaries'] = [];
    let characters: BookBible['characters'] = [];
    let locations: BookBible['locations'] = [];
    const timeline: BookBible['timeline'] = [];
    const styleGuide: string[] = [];
    const openQuestions: string[] = [];

    try {
      for (let index = 0; index < tasks.length; index += 1) {
        const task = tasks[index];
        const prompt = buildBookBiblePrompt(book.title, task.section.title, task.chunk, task.label);
        const response = await fetch('/api/ai/text', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt, includeImagePrompt: false, maxTokens: 1800 }),
        });
        const data = await response.json() as { text?: string; error?: string };
        if (!response.ok || !data.text) throw new Error(data.error || 'Book analysis failed in ' + task.section.title + '.');
        const extracted = parseExtract(data.text);
        const existingSummary = summaries.find((item) => item.sectionId === task.section.id);
        if (extracted.summary?.trim()) {
          if (existingSummary) existingSummary.summary += ' ' + extracted.summary.trim();
          else summaries.push({ sectionId: task.section.id, sectionTitle: task.section.title, summary: extracted.summary.trim() });
        }
        for (const item of extracted.characters ?? []) {
          if (!item.name?.trim()) continue;
          characters = mergeNamed(characters, {
            name: item.name.trim(),
            description: item.description?.trim() ?? '',
            firstSeenIn: task.section.title,
            certainty: item.certainty === 'explicit' ? 'explicit' : 'inferred',
          });
        }
        for (const item of extracted.locations ?? []) {
          if (!item.name?.trim()) continue;
          locations = mergeNamed(locations, {
            name: item.name.trim(),
            description: item.description?.trim() ?? '',
            firstSeenIn: task.section.title,
            certainty: item.certainty === 'explicit' ? 'explicit' : 'inferred',
          });
        }
        for (const item of extracted.timeline ?? []) {
          if (item.event?.trim()) timeline.push({
            event: item.event.trim(),
            sectionTitle: task.section.title,
            evidence: item.evidence?.trim() ?? '',
          });
        }
        for (const item of extracted.styleGuide ?? []) {
          if (item?.trim() && !styleGuide.some((value) => value.toLowerCase() === item.trim().toLowerCase())) styleGuide.push(item.trim());
        }
        for (const item of extracted.openQuestions ?? []) {
          if (item?.trim() && !openQuestions.some((value) => value.toLowerCase() === item.trim().toLowerCase())) openQuestions.push(item.trim());
        }
        setProgress({ done: index + 1, total: tasks.length });
      }

      const bible: BookBible = {
        synopsis: summaries.map((item) => item.summary).join(' ').slice(0, 5000),
        sectionSummaries: summaries,
        characters,
        locations,
        timeline,
        styleGuide,
        openQuestions,
        updatedAt: new Date().toISOString(),
      };
      setBookBible(bible);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not build the book bible.');
    } finally {
      setRunning(false);
    }
  };

  const bible = book.bookBible;

  return (
    <section className="border border-stone-200 rounded-xl p-4 space-y-3">
      <div className="flex items-center gap-2">
        <BookOpenCheck size={16} className="text-violet-600" />
        <h3 className="text-sm font-semibold text-stone-800">Book bible & continuity memory</h3>
      </div>
      <p className="text-xs text-stone-500">Build a reference from the manuscript's own chapters: character and place details, event evidence, section summaries, and style observations. This is an AI-generated draft reference, not unquestionable canon. Verify the facts before relying on it; inferred details are labeled. It becomes context for later continuity reviews.</p>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[11px] text-stone-400">{bible ? 'Last built ' + new Date(bible.updatedAt).toLocaleString() : 'Not built yet'}</span>
        <button onClick={buildBible} disabled={running} className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-dj-prussian text-white text-xs font-medium disabled:opacity-50">
          {running ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
          {running ? 'Analyzing ' + progress.done + ' / ' + progress.total : bible ? 'Refresh book bible' : 'Build book bible'}
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-red-700 bg-red-50 rounded-lg p-3">{error}</p>}
      {bible && (
        <div className="space-y-3 pt-2 border-t border-stone-100">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-stone-50 p-2"><div className="font-semibold text-stone-800">{bible.characters.length}</div><div className="text-[10px] text-stone-500">Characters</div></div>
            <div className="rounded-lg bg-stone-50 p-2"><div className="font-semibold text-stone-800">{bible.locations.length}</div><div className="text-[10px] text-stone-500">Locations</div></div>
            <div className="rounded-lg bg-stone-50 p-2"><div className="font-semibold text-stone-800">{bible.timeline.length}</div><div className="text-[10px] text-stone-500">Events</div></div>
          </div>
          {bible.synopsis && <div><h4 className="text-xs font-semibold text-stone-700 mb-1">Working synopsis</h4><p className="text-xs text-stone-600">{bible.synopsis}</p></div>}
          {!!bible.characters.length && <div><h4 className="text-xs font-semibold text-stone-700 mb-1">Characters</h4><div className="space-y-2">{bible.characters.map((item) => <div key={item.name} className="rounded-lg bg-stone-50 p-2"><div className="text-xs font-semibold text-stone-800">{item.name}{item.certainty === 'inferred' ? ' · inferred' : ''}</div><p className="text-xs text-stone-600 mt-1">{item.description || 'No description extracted.'}</p><p className="text-[10px] text-stone-400 mt-1">First seen: {item.firstSeenIn}</p></div>)}</div></div>}
          {!!bible.locations.length && <div><h4 className="text-xs font-semibold text-stone-700 mb-1">Locations</h4><div className="space-y-2">{bible.locations.map((item) => <div key={item.name} className="rounded-lg bg-stone-50 p-2"><div className="text-xs font-semibold text-stone-800">{item.name}{item.certainty === 'inferred' ? ' · inferred' : ''}</div><p className="text-xs text-stone-600 mt-1">{item.description || 'No description extracted.'}</p><p className="text-[10px] text-stone-400 mt-1">First seen: {item.firstSeenIn}</p></div>)}</div></div>}
          {!!bible.timeline.length && <div><h4 className="text-xs font-semibold text-stone-700 mb-1">Timeline evidence</h4><div className="space-y-2">{bible.timeline.map((item, index) => <div key={index} className="border-l-2 border-stone-300 pl-2"><p className="text-xs text-stone-700">{item.event}</p><p className="text-[10px] text-stone-400">{item.sectionTitle}{item.evidence ? ' · “' + item.evidence + '”' : ''}</p></div>)}</div></div>}
          {!!bible.styleGuide.length && <div><h4 className="text-xs font-semibold text-stone-700 mb-1">Style observations</h4><ul className="list-disc pl-4 space-y-1">{bible.styleGuide.map((item, index) => <li key={index} className="text-xs text-stone-600">{item}</li>)}</ul></div>}
          {!!bible.openQuestions.length && <div><h4 className="text-xs font-semibold text-stone-700 mb-1">Needs author review</h4><ul className="list-disc pl-4 space-y-1">{bible.openQuestions.map((item, index) => <li key={index} className="text-xs text-stone-600">{item}</li>)}</ul></div>}
        </div>
      )}
    </section>
  );
}
