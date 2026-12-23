import './styles/tokens.css';
import './shell/shell.css';
import { useBundledModels } from '@hubnx/picture-models';
import { createEditor } from './core/editor';
import { openDownloadDialog } from './export/dialog';
import { mountShell } from './shell/shell';
import { tools } from './tools';

const editor = createEditor();
const app = document.querySelector<HTMLDivElement>('#app');
if (!app) {
  throw new Error('shell.mount_missing_root: #app element not found');
}

if (document.documentElement.dataset.phone) useBundledModels();
mountShell(app, { editor, tools, onDownload: () => openDownloadDialog(editor) });

if (import.meta.env.PROD) void import('./register-sw');
