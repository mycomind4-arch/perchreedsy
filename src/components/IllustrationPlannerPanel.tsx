import { useMemo, useState } from 'react';
import { ImagePlus, Loader2, Sparkles } from 'lucide-react';
import { useBookStore } from '../store/bookStore';
import { buildIllustrationPlanPrompt } from '../lib/manuscript-analysis';

type IllustrationPlan = {
  anchorQuote: string;
  sceneDescription: string;
  composition?: string;
  visualStyle?: string;
  aspectRatio?: string;
  altText: string;
  imagePrompt: string;
};

function collectText(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const node = value as { text?: unknown; content?: unknown };
  const own = typeof node.text === 'string' ? node.text : '';
  const children = Array.isArray(node.content) ? node.content.map(collectText).join(' ') : '';
  return [own, children].filter(Boolean).join(' ');
}

function parsePlans(raw: string): IllustrationPlan[] {
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start < 0 || end <= start) throw new Error('The AI did not return a usable illustration plan. Try again.');
  const parsed = JSON.parse(raw.slice(start, end + 1)) as unknown;
  if (!Array.isArray(parsed)) throw new Error('The illustration plan was not an array.');
  return parsed.filter((item): item is IllustrationPlan =>
    !!item && typeof item === 'object' &&
    typeof (item as IllustrationPlan).anchorQuote === 'string' &&
    typeof (item as IllustrationPlan).imagePrompt === 'string' &&
    typeof (item as IllustrationPlan).altText === 'string',
  );
}

export default function IllustrationPlannerPanel() {
  const { book } = useBookStore();
  const [sectionId, setSectionId] = useState(() => book.sections.find((section) => section.type === 'chapter')?.id ?? book.sections[0]?.id ?? '');
  const [style, setStyle] = useState('Detailed literary illustration, painterly realism, consistent character design');
  const [plans, setPlans] = useState<IllustrationPlan[]>([]);
  const [planning, setPlanning] = useState(false);
  const [generating, setGenerating] = useState<number | null>(null);
  const [generated, setGenerated] = useState<number[]>([]);
  const [error, setError] = useState('');

  const section = useMemo(() => book.sections.find((item) => item.id === sectionId), [book.sections, sectionId]);
  const sectionText = useMemo(() => {
    if (!section) return '';
    try { return collectText(JSON.parse(section.content)); } catch { return section.content; }
  }, [section]);

  const createPlan = async () => {
    if (!section || !sectionText.trim()) { setError('Choose a section that contains manuscript text.'); return; }
    if (sectionText.length > 9000) { setError('This section is too long for one illustration-planning request. Split it into smaller sections first.'); return; }
    setPlanning(true);
    setError('');
    setPlans([]);
    setGenerated([]);
    try {
      const prompt = buildIllustrationPlanPrompt(book.title, section.title, sectionText, style);
      const response = await fetch('/api/ai/text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, includeImagePrompt: false }),
      });
      const data = await response.json() as { text?: string; error?: string };
      if (!response.ok || !data.text) throw new Error(data.error || 'Could not plan illustrations.');
      setPlans(parsePlans(data.text));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Illustration planning failed.');
    } finally {
      setPlanning(false);
    }
  };

  const generateAndInsert = async (plan: IllustrationPlan, index: number) => {
    setGenerating(index);
    setError('');
    try {
      const response = await fetch('/api/ai/illustrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: plan.imagePrompt, bookTitle: book.title, style: 'digital_painting' }),
      });
      const data = await response.json() as { imageUrl?: string; imageDataUrl?: string; error?: string };
      if (!response.ok) throw new Error(data.error || 'Image generation failed.');
      const src = data.imageUrl || data.imageDataUrl;
      if (!src) throw new Error('The image provider returned no usable image.');
      const inserted = await new Promise<boolean>((resolve) => {
        const event = new CustomEvent('perchreedsy:insert-image-at-anchor', {
          detail: { src, alt: plan.altText, anchorQuote: plan.anchorQuote, onResult: resolve },
        });
        window.dispatchEvent(event);
      });
      if (!inserted) throw new Error('The anchor passage could not be found in the open editor. Nothing was inserted.');
      setGenerated((items) => [...items, index]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not generate and insert illustration.');
    } finally {
      setGenerating(null);
    }
  };

  return (
    <section className="border border-stone-200 rounded-xl p-4 space-y-3">
      <div className="flex items-center gap-2">
        <ImagePlus size={16} className="text-violet-600" />
        <h3 className="text-sm font-semibold text-stone-800">Illustration planner</h3>
      </div>
      <p className="text-xs text-stone-500">Find passages that deserve an illustration, generate the artwork, and insert it immediately after the matching passage. Nothing is inserted without your click.</p>
      <label className="block text-xs text-stone-600">Section
        <select value={sectionId} onChange={(event) => { setSectionId(event.target.value); setPlans([]); setGenerated([]); }} className="mt-1 w-full border border-stone-200 rounded-lg px-2 py-2 text-sm bg-white">
          {book.sections.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
      </label>
      <label className="block text-xs text-stone-600">Illustration style
        <input value={style} onChange={(event) => setStyle(event.target.value)} className="mt-1 w-full border border-stone-200 rounded-lg px-2 py-2 text-sm" />
      </label>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[11px] text-stone-400">{sectionText.length.toLocaleString()} characters</span>
        <button onClick={createPlan} disabled={planning || !section} className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-dj-prussian text-white text-xs font-medium disabled:opacity-50">
          {planning ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
          {planning ? 'Finding scenes…' : 'Find illustration moments'}
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-red-700 bg-red-50 rounded-lg p-3">{error}</p>}
      {plans.length === 0 && !planning && <p className="text-xs text-stone-400">No plan has been generated for this section yet.</p>}
      {plans.map((plan, index) => (
        <article key={index} className="border border-stone-200 rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-stone-700">Illustration {index + 1}</span>
            <span className="text-[10px] text-stone-400">{plan.aspectRatio || 'Book interior'}</span>
          </div>
          <blockquote className="text-xs text-stone-600 border-l-2 border-stone-300 pl-2">{plan.anchorQuote}</blockquote>
          <p className="text-sm text-stone-700">{plan.sceneDescription}</p>
          {plan.composition && <p className="text-xs text-stone-500">{plan.composition}</p>}
          <div className="flex items-center gap-2">
            {generated.includes(index) ? <span className="text-xs text-emerald-700">Generated and inserted</span> : (
              <button onClick={() => generateAndInsert(plan, index)} disabled={generating !== null} className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-medium disabled:opacity-50">
                {generating === index ? <Loader2 size={13} className="animate-spin" /> : <ImagePlus size={13} />}
                {generating === index ? 'Generating…' : 'Generate and insert here'}
              </button>
            )}
          </div>
        </article>
      ))}
    </section>
  );
}
