import { describe, expect, it } from 'vitest';
import { findCommands, toolCommands, type Command } from './index';

describe('toolCommands', () => {
  it('flattens grouped tools in order using each group label as location', () => {
    const grouped = [
      {
        group: 'jobs' as const,
        label: 'Jobs',
        tools: [
          { id: 'resize-for-social', name: 'Resize for every platform', icon: 'share-2' },
          { id: 'upscale', name: 'Upscale', icon: 'maximize-2' },
        ],
      },
      {
        group: 'canvas' as const,
        label: 'Canvas',
        tools: [{ id: 'resize', name: 'Resize', icon: 'scaling' }],
      },
    ];

    expect(toolCommands(grouped)).toEqual([
      { id: 'resize-for-social', name: 'Resize for every platform', location: 'Jobs' },
      { id: 'upscale', name: 'Upscale', location: 'Jobs' },
      { id: 'resize', name: 'Resize', location: 'Canvas' },
    ]);
  });

  it('handles empty group lists and groups with no tools', () => {
    expect(toolCommands([])).toEqual([]);
    expect(
      toolCommands([
        { label: 'Jobs', tools: [] },
        { label: 'Canvas', tools: [{ id: 'crop', name: 'Crop' }] },
      ]),
    ).toEqual([{ id: 'crop', name: 'Crop', location: 'Canvas' }]);
  });
});

describe('findCommands', () => {
  const groupedSample = () =>
    toolCommands([
      {
        label: 'Jobs',
        tools: [
          { id: 'resize-for-social', name: 'Resize for every platform' },
          { id: 'upscale', name: 'Upscale' },
        ],
      },
      {
        label: 'Canvas',
        tools: [{ id: 'resize', name: 'Resize' }],
      },
    ]);

  it('ranks exact name matches above prefix matches and matches across name and location', () => {
    const commands = groupedSample();

    expect(findCommands(commands, 'RESIZE')).toEqual([
      { id: 'resize', name: 'Resize', location: 'Canvas' },
      { id: 'resize-for-social', name: 'Resize for every platform', location: 'Jobs' },
    ]);

    expect(findCommands(commands, 'jobs resize')).toEqual([
      { id: 'resize-for-social', name: 'Resize for every platform', location: 'Jobs' },
    ]);

    expect(findCommands(commands, 'platform every')).toEqual([
      { id: 'resize-for-social', name: 'Resize for every platform', location: 'Jobs' },
    ]);
  });

  it('ranks name prefixes before non-prefix name matches while keeping tie order', () => {
    const commands: Command[] = [
      { id: 'canvas-size', name: 'Canvas size', location: 'Canvas' },
      { id: 'change-size', name: 'Change size', location: 'Canvas' },
      { id: 'size-guide', name: 'Size guide', location: 'Canvas' },
    ];

    expect(findCommands(commands, 'size').map((command) => command.name)).toEqual([
      'Size guide',
      'Canvas size',
      'Change size',
    ]);
  });

  it('orders all four rank buckets cleanly and assigns each command only its best rank', () => {
    const commands: Command[] = [
      { id: 'loc-match', name: 'Export', location: 'Resize tools' },
      { id: 'word-match', name: 'Auto resize', location: 'Jobs' },
      { id: 'prefix-match', name: 'Resize canvas', location: 'Canvas' },
      { id: 'exact-match', name: 'Resize', location: 'Canvas' },
    ];

    expect(findCommands(commands, 'resize').map((command) => command.id)).toEqual([
      'exact-match',
      'prefix-match',
      'word-match',
      'loc-match',
    ]);
  });

  it('returns all entries in input order for blank queries', () => {
    const commands = groupedSample();

    expect(findCommands(commands, '')).toEqual(commands);
    expect(findCommands(commands, '   \t\n  ')).toEqual(commands);
    expect(findCommands(commands, '')).not.toBe(commands);
  });

  it('rejects commands when any query word is missing', () => {
    const commands = groupedSample();

    expect(findCommands(commands, 'resize missing')).toEqual([]);
    expect(findCommands(commands, 'crop')).toEqual([]);
    expect(findCommands(commands, 'jobs canvas')).toEqual([]);
  });

  it('collapses repeated whitespace only for matching and preserves original display text', () => {
    const commands: Command[] = [
      { id: 'social', name: '  Resize   for\tevery   platform  ', location: '  Job   Queue ' },
      { id: 'plain', name: 'Resize', location: 'Canvas' },
    ];

    expect(findCommands(commands, '  resize   for   every   platform ')).toEqual([commands[0]]);
    expect(findCommands(commands, '  job    queue   platform  ')).toEqual([commands[0]]);
    expect(findCommands(commands, '  resize   for  ')).toEqual([commands[0]]);
    expect(commands[0]).toEqual({
      id: 'social',
      name: '  Resize   for\tevery   platform  ',
      location: '  Job   Queue ',
    });
  });

  it('keeps identical names in different locations distinct and in input order on ties', () => {
    const commands: Command[] = [
      { id: 'jobs-resize', name: 'Resize', location: 'Jobs' },
      { id: 'canvas-resize', name: 'Resize', location: 'Canvas' },
    ];

    expect(findCommands(commands, 'resize')).toEqual(commands);
    expect(findCommands(commands, 'canvas resize')).toEqual([commands[1]]);
    expect(findCommands(commands, 'jobs resize')).toEqual([commands[0]]);
  });

  it('matches queries that appear only in a location', () => {
    const commands = groupedSample();

    expect(findCommands(commands, 'canvas')).toEqual([
      { id: 'resize', name: 'Resize', location: 'Canvas' },
    ]);
    expect(findCommands(commands, 'JOBS')).toEqual([
      { id: 'resize-for-social', name: 'Resize for every platform', location: 'Jobs' },
      { id: 'upscale', name: 'Upscale', location: 'Jobs' },
    ]);
  });

  it('leaves input order and labels unchanged after several searches', () => {
    const commands = groupedSample();
    const snapshot = commands.map((command) => ({ ...command }));

    findCommands(commands, 'RESIZE');
    findCommands(commands, 'jobs resize');
    findCommands(commands, 'platform every');
    findCommands(commands, 'canvas');
    findCommands(commands, 'missing');

    expect(commands).toEqual(snapshot);
    expect(findCommands(commands, '')).toEqual(snapshot);
  });
});
