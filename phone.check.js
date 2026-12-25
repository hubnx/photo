/* global document, window, location, setTimeout, DataTransfer, Event, File, OffscreenCanvas */
// The app's main jobs in a simulated phone, a picture after each (`pnpm exec phone check`).

const one = (selector) => document.querySelector(selector);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(what, is, seconds = 45) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(200)) if (is()) return;
  throw new Error(`${what} never came`);
}
const shows = (selector) => one(selector)?.checkVisibility() ?? false;

/** The picture stands in the middle of its place, as near its sides as the layout says, also after the phone's edges came. */
async function fitted() {
  await wait(500);
  const margin = ['wide', 'medium'].includes(one('.shell').dataset.layout) ? 24 : 12;
  const [picture, place] = ['.shell-canvas', '.shell-viewport'].map((part) => one(part).getBoundingClientRect());
  const [left, right, top, bottom] = [picture.left - place.left, place.right - picture.right, picture.top - place.top, place.bottom - picture.bottom];
  if (Math.abs(left - right) > 2 || Math.abs(top - bottom) > 2 || Math.abs(Math.min(left, top) - margin) > 2) {
    throw new Error(`the picture stands ${[left, right, top, bottom].map(Math.round).join(', ')} px from the sides of its place`);
  }
}

/**
 * The privacy page says that the app asks no server for anything. This hears the editor and a page open over it; no page can hear
 * what the model's worker asks for, and that is held by its own test (packages/picture-models/src/worker.test.ts).
 */
function askedNobody() {
  const others = [window, one('.page-sheet iframe')?.contentWindow].flatMap((page) => page?.performance.getEntriesByType('resource') ?? [])
    .map(({ name }) => name).filter((name) => !name.startsWith(`${location.protocol}//${location.host}/`) && !/^(blob|data):/.test(name));
  if (others.length) throw new Error(`the app asked ${others.join(', ')}`);
}

/** A ball on a table, drawn here, so that no person's photo is needed. */
async function ball() {
  const canvas = new OffscreenCanvas(1200, 900);
  const draws = canvas.getContext('2d');
  const paint = (fill, shape) => { draws.fillStyle = fill; draws.beginPath(); shape(); draws.fill(); };
  const shade = (gradient, ...stops) => { stops.forEach((stop, at) => gradient.addColorStop(at / (stops.length - 1), stop)); return gradient; };
  paint(shade(draws.createLinearGradient(0, 0, 0, 560), '#dfe9ee', '#c3d3da'), () => draws.rect(0, 0, 1200, 560));
  paint(shade(draws.createLinearGradient(0, 560, 0, 900), '#b98d5f', '#d9b488'), () => draws.rect(0, 560, 1200, 340));
  paint('rgb(60 40 20 / 0.35)', () => draws.ellipse(620, 735, 250, 42, 0, 0, 7));
  paint(shade(draws.createRadialGradient(510, 350, 20, 600, 460, 290), '#ffc9b0', '#e2502f', '#8f2412'), () => draws.arc(600, 470, 270, 0, 7));
  return new File([await canvas.convertToBlob({ type: 'image/jpeg' })], 'ball.jpg', { type: 'image/jpeg' });
}

/** How much of the picture on the screen can be seen, from 0 to 1. */
function seen() {
  const canvas = one('.shell-canvas');
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  let there = 0;
  for (let at = 3; at < data.length; at += 4) if (data[at] > 127) there += 1;
  return there / (data.length / 4);
}

/**
 * A number field pressed, as a finger would: on Android its keyboard opens, and the page ends where that begins, as low as on a
 * phone held sideways. The layout stays, and the whole field shows. An iPhone's page is lifted over the keyboard instead.
 */
async function types(axis) {
  const { layout } = one('.shell').dataset;
  const field = one(`[data-field=${axis}] input`);
  field.focus();
  await wait(3000);
  if (document.documentElement.dataset.phone === 'android' && one('.shell').dataset.keyboard !== 'up') throw new Error('the keyboard never came');
  if (one('.shell').dataset.layout !== layout) throw new Error(`the layout turned from ${layout} to ${one('.shell').dataset.layout}`);
  const [{ top, bottom }, panel, foot] = [field, one('.shell-panel'), one('.shell-panel .tool-foot')].map((part) => part.getBoundingClientRect());
  if (top < panel.top || bottom > foot.top + 1) throw new Error(`the field stands from ${top} to ${bottom}, and ${panel.top} to ${foot.top} shows`);
}

async function tool(title) {
  one(`.shell-tool[title="${title}"]`).click();
  await until(title, () => one('.shell-panel-title').textContent === title && shows('.shell-panel'));
}

/** Opens a page about the app from the Settings menu, over the editor. */
async function page(path, words) {
  one('.shell-settings > button').click();
  one(`.shell-menu-item[href="${path}"]`).click();
  await until(`the page ${path}`, () => {
    const said = one('.page-sheet iframe')?.contentDocument;
    return said?.readyState === 'complete' && said.body.innerText.includes(words) && !said.querySelector('.site-header');
  });
  askedNobody();
  const { width, height } = one('.page-sheet').getBoundingClientRect();
  // The window's own numbers are whole, a phone's screen is not always.
  if (window.innerWidth < 500 && (Math.abs(width - window.innerWidth) >= 1 || Math.abs(height - window.innerHeight) >= 1)) {
    throw new Error(`the page takes ${width} × ${height} of the phone's ${window.innerWidth} × ${window.innerHeight}`);
  }
}

window.phoneSteps = {
  async opened() {
    const held = new DataTransfer();
    held.items.add(await ball());
    const input = one('input[aria-label="Open a picture"]');
    input.files = held.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await until('the picture', () => one('.shell-canvas').getAttribute('aria-label')?.includes('1200 by 900'));
    await fitted();
  },
  async lightened() {
    await tool('Light');
    const slider = one('#light-brightness');
    slider.value = '30';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    await fitted();
  },
  async cropping() {
    await tool('Crop');
    await wait(500);
  },
  async typing() {
    await tool('Resize');
    await types('width');
  },
  async typingLargest() {
    document.documentElement.dataset.size = 'largest';
    await types('height');
  },
  async typed() {
    document.activeElement.blur();
    delete document.documentElement.dataset.size;
    await wait(2000);
    if (!shows('.shell-rail')) throw new Error('the tools are gone');
    await fitted();
  },
  // A simulator has no graphics card for the model, so this takes it a minute or two: three steps, each at most 60 s.
  async cuttingOut() {
    await tool('Remove background');
    one('.rb-run').click();
    await until('its progress', () => shows('.rb-progress'));
    await wait(50_000);
  },
  async stillCuttingOut() {
    for (const end = Date.now() + 50_000; Date.now() < end && shows('.rb-progress');) await wait(500);
  },
  async cutOut() {
    await until('the cut-out', () => !shows('.rb-progress'), 50);
    if (shows('.rb-error')) throw new Error(one('.rb-error').innerText);
    if (seen() > 0.9) throw new Error('nothing of the picture is see-through');
    if (seen() < 0.1) throw new Error('nothing of the picture is left');
    await fitted();
  },
  async sizes() {
    // Ten seconds after its job the model's worker goes, and on an Android phone the cut-out once went with it.
    await wait(11_000);
    await tool('Resize for every platform');
    await fitted();
    if (seen() < 0.1) throw new Error('the cut-out is gone');
  },
  async about() {
    await page('/about/', 'hubnx Photo is a free photo editor');
  },
  async privacy() {
    one('.page-sheet').close();
    await page('/privacy/', 'It asks no server for anything');
  },
  async saving() {
    one('.page-sheet').close();
    one('.shell-download').click();
    await until('the dialog', () => shows('.download-dialog'));
  },
  // Nothing closes an iPhone's own sheet, so it comes last.
  async saved() {
    askedNobody();
    one('.download-dialog .button-main').click();
    await wait(4000);
  },
};
