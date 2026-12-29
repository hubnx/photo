import { escapeHtml } from '@hubnx/web-parts/html';
import phone from '../phone.config.ts';

export interface AppDownload {
  iPhone?: `https://apps.apple.com/${string}`;
  googlePlay?: `https://play.google.com/store/apps/details?id=${string}`;
}

// Each is written in here the day its store shows the app, not before: nobody is sent to a page that isn't there.
//   iPhone: 'https://apps.apple.com/app/id6850945606'
export const appDownload: AppDownload = {
  googlePlay: 'https://play.google.com/store/apps/details?id=com.hubnx.photo',
};

const example: AppDownload = {
  iPhone: 'https://apps.apple.com/app/id0',
  googlePlay: 'https://play.google.com/store/apps/details?id=example',
};

// The app never carries pages that name another system's store (Apple 2.3.10), even in development.
export function downloadPage({ mode, inApp }: { mode: string; inApp: boolean }, published: AppDownload) {
  if (inApp) return;
  const { iPhone, googlePlay } = mode === 'development' ? example : published;
  if (!iPhone && !googlePlay) return;
  const both = Boolean(iPhone && googlePlay);
  const device = both ? 'phone' : iPhone ? 'iPhone or iPad' : 'Android phone';
  const phones = both ? 'iPhone, iPad and Android' : iPhone ? 'iPhone and iPad' : 'Android';
  const line = `Get the app${both ? '' : ' for your ' + device}: it works without internet`;
  const cards = [];
  if (iPhone) cards.push(`<section>
            <h2>iPhone and iPad</h2>
            <a class="button button-main" href="${escapeHtml(iPhone)}">Download on the App Store</a>
            <p>For iOS or iPadOS ${phone.oldest.ios.replace(/\.0$/, '')} and later.</p>
          </section>`);
  if (googlePlay) cards.push(`<section data-android>
            <h2>Android</h2>
            <a class="button button-main" href="${escapeHtml(googlePlay)}">Get it on Google Play</a>
            <p>For Android 8 and later.</p>
          </section>`);
  const downloads = `<div class="app-cards">${cards.join('')}</div>${both ? '' :
    `<p>There is no app for ${iPhone ? 'Android' : 'iPhone and iPad'} yet.</p>`}`;
  return { key: 'app', path: '/app/', label: 'App', html: 'app/index.html', device, phones, line, downloads, androidOnly: !iPhone };
}

export type DownloadPage = ReturnType<typeof downloadPage>;
