import { platformSizes, type PlatformId, type Rectangle } from '@hubnx/web-parts/platform-sizes';
import { count } from '../../core/count';
import type { Picture, Tool } from '../../core/types';
import { archive } from './archive';
import { draw, findSubject } from './frame';
import './panel.css';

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
    panel.innerHTML = `
      <div class="social-sizes">
        <button class="button button-quiet" data-all>All</button>
        <button class="button button-quiet">None</button>
      </div>
      <output></output>
      <button class="button button-main" disabled>Download all</button>`;
    const list = panel.querySelector('.social-sizes')!;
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
    let subject: Rectangle | undefined;
    let job = new AbortController();
    let busy = false;
    function update() {
      download.disabled = !picture || busy || !rows.some(row => row.input.checked);
    }
    list.addEventListener('change', update);
    list.querySelectorAll('button').forEach(button => {
      button.onclick = () => {
        const checked = button.hasAttribute('data-all');
        for (const { input } of rows) input.checked = checked;
        update();
      };
    });

    async function preview() {
      const current = editor.picture();
      if (!current || current.bitmap === picture?.bitmap) return;
      picture = current;
      job.abort();
      job = new AbortController();
      const { signal } = job;
      busy = true;
      status.value = 'Finding the subject…';
      for (const { canvas } of rows) canvas.removeAttribute('width');
      update();
      const { bitmap } = picture;
      try {
        const bounds = await findSubject(bitmap, signal);
        if (signal.aborted) return;
        subject = bounds;
        const shade = getComputedStyle(panel).getPropertyValue('--mask');
        for (const { canvas, size } of rows) {
          const scale = 160 / Math.max(size.width, size.height);
          canvas.width = Math.round(size.width * scale);
          canvas.height = Math.round(size.height * scale);
          const context = canvas.getContext('2d')!;
          context.scale(scale, scale);
          draw(context, bitmap, size, subject);
          context.fillStyle = shade;
          for (const area of size.covered) context.fillRect(area.x, area.y, area.width, area.height);
        }
        status.value = subject ? '' : 'Using centered crops.';
      } catch (error) {
        if (signal.aborted) return;
        // Previews are only a guide: the download still works without them.
        console.error('resize-for-social.preview_failed', error);
        subject = undefined;
        status.value = 'Previews failed. Download all still uses centered crops.';
      }
      busy = false;
      update();
    }
    void preview();
    const stop = editor.onChange(preview);

    download.onclick = async () => {
      if (!picture) return;
      const { signal } = job;
      busy = true;
      status.value = 'Preparing download…';
      update();
      try {
        const sizes = rows.filter(row => row.input.checked).map(row => row.size);
        const zip = await archive(picture, sizes, subject, signal);
        if (signal.aborted) return;
        const link = document.createElement('a');
        link.href = URL.createObjectURL(zip);
        link.download = 'platform-sizes.zip';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        count('resize-for-social');
        status.value = '';
      } catch (error) {
        if (signal.aborted) return;
        console.error('resize-for-social.download_failed', error);
        status.value = 'Download failed. Try fewer sizes.';
      }
      busy = false;
      update();
    };
    return () => {
      job.abort();
      stop();
      panel.replaceChildren();
    };
  },
};
