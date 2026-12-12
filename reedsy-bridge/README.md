# Reedsy Bridge (Chrome extension)

This is an experimental, user-operated bridge for importing Reedsy Studio chapters into PerchReedsy.

## Install locally

1. Download or clone this repository.
2. In Chrome, open `chrome://extensions`.
3. Turn on **Developer mode**.
4. Choose **Load unpacked** and select this repository's `reedsy-bridge` folder.
5. Open Reedsy and sign in directly on Reedsy's website.
6. Open a book and its first chapter in the Reedsy editor.
7. Click the Reedsy Bridge extension icon and choose **Capture this chapter**.
8. Repeat for each chapter, opening each chapter yourself.
9. Choose **Build .djbook import file**.
10. In PerchReedsy, choose **Import from Reedsy** in the top bar and select the downloaded `.djbook` file.

## What it does

- Reads the active tab only after you click a button.
- Can list visible same-site links as hints for navigating your bookshelf.
- Captures the visible editor content for the open chapter.
- Converts common headings, paragraphs, emphasis, links, lists, blockquotes, and image references to PerchReedsy's existing Tiptap JSON format.
- Stores the capture session in Chrome extension local storage until you download or clear it.
- Produces a standard `.djbook` file, so no separate PerchReedsy importer is required.

## Important limitations

- This is not an official Reedsy integration and does not use a documented Reedsy API.
- It does not sign in, read cookies, access hidden endpoints, navigate your library, or scrape chapters in the background.
- You must open and capture chapters one at a time.
- Reedsy can change its page structure. If the extension cannot identify an editor, it should stop and show an error.
- Images are represented by their visible source URLs. Private or expiring Reedsy image URLs may not work in PerchReedsy; image portability needs to be verified on a real sample.
- Formatting outside the supported Tiptap structures may be simplified.
- Review every imported book before relying on it as your only copy. Keep the Reedsy original and a separate backup.

## Privacy

The extension requests `activeTab`, `scripting`, `storage`, and `downloads` only. It has no broad host permissions or remote code. Captured manuscript content stays in Chrome extension local storage until you download the file or clear the capture session. The downloaded file is saved locally by Chrome.
