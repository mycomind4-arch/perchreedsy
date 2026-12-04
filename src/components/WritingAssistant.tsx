import { useMemo, useState } from 'react';
import { Copy, ImagePlus, Loader2, Plus, Sparkles, X } from 'lucide-react';
import { useBookStore, extractTextFromJSON } from '../store/bookStore';

type WritingMode = 'draft' | 'continue' | 'rewrite' | 'dialogue' | 'outline';
type PerchanceService = 'text' | 'image';
type ConnectionStatus = 'not_connected' | 'waiting' | 'verified' | 'error';
const modeLabels: Record<WritingMode, string> = {
  draft: 'Write a new scene',
  continue: 'Continue this section',
  rewrite: 'Rewrite this section',
  dialogue: 'Write dialogue',
  outline: 'Create an outline',
};

export default function WritingAssistant({ onClose }: { onClose: () => void }) {
  const { book, activeSectionId } = useBookStore();
  const [mode, setMode] = useState<WritingMode>('draft');
  const [instructions, setInstructions] = useState('');
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [autoIllustrate, setAutoIllustrate] = useState(true);
  const [imageBusy, setImageBusy] = useState(false);
  const [imagePrompt, setImagePrompt] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [imageError, setImageError] = useState('');
  const [textConnection, setTextConnection] = useState<ConnectionStatus>('not_connected');
  const [imageConnection, setImageConnection] = useState<ConnectionStatus>('not_connected');
  const [connectionBusy, setConnectionBusy] = useState<PerchanceService | 'check' | null>(null);
  const [connectionMessage, setConnectionMessage] = useState('');

  const section = book.sections.find((item) => item.id === activeSectionId);
  const context = useMemo(() => section ? extractTextFromJSON(section.content).slice(-9000) : '', [section?.id, section?.content]);

  function setServiceConnection(service: PerchanceService, status: ConnectionStatus) {
    if (service === 'text') setTextConnection(status);
    else setImageConnection(status);
  }

  async function refreshConnection(service: PerchanceService) {
    const response = await fetch('/api/perchance/verification/status?service=' + service);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not check the Perchance connection.');
    const status: ConnectionStatus = data.verified ? 'verified' : data.process_running ? 'waiting' : 'not_connected';
    setServiceConnection(service, status);
    return status;
  }

  async function connectService(service: PerchanceService) {
    setConnectionBusy(service);
    setConnectionMessage('');
    try {
      const response = await fetch('/api/perchance/verification/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not open the Perchance verification browser.');
      setServiceConnection(service, data.status === 'verified' ? 'verified' : 'waiting');
      setConnectionMessage(data.status === 'verified'
        ? (service === 'text' ? 'Text generation is connected.' : 'Image generation is connected.')
        : 'A single Chrome verification window has opened. Complete any human check there, then choose Check connections.');
    } catch (err) {
      setConnectionMessage(err instanceof Error ? err.message : 'Could not connect to Perchance.');
      setServiceConnection(service, 'error');
    } finally {
      setConnectionBusy(null);
    }
  }

  async function checkConnections() {
    setConnectionBusy('check');
    setConnectionMessage('');
    try {
      const results = await Promise.all([
        refreshConnection('text'),
        refreshConnection('image'),
      ]);
      setConnectionMessage(
        results[0] === 'verified' && results[1] === 'verified'
          ? 'Text and image generation are both connected.'
          : results[0] === 'verified'
            ? 'Text is connected. Connect image generation to enable automatic illustrations.'
            : results[1] === 'verified'
              ? 'Images are connected. Connect text generation before drafting.'
              : 'Still waiting for verification. Finish the browser check, then check again.'
      );
    } catch (err) {
      setConnectionMessage(err instanceof Error ? err.message : 'Could not check the Perchance connection.');
    } finally {
      setConnectionBusy(null);
    }
  }

  const connectionLabel = (status: ConnectionStatus) => ({
    not_connected: 'Not connected',
    waiting: 'Waiting for browser',
    verified: 'Connected',
    error: 'Connection error',
  })[status];

  async function generateIllustration(scene: string) {
    if (imageConnection !== 'verified') {
      setImageError('Connect image generation above first, then retry the illustration.');
      return;
    }
    setImageBusy(true);
    setImageError('');
    setImagePrompt('');
    setImageUrl('');
    try {
      const response = await fetch('/api/perchance/illustrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scene, bookTitle: book.title, style: 'digital_painting' }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Illustration failed (${response.status})`);
      setImagePrompt(data.prompt || '');
      setImageUrl(data.imageDataUrl || data.imageUrl || '');
    } catch (err) {
      setImageError(err instanceof Error ? err.message : 'Could not generate the illustration.');
    } finally {
      setImageBusy(false);
    }
  }

  async function generate() {
    if (textConnection !== 'verified') {
      setError('Connect Perchance text generation above and check the connection before generating.');
      return;
    }
    if (!instructions.trim()) {
      setError('Describe what you want Perchance to write.');
      return;
    }
    setBusy(true);
    setError('');
    setResult('');
    setImageUrl('');
    setImagePrompt('');
    setImageError('');
    const prompt = [
      'You are a skilled fiction co-writer helping draft a book. Follow the author instructions exactly. Preserve continuity, point of view, tense, character voice, and established facts. Do not add commentary before or after the requested prose.',
      `Book: ${book.title || 'Untitled'}`,
      `Author: ${book.author || 'Not specified'}`,
      `Current section: ${section?.title || 'Unselected'}`,
      `Task: ${modeLabels[mode]}`,
      context ? `Existing section context (for continuity; do not repeat it):\n${context}` : '',
      `Author's instructions: ${instructions.trim()}`,
      'Return clean manuscript text with natural paragraph breaks.'
    ].filter(Boolean).join('\n\n');

    try {
      const response = await fetch('/api/perchance/text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Generation failed (${response.status})`);
      if (!data.text?.trim()) throw new Error('Perchance returned an empty response.');
      setResult(data.text.trim());
      if (autoIllustrate && ['draft', 'continue'].includes(mode)) {
        void generateIllustration(data.text.trim());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach the local Perchance bridge.');
    } finally {
      setBusy(false);
    }
  }

  function insertDraft() {
    if (!result.trim()) return;
    window.dispatchEvent(new CustomEvent('perchreedsy:insert-text', { detail: { text: result } }));
  }

  function insertIllustration() {
    if (!imageUrl) return;
    window.dispatchEvent(new CustomEvent('perchreedsy:insert-image', {
      detail: { src: imageUrl, alt: imagePrompt || 'Generated book illustration' },
    }));
  }

  return (
    <aside className="w-[360px] max-w-[42vw] flex-shrink-0 border-l border-stone-200 bg-white flex flex-col min-h-0">
      <div className="flex items-center justify-between px-4 py-3 border-b border-stone-200">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-violet-100 text-violet-700 flex items-center justify-center"><Sparkles size={17} /></div>
          <div>
            <h2 className="text-sm font-semibold text-stone-800">Perchance writing studio</h2>
            <p className="text-[11px] text-stone-500">Draft and illustrate in the background</p>
          </div>
        </div>
        <button onClick={onClose} className="p-1.5 rounded hover:bg-stone-100 text-stone-400" title="Close panel"><X size={16} /></button>
      </div>

      <div className="p-4 space-y-3 border-b border-stone-100">
        <div className="text-[11px] uppercase tracking-wider text-stone-400 font-semibold">Writing task</div>
        <select value={mode} onChange={(e) => setMode(e.target.value as WritingMode)} className="w-full border border-stone-200 rounded-lg px-3 py-2 text-sm bg-white text-stone-700">
          {Object.entries(modeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <div className="text-[11px] text-stone-500">Working in: <strong className="text-stone-700">{section?.title || 'No section selected'}</strong></div>
        <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={4} placeholder="Describe the scene, characters, events, tone, length, or changes you want…" className="w-full resize-y border border-stone-200 rounded-lg p-3 text-sm outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-100" />
        <label className="flex items-center gap-2 text-xs text-stone-600"><input type="checkbox" checked={autoIllustrate} onChange={(e) => setAutoIllustrate(e.target.checked)} /> Automatically generate a matching illustration in the background</label>
        <div className="rounded-lg border border-stone-200 bg-stone-50 p-3 space-y-2">
          <div className="text-[11px] uppercase tracking-wider text-stone-500 font-semibold">Perchance connections</div>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span>Text: <strong className={textConnection === 'verified' ? 'text-emerald-700' : 'text-stone-600'}>{connectionLabel(textConnection)}</strong></span>
            <button onClick={() => connectService('text')} disabled={connectionBusy !== null} className="rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-700 hover:border-violet-400 disabled:opacity-50">{connectionBusy === 'text' ? 'Opening…' : 'Connect text'}</button>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span>Images: <strong className={imageConnection === 'verified' ? 'text-emerald-700' : 'text-stone-600'}>{connectionLabel(imageConnection)}</strong></span>
            <button onClick={() => connectService('image')} disabled={connectionBusy !== null} className="rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-700 hover:border-violet-400 disabled:opacity-50">{connectionBusy === 'image' ? 'Opening…' : 'Connect images'}</button>
          </div>
          <button onClick={checkConnections} disabled={connectionBusy !== null} className="w-full rounded-md border border-violet-200 bg-violet-50 px-2.5 py-1.5 text-xs font-medium text-violet-800 hover:bg-violet-100 disabled:opacity-50">{connectionBusy === 'check' ? 'Checking…' : 'Check connections'}</button>
          {connectionMessage && <p role="status" className="text-[11px] leading-4 text-stone-600">{connectionMessage}</p>}
          <p className="text-[10px] leading-4 text-stone-400">Each service opens one visible Chrome window for any required human verification. Generation itself no longer opens temporary browser windows.</p>
        </div>
        <button onClick={generate} disabled={busy || !instructions.trim()} className="w-full flex items-center justify-center gap-2 rounded-lg bg-violet-700 text-white px-4 py-2.5 text-sm font-medium hover:bg-violet-800 disabled:opacity-50 transition-colors">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
          {busy ? 'Generating with Perchance…' : 'Generate draft'}
        </button>
        {error && <p role="alert" className="text-xs text-red-600 bg-red-50 rounded-lg p-2">{error}</p>}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-4">
        <div className="flex items-center justify-between mb-2">
          <div className="text-[11px] uppercase tracking-wider text-stone-400 font-semibold">Generated draft</div>
          {result && <button onClick={() => navigator.clipboard?.writeText(result)} className="flex items-center gap-1 text-xs text-stone-500 hover:text-violet-700"><Copy size={12} /> Copy</button>}
        </div>
        {result ? (
          <>
            <div className="whitespace-pre-wrap text-sm leading-7 text-stone-700 font-serif">{result}</div>
            <button onClick={insertDraft} className="mt-4 w-full flex items-center justify-center gap-2 rounded-lg border border-violet-200 text-violet-800 bg-violet-50 px-3 py-2 text-sm font-medium hover:bg-violet-100"><Plus size={15} /> Insert at saved cursor</button>
            {autoIllustrate && (
              <div className="mt-5 border-t border-stone-100 pt-4">
                <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-stone-400 font-semibold mb-3"><ImagePlus size={14} /> Background illustration</div>
                {imageBusy && <div className="flex items-center gap-2 text-xs text-stone-500"><Loader2 size={14} className="animate-spin" /> Preparing a scene prompt and generating its image…</div>}
                {imageError && <div className="text-xs text-red-600 bg-red-50 p-2 rounded-lg">{imageError}<button onClick={() => generateIllustration(result)} className="ml-2 underline">Retry</button></div>}
                {imageUrl && <><img src={imageUrl} alt="Generated illustration for this scene" className="w-full rounded-lg border border-stone-200" /><p className="mt-2 text-[11px] text-stone-500">{imagePrompt}</p><button onClick={insertIllustration} className="mt-2 w-full flex items-center justify-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 px-3 py-2 text-sm"><ImagePlus size={14} /> Insert illustration at cursor</button></>}
              </div>
            )}
          </>
        ) : (
          <div className="text-sm text-stone-400 leading-6 py-8 text-center">Your generated prose will appear here. Review it first, then insert it into the active section.</div>
        )}
      </div>
      <div className="px-4 py-2 border-t border-stone-100 text-[10px] leading-4 text-stone-400">
        Uses unofficial Perchance text and image bridges. Illustration generation also requires the local image service. Review all output before inserting it.
      </div>
    </aside>
  );
}
