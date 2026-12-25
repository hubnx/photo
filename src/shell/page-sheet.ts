import { createPopup, popupHead } from '@hubnx/web-parts/popup';
import { applySettings, loadSettings } from './settings';
import '@hubnx/web-parts/web-parts.css';
import './page-sheet.css';

/** Shows a page of the site over the editor, for the phone app: it has no tabs, and a page gone to would take the picture's place. */
export function openPageSheet(path: string, title: string): void {
  const titleId = 'page-sheet-title';
  const dialog = createPopup({ className: 'page-sheet', titleId });
  dialog.innerHTML = `<div class="popup-body">${popupHead(titleId, 'hubnx Photo')}<iframe title="${title}" src="${path}"></iframe></div>`;
  const frame = dialog.querySelector('iframe')!;
  frame.onload = () => {
    const page = frame.contentDocument!;
    applySettings(loadSettings(), page.documentElement);
    // The header's link would open a second editor in here; the other parts are for the website's readers alone.
    for (const part of page.querySelectorAll('.site-header, .site-only')) part.remove();
    // The phone has no new tab for the app's own files: one would open in the editor's place, and the picture be gone.
    for (const link of page.querySelectorAll<HTMLAnchorElement>('a[target]')) if (link.host === location.host) link.target = '';
  };
  // The editor behind it hears no key, and gets no picture nobody would see.
  for (const type of ['keydown', 'paste', 'drop']) dialog.addEventListener(type, event => event.stopPropagation());
  dialog.addEventListener('drop', event => event.preventDefault()); // nor does the file open in the page's place
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
}
