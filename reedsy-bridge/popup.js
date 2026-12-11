const statusEl = document.getElementById('status');
const sessionEl = document.getElementById('session');
const captureButton = document.getElementById('capture');
const downloadButton = document.getElementById('download');

function say(message) { statusEl.textContent = message; }

async function getSession() {
  const stored = await chrome.storage.local.get('reedsyBridgeSession');
  return stored.reedsyBridgeSession || { title: '', author: '', sourceUrl: '', sections: [] };
}
async function saveSession(session) {
  await chrome.storage.local.set({ reedsyBridgeSession: session });
  renderSession(session);
}
function renderSession(session) {
  const count = session.sections.length;
  const words = session.sections.reduce((n, section) => n + (section.wordCount || 0), 0);
  sessionEl.textContent = count
    ? (session.title || 'Untitled Reedsy book') + '\n' + count + ' chapter(s) captured · ' + words.toLocaleString() + ' words'
    : 'No chapters captured yet.';
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https:\/\//.test(tab.url || '')) throw new Error('Open your Reedsy page in the active tab first.');
  return tab;
}

// Runs only after the user presses a button. It reads the visible page; it does not
// navigate, click controls, access cookies, or make network requests.
function inspectVisiblePage() {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const title = clean(document.querySelector('[data-testid*="book-title"], [aria-label*="book title"], main h1, [role="main"] h1, h1')?.innerText) ||
    clean(document.title).replace(/\s*[|–-]\s*Reedsy.*$/i, '');
  const author = clean(document.querySelector('[data-author], .author-name')?.textContent);
  const editors = [...document.querySelectorAll('[contenteditable="true"], .ProseMirror, [data-testid*="editor"]')]
    .filter(visible)
    .map((el) => ({ el, html: el.innerHTML, text: clean(el.innerText) }))
    .filter((x) => x.text.length > 0)
    .sort((a, b) => b.text.length - a.text.length);
  const editor = editors[0];
  const chapterHeading = clean(
    document.querySelector('main h2, [role="main"] h2')?.innerText ||
    editor?.el.querySelector('h1, h2, h3')?.innerText
  ) || 'Chapter ' + (document.querySelectorAll('[contenteditable="true"], .ProseMirror').length ? '1' : 'Captured');
  const links = [...document.querySelectorAll('a[href]')]
    .filter(visible)
    .map((a) => ({ title: clean(a.innerText || a.getAttribute('aria-label')), url: a.href }))
    .filter((x) => x.title.length > 1 && x.url.startsWith(location.origin))
    .filter((x) => !/^(settings|help|account|logout|log out|upgrade|support)$/i.test(x.title))
    .slice(0, 100);
  return {
    pageTitle: title,
    author,
    url: location.href,
    chapterTitle: chapterHeading,
    html: editor?.html || '',
    text: editor?.text || '',
    links,
    hasEditor: !!editor
  };
}

function htmlToTiptap(html) {
  const parsed = new DOMParser().parseFromString('<div id="root">' + html + '</div>', 'text/html');
  const root = parsed.getElementById('root');
  const markNames = { B: 'bold', STRONG: 'bold', I: 'italic', EM: 'italic', U: 'underline', S: 'strike', DEL: 'strike', CODE: 'code' };
  function inline(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ? [{ type: 'text', text: node.nodeValue }] : [];
    if (node.nodeType !== Node.ELEMENT_NODE) return [];
    const el = node;
    if (el.tagName === 'BR') return [{ type: 'hardBreak' }];
    if (el.tagName === 'IMG') return [{ type: 'image', attrs: { src: el.getAttribute('src') || '', alt: el.getAttribute('alt') || '', title: el.getAttribute('title') || null } }];
    let children = [...el.childNodes].flatMap(inline);
    const mark = markNames[el.tagName];
    if (mark) children = children.map((child) => child.type === 'text' || child.type === 'hardBreak' ? { ...child, marks: [...(child.marks || []), { type: mark }] } : child);
    if (el.tagName === 'A') children = children.map((child) => child.type === 'text' ? { ...child, marks: [...(child.marks || []), { type: 'link', attrs: { href: el.getAttribute('href') || '', target: '_blank', rel: 'noopener noreferrer' } }] } : child);
    return children;
  }
  function block(el) {
    if (el.nodeType === Node.TEXT_NODE) {
      const t = (el.nodeValue || '').trim();
      return t ? [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] : [];
    }
    if (el.nodeType !== Node.ELEMENT_NODE) return [];
    const tag = el.tagName;
    if (/^H[1-6]$/.test(tag)) return [{ type: 'heading', attrs: { level: Number(tag[1]) }, content: inline(el) }];
    if (tag === 'BLOCKQUOTE') return [{ type: 'blockquote', content: [...el.childNodes].flatMap(block) }];
    if (tag === 'UL' || tag === 'OL') return [{ type: tag === 'UL' ? 'bulletList' : 'orderedList', content: [...el.children].flatMap(block) }];
    if (tag === 'LI') return [{ type: 'listItem', content: [...el.childNodes].flatMap(block) }];
    if (tag === 'HR') return [{ type: 'horizontalRule' }];
    if (tag === 'P' || tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE') {
      const content = inline(el);
      return content.length ? [{ type: 'paragraph', content }] : [];
    }
    const nested = [...el.childNodes].flatMap(block);
    return nested.length ? nested : (inline(el).length ? [{ type: 'paragraph', content: inline(el) }] : []);
  }
  const content = [...(root?.childNodes || [])].flatMap(block);
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] };
}

document.getElementById('scan').addEventListener('click', async () => {
  try {
    const tab = await activeTab();
    const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: inspectVisiblePage });
    const data = result.result;
    if (!data?.links?.length) return say('No visible same-site links found on this page.');
    const likely = data.links.filter((x) => /book|chapter|manuscript|project|library/i.test(x.title + ' ' + x.url));
    const rows = (likely.length ? likely : data.links).slice(0, 12).map((x) => '• ' + x.title + ' — ' + x.url);
    say('Visible links that may lead to books or chapters:\n' + rows.join('\n') + '\nOpen the book/chapter you want, then capture it.');
  } catch (error) { say(error.message || String(error)); }
});

captureButton.addEventListener('click', async () => {
  captureButton.disabled = true;
  try {
    const tab = await activeTab();
    const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: inspectVisiblePage });
    const data = result.result;
    if (!data?.hasEditor || !data.html) throw new Error('I could not identify an open manuscript editor on this page. Open a chapter in Reedsy and try again.');
    const session = await getSession();
    const title = data.pageTitle || session.title || 'Imported Reedsy manuscript';
    if (session.sections.length && session.title && title && session.title !== title) {
      throw new Error('This capture session is for "' + session.title + '". Download or clear it before capturing a different book.');
    }
    const sectionTitle = data.chapterTitle || 'Chapter ' + (session.sections.length + 1);
    if (session.sections.some((s) => s.title === sectionTitle)) {
      throw new Error('"' + sectionTitle + '" is already captured. Clear the session to start over; duplicate capture was prevented.');
    }
    const doc = htmlToTiptap(data.html);
    const textContent = data.text || '';
    session.title = session.title || title;
    session.author = session.author || data.author || '';
    session.sourceUrl = data.url;
    session.sections.push({
      id: crypto.randomUUID(),
      type: 'chapter',
      title: sectionTitle,
      content: JSON.stringify(doc),
      order: session.sections.length,
      notes: [],
      wordCount: textContent.split(/\s+/).filter(Boolean).length
    });
    await saveSession(session);
    say('Captured "' + sectionTitle + '". Open the next chapter and capture it, or build your import file.');
  } catch (error) { say(error.message || String(error)); }
  finally { captureButton.disabled = false; }
});

downloadButton.addEventListener('click', async () => {
  try {
    const session = await getSession();
    if (!session.sections.length) throw new Error('Capture at least one chapter first.');
    const now = new Date().toISOString();
    const book = {
      id: crypto.randomUUID(),
      title: session.title || 'Imported Reedsy manuscript',
      author: session.author || '',
      template: 'reedsy',
      sections: session.sections.map(({ wordCount, ...section }) => section),
      coverImage: null,
      paragraphIndent: true,
      chapterNumbers: true,
      dailyGoal: 1000,
      wordCountGoal: 80000,
      goalHistory: [],
      createdAt: now,
      updatedAt: now,
      source: { platform: 'Reedsy', url: session.sourceUrl, capturedAt: now }
    };
    const blob = new Blob([JSON.stringify(book, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    await chrome.downloads.download({ url, filename: (book.title.replace(/[^a-z0-9-_ ]/gi, '').trim() || 'Reedsy-book') + '.djbook', saveAs: true });
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    say('Your .djbook file is ready. In PerchReedsy choose Library → Import. Image links may require Reedsy access and may need to be re-added if they are private.');
  } catch (error) { say(error.message || String(error)); }
});

document.getElementById('clear').addEventListener('click', async () => {
  await chrome.storage.local.remove('reedsyBridgeSession');
  renderSession({ sections: [] });
  say('Capture session cleared.');
});

getSession().then(renderSession);
