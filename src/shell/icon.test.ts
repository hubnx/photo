import { describe, expect, it } from 'vitest';
import { tools } from '../tools';
import { icons, resolveIconNode, toLucideIconKey } from './icon';

describe('Lucide icon lookup', () => {
  it('includes the icon of every registered tool in the shell map', () => {
    const names = Object.keys(icons);
    for (const tool of tools) expect(names, tool.id).toContain(toLucideIconKey(tool.icon));
  });

  it('converts kebab-case names to PascalCase keys', () => {
    expect(toLucideIconKey('eraser')).toBe('Eraser');
    expect(toLucideIconKey('undo-2')).toBe('Undo2');
    expect(toLucideIconKey('panel-left-close')).toBe('PanelLeftClose');
    expect(toLucideIconKey('Undo2')).toBe('Undo2');
  });

  it('resolves known Lucide icons and returns null for unknown names', () => {
    expect(resolveIconNode('eraser')).not.toBeNull();
    expect(resolveIconNode('undo-2')).not.toBeNull();
    expect(resolveIconNode('redo-2')).not.toBeNull();
    expect(resolveIconNode('download')).not.toBeNull();
    expect(resolveIconNode('settings')).not.toBeNull();
    expect(resolveIconNode('not-a-real-lucide-icon-xyz')).toBeNull();
  });
});
