import { useEffect, useRef, useState, useCallback } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';
import CharacterCount from '@tiptap/extension-character-count';
import TextAlign from '@tiptap/extension-text-align';
import Highlight from '@tiptap/extension-highlight';
import Typography from '@tiptap/extension-typography';
import Underline from '@tiptap/extension-underline';
import { History, ImagePlus, X } from 'lucide-react';
import { useBookStore, countWords, extractTextFromJSON } from '../store/bookStore';
import type { Template } from '../types';
import { COVER_SECTION_ID } from '../types';
import Toolbar from './Toolbar';
import HistoryPanel from './HistoryPanel';
import SaveIndicator from './SaveIndicator';
import { pushSnapshot } from '../store/history';
import { storeImage } from '../lib/images';
import EpigraphEditor, { isEpigraphSection } from './EpigraphEditor';

const AUTOSAVE_DELAY = 1000;

function isTitlePageSection(section: { type: string; title: string }): boolean {
  return section.type === 'frontmatter' && section.title.trim().toLowerCase() === 'title page';
}

function isTocSection(section: { type: string; title: string }): boolean {
  return section.type === 'frontmatter' && section.title.trim().toLowerCase() === 'table of contents';
}

/** Returns an appropriate editor placeholder for each section type. */
function getPlaceholderText(section: { type: string; title: string }): string {
  if (section.type === 'chapter') return 'Begin writing your story…';
  const t = section.title.trim().toLowerCase();
  const map: Record<string, string> = {
    'foreword':         'Write your foreword…',
    'preface':          'Write your preface…',
    'prologue':         'Begin writing your prologue…',
    'dedication':       'Write your dedication…',
    'copyright':        'Add copyright information…',
    'acknowledgments':  'Write your acknowledgments…',
    'about the author': 'Write your author bio…',
    'epilogue':         'Begin writing your epilogue…',
    'afterword':        'Write your afterword…',
    'bibliography':     'Add bibliography entries…',
    'glossary':         'Add glossary entries…',
    'index':            'Add your index…',
  };
  return map[t] ?? '';
}

function TitlePageView({ template }: { template: Template }) {
  const { book } = useBookStore();
  return (
    <div className="flex-1 overflow-y-auto bg-stone-100">
      <div className="max-w-2xl mx-auto my-8 px-8">
        <div className={`bg-white shadow-md rounded-sm px-12 py-10 editor-paper template-${template} flex flex-col items-center justify-center`} style={{ minHeight: 560 }}>
          <div className="flex-1 flex flex-col items-center justify-center text-center w-full py-16">
            {book.author && (
              <p className="mb-6 text-lg text-stone-500 uppercase tracking-[0.08em]">{book.author}</p>
            )}
            <h1 className="section-chapter-title">{book.title}</h1>
          </div>
          <p className="text-xs text-stone-300 italic mt-auto">Edit title and author in the sidebar</p>
        </div>
      </div>
    </div>
  );
}

// Sections hidden from the ToC preview (same list as pdf.ts)
const TOC_PREVIEW_EXCLUDED = new Set([
  'half title page', 'title page', 'copyright', 'dedication',
  'epigraph', 'table of contents',
]);

function TableOfContentsView({ template }: { template: Template }) {
  const { book } = useBookStore();

  let chapIdx = 0;
  const entries = book.sections
    .filter((sec) => {
      try { if (JSON.parse(sec.content)?.__type === 'epigraph') return false; } catch { /* not epigraph json */ }
      return !TOC_PREVIEW_EXCLUDED.has(sec.title.trim().toLowerCase());
    })
    .map((sec) => {
      const chapterNum = sec.type === 'chapter' ? ++chapIdx : null;
      return { id: sec.id, title: sec.title, chapterNum };
    });

  return (
    <div className="flex-1 overflow-y-auto bg-stone-100">
      <div className="max-w-2xl mx-auto my-8 px-8">
        <div className={`bg-white shadow-md rounded-sm px-12 py-10 editor-paper template-${template}`}
          style={{ minHeight: 560 }}>
          <h1 className="section-chapter-title text-center mb-10">Contents</h1>

          {entries.length === 0 ? (
            <p className="text-stone-400 text-sm italic text-center">
              No chapters or sections to list yet — add some in the sidebar.
            </p>
          ) : (
            <div>
              {entries.map((entry) => (
                <div key={entry.id} className="mb-4">
                  {entry.chapterNum !== null && (
                    <div className="text-[0.72em] uppercase tracking-widest text-stone-400 mb-0.5">
                      Chapter {entry.chapterNum}
                    </div>
                  )}
                  <div className="flex items-baseline">
                    <span className="flex-none">{entry.title}</span>
                    <span className="flex-1 border-b border-dotted border-stone-300 mx-3 mb-[3px]" />
                    <span className="flex-none text-stone-300 tabular-nums text-sm select-none">–</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          <p className="text-xs text-stone-300 italic mt-10 text-center">
            Page numbers are filled in automatically when you export to PDF
          </p>
        </div>
      </div>
    </div>
  );
}

const templateClasses: Record<Template, string> = {
  reedsy: 'font-reedsy',
  classic: 'font-classic',
  romance: 'font-romance',
};

interface ImageModalProps {
  onInsert: (url: string, alt: string) => void;
  onClose: () => void;
}

function ImageModal({ onInsert, onClose }: ImageModalProps) {
  const [url, setUrl] = useState('');
  const [alt, setAlt] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      alert('Image is too large (max 2 MB). Please choose a smaller image.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => setUrl(ev.target?.result as string);
    reader.readAsDataURL(file);
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-2xl p-6 w-96" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-base font-semibold text-stone-800 mb-4">Insert Image</h3>
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium text-stone-600 block mb-1">From file</label>
            <input ref={fileRef} type="file" accept="image/*" onChange={handleFile}
              className="w-full text-sm text-stone-600 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:bg-dj-prussian/10 file:text-dj-prussian file:text-xs file:font-medium hover:file:bg-dj-prussian/20 cursor-pointer" />
          </div>
          <div>
            <label className="text-xs font-medium text-stone-600 block mb-1">Or from URL</label>
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…"
              className="w-full border border-stone-300 rounded-md px-3 py-1.5 text-sm outline-none focus:ring-1 focus:ring-dj-prussian focus:border-dj-prussian" />
          </div>
          <div>
            <label className="text-xs font-medium text-stone-600 block mb-1">Alt text</label>
            <input value={alt} onChange={(e) => setAlt(e.target.value)} placeholder="Image description"
              className="w-full border border-stone-300 rounded-md px-3 py-1.5 text-sm outline-none focus:ring-1 focus:ring-dj-prussian focus:border-dj-prussian" />
          </div>
        </div>
        <div className="flex gap-2 mt-5 justify-end">
          <button onClick={onClose} className="px-4 py-1.5 text-sm text-stone-600 hover:bg-stone-100 rounded-lg transition-colors">Cancel</button>
          <button onClick={() => { if (url) { onInsert(url, alt); onClose(); } }} disabled={!url}
            className="px-4 py-1.5 text-sm bg-dj-prussian text-white rounded-lg hover:bg-dj-teal disabled:opacity-40 transition-colors">
            Insert
          </button>
        </div>
      </div>
    </div>
  );
}

function CoverPane() {
  const { book, setCoverImage } = useBookStore();
  const fileRef = useRef<HTMLInputElement>(null);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      alert('Image is too large (max 2 MB). Please choose a smaller image.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => setCoverImage(ev.target?.result as string);
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  return (
    <div className="flex-1 relative overflow-hidden bg-stone-900 group">
      {book.coverImage ? (
        <>
          <img src={book.coverImage} className="absolute inset-0 w-full h-full object-cover" alt="Book cover" />
          <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-3">
            <button onClick={() => fileRef.current?.click()}
              className="flex items-center gap-2 bg-white text-stone-800 px-4 py-2 rounded-lg text-sm font-medium hover:bg-stone-100 transition-colors">
              <ImagePlus size={15} /> Change Cover
            </button>
            <button onClick={() => setCoverImage(null)}
              className="flex items-center gap-1.5 text-white/70 hover:text-white text-xs transition-colors">
              <X size={12} /> Remove
            </button>
          </div>
        </>
      ) : (
        <button onClick={() => fileRef.current?.click()}
          className="w-full h-full flex flex-col items-center justify-center gap-3 border-2 border-dashed border-stone-600 hover:border-dj-prussian bg-stone-100 hover:bg-dj-prussian/5 transition-all text-stone-400 hover:text-dj-prussian">
          <ImagePlus size={48} />
          <span className="text-base font-medium">Upload Cover Image</span>
          <span className="text-sm opacity-70">JPG, PNG, WebP · Max 2 MB</span>
        </button>
      )}
      <input ref={fileRef} type="file" accept="image/*" onChange={handleFile} className="hidden" />
    </div>
  );
}

function StatusBar({
  wordCount, book, getTodayGoal, onOpenHistory,
}: {
  wordCount: number;
  book: { dailyGoal: number; paragraphIndent: boolean; chapterNumbers?: boolean };
  getTodayGoal: () => { wordsWritten: number };
  onOpenHistory?: () => void;
}) {
  const { setParagraphIndent, setChapterNumbers } = useBookStore();
  const todayGoal = getTodayGoal();
  const goalPct = book.dailyGoal > 0
    ? Math.min(100, Math.round((todayGoal.wordsWritten / book.dailyGoal) * 100))
    : 0;

  return (
    <div className="flex items-center justify-between px-6 py-2 bg-white border-t border-stone-200 text-xs text-stone-400 flex-shrink-0">
      <div className="flex items-center gap-3">
        {wordCount > 0 && <span>{wordCount.toLocaleString()} words</span>}
        <button
          onClick={() => setParagraphIndent(!book.paragraphIndent)}
          title={book.paragraphIndent ? 'Switch to spaced paragraphs' : 'Switch to indented paragraphs'}
          className={`flex items-center gap-1 px-2 py-0.5 rounded transition-colors ${
            book.paragraphIndent ? 'bg-dj-prussian/15 text-dj-prussian' : 'hover:bg-stone-100 text-stone-400'
          }`}
        >
          <span className="font-mono text-xs leading-none">¶</span>
          <span>{book.paragraphIndent ? 'Indented' : 'Spaced'}</span>
        </button>
        <button
          onClick={() => setChapterNumbers(!(book.chapterNumbers ?? false))}
          title={book.chapterNumbers ? 'Hide chapter numbers' : 'Show chapter numbers above titles'}
          className={`flex items-center gap-1 px-2 py-0.5 rounded transition-colors ${
            book.chapterNumbers ? 'bg-dj-prussian/15 text-dj-prussian' : 'hover:bg-stone-100 text-stone-400'
          }`}
        >
          <span className="font-mono text-xs leading-none">#</span>
          <span>Ch. numbers</span>
        </button>
        {onOpenHistory && (
          <button
            onClick={onOpenHistory}
            title="Browse and restore earlier versions of this section"
            className="flex items-center gap-1 px-2 py-0.5 rounded transition-colors hover:bg-stone-100 text-stone-400 hover:text-stone-600"
          >
            <History size={11} />
            <span>History</span>
          </button>
        )}
      </div>
      <div className="flex items-center gap-3">
        <SaveIndicator />
        {book.dailyGoal > 0 && (
          <div className="flex items-center gap-2">
            <span>Today: {todayGoal.wordsWritten.toLocaleString()} / {book.dailyGoal.toLocaleString()}</span>
            <div className="w-24 h-1.5 bg-stone-200 rounded-full overflow-hidden">
              <div className={`h-full rounded-full transition-all ${goalPct >= 100 ? 'bg-dj-teal' : 'bg-dj-prussian'}`}
                style={{ width: `${goalPct}%` }} />
            </div>
            <span className={goalPct >= 100 ? 'text-emerald-600 font-medium' : ''}>{goalPct}%</span>
          </div>
        )}
      </div>
    </div>
  );
}

export default function EditorPane() {
  const { book, activeSectionId, updateSectionContent, updateDailyProgress, getTodayGoal } = useBookStore();
  const [showImageModal, setShowImageModal] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The pending edit lives in a ref so a section switch can flush it instead of
  // discarding it (previously anything typed in the last second was lost).
  const pendingSaveRef = useRef<{ sectionId: string; content: string } | null>(null);
  const prevSectionIdRef = useRef<string | null>(null);

  const activeSection = book.sections.find((s) => s.id === activeSectionId) ?? book.sections[0];

  // Keep mutable refs so callbacks created once at editor-init always read
  // the latest values without causing the editor to be recreated.
  const activeSectionRef = useRef(activeSection);
  activeSectionRef.current = activeSection;
  const bookSectionsRef = useRef(book.sections);
  bookSectionsRef.current = book.sections;
  const updateSectionContentRef = useRef(updateSectionContent);
  updateSectionContentRef.current = updateSectionContent;
  const updateDailyProgressRef = useRef(updateDailyProgress);
  updateDailyProgressRef.current = updateDailyProgress;

  const flushPendingSave = useCallback(() => {
    if (autosaveTimer.current) {
      clearTimeout(autosaveTimer.current);
      autosaveTimer.current = null;
    }
    const pending = pendingSaveRef.current;
    if (!pending) return;
    pendingSaveRef.current = null;
    updateSectionContentRef.current(pending.sectionId, pending.content);
    const totalWords = computeTotalWords(bookSectionsRef.current, pending.sectionId, pending.content);
    updateDailyProgressRef.current(totalWords);
    void pushSnapshot(
      pending.sectionId,
      pending.content,
      countWords(extractTextFromJSON(pending.content)),
    );
  }, []);

  const flushPendingSaveRef = useRef(flushPendingSave);
  flushPendingSaveRef.current = flushPendingSave;

  // Flush rather than drop a pending edit when the editor unmounts.
  useEffect(() => {
    return () => { flushPendingSaveRef.current(); };
  }, []);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ horizontalRule: { HTMLAttributes: { class: 'scene-break' } } }),
      Underline,
      Image.configure({ inline: false, allowBase64: true }),
      Placeholder.configure({
        placeholder: () => activeSectionRef.current ? getPlaceholderText(activeSectionRef.current) : '',
      }),
      CharacterCount,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Highlight,
      Typography,
    ],
    content: '',
    editorProps: { attributes: { class: 'prose-editor focus:outline-none', spellcheck: 'true' } },
    onUpdate: ({ editor }) => {
      const section = activeSectionRef.current;
      if (!section) return;
      pendingSaveRef.current = { sectionId: section.id, content: JSON.stringify(editor.getJSON()) };
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
      autosaveTimer.current = setTimeout(() => {
        flushPendingSaveRef.current();
      }, AUTOSAVE_DELAY);
    },
  });

  useEffect(() => {
    if (!editor || !activeSection || isEpigraphSection(activeSection)) return;
    const nextId = activeSection.id;
    const prevId = prevSectionIdRef.current;

    if (prevId && prevId !== nextId) {
      // Persist the edit that is still inside the debounce window instead of
      // discarding it, which is what used to lose the last second of typing.
      flushPendingSaveRef.current();
    }
    prevSectionIdRef.current = nextId;

    const content = activeSection.content;
    try {
      editor.commands.setContent(JSON.parse(content));
    } catch {
      editor.commands.setContent(content || '');
    }
    editor.commands.focus('start');
  }, [activeSection?.id, editor]);

  useEffect(() => {
    if (!editor) return;
    const handleGeneratedText = (event: Event) => {
      const custom = event as CustomEvent<{ text: string }>;
      const text = custom.detail?.text?.trim();
      if (!text) return;
      const paragraphs = text.split(/\\n\\s*\\n/).map((part) => part.trim()).filter(Boolean);
      const nodes = paragraphs.map((part) => ({
        type: 'paragraph',
        content: [{ type: 'text', text: part.replace(/\\n/g, ' ') }],
      }));
      editor.chain().focus().insertContent(nodes).run();
    };
    const handleGeneratedImage = (event: Event) => {
      const custom = event as CustomEvent<{ src: string; alt?: string }>;
      const src = custom.detail?.src;
      if (!src) return;
      editor.chain().focus().setImage({ src, alt: custom.detail.alt || 'Book illustration' }).run();
    };
    const handleGeneratedImageAtAnchor = (event: Event) => {
      const custom = event as CustomEvent<{
        src: string;
        alt?: string;
        anchorQuote: string;
        onResult?: (inserted: boolean) => void;
      }>;
      const { src, anchorQuote, alt, onResult } = custom.detail ?? {};
      if (!src || !anchorQuote) { onResult?.(false); return; }
      let insertionPosition: number | null = null;
      editor.state.doc.descendants((node, position) => {
        if (node.isTextblock && node.textContent.includes(anchorQuote)) {
          insertionPosition = position + node.nodeSize;
          return false;
        }
        return true;
      });
      if (insertionPosition === null) { onResult?.(false); return; }
      try {
        const inserted = editor.chain().focus().setTextSelection(insertionPosition).setImage({
          src,
          alt: alt || 'Book illustration',
        }).run();
        onResult?.(inserted);
      } catch {
        onResult?.(false);
      }
    };
    window.addEventListener('perchreedsy:insert-text', handleGeneratedText);
    window.addEventListener('perchreedsy:insert-image', handleGeneratedImage);\n    window.addEventListener('perchreedsy:insert-image-at-anchor', handleGeneratedImageAtAnchor);
    return () => {
      window.removeEventListener('perchreedsy:insert-text', handleGeneratedText);
      window.removeEventListener('perchreedsy:insert-image', handleGeneratedImage);\n      window.removeEventListener('perchreedsy:insert-image-at-anchor', handleGeneratedImageAtAnchor);
    };
  }, [editor]);

  const handleInsertImage = useCallback(async (url: string, alt: string) => {
    const src = await storeImage(url);
    editor?.chain().focus().setImage({ src, alt }).run();
  }, [editor]);

  const handleRestoreVersion = useCallback((content: string) => {
    if (!editor || !activeSection) return;
    // Keep the current text as a version so a restore can itself be undone.
    flushPendingSaveRef.current();
    const current = JSON.stringify(editor.getJSON());
    void pushSnapshot(activeSection.id, current, countWords(extractTextFromJSON(current)));
    try {
      editor.commands.setContent(JSON.parse(content));
    } catch {
      editor.commands.setContent(content);
    }
    const restored = JSON.stringify(editor.getJSON());
    updateSectionContentRef.current(activeSection.id, restored);
    pendingSaveRef.current = null;
  }, [editor, activeSection]);

  const handleSceneBreak = useCallback(() => {
    editor?.chain().focus().setHorizontalRule().run();
  }, [editor]);

  if (activeSectionId === COVER_SECTION_ID) return <CoverPane />;

  if (!activeSection) {
    return <div className="flex-1 flex items-center justify-center text-stone-400">Select a section to start writing</div>;
  }

  if (isEpigraphSection(activeSection)) {
    return (
      <div className={`flex-1 flex flex-col min-w-0 ${templateClasses[book.template]}`}>
        <EpigraphEditor section={activeSection} template={book.template} />
        <StatusBar wordCount={0} book={book} getTodayGoal={getTodayGoal} />
      </div>
    );
  }

  if (isTitlePageSection(activeSection)) {
    return (
      <div className={`flex-1 flex flex-col min-w-0 ${templateClasses[book.template]}`}>
        <TitlePageView template={book.template} />
        <StatusBar wordCount={0} book={book} getTodayGoal={getTodayGoal} />
      </div>
    );
  }

  if (isTocSection(activeSection)) {
    return (
      <div className={`flex-1 flex flex-col min-w-0 ${templateClasses[book.template]}`}>
        <TableOfContentsView template={book.template} />
        <StatusBar wordCount={0} book={book} getTodayGoal={getTodayGoal} />
      </div>
    );
  }

  const wordCount = activeSection ? countWords(extractTextFromJSON(activeSection.content)) : 0;
  const indentClass = book.paragraphIndent ? 'indent-on' : 'indent-off';
  const chapterNum = (book.chapterNumbers ?? false) && activeSection.type === 'chapter'
    ? book.sections.filter((s) => s.type === 'chapter').findIndex((s) => s.id === activeSection.id) + 1
    : null;

  return (
    <div className={`flex-1 flex flex-col min-w-0 bg-stone-100 ${templateClasses[book.template]}`}>
      <Toolbar editor={editor} onInsertImage={() => setShowImageModal(true)} onSceneBreak={handleSceneBreak}
        paragraphIndent={book.paragraphIndent} />

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-2xl mx-auto my-8 px-8">
          <div className={`mb-8 text-center editor-section-header template-${book.template}`}>
            <div className="text-xs uppercase tracking-widest text-stone-400 mb-2">
              {activeSection.type === 'chapter' ? 'Chapter'
                : activeSection.type === 'frontmatter' ? 'Front Matter' : 'Back Matter'}
            </div>
            {chapterNum !== null && (
              <div className="chapter-number-display">{chapterNum}</div>
            )}
            <h1 className="section-chapter-title">{activeSection.title}</h1>
          </div>

          <div className={`bg-white shadow-md rounded-sm px-12 py-10 min-h-96 editor-paper template-${book.template} ${indentClass}`}>
            <EditorContent editor={editor} />
          </div>
        </div>
      </div>

      <StatusBar
        wordCount={wordCount}
        book={book}
        getTodayGoal={getTodayGoal}
        onOpenHistory={() => setHistoryOpen(true)}
      />

      {showImageModal && (
        <ImageModal onInsert={handleInsertImage} onClose={() => setShowImageModal(false)} />
      )}

      {historyOpen && activeSection && (
        <HistoryPanel
          sectionId={activeSection.id}
          sectionTitle={activeSection.title}
          onRestore={handleRestoreVersion}
          onClose={() => setHistoryOpen(false)}
        />
      )}
    </div>
  );
}

function computeTotalWords(sections: { id: string; content: string }[], updatedId: string, updatedContent: string): number {
  return sections.reduce((total, sec) => {
    const content = sec.id === updatedId ? updatedContent : sec.content;
    return total + countWords(extractTextFromJSON(content));
  }, 0);
}
