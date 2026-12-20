import { expect, it } from 'vitest';
import { downloadName } from './export';

it('names a download after the opened file', () => {
  expect(downloadName('beach.jpg', 'png', 'no-background')).toBe('beach-no-background.png');
  expect(downloadName('beach.photo.HEIC', 'jpeg')).toBe('beach.photo.jpg');
  expect(downloadName('..\\..\\x:y.png', 'png', 'story')).toBe('..-..-x-y-story.png');
  expect(downloadName('.png', 'webp')).toBe('picture.webp');
});
