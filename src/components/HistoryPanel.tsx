import { useEffect, useState } from 'react';
import { History, X, RotateCcw } from 'lucide-react';
import { loadHistory, type Snapshot } from '../store/history';

function formatWhen(at: number): string {
  const date = new Date(at);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return sameDay ? `Today ${time}` : `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
}

function preview(content: string): string {
  try {
    const doc = JSON.parse(content);
    const walk = (node: Record<string, unknown>): string => {
      if (node.type === 'text' && typeof node.text === 'string') return node.text + ' ';
      if (Array.isArray(node.content)) {
        return (node.content as Record<string, unknown>[]).map(walk).join('');
      }
      return '';
    };
    const text = walk(doc).replace(/\s+/g, ' ').trim();
    return text.slice(0, 140) || 'Empty section';
  } catch {
    return content.replace(/\s+/g, ' ').trim().slice(0, 140) || 'Empty section';
  }
}

export default function HistoryPanel({
  sectionId,
  sectionTitle,
  onRestore,
  onClose,
}: {
  sectionId: string;
  sectionTitle: string;
  onRestore: (content: string) => void;
  onClose: () => void;
}) {
  const [snapshots, setSnapshots] = useState<Snapshot[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadHistory(sectionId).then((items) => {
      if (!cancelled) setSnapshots(items);
    });
    return () => { cancelled = true; };
  }, [sectionId]);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={onClose}>
      <div
        className="bg-white rounded-xl shadow-2xl w-[560px] max-h-[75vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200">
          <div className="flex items-center gap-2">
            <History size={16} className="text-dj-prussian" />
            <div>
              <h3 className="text-sm font-semibold text-stone-800">Version history</h3>
              <p className="text-[11px] text-stone-500">{sectionTitle}</p>
            </div>
          </div>
          <button onClick={onClose} className="text-stone-400 hover:text-stone-700 p-1" aria-label="Close history">
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          {snapshots === null && <p className="text-xs text-stone-400 p-3">Loading versions…</p>}
          {snapshots !== null && snapshots.length === 0 && (
            <p className="text-xs text-stone-500 p-3 leading-6">
              No saved versions yet. A version is captured each time this section autosaves, so keep writing
              and they will appear here.
            </p>
          )}
          {snapshots !== null && snapshots.length > 0 && (
            <ul className="space-y-1.5">
              {snapshots.map((snap, index) => (
                <li
                  key={snap.id}
                  className="flex items-start gap-3 rounded-lg border border-stone-200 px-3 py-2 hover:border-stone-300"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-stone-700">{formatWhen(snap.at)}</span>
                      <span className="text-[11px] text-stone-400">{snap.words.toLocaleString()} words</span>
                      {index === 0 && (
                        <span className="text-[10px] uppercase tracking-wide text-emerald-600 font-semibold">Latest</span>
                      )}
                    </div>
                    <p className="text-[11px] text-stone-500 truncate mt-0.5">{preview(snap.content)}</p>
                  </div>
                  <button
                    onClick={() => { onRestore(snap.content); onClose(); }}
                    className="flex items-center gap-1 rounded-md border border-stone-200 px-2 py-1 text-[11px] text-stone-600 hover:bg-stone-50 flex-shrink-0"
                  >
                    <RotateCcw size={11} /> Restore
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="px-5 py-3 border-t border-stone-200 text-[11px] text-stone-400">
          Restoring replaces the current text of this section. The version you are on now is kept first, so you can
          restore back.
        </div>
      </div>
    </div>
  );
}
