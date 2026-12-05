import { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, FileSearch, Image, X } from 'lucide-react';
import { useBookStore } from '../store/bookStore';
import { analyzeManuscript } from '../lib/manuscript-analysis';
import EditorialReviewPanel from './EditorialReviewPanel';
import IllustrationPlannerPanel from './IllustrationPlannerPanel';
import BookBiblePanel from './BookBiblePanel';

interface Props {
  onClose: () => void;
}

export default function ManuscriptReviewModal({ onClose }: Props) {
  const { book, setActiveSection } = useBookStore();
  const analysis = useMemo(() => analyzeManuscript(book), [book]);

  const openSection = (sectionId: string) => {
    setActiveSection(sectionId);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="manuscript-review-title"
        className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[88vh] overflow-hidden flex flex-col"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-center justify-between px-6 py-4 border-b border-stone-200">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-dj-prussian/10 text-dj-prussian flex items-center justify-center"><FileSearch size={18} /></div>
            <div>
              <h2 id="manuscript-review-title" className="font-semibold text-stone-900">Manuscript review</h2>
              <p className="text-xs text-stone-500">{book.title}</p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close manuscript review" className="p-2 rounded-lg hover:bg-stone-100 text-stone-500"><X size={17} /></button>
        </header>

        <div className="grid grid-cols-3 gap-3 p-5 border-b border-stone-100">
          <div className="rounded-xl bg-stone-50 p-3"><div className="text-2xl font-semibold text-stone-900 tabular-nums">{analysis.wordCount.toLocaleString()}</div><div className="text-xs text-stone-500">Words</div></div>
          <div className="rounded-xl bg-stone-50 p-3"><div className="text-2xl font-semibold text-stone-900 tabular-nums">{analysis.chapterCount}</div><div className="text-xs text-stone-500">Chapters</div></div>
          <div className="rounded-xl bg-stone-50 p-3"><div className="text-2xl font-semibold text-stone-900 tabular-nums">{analysis.diagnostics.length}</div><div className="text-xs text-stone-500">Items to review</div></div>
        </div>

        <div className="overflow-y-auto p-5 space-y-6">
          <section>
            <div className="flex items-center gap-2 mb-3">
              {analysis.diagnostics.length ? <AlertTriangle size={16} className="text-amber-600" /> : <CheckCircle2 size={16} className="text-emerald-600" />}
              <h3 className="text-sm font-semibold text-stone-800">Structural checks</h3>
            </div>
            {analysis.diagnostics.length === 0 ? (
              <p className="text-sm text-stone-500">No obvious empty sections or unfinished placeholders were found by the basic checks.</p>
            ) : (
              <ul className="space-y-2">
                {analysis.diagnostics.map((item) => (
                  <li key={item.id} className="flex items-start justify-between gap-3 border border-stone-200 rounded-xl p-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-stone-800">{item.sectionTitle}</div>
                      <p className="text-xs text-stone-600 mt-1">{item.message}</p>
                      {item.excerpt && <p className="text-xs text-amber-700 mt-1">Found: “{item.excerpt}”</p>}
                    </div>
                    <button onClick={() => openSection(item.sectionId)} className="shrink-0 text-xs font-medium text-dj-prussian hover:underline">Open</button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <div className="flex items-center gap-2 mb-3">
              <Image size={16} className="text-dj-prussian" />
              <h3 className="text-sm font-semibold text-stone-800">Possible illustration locations</h3>
              <span className="text-xs text-stone-400">{analysis.illustrationCandidates.length}</span>
            </div>
            {analysis.illustrationCandidates.length === 0 ? (
              <p className="text-sm text-stone-500">No obvious visual passages were flagged by the conservative scan. A full AI illustration review has not run.</p>
            ) : (
              <ul className="space-y-2">
                {analysis.illustrationCandidates.map((item) => (
                  <li key={item.id} className="border border-stone-200 rounded-xl p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-sm font-medium text-stone-800">{item.sectionTitle}</div>
                      <button onClick={() => openSection(item.sectionId)} className="text-xs font-medium text-dj-prussian hover:underline">Open passage</button>
                    </div>
                    <p className="text-xs text-stone-600 mt-2 line-clamp-3">{item.anchorText}</p>
                    <p className="text-[11px] text-stone-400 mt-2">{item.reason}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <EditorialReviewPanel />
          <IllustrationPlannerPanel />
          <BookBiblePanel />

          <p className="text-[11px] text-stone-400 border-t border-stone-100 pt-3">
            These are deterministic preliminary checks, not an AI editorial verdict or a publishing-readiness certification. Proofreading, developmental review, continuity analysis, and final production preflight are marked not run until those workflows are completed.
          </p>
        </div>
      </section>
    </div>
  );
}
