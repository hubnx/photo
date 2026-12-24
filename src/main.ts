import './styles/tokens.css';
import './shell/shell.css';
import { useBundledModels } from '@hubnx/picture-models';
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
const shell = mountShell(app, { editor, tools, onDownload: () => openDownloadDialog(editor) });
// A picture that another app hands to this one.
if (phone) void import('@hubnx/phone').then(({ onOpened }) => onOpened((picture) => void shell.openPicture(picture)));

if (import.meta.env.PROD) void import('./register-sw');
