import { describe, expect, it } from 'vitest';
import { isEditableTarget, matchShortcut, type ShortcutEvent } from './keyboard';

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

  it('maps Ctrl/Cmd+O to open and Ctrl/Cmd+S to download', () => {
    expect(matchShortcut(keyEvent({ key: 'o', ctrlKey: true }))).toBe('open');
    expect(matchShortcut(keyEvent({ key: 'O', metaKey: true }))).toBe('open');
    expect(matchShortcut(keyEvent({ key: 's', ctrlKey: true }))).toBe('download');
    expect(matchShortcut(keyEvent({ key: 'S', metaKey: true }))).toBe('download');
  });

  it('ignores unmodified keys, Alt combos, and Shift+O/S/Y', () => {
    expect(matchShortcut(keyEvent({ key: 'z' }))).toBeNull();
    expect(matchShortcut(keyEvent({ key: 'z', ctrlKey: true, altKey: true }))).toBeNull();
    expect(matchShortcut(keyEvent({ key: 's', ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(matchShortcut(keyEvent({ key: 'o', metaKey: true, shiftKey: true }))).toBeNull();
    expect(matchShortcut(keyEvent({ key: 'y', ctrlKey: true, shiftKey: true }))).toBeNull();
  });

  it('yields undo/redo to text inputs while still keeping open and download', () => {
    expect(matchShortcut(keyEvent({ key: 'z', ctrlKey: true, isEditingText: true }))).toBeNull();
    expect(matchShortcut(keyEvent({ key: 'z', metaKey: true, shiftKey: true, isEditingText: true }))).toBeNull();
    expect(matchShortcut(keyEvent({ key: 'y', ctrlKey: true, isEditingText: true }))).toBeNull();
    expect(matchShortcut(keyEvent({ key: 's', ctrlKey: true, isEditingText: true }))).toBe('download');
    expect(matchShortcut(keyEvent({ key: 'o', metaKey: true, isEditingText: true }))).toBe('open');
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
