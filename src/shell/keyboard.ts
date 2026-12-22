export type ShortcutAction =
  | 'undo'
  | 'redo'
  | 'open'
  | 'download'
  | 'copy'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-fit'
  | 'zoom-100';

export interface ShortcutEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  /** True when keyboard focus is in a text field where native Undo/Redo/Copy belongs. */
  isEditingText?: boolean;
}

/** Maps a keyboard event to a shell action, or null if unrelated. */
export function matchShortcut(event: ShortcutEvent): ShortcutAction | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;

  const key = event.key.toLowerCase();
  if (key === 'o' && !event.shiftKey) return 'open';
  if (key === 's' && !event.shiftKey) return 'download';
  if (key === '+' || key === '=') return 'zoom-in';
  if (key === '-' && !event.shiftKey) return 'zoom-out';
  if (key === '0' && !event.shiftKey) return 'zoom-fit';
  if (key === '1' && !event.shiftKey) return 'zoom-100';

  if (event.isEditingText) return null;

  if (key === 'c' && !event.shiftKey) return 'copy';
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && !event.shiftKey) return 'redo';

  return null;
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/** Returns true when the event target is an editable text control. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const element = target as {
    tagName?: string;
    type?: string;
    isContentEditable?: boolean;
  };
  if (element.isContentEditable) return true;
  const tag = element.tagName?.toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const type = (element.type ?? 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

const INTERACTIVE_TAGS = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY']);
const INTERACTIVE_ROLES = new Set([
  'button', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'radio', 'checkbox', 'switch',
  'tab', 'combobox', 'listbox', 'option', 'slider',
]);
const INTERACTIVE_SELECTOR = [
  ...Array.from(INTERACTIVE_TAGS, (tag) => tag.toLowerCase()),
  '[contenteditable=""]', '[contenteditable="true"]',
  ...Array.from(INTERACTIVE_ROLES, (role) => `[role="${role}"]`),
].join(', ');

/** Returns true when the target is a button, field, select, control, or editable element that owns Space. */
export function isInteractiveTarget(target: EventTarget | null): boolean {
  if (isEditableTarget(target)) return true;
  if (!target || typeof target !== 'object') return false;
  const element = target as {
    tagName?: string;
    getAttribute?: (name: string) => string | null;
    closest?: (selector: string) => Element | null;
  };
  if (typeof element.closest === 'function') return Boolean(element.closest(INTERACTIVE_SELECTOR));
  if (element.tagName && INTERACTIVE_TAGS.has(element.tagName.toUpperCase())) return true;
  const role = element.getAttribute?.('role');
  return Boolean(role && INTERACTIVE_ROLES.has(role));
}
