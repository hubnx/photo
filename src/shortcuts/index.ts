export interface KeyInput {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isEditingText?: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
  repeat?: boolean;
}

function plainKey<Name extends string>(key: string, command: Name) {
  return { key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, command } as const;
}

export const shortcuts = [
  plainKey('v', 'move'),
  plainKey('m', 'marquee'),
  plainKey('l', 'lasso'),
  plainKey('w', 'quickSelection'),
  plainKey('c', 'crop'),
  plainKey('i', 'eyedropper'),
  plainKey('b', 'brush'),
  plainKey('s', 'cloneStamp'),
  plainKey('e', 'eraser'),
  plainKey('g', 'gradient'),
  plainKey('p', 'pen'),
  plainKey('t', 'type'),
  plainKey('u', 'shape'),
  plainKey('h', 'hand'),
  plainKey('z', 'zoom'),
  plainKey('d', 'defaultColors'),
  plainKey('x', 'swapColors'),
  plainKey('[', 'smallerBrush'),
  plainKey(']', 'largerBrush'),
] as const;

export type Command = (typeof shortcuts)[number]['command'];

export function lookupShortcut(event: KeyInput): Command | null {
  if (event.isEditingText || event.isComposing || event.defaultPrevented || event.repeat) return null;

  const key = event.key.toLowerCase();
  const match = shortcuts.find(row =>
    row.key === key &&
    row.ctrlKey === event.ctrlKey &&
    row.metaKey === event.metaKey &&
    row.altKey === event.altKey &&
    row.shiftKey === event.shiftKey
  );
  return match?.command ?? null;
}
