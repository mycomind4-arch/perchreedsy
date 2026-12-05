import { useMemo, useState } from 'react';
import { Check, Loader2, Sparkles, X } from 'lucide-react';
import { useBookStore } from '../store/bookStore';
import { buildEditorialPrompt, type EditorialPass } from '../lib/manuscript-analysis';

type Finding = { severity?: string; category?: string; explanation?: string; quotedText?: string };
type Proposal = { originalText?: string; replacementText?: string; rationale?: string };
type EditorialResult = { summary?: string; findings?: Finding[]; proposedChanges?: Proposal[] };

function collectText(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const node = value as { text?: unknown; content?: unknown };
  const own = typeof node.text === 'string' ? node.text : '';
  const children = Array.isArray(node.content) ? node.content.map(collectText).join(' ') : '';
  return [own, children].filter(Boolean).join(' ');
}

function parseResult(raw: string): EditorialResult {
  const cleaned = raw.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(cleaned.slice(start, end + 1)) as EditorialResult; } catch { /* show raw response below */ }
  }
  return { summary: raw, findings: [], proposedChanges: [] };
}

function replaceFirstTextNode(value: unknown, search: string, replacement: string): { value: unknown; changed: boolean } {
  if (!value || typeof value !== 'object') return { value, changed: false };
  const node = value as Record<string, unknown>;
  if (typeof node.text === 'string' && node.text.includes(search)) {
    return { value: { ...node, text: node.text.replace(search, replacement) }, changed: true };
  }
  if (Array.isArray(node.content)) {
    for (let index = 0; index < node.content.length; index += 1) {
      const result = replaceFirstTextNode(node.content[index], search, replacement);
      if (result.changed) {
        const content = [...node.content];
        content[index] = result.value;
        return { value: { ...node, content }, changed: true };
      }
    }
  }
  return { value, changed: false };
}

function appendParagraph(document: unknown, text: string): unknown {
  if (!document || typeof document !== 'object') return document;
  const node = document as Record<string, unknown>;
  const content = Array.isArray(node.content) ? [...node.content] : [];
  content.push({ type: 'paragraph', content: [{ type: 'text', text }] });
  return { ...node, content };
}

const passes: Array<{ value: EditorialPass; label: string }> = [
  { value: 'proofread', label: 'Proofreading' },
  { value: 'copyedit', label: 'Copyediting' },
  { value: 'line-edit', label: 'Line editing' },
  { value: 'developmental', label: 'Developmental review' },
  { value: 'continuity', label: 'Continuity review' },
  { value: 'expand', label: 'Expand this section' },
];

export default function EditorialReviewPanel() {
  const { book, updateSectionContent } = useBookStore();
  const [sectionId, setSectionId] = useState(() => book.sections.find((section) => section.type === 'chapter')?.id ?? book.sections[0]?.id ?? '');
  const [pass, setPass] = useState<EditorialPass>('proofread');
  const [result, setResult] = useState<EditorialResult | null>(null);
  const [rawResult, setRawResult] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [accepted, setAccepted] = useState<number[]>([]);
  const [dismissed, setDismissed] = useState<number[]>([]);

  const section = useMemo(() => book.sections.find((item) => item.id === sectionId), [book.sections, sectionId]);
  const manuscriptText = useMemo(() => {
    if (!section) return '';
    try { return collectText(JSON.parse(section.content)); } catch { return section.content; }
  }, [section]);

  const runReview = async () => {
    if (!section) return;
    setError('');
    setResult(null);
    setRawResult('');
    setAccepted([]);
    setDismissed([]);
    if (!manuscriptText.trim()) { setError('This section is empty.'); return; }
    if (manuscriptText.length > 9000) {
      setError('This section is longer than the current review limit. Split it into smaller sections before running this pass; no text has been changed.');
      return;
    }
    setLoading(true);
    try {
      const prompt = buildEditorialPrompt({
        pass,
        bookTitle: book.title,
        sectionTitle: section.title,
        sectionText: manuscriptText,
        bookContext: (pass === 'continuity' || pass === 'developmental') && book.bookBible
          ? JSON.stringify(book.bookBible).slice(0, 5000)
          : undefined,
      });
      const response = await fetch('/api/ai/text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, includeImagePrompt: false, maxTokens: 3000 }),
      });
      const data = await response.json() as { text?: string; error?: string };
      if (!response.ok || !data.text) throw new Error(data.error || 'The editorial service did not return a result.');
      setRawResult(data.text);
      setResult(parseResult(data.text));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Editorial review failed.');
    } finally {
      setLoading(false);
    }
  };

  const acceptProposal = (proposal: Proposal, index: number) => {
    if (!section || !proposal.replacementText?.trim()) return;
    let parsed: unknown;
    try { parsed = JSON.parse(section.content); } catch { setError('This section is not in an editable document format.'); return; }
    let updated: unknown;
    if (proposal.originalText?.trim()) {
      const replacement = replaceFirstTextNode(parsed, proposal.originalText, proposal.replacementText);
      if (!replacement.changed) {
        setError('Could not safely locate the exact original wording in one text run. Nothing was changed; use the suggestion as a manual edit instead.');
        return;
      }
      updated = replacement.value;
    } else {
      updated = appendParagraph(parsed, proposal.replacementText);
    }
    updateSectionContent(section.id, JSON.stringify(updated));
    setAccepted((items) => [...items, index]);
    setError('');
  };

  return (
    <section className="border border-stone-200 rounded-xl p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Sparkles size={16} className="text-violet-600" />
        <h3 className="text-sm font-semibold text-stone-800">AI editorial pass</h3>
      </div>
      <p className="text-xs text-stone-500">Review one section at a time. The AI proposes changes; nothing enters your manuscript until you accept it.</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <label className="text-xs text-stone-600">Section
          <select value={sectionId} onChange={(event) => { setSectionId(event.target.value); setResult(null); }} className="mt-1 w-full border border-stone-200 rounded-lg px-2 py-2 text-sm bg-white">
            {book.sections.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
        <label className="text-xs text-stone-600">Editorial pass
          <select value={pass} onChange={(event) => { setPass(event.target.value as EditorialPass); setResult(null); }} className="mt-1 w-full border border-stone-200 rounded-lg px-2 py-2 text-sm bg-white">
            {passes.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[11px] text-stone-400">{manuscriptText.length.toLocaleString()} characters in selected section</span>
        <button onClick={runReview} disabled={loading || !section} className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-dj-prussian text-white text-xs font-medium disabled:opacity-50">
          {loading ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
          {loading ? 'Reviewing…' : 'Run editorial pass'}
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-red-700 bg-red-50 rounded-lg p-3">{error}</p>}
      {result && (
        <div className="space-y-3 pt-2 border-t border-stone-100">
          {result.summary && <p className="text-sm text-stone-700 whitespace-pre-wrap">{result.summary}</p>}
          {!!result.findings?.length && <div className="space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Findings</h4>
            {result.findings.map((finding, index) => <div key={index} className="rounded-lg bg-stone-50 p-3">
              <div className="text-xs font-semibold text-stone-700">{finding.severity || 'Review'} · {finding.category || 'Editorial note'}</div>
              <p className="text-sm text-stone-600 mt-1">{finding.explanation}</p>
              {finding.quotedText && <p className="text-xs text-stone-400 mt-1">“{finding.quotedText}”</p>}
            </div>)}
          </div>}
          {!!result.proposedChanges?.length && <div className="space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Proposed changes</h4>
            {result.proposedChanges.map((proposal, index) => {
              if (dismissed.includes(index)) return null;
              const isAccepted = accepted.includes(index);
              return <div key={index} className="border border-stone-200 rounded-lg p-3 space-y-2">
                {proposal.originalText && <div><div className="text-[10px] uppercase tracking-wide text-stone-400">Original</div><p className="text-xs text-stone-600 whitespace-pre-wrap">{proposal.originalText}</p></div>}
                <div><div className="text-[10px] uppercase tracking-wide text-stone-400">{proposal.originalText ? 'Replacement' : 'Suggested addition'}</div><p className="text-sm text-stone-800 whitespace-pre-wrap">{proposal.replacementText}</p></div>
                {proposal.rationale && <p className="text-xs text-stone-500">{proposal.rationale}</p>}
                <div className="flex items-center gap-2">
                  {isAccepted ? <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><Check size={13} /> Accepted</span> : <button onClick={() => acceptProposal(proposal, index)} className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-medium">Accept change</button>}
                  {!isAccepted && <button onClick={() => setDismissed((items) => [...items, index])} className="px-3 py-1.5 rounded-lg border border-stone-200 text-stone-600 text-xs">Dismiss</button>}
                </div>
              </div>;
            })}
          </div>}
          {!result.findings?.length && !result.proposedChanges?.length && <p className="text-xs text-stone-500">The model returned a response, but no structured findings or proposed changes were parsed. Raw response is shown above; nothing was changed.</p>}
        </div>
      )}
    </section>
  );
}
