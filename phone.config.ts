// What the shell needs to make the phone app: `pnpm exec phone check`, `ios` and `android`.

import type { PhoneApp } from '@hubnx/phone/settings';

const folder = 'local/app-web';
const app: PhoneApp = {
  slug: 'photo',
  name: 'hubnx Photo',
  version: '1.0.0',
  // The models go inside: the app asks nobody for anything.
  web: { command: `PHOTO_APP=on pnpm build && node packages/picture-models/src/bundle.ts ${folder}`, folder },
  icon: 'phone/icon.png',
  // The pages' own (src/styles/tokens.css, --page).
  background: { light: '#ffffff', dark: '#0a0a0a' },
  oldest: { ios: '26.0', android: 26 },
  turns: true,
  opens: ['image'],
  // An Android phone's web view has no room for a model, so the phone runs them itself (src/main.ts).
  models: true,
  reasons: {
    photos: 'hubnx Photo puts the pictures you save among your photos.',
    camera: 'hubnx Photo opens the picture you take with your camera, to edit it here.',
  },
};

export default app;
