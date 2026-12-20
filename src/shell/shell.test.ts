import { describe, expect, it } from 'vitest';
import { hasWaitingToolAction } from './shell';

const enabledButton = {
  matches: () => false,
  closest: () => null,
  getClientRects: () => [{}],
};

function panelWith(...buttons: object[]): HTMLElement {
  return { querySelectorAll: () => buttons } as unknown as HTMLElement;
}

describe('Download stays primary until a tool action is available', () => {
  it('ignores a button in a hidden section even without checkVisibility', () => {
    const section = { hidden: true } as HTMLElement;
    const button = {
      ...enabledButton,
      closest: (selector: string) => selector === '[hidden]' ? section : null,
    };
    expect(hasWaitingToolAction(panelWith(button))).toBe(false);
  });

  it('ignores a button disabled by its fieldset even though its own disabled flag is false', () => {
    const button = {
      ...enabledButton,
      disabled: false,
      matches: (selector: string) => selector === ':disabled',
    };
    expect(hasWaitingToolAction(panelWith(button))).toBe(false);
  });

  it('falls back to layout boxes when checkVisibility is missing', () => {
    const undisplayed = { ...enabledButton, getClientRects: () => [] };
    expect(hasWaitingToolAction(panelWith(undisplayed))).toBe(false);
    expect(hasWaitingToolAction(panelWith(undisplayed, enabledButton))).toBe(true);
  });

  it('skips CSS-hidden actions and still counts the next visible action', () => {
    const hidden = { ...enabledButton, checkVisibility: () => false };
    expect(hasWaitingToolAction(panelWith(hidden))).toBe(false);
    expect(hasWaitingToolAction(panelWith(hidden, enabledButton))).toBe(true);
  });
});
