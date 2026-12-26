import { createPopup, popupHead } from '@hubnx/web-parts/popup';
import { count } from '../core/count';
import { isLost } from '../core/lost';
import { phone, pictureWord } from '../core/phone';
import { saveFile, SAVED_WHERE } from '../core/save-file';
import type { Editor } from '../core/types';
import { defaultQuality, downloadName, exportPicture, hasTransparency, writableFormats, type ExportFormat } from './export';
import { sizePreview } from './preview';
import '@hubnx/web-parts/web-parts.css';
import './dialog.css';

export function openDownloadDialog(editor: Editor) {
  const picture = editor.picture();
  if (!picture) return;
  const { bitmap } = picture;
  const transparent = hasTransparency(bitmap);
  const action = pictureWord('Download');
  const titleId = 'download-title';
  const dialog = createPopup({ className: 'download-dialog', titleId });
  dialog.innerHTML = `<div class="popup-body">
    ${popupHead(titleId, `${action} picture`)}
    <form>
      <div role="radiogroup" aria-label="Format">
        ${writableFormats().map(([value, label]) =>
          `<label><input type="radio" name="format" value="${value}">${label}</label>`).join('')}
      </div>
      <div role="status"></div>
      <section hidden>
        <label>Quality <input type="number" min="0" max="100" required></label>
        <input type="range" aria-label="Quality">
        <output></output>
      </section>
      <label>Name<input type="text" required></label>
      <small>No location or camera details are kept</small>
      <div role="alert"></div>
      <button class="button button-main">${action}</button>
    </form>
  </div>`;
  const form = dialog.querySelector('form')!;
  const name = form.querySelector<HTMLInputElement>('[type=text]')!;
  const note = form.querySelector('[role=status]')!;
  const quality = form.querySelector('section')!;
  const slider = quality.querySelector<HTMLInputElement>('[type=range]')!;
  const number = quality.querySelector<HTMLInputElement>('[type=number]')!;
  const size = quality.querySelector('output')!;
  const error = form.querySelector('[role=alert]')!;
  let format: ExportFormat = 'png';
  name.value = picture.name;
  slider.value = number.value = String(defaultQuality);

  function encode() {
    return exportPicture(bitmap, format === 'psd'
      ? { format, name: downloadName(name.value, format) }
      : { format, quality: slider.valueAsNumber / 100 });
  }
  const preview = sizePreview(encode, bytes => {
    size.value = bytes === null ? 'Size unavailable' : `File size · ${bytes.toLocaleString('en-US')} bytes`;
  });

  function updateQuality(value: string) {
    slider.value = number.value = value;
    size.value = 'Calculating size…';
    preview.schedule();
  }
  slider.oninput = () => updateQuality(slider.value);
  number.oninput = () => {
    if (number.validity.valid) updateQuality(number.value);
  };
  quality.ondblclick = () => updateQuality(String(defaultQuality));
  quality.onkeydown = event => {
    if (!event.shiftKey || !event.key.startsWith('Arrow')) return;
    event.preventDefault();
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight') slider.stepUp(10);
    else slider.stepDown(10);
    updateQuality(slider.value);
  };

  const choices = form.elements.namedItem('format') as RadioNodeList;
  function selectFormat() {
    preview.cancel();
    format = choices.value as ExportFormat;
    name.value = downloadName(name.value, format);
    error.textContent = '';
    note.textContent = transparent && format === 'png' ? 'Keeps the transparent background'
      : transparent && format === 'jpeg' ? 'The transparent background becomes white' : '';
    quality.hidden = number.disabled = format !== 'jpeg' && format !== 'webp';
    if (!quality.hidden) updateQuality(slider.value);
  }
  choices.value = format;
  form.querySelector('[role=radiogroup]')!.addEventListener('change', selectFormat);
  selectFormat();

  /** Android saves without a word: the dialog says where the picture went, and hands it on to another app. */
  function showSaved(file: File) {
    const [share, done] = ['Share', 'Done'].map(words => Object.assign(document.createElement('button'), { type: 'button', textContent: words })) as [HTMLButtonElement, HTMLButtonElement];
    share.className = 'button button-secondary';
    done.className = 'button button-main';
    share.onclick = async () => {
      error.textContent = '';
      share.disabled = true; // a large picture takes the phone a while
      try {
        await (await import('@hubnx/phone')).share({ files: [file] });
      } catch (cause) {
        console.error('export.share_failed', cause);
        error.textContent = 'Could not share this picture. Open it from Downloads instead.';
      }
      share.disabled = false;
    };
    done.onclick = () => dialog.close();
    const buttons = document.createElement('div');
    buttons.className = 'download-saved';
    buttons.append(share, done);
    form.replaceChildren(note, error, buttons);
    form.inert = false; // before the words and the focus: an inert form's are neither read out nor taken
    note.textContent = `Saved${SAVED_WHERE}.`;
    done.focus();
  }

  form.onsubmit = async event => {
    event.preventDefault();
    form.inert = true;
    error.textContent = '';
    try {
      const blob = await preview.download();
      if (!dialog.open) return;
      const fileName = downloadName(name.value, format);
      const saved = await saveFile(blob, fileName);
      if (!saved || !dialog.open) return;
      editor.markSaved(bitmap);
      count('download');
      if (phone === 'android') showSaved(new File([blob], fileName, { type: blob.type }));
      else dialog.close();
    } catch (cause) {
      if (!dialog.open) return;
      console.error('export.download_failed', cause);
      if (isLost(bitmap)) return dialog.close(); // the shell says so
      error.textContent = `Could not ${pictureWord('download')} this picture. Try another format.`;
    } finally {
      form.inert = false;
    }
  };
  // A picture pasted or dropped here would replace the one being downloaded.
  dialog.addEventListener('paste', event => event.stopPropagation());
  dialog.addEventListener('drop', event => event.stopPropagation());
  dialog.onkeydown = event => {
    event.stopPropagation();
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.preventDefault();
  };
  const stop = editor.onChange(() => {
    if (editor.picture()?.bitmap !== bitmap) dialog.close();
  });
  dialog.onclose = () => {
    stop();
    preview.cancel();
    dialog.remove();
  };
  dialog.showModal();
}
