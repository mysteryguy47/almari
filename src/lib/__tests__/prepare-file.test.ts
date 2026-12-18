import { prepareFile } from '../prepare-file';

// The picker's copy of the photo: smaller than the original in the gallery.
jest.mock('expo-file-system', () => {
  const head = new Uint8Array(64);
  head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  class File {
    get exists() {
      return true;
    }
    get size() {
      return 2_325_792;
    }
    open() {
      return { readBytes: async () => head, close: () => undefined };
    }
  }
  return { File, FileMode: { ReadOnly: 'r' } };
});
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: { manipulate: jest.fn() }, SaveFormat: { JPEG: 'jpeg' } }));

describe('a picked photo is kept with the size of the file itself', () => {
  it('uses the size of the copy the picker made, not the gallery original it reports', async () => {
    const prepared = await prepareFile({ uri: 'file:///cache/ImagePicker/a.png', name: 'photo-20261218-013524-1.png', mime: 'image/png', size: 4_154_541 });
    expect('file' in prepared && prepared.file.size).toBe(2_325_792);
  });
});
