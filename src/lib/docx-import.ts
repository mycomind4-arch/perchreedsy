import type { Book, Section } from '../types';

function id(): string {
  return globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function titleFromFilename(name: string): string {
  return name.replace(/\\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Imported manuscript';
}

type Mark = { type: string; attrs?: Record<string, string> };
type EditorNode = { type: string; text?: string; attrs?: Record<string, unknown>; marks?: Mark[]; content?: EditorNode[] };

function textContent(element: Element): string {
  return (element.textContent ?? '').replace(/\\s+/g, ' ').trim();
}

function inlineNodes(node: Node, marks: Mark[] = []): EditorNode[] {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? '';
    return text ? [{ type: 'text', text, ...(marks.length ? { marks } : {}) }] : [];
  }
  if (!(node instanceof Element)) return [];
  const tag = node.tagName.toLowerCase();
  if (tag === 'br') return [{ type: 'hardBreak', ...(marks.length ? { marks } : {}) }];
  if (tag === 'img') {
    const src = node.getAttribute('src');
    if (!src) return [];
    return [{
      type: 'image',
      attrs: {
        src,
        alt: node.getAttribute('alt') ?? '',
        title: node.getAttribute('title') ?? null,
      },
    }];
  }
  const next = [...marks];
  if (tag === 'strong' || tag === 'b') next.push({ type: 'bold' });
  if (tag === 'em' || tag === 'i') next.push({ type: 'italic' });
  if (tag === 'u') next.push({ type: 'underline' });
  if (tag === 's' || tag === 'del' || tag === 'strike') next.push({ type: 'strike' });
  if (tag === 'code') next.push({ type: 'code' });
  if (tag === 'a') {
    const href = node.getAttribute('href');
    if (href && /^(https?:|mailto:)/i.test(href)) next.push({ type: 'link', attrs: { href } });
  }
  return Array.from(node.childNodes).flatMap((child) => inlineNodes(child, next));
}

function blockNode(element: Element): EditorNode[] {
  const tag = element.tagName.toLowerCase();
  if (tag === 'p') return [{ type: 'paragraph', content: inlineNodes(element) }];
  if (tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6') {
    const level = Number(tag.slice(1));
    return [{ type: 'heading', attrs: { level }, content: inlineNodes(element) }];
  }
  if (tag === 'blockquote') {
    const content = Array.from(element.children).flatMap(blockNode);
    return [{ type: 'blockquote', content: content.length ? content : [{ type: 'paragraph', content: inlineNodes(element) }] }];
  }
  if (tag === 'ul' || tag === 'ol') {
    const items = Array.from(element.children)
      .filter((child) => child.tagName.toLowerCase() === 'li')
      .map((li) => ({
        type: 'listItem',
        content: [{ type: 'paragraph', content: inlineNodes(li) }],
      }));
    return [{ type: tag === 'ul' ? 'bulletList' : 'orderedList', content: items }];
  }
  if (tag === 'hr') return [{ type: 'horizontalRule' }];
  if (tag === 'table') {
    const rows = Array.from(element.querySelectorAll('tr')).map((row) =>
      Array.from(row.querySelectorAll('th,td')).map(textContent).join(' | '),
    ).filter(Boolean);
    return rows.map((row) => ({ type: 'paragraph', content: [{ type: 'text', text: row }] }));
  }
  if (tag === 'div' || tag === 'section') {
    return Array.from(element.childNodes).flatMap((child) => {
      if (child.nodeType === Node.ELEMENT_NODE) return blockNode(child as Element);
      const text = child.textContent?.trim();
      return text ? [{ type: 'paragraph', content: [{ type: 'text', text }] }] : [];
    });
  }
  if (tag === 'img') return inlineNodes(element);
  const content = inlineNodes(element);
  return content.length ? [{ type: 'paragraph', content }] : [];
}

function createSections(html: string, fallbackTitle: string): Section[] {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const sections: Section[] = [];
  let currentTitle = fallbackTitle;
  let currentContent: EditorNode[] = [];
  const flush = () => {
    if (!currentContent.length && sections.length > 0) return;
    sections.push({
      id: id(),
      type: 'chapter',
      title: currentTitle,
      content: JSON.stringify({ type: 'doc', content: currentContent.length ? currentContent : [{ type: 'paragraph' }] }),
      order: sections.length,
      notes: [],
    });
    currentContent = [];
  };

  for (const child of Array.from(document.body.children)) {
    const tag = child.tagName.toLowerCase();
    if (tag === 'h1' || tag === 'h2') {
      const heading = textContent(child);
      if (currentContent.length) flush();
      currentTitle = heading || 'Untitled section';
      continue;
    }
    currentContent.push(...blockNode(child));
  }
  if (currentContent.length || sections.length === 0) flush();
  return sections;
}

/**
 * Import a DOCX manuscript using Mammoth's semantic HTML conversion.
 * The original file is read only; imported images are embedded as data URLs.
 * Word page layout and floating text boxes are not reproduced.
 */
export async function importDocxFile(file: File): Promise<Book> {
  if (file.size > 50 * 1024 * 1024) throw new Error('DOCX files must be smaller than 50 MB.');
  const fallbackTitle = titleFromFilename(file.name);
  const mammoth = await import('mammoth');
  const result = await mammoth.convertToHtml(
    { arrayBuffer: await file.arrayBuffer() },
    {
      styleMap: ['p[style-name="Title"] => h1:fresh', 'p[style-name^="Heading 1"] => h1:fresh', 'p[style-name^="Heading 2"] => h2:fresh'],
      convertImage: async (image) => {
        const base64 = await image.read('base64');
        return { src: 'data:' + image.contentType + ';base64,' + base64 };
      },
    },
  );
  if (!result.value.trim()) throw new Error('No readable manuscript content was found in this DOCX file.');
  const sections = createSections(result.value, fallbackTitle);
  const now = new Date().toISOString();
  return {
    id: id(),
    title: fallbackTitle,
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
