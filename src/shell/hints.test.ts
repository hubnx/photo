import { describe, expect, it } from 'vitest';
import type { Tool } from '../core/types';
import { groupTools, redoHint, undoHint } from './hints';

const makeTool = (id: string, group: Tool['group']): Tool => ({
  id,
  name: id,
  icon: 'square',
  group,
  open: () => () => {},
});

describe('history button hints', () => {
  it('names the step when one is available', () => {
    expect(undoHint('Brightness +20')).toBe('Undo Brightness +20');
    expect(redoHint('Remove background')).toBe('Redo Remove background');
  });

  it('falls back to plain Undo / Redo when no step is available', () => {
    expect(undoHint(null)).toBe('Undo');
    expect(redoHint(null)).toBe('Redo');
  });
});

describe('tool rail grouping', () => {
  it('orders groups as jobs, then adjust, then canvas, preserving order within each group', () => {
    const tools = [
      makeTool('resize', 'canvas'),
      makeTool('light', 'adjust'),
      makeTool('remove-background', 'jobs'),
      makeTool('crop', 'canvas'),
      makeTool('upscale', 'jobs'),
    ];
    const grouped = groupTools(tools);
    expect(grouped.map((entry) => entry.group)).toEqual(['jobs', 'adjust', 'canvas']);
    expect(grouped.map((entry) => entry.tools.map((tool) => tool.id))).toEqual([
      ['remove-background', 'upscale'],
      ['light'],
      ['resize', 'crop'],
    ]);
  });

  it('omits empty groups and handles an empty tool list', () => {
    expect(groupTools([])).toEqual([]);
    const grouped = groupTools([makeTool('crop', 'canvas')]);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.group).toBe('canvas');
  });
});
