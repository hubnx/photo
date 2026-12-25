const platform = typeof document === 'undefined' ? undefined : document.documentElement.dataset.phone;
export const phone: 'ios' | 'android' | null = platform === 'ios' || platform === 'android' ? platform : null;

const appWords = { Download: 'Save', download: 'save', Downloaded: 'Saved', downloaded: 'saved', browser: 'phone' };
export function pictureWord(word: keyof typeof appWords) {
  return phone ? appWords[word] : word;
}

/** What helps when a model finds no room, which no smaller picture does. */
export const MORE_ROOM = `Close other ${phone ? 'apps' : 'tabs'} and try again, or use a device with more memory.`;
