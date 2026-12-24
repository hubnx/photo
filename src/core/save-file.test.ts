import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const asked = vi.hoisted(() => ({ save: vi.fn(), share: vi.fn() }));
vi.mock('@hubnx/phone', () => asked);

/** The module as it loads in the phone's app. */
async function inApp(phone: 'ios' | 'android') {
  vi.resetModules();
  vi.stubGlobal('document', { documentElement: { dataset: { phone } } });
  return import('./save-file');
}
const pictures = ['a.png', 'b.png', 'c.png'].map((name) => new File([name], name, { type: 'image/png' }));
/** What stayed in the list, and what was asked of the phone meanwhile. */
const names = (files: File[]) => files.map(({ name }) => name);
const saved = () => names(asked.save.mock.calls.map(([file]) => file as File));

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.unstubAllGlobals(); });

it.each(['ios', 'android'] as const)('hands one picture to the phone by its name and kind, and passes its answer on (%s)', async (phone) => {
  const { saveFile } = await inApp(phone);
  asked.save.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  const png = new Blob(['png'], { type: 'image/png' });
  expect(await saveFile(png, 'cat.png')).toBe(true);
  expect(asked.save.mock.calls[0]![0]).toMatchObject({ name: 'cat.png', type: 'image/png', size: 3 });
  expect(await saveFile(png, 'cat.png')).toBe(false);
  expect(asked.share).not.toHaveBeenCalled();
});

it('opens one sheet for several on an iPhone, which never says what became of them', async () => {
  const { savePictures, SAVED_WHERE } = await inApp('ios');
  asked.share.mockResolvedValue(true);
  const list = [...pictures];
  expect(await savePictures(list)).toBe(false);
  expect(asked.share).toHaveBeenCalledExactlyOnceWith({ files: pictures });
  expect(asked.save).not.toHaveBeenCalled();
  expect(list).toEqual(pictures);
  expect(SAVED_WHERE).toBe('');
});

it('saves several one after another on Android, and says where they went', async () => {
  const { savePictures, SAVED_WHERE } = await inApp('android');
  asked.save.mockResolvedValue(true);
  const list = [...pictures];
  expect(await savePictures(list)).toBe(true);
  expect(saved()).toEqual(names(pictures));
  expect(list).toEqual([]);
  expect(asked.share).not.toHaveBeenCalled();
  expect(SAVED_WHERE).toBe(' to Downloads');
});

it('saves none twice when the phone had no room for them all', async () => {
  const { savePictures } = await inApp('android');
  asked.save.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('no room')).mockResolvedValue(true);
  const list = [...pictures];
  await expect(savePictures(list)).rejects.toThrow('no room');
  expect(names(list)).toEqual(['b.png', 'c.png']);
  expect(await savePictures(list)).toBe(true);
  expect(saved()).toEqual(['a.png', 'b.png', 'b.png', 'c.png']);
});

it('saves no more once the job is cancelled', async () => {
  const { savePictures } = await inApp('android');
  const job = new AbortController();
  asked.save.mockImplementationOnce(async () => { job.abort(); return true; });
  const list = [...pictures];
  expect(await savePictures(list, job.signal)).toBe(false);
  expect(names(list)).toEqual(['b.png', 'c.png']);
  expect(saved()).toEqual(['a.png']);
  expect(asked.share).not.toHaveBeenCalled();
});

it('opens a sheet with them all where an old Android has one for each file', async () => {
  const { savePictures } = await inApp('android');
  asked.save.mockResolvedValue(false);
  const list = [...pictures];
  expect(await savePictures(list)).toBe(false);
  expect(saved()).toEqual(['a.png']);
  expect(asked.share).toHaveBeenCalledExactlyOnceWith({ files: pictures });
  expect(list).toEqual(pictures);
});
