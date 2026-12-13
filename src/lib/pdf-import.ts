import type { Book, Section } from '../types';

export type OcrLanguage = 'eng' | 'spa' | 'fra' | 'deu';
export type PdfImportProgress = {
  stage: 'loading' | 'extracting' | 'ocr' | 'finalizing';
  page?: number;
  totalPages?: number;
  ocrProgress?: number;
  detail?: string;
};
type PdfImportOptions = {
  language?: OcrLanguage;
  onProgress?: (progress: PdfImportProgress) => void;
};

type PdfTextItem = {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
};
type PdfLine = { text: string; y: number; fontSize: number; endX: number };
type PdfParagraph = { text: string; page: number; fontSize: number; y: number; pageHeight: number; imageDataUrl?: string };
type OcrWorker = {
  recognize: (image: HTMLCanvasElement) => Promise<{ data: { text: string } }>;
  terminate: () => Promise<unknown>;
};
type TesseractModule = {
  createWorker: (
    language: string,
    oem?: number,
    options?: { logger?: (message: { status: string; progress: number }) => void },
  ) => Promise<OcrWorker>;
};

function makeId(): string {
  return globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function titleFromFilename(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Imported PDF manuscript';
}

function isChapterHeading(text: string): boolean {
  const value = text.trim();
  return /^(chapter|part)\s+(?:(?:[0-9]+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten)(?:\b|\s|[:.\-—–])?.*)$/i.test(value)
    || /^(prologue|epilogue|introduction|foreword|preface|afterword|acknowledgements?|appendix(?:\s+[a-z0-9]+)?)$/i.test(value)
    || /^conclusion\b.*$/i.test(value)
    || (/^(?=.*[A-Z])[A-Z0-9][A-Z0-9 \u2019'’:—–-]{2,64}$/.test(value) && value.split(/\s+/).length <= 8);
}

function makeParagraphNode(text: string) {
  return { type: 'paragraph', content: [{ type: 'text', text }] };
}

function makeBook(title: string, author: string, coverImage: string | null, sections: Section[], sourceDocument: NonNullable<Book['sourceDocument']>): Book {
  const now = new Date().toISOString();
  return {
    id: makeId(),
    title,
    author,
    template: 'reedsy',
    sections,
    coverImage,
    paragraphIndent: true,
    chapterNumbers: true,
    dailyGoal: 1000,
    wordCountGoal: 80000,
    goalHistory: [],
    sourceDocument,
    createdAt: now,
    updatedAt: now,
  };
}

function lineItemsToParagraphs(items: unknown[], pageNumber: number, pageHeight: number): PdfParagraph[] {
  const lines: PdfLine[] = [];
  let forceNewLine = true;
  for (const raw of items) {
    if (!raw || typeof raw !== 'object' || !('str' in raw)) continue;
    const item = raw as PdfTextItem;
    const text = item.str?.replace(/\s+/g, ' ');
    if (!text?.trim()) {
      if (item.hasEOL) forceNewLine = true;
      continue;
    }
    const x = item.transform?.[4] ?? 0;
    const y = item.transform?.[5] ?? 0;
    const fontSize = Math.max(1, Math.hypot(item.transform?.[2] ?? 0, item.transform?.[3] ?? 0) || item.height || 10);
    const current = lines[lines.length - 1];
    const sameLine = current && !forceNewLine && Math.abs(current.y - y) <= Math.max(2, fontSize * 0.35);
    if (!sameLine) {
      lines.push({ text: text.trim(), y, fontSize, endX: x + (item.width || 0) });
    } else {
      const gap = x - current.endX;
      const needsSpace = gap > fontSize * 0.18 && !current.text.endsWith(' ') && !text.startsWith(' ');
      current.text += (needsSpace ? ' ' : '') + text.trim();
      current.endX = x + (item.width || 0);
      current.fontSize = Math.max(current.fontSize, fontSize);
    }
    forceNewLine = Boolean(item.hasEOL);
  }

  const paragraphs: PdfParagraph[] = [];
  let currentText = '';
  let previousY: number | null = null;
  let currentFontSize = 10;
  let currentY = 0;
  const flush = () => {
    const text = currentText.replace(/\s+/g, ' ').trim();
    if (text) paragraphs.push({ text, page: pageNumber, fontSize: currentFontSize, y: currentY, pageHeight });
    currentText = '';
    currentY = 0;
  };
  for (const line of lines) {
    const text = line.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const verticalGap = previousY === null ? 0 : previousY - line.y;
    if (currentText && verticalGap > Math.max(18, line.fontSize * 1.6)) flush();
    if (!currentText) currentY = line.y;
    currentText += (currentText ? ' ' : '') + text;
    currentFontSize = line.fontSize;
    previousY = line.y;
  }
  flush();
  return paragraphs;
}

function ocrTextToParagraphs(text: string, pageNumber: number): PdfParagraph[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map((line) => ({ text: line, page: pageNumber, fontSize: 10, y: 0, pageHeight: 0 }));
}

type PdfImageObject = { width?: number; height?: number; kind?: number; data?: Uint8Array; bitmap?: ImageBitmap };

function imageObjectToDataUrl(image: PdfImageObject): string | null {
  const width = Math.floor(image.width ?? 0);
  const height = Math.floor(image.height ?? 0);
  if (!width || !height || width * height > 12_000_000) return null;
  const canvas = globalThis.document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext('2d');
    if (!context) return null;
    if (image.bitmap) {
      context.drawImage(image.bitmap, 0, 0, width, height);
    } else if (image.data) {
      const output = context.createImageData(width, height);
      if (image.kind === 3 && image.data.length >= width * height * 4) {
        output.data.set(image.data.subarray(0, width * height * 4));
      } else if (image.kind === 2 && image.data.length >= width * height * 3) {
        for (let source = 0, target = 0; target < output.data.length; source += 3, target += 4) {
          output.data[target] = image.data[source];
          output.data[target + 1] = image.data[source + 1];
          output.data[target + 2] = image.data[source + 2];
          output.data[target + 3] = 255;
        }
      } else if (image.kind === 1 && image.data.length >= Math.ceil(width * height / 8)) {
        for (let pixel = 0; pixel < width * height; pixel += 1) {
          const value = (image.data[Math.floor(pixel / 8)] >> (7 - (pixel % 8))) & 1 ? 255 : 0;
          const target = pixel * 4;
          output.data[target] = value;
          output.data[target + 1] = value;
          output.data[target + 2] = value;
          output.data[target + 3] = 255;
        }
      } else {
        return null;
      }
      context.putImageData(output, 0, 0);
    } else {
      return null;
    }
    return canvas.toDataURL('image/png');
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function extractPageImages(page: { getOperatorList: () => Promise<{ fnArray: number[]; argsArray: unknown[][] }>; getViewport: (options: { scale: number }) => { width: number; height: number }; render: (options: any) => { promise: Promise<void> }; objs: { get: (id: string, callback: (value: PdfImageObject | null) => void, errorCallback?: (error: Error) => void) => null } }, pdfjs: { OPS: { paintImageXObject: number; paintImageXObjectRepeat: number } }): Promise<string[]> {
  const operators = await page.getOperatorList();
  const imageIds = new Set<string>();
  operators.fnArray.forEach((operation, index) => {
    if (operation !== pdfjs.OPS.paintImageXObject && operation !== pdfjs.OPS.paintImageXObjectRepeat) return;
    const id = operators.argsArray[index]?.[0];
    if (typeof id === 'string') imageIds.add(id);
  });
  const images: string[] = [];
  if (imageIds.size) {
    const viewport = page.getViewport({ scale: 1 });
    const renderCanvas = globalThis.document.createElement('canvas');
    renderCanvas.width = Math.ceil(viewport.width);
    renderCanvas.height = Math.ceil(viewport.height);
    try {
      await page.render({ canvas: renderCanvas, viewport }).promise;
    } finally {
      renderCanvas.width = 0;
      renderCanvas.height = 0;
    }
  }
  for (const imageId of imageIds) {
    const image = await new Promise<PdfImageObject | null>((resolve) => {
      page.objs.get(imageId, resolve, () => resolve(null));
    });
    if (!image) continue;
    const dataUrl = imageObjectToDataUrl(image);
    if (dataUrl) images.push(dataUrl);
  }
  return images;
}

function inferBookIdentity(metadata: { info?: { Title?: string; Author?: string } }, candidates: PdfParagraph[], fallbackTitle: string): { title: string; author: string } {
  let title = metadata.info?.Title?.trim() || '';
  let author = metadata.info?.Author?.trim() || '';
  if (!title || !author) {
    for (let index = 0; index < candidates.length; index += 1) {
      const paragraph = candidates[index];
      const value = paragraph.text.replace(/\s+/g, ' ').trim();
      const combinedIdentity = value.match(/^([A-Z][A-Z .’'\-]{2,48})\s+([A-Z][a-z].{6,})$/);
      if (combinedIdentity) {
        author ||= combinedIdentity[1].trim();
        title ||= combinedIdentity[2].trim();
        break;
      }
      const firstLowercase = value.search(/[a-z]/);
      if (firstLowercase >= 3) {
        const possibleAuthor = value.slice(0, firstLowercase).trim().replace(/[,:;—–-]+$/, '');
        const possibleTitle = value.slice(firstLowercase).trim();
        if (/^[A-Z][A-Z .’'\-]{2,48}$/.test(possibleAuthor) && possibleTitle.length >= 8) {
          author ||= possibleAuthor;
          title ||= possibleTitle;
          break;
        }
      }
      if (!isChapterHeading(value) && /^[A-Z][A-Z .’'\-]{2,48}$/.test(value)) {
        const next = candidates[index + 1];
        if (next?.page === paragraph.page && next.text.trim().length >= 8 && /[a-z]/.test(next.text)) {
          author ||= value;
          title ||= next.text.replace(/\s+/g, ' ').trim();
          break;
        }
      }
    }
  }
  return { title: title || fallbackTitle, author };
}

function toSections(paragraphs: PdfParagraph[], fallbackTitle: string): Section[] {
  const groups: Array<{ title: string; paragraphs: PdfParagraph[] }> = [];
  let current = { title: fallbackTitle, paragraphs: [] as PdfParagraph[] };
  for (let paragraphIndex = 0; paragraphIndex < paragraphs.length; paragraphIndex += 1) {
    const paragraph = paragraphs[paragraphIndex];
    // Reedsy and other book PDFs place repeated running titles in the top margin.
    // Do not let those page furniture lines become false manuscript chapters.
    const isTopMarginHeader = paragraph.pageHeight > 0
      && paragraph.y >= paragraph.pageHeight - 60
      && isChapterHeading(paragraph.text);
    const isPageNumberFooter = paragraph.pageHeight > 0
      && paragraph.y <= 60
      && /^\d{1,4}$/.test(paragraph.text.trim());
    const nextParagraph = paragraphs[paragraphIndex + 1];
    const isChapterNumber = /^\d{1,3}$/.test(paragraph.text.trim())
      && nextParagraph?.page === paragraph.page
      && isChapterHeading(nextParagraph.text);
    if (isTopMarginHeader || isPageNumberFooter || isChapterNumber) continue;
    if (paragraph.imageDataUrl) {
      current.paragraphs.push(paragraph);
      continue;
    }
    if (isChapterHeading(paragraph.text)) {
      if (current.paragraphs.length) groups.push(current);
      current = { title: paragraph.text, paragraphs: [] };
      continue;
    }
    current.paragraphs.push(paragraph);
  }
  if (current.paragraphs.length) groups.push(current);
  if (!groups.length) {
    throw new Error('The PDF contains no readable manuscript text. Check the scan quality or try a clearer PDF.');
  }
  return groups.map((group, index) => ({
    id: makeId(),
    type: 'chapter',
    title: group.title,
    content: JSON.stringify({ type: 'doc', content: group.paragraphs.map((paragraph) => paragraph.imageDataUrl
      ? { type: 'image', attrs: { src: paragraph.imageDataUrl, alt: 'Original PDF illustration, page ' + paragraph.page } }
      : makeParagraphNode(paragraph.text)) }),
    order: index,
    notes: [],
    sourcePages: Array.from(new Set(group.paragraphs.map((paragraph) => paragraph.page))).sort((a, b) => a - b),
  }));
}

/**
 * Import selectable-text and scanned PDFs into editable manuscript chapters.
 * OCR runs locally in the browser. Tesseract downloads the selected language model on first use.
 * The uploaded source file is read only and is not uploaded or retained by this importer.
 */
export async function importPdfFile(file: File, options: PdfImportOptions = {}): Promise<Book> {
  const language = options.language ?? 'eng';
  const report = options.onProgress ?? (() => undefined);
  if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
    throw new Error('Choose a PDF file to import.');
  }
  if (file.size === 0) throw new Error('The PDF file is empty.');
  if (file.size > 100 * 1024 * 1024) throw new Error('PDF files must be smaller than 100 MB.');
  report({ stage: 'loading', detail: 'Opening PDF' });

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') {
    throw new Error('This file does not have a valid PDF signature.');
  }
  const [pdfjs, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
  const loadingTask = pdfjs.getDocument({ data: bytes, useWorkerFetch: false, stopAtErrors: true });

  let pageCount = 0;
  let ocrPageCount = 0;
  let embeddedImageCount = 0;
  let coverImage: string | null = null;
  const identityCandidates: PdfParagraph[] = [];
  const paragraphs: PdfParagraph[] = [];
  let pdfMetadata: { info?: { Title?: string; Author?: string } } = {};
  let ocrWorker: OcrWorker | undefined;
  try {
    const document = await loadingTask.promise;
    pageCount = document.numPages;
    pdfMetadata = await document.getMetadata().catch(() => ({})) as { info?: { Title?: string; Author?: string } };
    if (pageCount < 1) throw new Error('The PDF does not contain any pages.');
    for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
      const pageNumber = pageIndex + 1;
      report({ stage: 'extracting', page: pageNumber, totalPages: pageCount, detail: 'Extracting selectable text' });
      const page = await document.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        const pageHeight = page.view?.[3] - page.view?.[1] || page.getViewport({ scale: 1 }).height;
        const extracted = lineItemsToParagraphs(content.items, pageNumber, pageHeight);
        if (pageNumber <= 6) identityCandidates.push(...extracted);
        const pageImages = await extractPageImages(page, pdfjs as unknown as { OPS: { paintImageXObject: number; paintImageXObjectRepeat: number } }).catch(() => []);
        embeddedImageCount += pageImages.length;
        if (pageNumber === 1 && pageImages.length && !coverImage) {
          coverImage = pageImages.shift() ?? null;
          embeddedImageCount = Math.max(0, embeddedImageCount - 1);
        }
        if (pageImages.length) {
          const headingIndex = extracted.findIndex((paragraph) => isChapterHeading(paragraph.text));
          const insertAt = headingIndex >= 0 ? headingIndex + 1 : 0;
          extracted.splice(insertAt, 0, ...pageImages.map((imageDataUrl) => ({ text: '', page: pageNumber, fontSize: 10, y: 0, pageHeight: 0, imageDataUrl })));
        }
        const rawPageText = extracted.map((paragraph) => paragraph.text).join(' ').trim();
        const isEarlyFrontMatter = pageNumber <= 6 && /copyright|all rights reserved|first edition|typeset on reedsy|^contents\b/i.test(rawPageText);
        const hasAuthorTitlePair = extracted.some((paragraph, index) =>
          !isChapterHeading(paragraph.text) && /^[A-Z][A-Z .’'\-]{2,48}$/.test(paragraph.text.trim())
          && extracted[index + 1]?.page === paragraph.page
          && extracted[index + 1].text.trim().length >= 8
          && /[a-z]/.test(extracted[index + 1].text),
        );
        const hasCombinedAuthorTitle = extracted.some((paragraph) =>
          /^([A-Z][A-Z .’'\-]{2,48})\s+([A-Z][a-z].{6,})$/.test(paragraph.text.replace(/\s+/g, ' ').trim()),
        );
        const isTitlePage = pageNumber <= 6 && (hasAuthorTitlePair || hasCombinedAuthorTitle);
        const selectableText = isEarlyFrontMatter || isTitlePage ? '' : rawPageText;
        if (isEarlyFrontMatter || isTitlePage) extracted.length = 0;
        if (selectableText.length < 40 && (pageImages.length > 0 || (pageNumber === 1 && Boolean(coverImage)))) {
          try {
            if (!ocrWorker) {
              report({ stage: 'ocr', page: pageNumber, totalPages: pageCount, ocrProgress: 0, detail: 'Preparing OCR language model' });
              const tesseract = await import('tesseract.js') as unknown as TesseractModule;
              ocrWorker = await tesseract.createWorker(language, undefined, {
                logger: (message) => {
                  const status = message.status.toLowerCase();
                  const detail = status.includes('traineddata') || status.includes('language')
                    ? 'Loading OCR language model'
                    : status.includes('recognizing')
                      ? 'Recognizing scanned text'
                      : 'Preparing OCR';
                  report({
                    stage: 'ocr',
                    page: pageNumber,
                    totalPages: pageCount,
                    ocrProgress: Number.isFinite(message.progress) ? Math.round(message.progress * 100) : undefined,
                    detail,
                  });
                },
              });
            }
            report({ stage: 'ocr', page: pageNumber, totalPages: pageCount, ocrProgress: 0, detail: 'Recognizing scanned text' });
            const viewport = page.getViewport({ scale: 2 });
            const canvas = globalThis.document.createElement('canvas');
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            try {
              const context = canvas.getContext('2d');
              if (!context) throw new Error('Could not prepare a page image for OCR.');
              await page.render({ canvas, viewport }).promise;
              const recognized = await ocrWorker.recognize(canvas);
              const ocrParagraphs = ocrTextToParagraphs(recognized.data.text, pageNumber);
              const recognizedTextLength = ocrParagraphs.map((paragraph) => paragraph.text).join(' ').length;
              const isCoverOnlyText = pageNumber === 1 && Boolean(coverImage) && recognizedTextLength < 100;
              if (recognizedTextLength > selectableText.length && !isCoverOnlyText) {
                paragraphs.push(...ocrParagraphs);
                if (ocrParagraphs.length) ocrPageCount += 1;
              } else {
                paragraphs.push(...extracted);
              }
            } finally {
              canvas.width = 0;
              canvas.height = 0;
            }
          } catch (cause) {
            if (!selectableText) {
              const message = cause instanceof Error ? cause.message : 'Unknown OCR error';
              throw new Error('Could not run OCR on scanned PDF pages: ' + message);
            }
            paragraphs.push(...extracted);
          }
        } else {
          paragraphs.push(...extracted);
        }
      } finally {
        page.cleanup();
      }
    }
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Unknown PDF parsing error';
    if (/password|encrypted/i.test(message)) {
      throw new Error('This PDF is password-protected. Remove its password before importing.');
    }
    if (message.startsWith('Could not run OCR')) throw cause;
    throw new Error('Could not read this PDF: ' + message);
  } finally {
    if (ocrWorker) await ocrWorker.terminate().catch(() => {});
    await loadingTask.destroy();
  }

  const totalText = paragraphs.map((paragraph) => paragraph.text).join(' ').trim();
  if (totalText.length < 20) {
    throw new Error('No readable text could be extracted. Try a clearer scan or a PDF with selectable text.');
  }
  report({ stage: 'finalizing', page: pageCount, totalPages: pageCount, detail: 'Preparing editable chapters' });
  const identity = inferBookIdentity(pdfMetadata, identityCandidates, titleFromFilename(file.name));
  const title = identity.title;
  const sections = toSections(paragraphs, title);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return makeBook(title, identity.author, coverImage, sections, {
    filename: file.name,
    mimeType: 'application/pdf',
    sizeBytes: file.size,
    pageCount,
    sha256,
    extraction: ocrPageCount > 0 ? 'ocr' : 'selectable-text',
    embeddedImageCount: embeddedImageCount || undefined,
    ocrPageCount: ocrPageCount || undefined,
    ocrLanguage: ocrPageCount > 0 ? language : undefined,
    importedAt: new Date().toISOString(),
  });
}
