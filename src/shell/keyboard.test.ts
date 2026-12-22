import { describe, expect, it } from 'vitest';
import { isEditableTarget, isInteractiveTarget, matchShortcut, type ShortcutEvent } from './keyboard';

const keyEvent = (overrides: Partial<ShortcutEvent>): ShortcutEvent => ({
  key: '',
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...overrides,
});

describe('keyboard shortcut map', () => {
  it('maps Ctrl/Cmd+Z to undo', () => {
    expect(matchShortcut(keyEvent({ key: 'z', ctrlKey: true }))).toBe('undo');
    expect(matchShortcut(keyEvent({ key: 'Z', metaKey: true }))).toBe('undo');
  });

  it('maps Shift+Ctrl/Cmd+Z and Ctrl/Cmd+Y to redo', () => {
    expect(matchShortcut(keyEvent({ key: 'z', ctrlKey: true, shiftKey: true }))).toBe('redo');
    expect(matchShortcut(keyEvent({ key: 'Z', metaKey: true, shiftKey: true }))).toBe('redo');
    expect(matchShortcut(keyEvent({ key: 'y', ctrlKey: true }))).toBe('redo');
    expect(matchShortcut(keyEvent({ key: 'Y', metaKey: true }))).toBe('redo');
  });

  it('maps Ctrl/Cmd+O to open, Ctrl/Cmd+S to download, Ctrl/Cmd+C to copy, and zoom keys', () => {
    expect(matchShortcut(keyEvent({ key: 'o', ctrlKey: true }))).toBe('open');
    expect(matchShortcut(keyEvent({ key: 'O', metaKey: true }))).toBe('open');
    expect(matchShortcut(keyEvent({ key: 's', ctrlKey: true }))).toBe('download');
    expect(matchShortcut(keyEvent({ key: 'S', metaKey: true }))).toBe('download');
    expect(matchShortcut(keyEvent({ key: 'c', ctrlKey: true }))).toBe('copy');
    expect(matchShortcut(keyEvent({ key: 'C', metaKey: true }))).toBe('copy');
    expect(matchShortcut(keyEvent({ key: '+', ctrlKey: true, shiftKey: true }))).toBe('zoom-in');
    expect(matchShortcut(keyEvent({ key: '=', metaKey: true }))).toBe('zoom-in');
    expect(matchShortcut(keyEvent({ key: '-', ctrlKey: true }))).toBe('zoom-out');
    expect(matchShortcut(keyEvent({ key: '0', metaKey: true }))).toBe('zoom-fit');
    expect(matchShortcut(keyEvent({ key: '1', ctrlKey: true }))).toBe('zoom-100');
  });

  it('ignores unmodified keys, Alt combos, and Shift+O/S/Y/C', () => {
    expect(matchShortcut(keyEvent({ key: 'z' }))).toBeNull();
    expect(matchShortcut(keyEvent({ key: 'z', ctrlKey: true, altKey: true }))).toBeNull();
    expect(matchShortcut(keyEvent({ key: 's', ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(matchShortcut(keyEvent({ key: 'o', metaKey: true, shiftKey: true }))).toBeNull();
    expect(matchShortcut(keyEvent({ key: 'y', ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(matchShortcut(keyEvent({ key: 'c', ctrlKey: true, shiftKey: true }))).toBeNull();
  });

  it('yields undo/redo/copy to text inputs while keeping open, download, and zoom', () => {
    expect(matchShortcut(keyEvent({ key: 'z', ctrlKey: true, isEditingText: true }))).toBeNull();
    expect(matchShortcut(keyEvent({ key: 'z', metaKey: true, shiftKey: true, isEditingText: true }))).toBeNull();
    expect(matchShortcut(keyEvent({ key: 'y', ctrlKey: true, isEditingText: true }))).toBeNull();
    expect(matchShortcut(keyEvent({ key: 'c', ctrlKey: true, isEditingText: true }))).toBeNull();
    expect(matchShortcut(keyEvent({ key: 's', ctrlKey: true, isEditingText: true }))).toBe('download');
    expect(matchShortcut(keyEvent({ key: 'o', metaKey: true, isEditingText: true }))).toBe('open');
    expect(matchShortcut(keyEvent({ key: '0', ctrlKey: true, isEditingText: true }))).toBe('zoom-fit');
  });
});

describe('isEditableTarget', () => {
  it('recognizes text inputs, textareas, and contentEditable elements', () => {
    expect(isEditableTarget({ tagName: 'INPUT', type: 'text' } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: 'INPUT', type: 'number' } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
  });

  it('ignores non-text inputs and plain elements', () => {
    expect(isEditableTarget({ tagName: 'INPUT', type: 'range' } as unknown as EventTarget)).toBe(false);
    expect(isEditableTarget({ tagName: 'INPUT', type: 'checkbox' } as unknown as EventTarget)).toBe(false);
    expect(isEditableTarget({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});

describe('isInteractiveTarget', () => {
  it('blocks Space panning on buttons, fields, selects, ARIA controls, and editable elements', () => {
    expect(isInteractiveTarget({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(true);
    expect(isInteractiveTarget({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true);
    expect(isInteractiveTarget({ tagName: 'INPUT', type: 'checkbox' } as unknown as EventTarget)).toBe(true);
    expect(isInteractiveTarget({ tagName: 'INPUT', type: 'range' } as unknown as EventTarget)).toBe(true);
    expect(isInteractiveTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isInteractiveTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isInteractiveTarget({ tagName: 'SPAN', getAttribute: (n: string) => n === 'role' ? 'button' : null } as unknown as EventTarget)).toBe(true);
  });

  it('allows Space panning on the stage, canvas, body, and null targets', () => {
    expect(isInteractiveTarget({ tagName: 'BODY' } as unknown as EventTarget)).toBe(false);
    expect(isInteractiveTarget({ tagName: 'DIV' } as unknown as EventTarget)).toBe(false);
    expect(isInteractiveTarget({ tagName: 'CANVAS' } as unknown as EventTarget)).toBe(false);
    expect(isInteractiveTarget(null)).toBe(false);
  });
});
