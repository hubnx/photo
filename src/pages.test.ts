import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tools } from './tools';

// Words promise only what's released (hubnx-apps docs/brand.md): a page may name a job only once its tool is on the rail.
// `tool` matches a rail tool's id or name, so a part may name its tool as it likes.
const jobs: { words: RegExp; tool: RegExp }[] = [
  { words: /remove (a |the )?background/i, tool: /background/i },
  { words: /remove (an |the )?object/i, tool: /object/i },
  { words: /select(ing)? (an object )?by click/i, tool: /select/i },
  { words: /\bcrop\b/i, tool: /crop/i },
  { words: /\badd text\b/i, tool: /text/i },
  { words: /\bupscale\b/i, tool: /upscale/i },
];
const pages = ['index.html', 'about/index.html', 'README.md', 'public/manifest.webmanifest'];

describe('pages name only the jobs on the rail', () => {
  for (const page of pages) {
    it(page, () => {
      let text = '';
      try { text = readFileSync(page, 'utf8'); } catch { return; }
      const missing = jobs.filter(job => job.words.test(text) && !tools.some(tool => job.tool.test(`${tool.id} ${tool.name}`)));
      expect(missing.map(job => job.words.source)).toEqual([]);
    });
  }
});
