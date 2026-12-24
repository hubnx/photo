import type { Tool } from '../core/types';

export type Command = Pick<Tool, 'id' | 'name'> & { location: string };

/** Flattens grouped tools into searchable commands, using each group's label as its location. */
export function toolCommands(
  groups: readonly { label: string; tools: readonly Pick<Tool, 'id' | 'name'>[] }[],
): Command[] {
  const commands: Command[] = [];
  for (const group of groups) {
    for (const tool of group.tools) {
      commands.push({ id: tool.id, name: tool.name, location: group.label });
    }
  }
  return commands;
}

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Matches and ranks commands case-insensitively with whitespace normalized for comparison only.
 * A blank query returns every command in its original order.
 */
export function findCommands(commands: readonly Command[], query: string): Command[] {
  const normalizedQuery = normalize(query);
  if (normalizedQuery === '') return [...commands];

  const words = normalizedQuery.split(' ');
  // Four stable buckets keep each command at its best rank and preserve input order on ties.
  const exactName: Command[] = [];
  const namePrefix: Command[] = [];
  const nameWords: Command[] = [];
  const nameOrLocationWords: Command[] = [];

  for (const command of commands) {
    const name = normalize(command.name);
    if (name === normalizedQuery) {
      exactName.push(command);
    } else if (name.startsWith(normalizedQuery)) {
      namePrefix.push(command);
    } else if (words.every((word) => name.includes(word))) {
      nameWords.push(command);
    } else {
      const location = normalize(command.location);
      if (words.every((word) => name.includes(word) || location.includes(word))) {
        nameOrLocationWords.push(command);
      }
    }
  }

  return [...exactName, ...namePrefix, ...nameWords, ...nameOrLocationWords];
}
