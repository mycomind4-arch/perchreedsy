import { useState, useRef } from 'react';
import { X, Plus, Trash2, BookOpen, Clock, Hash, Download } from 'lucide-react';
import { useBookStore, countWords, extractTextFromJSON } from '../store/bookStore';
import { importFromFile } from '../utils/export/json';
import { importManuscriptFile } from '../lib/manuscript-import';
import { importDocxFile } from '../lib/docx-import';
import { importPdfFile, type OcrLanguage, type PdfImportProgress } from '../lib/pdf-import';
import type { Book } from '../types';

function bookWordCount(book: Book): number {
  return book.sections.reduce((total, sec) => {
    if (!sec.content) return total;
    return total + countWords(extractTextFromJSON(sec.content));
  }, 0);
}

function formatRelative(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60000) return 'just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  return `${Math.floor(diff / 86400000)}d ago`;
}

const TEMPLATE_LABEL: Record<string, string> = {
  reedsy: 'Standard',
  classic: 'Classic',
  romance: 'Romance',
};

interface BookCardProps {
  book: Book;
  isCurrent: boolean;
  onOpen: () => void;
  onDelete: () => void;
}

function BookCard({ book, isCurrent, onOpen, onDelete }: BookCardProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const words = bookWordCount(book);

  return (
    <div
      className={`group relative bg-white rounded-xl border-2 transition-all cursor-pointer flex flex-col ${
        isCurrent
          ? 'border-dj-prussian shadow-lg'
          : 'border-stone-200 hover:border-stone-300 hover:shadow-md'
      }`}
      onClick={onOpen}
    >
      {/* Cover thumbnail */}
      <div className="rounded-t-xl overflow-hidden bg-stone-100 flex-shrink-0" style={{ aspectRatio: '2/3', maxHeight: 180 }}>
        {book.coverImage ? (
          <img src={book.coverImage} alt="Cover" className="w-full h-full object-cover" />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-dj-prussian/10 to-stone-200">
            <BookOpen size={32} className="text-dj-prussian/40" />
          </div>
        )}
      </div>

      {/* Info */}
      <div className="p-3 flex-1 flex flex-col">
        <h3 className="text-sm font-semibold text-stone-800 truncate">{book.title}</h3>
        {book.author && <p className="text-xs text-stone-500 truncate mt-0.5">{book.author}</p>}
        <div className="flex items-center gap-2 mt-2 text-xs text-stone-400">
          <span className="flex items-center gap-0.5"><Hash size={10} />{words.toLocaleString()}</span>
          <span>·</span>
          <span className="flex items-center gap-0.5"><Clock size={10} />{formatRelative(book.updatedAt)}</span>
        </div>
        <span className="mt-2 self-start text-xs bg-stone-100 text-stone-500 rounded px-1.5 py-0.5">
          {TEMPLATE_LABEL[book.template] ?? book.template}
        </span>
      </div>

      {/* Delete control */}
      <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity">
        {confirmDelete ? (
          <div className="flex gap-1">
            <button
              onClick={(e) => { e.stopPropagation(); onDelete(); }}
              className="px-2 py-1 bg-red-500 text-white text-xs rounded-lg hover:bg-red-600 shadow"
            >Delete</button>
            <button
              onClick={(e) => { e.stopPropagation(); setConfirmDelete(false); }}
              className="px-2 py-1 bg-white text-stone-600 text-xs rounded-lg hover:bg-stone-100 shadow border border-stone-200"
            >Cancel</button>
          </div>
        ) : (
          <button
            onClick={(e) => { e.stopPropagation(); setConfirmDelete(true); }}
            className="p-1.5 bg-white/90 text-red-400 rounded-lg hover:bg-red-50 hover:text-red-600 shadow-sm border border-stone-100"
            title="Delete book"
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>

      {isCurrent && (
        <div className="absolute top-2 left-2 bg-dj-prussian text-white text-xs px-1.5 py-0.5 rounded font-medium">
          Open
        </div>
      )}
    </div>
  );
}

export default function LibraryModal() {
  const { allBooks, currentBookId, openBook, createBook, deleteBook, closeLibrary, importBook, importBooks } = useBookStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [ocrLanguage, setOcrLanguage] = useState<OcrLanguage>('eng');
  const [importProgress, setImportProgress] = useState<PdfImportProgress | null>(null);

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (!files.length || isImporting) return;
    setImportError(null);
    setImportSuccess(null);
    setIsImporting(true);
    setImportProgress({ stage: 'loading', detail: 'Starting import' });
    try {
      const imported: Book[] = [];
      for (const file of files) {
        const extension = file.name.split('.').pop()?.toLowerCase();
        const result = extension === 'pdf'
          ? await importPdfFile(file, { language: ocrLanguage, onProgress: setImportProgress })
          : extension === 'docx'
            ? await importDocxFile(file)
            : ['txt', 'md', 'markdown'].includes(extension ?? '')
            ? await importManuscriptFile(file)
            : await importFromFile(file);
        if (Array.isArray(result)) imported.push(...result);
        else imported.push(result);
      }
      if (imported.length === 1) importBook(imported[0]);
      else if (imported.length > 1) importBooks(imported);
      const pdfPages = imported.reduce((total, book) => total + (book.sourceDocument?.pageCount ?? 0), 0);
      const ocrPages = imported.reduce((total, book) => total + (book.sourceDocument?.ocrPageCount ?? 0), 0);
      const pdfSummary = pdfPages
        ? ` Extracted ${pdfPages} PDF page${pdfPages === 1 ? '' : 's'}${ocrPages ? `; OCR recognized ${ocrPages} scanned page${ocrPages === 1 ? '' : 's'}` : ''}.`
        : '';
      setImportSuccess(`Imported ${imported.length} book${imported.length === 1 ? '' : 's'}.${pdfSummary}`);
    } catch (cause) {
      setImportError(cause instanceof Error ? cause.message : 'Could not read one or more files. Use .djbook/.djlib backups or .pdf/.docx/.txt/.md manuscripts.');
    } finally {
      setIsImporting(false);
      setImportProgress(null);
      e.target.value = '';
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4" onClick={closeLibrary}>
      <div
        className="bg-stone-50 rounded-2xl shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-200 bg-white rounded-t-2xl flex-shrink-0">
          <div className="flex items-center gap-2">
            <BookOpen size={18} className="text-dj-prussian" />
            <h2 className="text-base font-semibold text-stone-800">My Books</h2>
            <span className="text-xs bg-stone-100 text-stone-500 rounded-full px-2 py-0.5 font-medium">
              {allBooks.length}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-stone-500" title="Used only when a scanned PDF page needs OCR">
              OCR
              <select
                aria-label="OCR language for scanned PDFs"
                value={ocrLanguage}
                onChange={(event) => setOcrLanguage(event.target.value as OcrLanguage)}
                disabled={isImporting}
                className="max-w-[112px] rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-xs text-stone-700"
              >
                <option value="eng">English</option>
                <option value="spa">Spanish</option>
                <option value="fra">French</option>
                <option value="deu">German</option>
              </select>
            </label>
            <button
              onClick={() => fileRef.current?.click()}
              disabled={isImporting}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-dj-prussian border border-dj-prussian/30 bg-dj-prussian/5 rounded-lg hover:bg-dj-prussian/10 transition-colors disabled:opacity-50 disabled:cursor-wait"
              title="Import a book backup or PDF, DOCX, text, or Markdown manuscript"
            >
              <Download size={13} />
              {isImporting ? 'Importing…' : 'Import files'}
            </button>
            <button
              onClick={createBook}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-dj-prussian text-white rounded-lg hover:bg-dj-teal transition-colors"
            >
              <Plus size={13} />
              New Book
            </button>
            <button
              onClick={closeLibrary}
              aria-label="Close library"
              className="p-1.5 text-stone-400 hover:text-stone-600 hover:bg-stone-100 rounded-lg transition-colors"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Feedback banners */}
        {importError && (
          <div className="mx-6 mt-4 px-3 py-2 bg-red-50 text-red-600 text-xs rounded-lg">{importError}</div>
        )}
        {importSuccess && (
          <div className="mx-6 mt-4 px-3 py-2 bg-dj-mint/20 text-dj-teal text-xs rounded-lg font-medium">{importSuccess}</div>
        )}
        {isImporting && importProgress && (
          <div className="mx-6 mt-4 rounded-lg border border-stone-200 bg-white px-3 py-3" role="status" aria-live="polite">
            <div className="flex items-center justify-between gap-3 text-xs text-stone-600">
              <span className="font-medium">
                {importProgress.detail ?? 'Importing manuscript'}
                {importProgress.page && importProgress.totalPages
                  ? ` · Page ${importProgress.page} of ${importProgress.totalPages}`
                  : ''}
              </span>
              {typeof importProgress.ocrProgress === 'number' && (
                <span>{importProgress.ocrProgress}%</span>
              )}
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-stone-100">
              <div
                className="h-full rounded-full bg-dj-prussian transition-all duration-200"
                style={{
                  width: `${Math.max(4, Math.min(100, importProgress.stage === 'ocr'
                    ? importProgress.ocrProgress ?? 8
                    : importProgress.stage === 'extracting' && importProgress.page && importProgress.totalPages
                      ? (importProgress.page / importProgress.totalPages) * 100
                      : importProgress.stage === 'finalizing' ? 100 : 6))}%`,
                }}
              />
            </div>
            {importProgress.stage === 'ocr' && (
              <p className="mt-1.5 text-[11px] text-stone-400">The first OCR pass may download the selected language model.</p>
            )}
          </div>
        )}

        {/* Book grid */}
        <div className="flex-1 overflow-y-auto p-6">
          {allBooks.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-stone-400">
              <BookOpen size={40} className="mb-3 opacity-40" />
              <p className="text-sm">No books yet. Create your first one!</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
              {allBooks.map((book) => (
                <BookCard
                  key={book.id}
                  book={book}
                  isCurrent={book.id === currentBookId}
                  onOpen={() => openBook(book.id)}
                  onDelete={() => deleteBook(book.id)}
                />
              ))}
            </div>
          )}
        </div>

        <input
          ref={fileRef}
          type="file"
          accept=".djbook,.djlib,.json,.pdf,.docx,.txt,.md,.markdown"
          multiple
          onChange={handleImport}
          disabled={isImporting}
          className="hidden"
        />
      </div>
    </div>
  );
}
