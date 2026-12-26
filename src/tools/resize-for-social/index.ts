import { platformSizes, type PlatformId } from '@hubnx/web-parts/platform-sizes';
import { count } from '../../core/count';
import { isLost } from '../../core/lost';
import { phone, pictureWord } from '../../core/phone';
import { saveFile, SAVED_WHERE, savePictures } from '../../core/save-file';
import type { Picture, Tool } from '../../core/types';
import { DOWNLOAD_SIZE_MB, formatProgress, isDownloadFailure } from '../remove-background/messages';
import { hasModelDownloaded, markModelDownloaded } from '../remove-background/state';
import { archive, crops } from './archive';
import { cutOutBox, draw, findSubject, type Subject } from './frame';
import '../controls.css';
import './panel.css';

const action = pictureWord('Download');
const names: Record<PlatformId, string> = {
  instagram: 'Instagram', facebook: 'Facebook', youtube: 'YouTube', x: 'X',
  linkedin: 'LinkedIn', tiktok: 'TikTok', pinterest: 'Pinterest',
};

export const resizeForSocial: Tool = {
  id: 'resize-for-social',
  name: 'Resize for every platform',
  group: 'jobs',
  icon: 'Image',
  open(panel, editor) {
    panel.innerHTML = `<div class="tool-panel">
      <div class="tool-settings social-sizes">
        <div class="social-top">
          <label class="social-subject"><input type="checkbox" data-subject><span>Keep the subject in frame<small>Downloads ${DOWNLOAD_SIZE_MB} MB once</small></span></label>
          <div class="social-pick">
            <button class="button button-quiet" data-all>All</button>
            <button class="button button-quiet">None</button>
          </div>
        </div>
        <p class="tool-note">Red shows what the platform may hide.</p>
      </div>
      <div class="tool-foot">
        <output class="social-says"></output>
        <div class="tool-buttons"><button class="button button-main" disabled>${action} all</button></div>
      </div>
    </div>`;
    const list = panel.querySelector('.social-sizes')!;
    const keep = panel.querySelector<HTMLInputElement>('[data-subject]')!;
    const keepRow = panel.querySelector<HTMLElement>('.social-subject')!;
    const notice = panel.querySelector('small')!;
    const status = panel.querySelector('output')!;
    const download = panel.querySelector<HTMLButtonElement>('.button-main')!;
    const groups = new Map<PlatformId, HTMLFieldSetElement>();
    const rows = platformSizes.filter(size => !size.retired).map(size => {
      let group = groups.get(size.platform);
      if (!group) {
        group = document.createElement('fieldset');
        group.innerHTML = `<legend>${names[size.platform]}</legend>`;
        list.append(group);
        groups.set(size.platform, group);
      }
      const label = document.createElement('label');
      label.innerHTML = `<input type="checkbox" checked><canvas class="${size.shape}"></canvas>`;
      label.append(`${size.name} · ${size.width}\u00a0×\u00a0${size.height}`);
      group.append(label);
      return { input: label.querySelector('input')!, canvas: label.querySelector('canvas')!, size };
    });

    let picture: Picture | null = null;
    let subject: Subject | undefined;
    let cutOut: Subject | null = null; // its background is gone, so where its subject is shows without the model
    let saving: AbortController | null = null;
    let search = new AbortController();
    let found = ''; // what the search for the subject last said
    let declined = false; // unticked by hand: then the next picture doesn't tick it again
    keep.checked = hasModelDownloaded(); // else it waits to be asked: the first time is a large download
    function update() {
      download.disabled = !picture || saving !== null || !rows.some(row => row.input.checked);
      notice.hidden = hasModelDownloaded();
    }
    /** The search's words. They follow each other only: what a download is doing, or what became of it, stays. */
    function say(words: string) {
      if (status.value === found) status.value = words;
      found = words;
    }
    list.addEventListener('change', update);
    list.querySelectorAll('button').forEach(button => {
      button.onclick = () => {
        const checked = button.hasAttribute('data-all');
        for (const { input } of rows) input.checked = checked;
        update();
      };
    });

    /** Draws every crop as it would be downloaded now: on the subject once it is known, else from the middle. */
    function preview() {
      if (!picture) return;
      try {
        const shade = getComputedStyle(panel).getPropertyValue('--mask');
        for (const { canvas, size } of rows) {
          const scale = 160 / Math.max(size.width, size.height);
          canvas.width = Math.round(size.width * scale);
          canvas.height = Math.round(size.height * scale);
          const context = canvas.getContext('2d')!;
          context.scale(scale, scale);
          draw(context, picture.bitmap, size, subject);
          context.fillStyle = shade;
          for (const area of size.covered) context.fillRect(area.x, area.y, area.width, area.height);
        }
      } catch (error) {
        // Previews are only a guide: the download still works without them.
        console.error('resize-for-social.preview_failed', error);
        say(`Previews failed. ${action} all still works.`);
      }
    }

    async function frameCrops() {
      search.abort();
      search = new AbortController();
      const { signal } = search;
      subject = cutOut ?? undefined;
      if (!saving) status.value = found; // a new search has the line again
      say('');
      preview();
      if (!picture || cutOut || !keep.checked) return;
      say('Finding the subject…');
      try {
        const box = await findSubject(picture.bitmap, signal, (progress) => {
          if (signal.aborted) return;
          if (progress.stage !== 'downloading') { markModelDownloaded(); update(); }
          say(progress.stage === 'downloading' ? formatProgress(progress) : 'Finding the subject…');
        });
        if (signal.aborted) return;
        subject = box;
        say('');
        preview();
      } catch (error) {
        if (signal.aborted) return;
        console.warn('resize-for-social.subject_failed', error);
        keep.checked = false;
        say(isDownloadFailure(error)
          ? `Finding the subject needs one download first (${DOWNLOAD_SIZE_MB} MB). Connect to the internet and try again.`
          : 'Could not find a subject. The crops stay centered.');
      }
    }
    keep.addEventListener('change', () => {
      declined = !keep.checked;
      void frameCrops();
    });

    function follow() {
      const current = editor.picture();
      if (!current || current.bitmap === picture?.bitmap) return;
      search.abort();
      saving?.abort();
      saving = null;
      picture = current;
      cutOut = null;
      try {
        cutOut = cutOutBox(current.bitmap);
      } catch (error) {
        console.warn('resize-for-social.cut_out_unknown', error); // too little memory to look: cropped as any picture
      }
      keepRow.hidden = cutOut !== null;
      if (hasModelDownloaded() && !declined) keep.checked = true; // the last picture may have had no subject
      update();
      void frameCrops();
    }
    follow();
    const stop = editor.onChange(follow);

    download.onclick = async () => {
      if (!picture || saving) return;
      status.value = `Preparing ${pictureWord('download')}…`;
      saving = new AbortController();
      const { signal } = saving;
      update();
      const chosen = rows.filter(row => row.input.checked);
      let files: File[] = [];
      let total = 0;
      try {
        files = await crops(picture, chosen.map(row => row.size), subject, signal);
        total = files.length;
        if (isLost(picture.bitmap)) throw new Error('resize-for-social.picture_lost');
        const zip = phone ? null : await archive(files);
        if (signal.aborted) return;
        const saved = zip ? await saveFile(zip, 'platform-sizes.zip') : await savePictures(files, signal);
        if (signal.aborted) return;
        if (saved) count('resize-for-social');
        status.value = saved && phone ? `Saved ${total} ${total === 1 ? 'picture' : 'pictures'}${SAVED_WHERE}.` : found;
      } catch (error) {
        if (signal.aborted) return;
        console.error('resize-for-social.download_failed', error);
        // The app saves each by itself. Those it had saved before it failed need no second copy.
        const done = total - files.length;
        for (const { input } of chosen.slice(0, done)) input.checked = false;
        status.value = done
          ? `Saved ${done} of ${total} pictures${SAVED_WHERE}. Make room on this phone, then save the rest.`
          : isLost(picture.bitmap) ? found : `${action} failed. Try fewer sizes.`; // the shell says that it is lost
      }
      saving = null;
      update();
    };
    return () => {
      saving?.abort();
      search.abort();
      stop();
      panel.replaceChildren();
    };
  },
};
