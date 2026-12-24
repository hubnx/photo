import { describe, expect, it } from 'vitest';
import { lookupShortcut, shortcuts, type KeyInput } from './index';

const plain = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };

describe('lookupShortcut', () => {
  it.each([
    ['v', 'move'],
    ['m', 'marquee'],
    ['l', 'lasso'],
    ['w', 'quickSelection'],
    ['c', 'crop'],
    ['i', 'eyedropper'],
    ['b', 'brush'],
    ['s', 'cloneStamp'],
    ['e', 'eraser'],
    ['g', 'gradient'],
    ['p', 'pen'],
    ['t', 'type'],
    ['u', 'shape'],
    ['h', 'hand'],
    ['z', 'zoom'],
    ['d', 'defaultColors'],
    ['x', 'swapColors'],
    ['[', 'smallerBrush'],
    [']', 'largerBrush'],
  ])('maps plain %s to %s in either case', (key, command) => {
    expect(lookupShortcut({ ...plain, key })).toBe(command);
    expect(lookupShortcut({ ...plain, key: key.toUpperCase() })).toBe(command);
  });

  it.each(shortcuts)('requires exact modifiers for $command', row => {
    expect(lookupShortcut(row)).toBe(row.command);
    expect(lookupShortcut({ ...row, ctrlKey: true })).toBeNull();
    expect(lookupShortcut({ ...row, metaKey: true })).toBeNull();
    expect(lookupShortcut({ ...row, altKey: true })).toBeNull();
    expect(lookupShortcut({ ...row, key: row.key.toUpperCase(), shiftKey: true })).toBeNull();
  });

  it.each(['isEditingText', 'isComposing', 'defaultPrevented', 'repeat'])('ignores %s events', flag => {
    for (const row of shortcuts) {
      expect(lookupShortcut({ ...row, [flag]: true })).toBeNull();
    }
  });

  it.each(['a', 'ArrowUp', 'F2'])('ignores unbound %s', key => {
    expect(lookupShortcut({ ...plain, key })).toBeNull();
  });
});

// Shared exclusions, without assuming each browser binds every combination.
// Safari on Windows is included only as a precaution.
const profiles = ['Chrome', 'Firefox', 'Safari'].flatMap(browser => [
  { browser, platform: 'Windows', primary: { ctrlKey: true } },
  { browser, platform: 'Mac', primary: { metaKey: true } },
]);

const primaryKeys = [
  'l', 't', 'w', 'n', 'r', 'o', 's', 'p', 'f', 'g', 'd', 'h', 'j', 'k', 'y', 'u',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '+', '=', '-', '[', ']',
];
const primaryShiftKeys = ['t', 'n', 'w', 'p', 'r', 'b', 'j'];
const plainKeys = ['F3', 'F5', 'F6', 'F11', 'F12', 'Tab', ' ', 'Escape', '/', "'"];
const sharedKeys = [
  ...plainKeys.map(key => ({ ...plain, key })),
  { ...plain, key: 'Tab', ctrlKey: true },
  { ...plain, key: 'Tab', ctrlKey: true, shiftKey: true },
  { ...plain, key: 'ArrowLeft', altKey: true },
  { ...plain, key: 'ArrowRight', altKey: true },
  { ...plain, key: 'ArrowLeft', metaKey: true },
  { ...plain, key: 'ArrowRight', metaKey: true },
  { ...plain, key: 'q', metaKey: true },
];

// Inspect the rows directly so lookup cannot hide a conflicting binding.
function bindingId({ key, ctrlKey, metaKey, altKey, shiftKey }: KeyInput): string {
  return JSON.stringify([key.toLowerCase(), ctrlKey, metaKey, altKey, shiftKey]);
}

it('has no duplicate bindings, regardless of case or command', () => {
  expect(new Set(shortcuts.map(bindingId)).size).toBe(shortcuts.length);
});

describe.each(profiles)('$browser on $platform', ({ platform, primary }) => {
  const reserved = new Set([
    ...sharedKeys,
    ...primaryKeys.map(key => ({ ...plain, ...primary, key })),
    ...primaryShiftKeys.map(key => ({ ...plain, ...primary, key, shiftKey: true })),
  ].map(bindingId));

  function conflicts(rows: readonly KeyInput[]) {
    return rows.filter(row => reserved.has(bindingId(row)));
  }

  it('keeps all bindings out of the reserved set', () => {
    expect(conflicts(shortcuts)).toEqual([]);
  });

  it('detects injected browser shortcuts even when lookup ignores them', () => {
    const injected = [
      platform === 'Windows'
        ? { ...plain, key: 'T', ctrlKey: true }
        : { ...plain, key: 'W', metaKey: true },
      { ...plain, key: '/' },
    ];
    expect(conflicts([...shortcuts, ...injected])).toEqual(injected);
  });
});
