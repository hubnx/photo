import './styles/tokens.css';
import './shell/shell.css';
import { useBundledModels, useModelsOf } from '@hubnx/picture-models';
import { createEditor } from './core/editor';
import { phone } from './core/phone';
import { openDownloadDialog } from './export/dialog';
import { mountShell } from './shell/shell';
import { tools } from './tools';

const editor = createEditor();
const app = document.querySelector<HTMLDivElement>('#app');
if (!app) {
  throw new Error('shell.mount_missing_root: #app element not found');
}

if (phone) useBundledModels();
// Android's web view has no room for a model on a phone with 4 GB, so there the phone runs them itself.
if (phone === 'android') {
  useModelsOf(async () => {
    const { models } = await import('@hubnx/phone');
    if (!models) throw new Error('phone.no_models: the app was made without the phone running models');
    return models;
  });
}
const appLink = app.querySelector<HTMLAnchorElement>('.shell-start-app');
const shell = mountShell(app, { editor, tools, appLink, onDownload: () => openDownloadDialog(editor) });
if (!import.meta.env.PHOTO_APP) {
  const words = document.querySelector<HTMLElement>('.start-words')!;
  const requested = new URLSearchParams(location.search).get('tool');
  let firstTool = tools.find(tool => tool.id === requested);
  editor.onChange(() => {
    const picture = editor.picture();
    const open = picture !== null;
    if (words.hidden === open) return;
    if (open && words.contains(document.activeElement)) app.querySelector<HTMLElement>('.shell-open-another')!.focus();
    words.hidden = open;
    if (open && firstTool) {
      const { id } = firstTool;
      firstTool = undefined;
      // Crop needs its open listener to set the frame before the switch calls finish().
      queueMicrotask(() => {
        if (editor.picture()?.bitmap === picture.bitmap) shell.selectTool(id);
      });
    }
  });
}
// A picture that another app hands to this one.
if (phone) void import('@hubnx/phone').then(({ onOpened }) => onOpened((picture) => void shell.openPicture(picture)));

if (import.meta.env.PROD) void import('./register-sw');
