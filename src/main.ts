import './styles/tokens.css';
import { createEditor } from './core/editor';
import { tools } from './tools';

// The app shell (docs/release-1.md, part 3) replaces this placeholder.
const editor = createEditor();
const app = document.querySelector<HTMLDivElement>('#app')!;
app.textContent = `hubnx Photo: ${tools.length} tools`;
void editor;
