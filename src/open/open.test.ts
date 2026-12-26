import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor } from '../core/editor';
import { attachDropAndPaste, openFile, OpenError } from './open';

function decoder(width = 1, height = 1) {
  const bitmap = { width, height, close: vi.fn() };
  const decode = vi.fn().mockResolvedValue(bitmap);
  vi.stubGlobal('createImageBitmap', decode);
  return { bitmap, decode };
}

const gif = new File(['GIF89a'], 'cover.heic', { type: 'text/plain' });
const heic = new File(['\0\0\0\x18ftypheic'], 'phone.jpg');
const text = new File(['hello'], 'picture.png', { type: 'image/png' });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('opening pictures', () => {
  it('discards a late decode without losing edits or undo on the newer picture', async () => {
    const editor = createEditor();
    const { decode, bitmap } = decoder();
    let finish!: () => void;
    decode.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve(bitmap); }));
    const first = openFile(gif, editor);
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce(), { timeout: 10_000 });
    decoder();
    await openFile(heic, editor);
    const edit = { close: vi.fn() } as unknown as ImageBitmap;
    editor.commit('Rotate right', edit);
    finish();
    await first;
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(editor.picture()).toEqual({ name: heic.name, bitmap: edit, file: heic });
    expect(editor.undoName()).toBe('Rotate right');
  });

  it('drops the picture that is loading as soon as another file is chosen, however slow that one is', async () => {
    const editor = createEditor();
    const { decode, bitmap } = decoder();
    let finish!: () => void;
    decode.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve(bitmap); }));
    const first = openFile(gif, editor);
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce(), { timeout: 10_000 });
    const unread = new File(['GIF87a'], 'unread.gif');
    vi.spyOn(unread, 'slice').mockReturnValue({ arrayBuffer: () => new Promise(() => {}) } as unknown as Blob);
    void openFile(unread, editor);
    finish();
    await first;
    expect(editor.picture()).toBeNull();
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('opens a mislabeled GIF with the browser and keeps the name', async () => {
    const { bitmap, decode } = decoder();
    const editor = createEditor();
    await openFile(gif, editor);
    expect(decode).toHaveBeenCalledWith(gif);
    expect(editor.picture()).toEqual({ bitmap, name: gif.name, file: gif });
  });

  it('never passes unknown files to the browser, even on retry', async () => {
    const { decode } = decoder();
    for (const accepted of [{}, { tooLarge: true }]) {
      await expect(openFile(text, createEditor(), accepted)).rejects.toMatchObject({
        name: 'OpenError', code: 'unsupported', message: expect.stringContaining('Try PNG'),
      });
    }
    expect(decode).not.toHaveBeenCalled();
  });

  it("names no other phone, and no browser, in the app's own words about HEIC", async () => {
    vi.resetModules();
    vi.stubGlobal('document', { documentElement: { dataset: { phone: 'android' } } });
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error()));
    const message = await (await import('./open')).openFile(heic, createEditor()).catch((error: Error) => error.message);
    expect(message).toContain("This phone can't open HEIC pictures.");
    expect(message).not.toMatch(/browser|Safari|iPhone|Android/);
  });

  it('uses native HEIC decoding and gives the phone workaround only when it fails', async () => {
    const { bitmap, decode } = decoder();
    const editor = createEditor();
    await openFile(heic, editor);
    expect(decode).toHaveBeenCalledWith(heic);
    decode.mockRejectedValue(new Error('InvalidStateError'));
    await expect(openFile(heic, editor)).rejects.toMatchObject({
      name: 'OpenError',
      code: 'heic',
      message: "This browser can't open HEIC pictures. Open this page in Safari, or upload the picture from your iPhone, which sends a JPEG.",
    });
    expect(editor.picture()?.bitmap).toBe(bitmap);
  });

  it('turns both read and decode failures into advice without leaking the exception', async () => {
    const { decode } = decoder();
    const cause = new Error('private details');
    decode.mockRejectedValue(cause);
    const unreadable = new File([], 'inaccessible');
    vi.spyOn(unreadable, 'slice').mockImplementation(() => { throw cause; });
    for (const file of [unreadable, gif]) {
      await expect(openFile(file, createEditor())).rejects.toMatchObject({
        name: 'OpenError', code: 'broken', cause,
        message: expect.stringMatching(/damaged.*Try another copy/),
      });
    }
  });

  it('accepts exactly 50 megapixels', async () => {
    const { bitmap } = decoder(10000, 5000);
    const editor = createEditor();
    await openFile(gif, editor);
    expect(editor.picture()?.bitmap).toBe(bitmap);
  });

  it('warns before decoding a large picture and opens it after confirmation', async () => {
    const { bitmap, decode } = decoder(10000, 6000);
    const editor = createEditor();
    const file = new File(['GIF89a', new Uint8Array([0x10, 0x27, 0x70, 0x17])], 'wide.gif');
    await expect(openFile(file, editor)).rejects.toMatchObject({
      name: 'OpenError', code: 'too-large',
      message: expect.stringMatching(/10000 × 6000.*60 megapixels.*open it anyway/),
    });
    expect(decode).not.toHaveBeenCalled();
    await openFile(file, editor, { tooLarge: true });
    expect(editor.picture()?.bitmap).toBe(bitmap);
  });

  it('asks before changes that aren’t downloaded are lost, and a yes to that is none to a large picture', async () => {
    const { bitmap, decode } = decoder(10000, 6000);
    const editor = createEditor();
    const file = new File(['GIF89a', new Uint8Array([0x10, 0x27, 0x70, 0x17])], 'wide.gif');
    const opened = { close: vi.fn() } as unknown as ImageBitmap;
    const edited = { close: vi.fn() } as unknown as ImageBitmap;
    editor.open({ bitmap: opened, name: 'first.png' });
    editor.commit('Rotate right', edited);

    await expect(openFile(file, editor)).rejects.toMatchObject({
      code: 'unsaved', message: "Your changes to this picture aren't downloaded yet. Opening another one loses them.",
    });
    await expect(openFile(file, editor, { tooLarge: true })).rejects.toMatchObject({ code: 'unsaved' });
    await expect(openFile(file, editor, { losing: edited })).rejects.toMatchObject({ code: 'too-large' });
    expect(decode).not.toHaveBeenCalled();
    expect(editor.picture()?.bitmap).toBe(edited);
    await openFile(file, editor, { losing: edited, tooLarge: true });
    expect(editor.picture()?.bitmap).toBe(bitmap);
  });

  it('asks nothing once the changes are downloaded', async () => {
    const { bitmap } = decoder();
    const editor = createEditor();
    editor.open({ bitmap: { close: vi.fn() } as unknown as ImageBitmap, name: 'first.png' });
    const edited = { close: vi.fn() } as unknown as ImageBitmap;
    editor.commit('Rotate right', edited);
    editor.markSaved(edited);
    await openFile(gif, editor);
    expect(editor.picture()?.bitmap).toBe(bitmap);
  });

  it.each([
    ['nothing had changed before', false],
    ['the changes before it were given up', true],
  ])('keeps a change made while the next picture was being decoded, when %s', async (_when, changed) => {
    const { bitmap, decode } = decoder();
    const editor = createEditor();
    editor.open({ bitmap: { close: vi.fn() } as unknown as ImageBitmap, name: 'first.png' });
    if (changed) editor.commit('Rotate right', { close: vi.fn() } as unknown as ImageBitmap);
    const edited = { close: vi.fn() } as unknown as ImageBitmap;
    decode.mockImplementation(async () => {
      editor.commit('Brightness +20', edited);
      return bitmap;
    });
    await expect(openFile(gif, editor, { losing: editor.picture()?.bitmap })).rejects.toMatchObject({ code: 'unsaved' });
    expect(editor.picture()?.bitmap).toBe(edited);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('makes the change that waits in a tool before it asks, also one set while the next picture was on its way', async () => {
    const { bitmap, decode } = decoder();
    const editor = createEditor();
    editor.open({ bitmap: { close: vi.fn() } as unknown as ImageBitmap, name: 'first.png' });
    const edited = { close: vi.fn() } as unknown as ImageBitmap;
    let waits = false;
    decode.mockImplementation(async () => { waits = true; return bitmap; });
    const finish = vi.fn(() => { if (waits) editor.commit('Brightness +30', edited); });
    await expect(openFile(gif, editor, {}, finish)).rejects.toMatchObject({ code: 'unsaved' });
    expect(editor.picture()?.bitmap).toBe(edited);
    expect(bitmap.close).toHaveBeenCalledOnce();

    // One that gave way to a newer picture leaves the newer one's changes alone.
    waits = false;
    let arrive!: (file: File) => void;
    const older = openFile(new Promise<File>((done) => { arrive = done; }), editor, {}, finish);
    decode.mockResolvedValue(bitmap);
    await openFile(gif, editor, { losing: edited }, finish);
    finish.mockClear();
    arrive(gif);
    await older;
    expect(finish).not.toHaveBeenCalled();
  });

  it('asks about a change made while the file was read before it decodes the file', async () => {
    const { decode } = decoder();
    const editor = createEditor();
    editor.open({ bitmap: { close: vi.fn() } as unknown as ImageBitmap, name: 'first.png' });
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 1, 0, 1])], 'small.jpg');
    const slice = file.slice.bind(file);
    vi.spyOn(file, 'slice').mockImplementation((start, end) => {
      if (start === 2) editor.commit('Rotate right', { close: vi.fn() } as unknown as ImageBitmap);
      return slice(start, end);
    });
    await expect(openFile(file, editor)).rejects.toMatchObject({ code: 'unsaved' });
    expect(decode).not.toHaveBeenCalled();
  });

  it('checks the decoded size too and frees only the rejected bitmap', async () => {
    const editor = createEditor();
    const previous = decoder();
    await openFile(gif, editor);
    const { bitmap } = decoder(10001, 5000);
    await expect(openFile(gif, editor)).rejects.toMatchObject({ code: 'too-large' });
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(editor.picture()?.bitmap).toBe(previous.bitmap);
    expect(previous.bitmap.close).not.toHaveBeenCalled();
  });

  it('skips over 4 MiB of JPEG metadata without reading it all or decoding', async () => {
    const { decode } = decoder();
    const segment = new Blob([new Uint8Array([0xff, 0xe2, 0xff, 0xff]), new Uint8Array(65533)]);
    const file = new File([
      new Uint8Array([0xff, 0xd8]), ...Array(65).fill(segment),
      new Uint8Array([0xff, 0xc0, 0, 17, 8, 0x17, 0x70, 0x27, 0x10]),
    ], 'profile.jpg');
    const slices = vi.spyOn(file, 'slice');
    await expect(openFile(file, createEditor())).rejects.toMatchObject({ code: 'too-large' });
    expect(slices.mock.results.reduce((sum, result) => sum + result.value.size, 0)).toBeLessThan(65533);
    expect(decode).not.toHaveBeenCalled();
  });

  it('rejects a JPEG without a frame before decoding', async () => {
    const { decode } = decoder();
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'broken.jpg');
    await expect(openFile(file, createEditor())).rejects.toMatchObject({ code: 'broken' });
    expect(decode).not.toHaveBeenCalled();
  });
});

describe('drop and paste', () => {
  function listen() {
    const target = new EventTarget() as HTMLElement;
    const page = new EventTarget();
    vi.stubGlobal('document', page);
    const editor = createEditor();
    const onError = vi.fn();
    const onPicture = vi.fn();
    const stop = attachDropAndPaste(target, editor, onError, onPicture);
    const drop = (...files: File[]) =>
      target.dispatchEvent(Object.assign(new Event('drop'), { dataTransfer: { files } }));
    const paste = (...files: File[]) =>
      page.dispatchEvent(Object.assign(new Event('paste'), { clipboardData: { files } }));
    return { editor, onError, onPicture, stop, drop, paste };
  }

  it('skips non-pictures, takes the first picture and detaches both listeners', async () => {
    const { decode } = decoder();
    const { editor, onError, onPicture, stop, drop, paste } = listen();
    paste(text);
    drop(text, gif, heic);
    await vi.waitFor(() => expect(editor.picture()?.name).toBe(gif.name), { timeout: 10_000 });
    expect(onPicture).toHaveBeenCalledOnce();
    const other = new File(['GIF87a'], 'other');
    const read = vi.spyOn(other, 'slice');
    stop();
    drop(other);
    paste(other);
    expect(read).not.toHaveBeenCalled();
    expect(decode).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it('leaves the picture that is loading alone when a dropped file is no picture', async () => {
    const { decode, bitmap } = decoder();
    let finish!: () => void;
    decode.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve(bitmap); }));
    const { editor, onPicture, drop, paste } = listen();
    drop(gif);
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce(), { timeout: 10_000 });
    const read = vi.spyOn(text, 'slice');
    drop(text);
    paste(text);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(4), { timeout: 10_000 }); // its first bytes, then more
    await new Promise(resolve => setTimeout(resolve));
    finish();
    await vi.waitFor(() => expect(editor.picture()?.bitmap).toBe(bitmap), { timeout: 10_000 });
    expect(onPicture).toHaveBeenCalledOnce();
  });

  it.each([
    ['a newer drop', (listening: ReturnType<typeof listen>) => listening.drop(gif)],
    ['Open anyway', (listening: ReturnType<typeof listen>) => openFile(gif, listening.editor, { tooLarge: true })],
  ])('lets %s win over an older drop whose file is slower to read', async (_name, open) => {
    const { decode } = decoder();
    const listening = listen();
    const { editor, drop } = listening;
    const slow = new File(['GIF87a'], 'slow.gif');
    let arrive!: () => void;
    const bytes = new Promise<ArrayBuffer>(resolve => { arrive = () => resolve(new TextEncoder().encode('GIF87a').buffer); });
    vi.spyOn(slow, 'slice').mockReturnValue({ arrayBuffer: () => bytes } as unknown as Blob);
    drop(slow);
    await open(listening);
    await vi.waitFor(() => expect(editor.picture()?.name).toBe(gif.name), { timeout: 10_000 });
    arrive();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(editor.picture()?.name).toBe(gif.name);
    expect(decode).toHaveBeenCalledOnce();
  });

  it('reports the first picture’s error without opening the next one', async () => {
    const { decode } = decoder();
    decode.mockRejectedValue(new Error('decode failed'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { paste, onError } = listen();
    paste(text, heic, gif);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce(), { timeout: 10_000 });
    const [error] = onError.mock.calls[0]!;
    expect(error).toBeInstanceOf(OpenError);
    expect(error.code).toBe('heic');
    expect(log).toHaveBeenCalledWith('open.transfer_failed', error);
    expect(decode).toHaveBeenCalledTimes(1);
  });
});
