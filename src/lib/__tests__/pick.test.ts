import * as ImagePicker from 'expo-image-picker';
import { AppState, Platform } from 'react-native';

import type { PickedFile } from '@/store/files';

import { pickFromCamera, pickFromPhotos } from '../pick';

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
}));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));

const library = ImagePicker.launchImageLibraryAsync as jest.Mock;
const camera = ImagePicker.launchCameraAsync as jest.Mock;
const files = (result: unknown) => (result as { files: PickedFile[] }).files;

describe('picked photos are named for what they are', () => {
  it('a PNG from the photo picker (named by a media number) gets .png, not .jpg', async () => {
    library.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///cache/ImagePicker/a.png', fileName: '1000000033.png', fileSize: 4154541, mimeType: 'image/png', width: 1200, height: 1500 }],
    });
    const [file] = files(await pickFromPhotos());
    expect(file.name).toMatch(/^photo-\d{8}-\d{6}-1\.png$/);
    expect(file.mime).toBe('image/png');
  });

  it('a JPEG with a made-up name still gets .jpg, and a real name is kept', async () => {
    library.mockResolvedValueOnce({
      canceled: false,
      assets: [
        { uri: 'file:///cache/ImagePicker/b.jpg', fileName: '28.jpg', mimeType: 'image/jpeg', width: 10, height: 10 },
        { uri: 'file:///cache/ImagePicker/c.jpg', fileName: 'Rent agreement.jpg', mimeType: 'image/jpeg', width: 10, height: 10 },
      ],
    });
    const [made, real] = files(await pickFromPhotos(2));
    expect(made.name).toMatch(/^photo-\d{8}-\d{6}-1\.jpg$/);
    expect(real.name).toBe('Rent agreement.jpg');
  });

  it('a camera photo is named by when it was taken, as a .jpg', async () => {
    camera.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///cache/Camera/d.jpg', fileName: 'e3b0c442-98fc-1c14-9afb-f4c8996fb924.jpg', mimeType: 'image/jpeg', width: 10, height: 10 }],
    });
    const [file] = files(await pickFromCamera());
    expect(file.name).toMatch(/^photo-\d{8}-\d{6}\.jpg$/);
  });
});

describe('back in Almari, with the photo still being made smaller (23 Dec 2026)', () => {
  const os = Platform.OS;
  const photo = { canceled: false, assets: [{ uri: 'file:///cache/ImagePicker/e.jpg', fileName: '31.jpg', mimeType: 'image/jpeg', width: 10, height: 10 }] };
  let tell: (state: string) => void = () => undefined;
  const remove = jest.fn();
  beforeEach(() => {
    remove.mockClear();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
      tell = listener as (state: string) => void;
      return { remove } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    Platform.OS = os;
  });

  it('Android: says so as soon as the picker has closed, before the answer is there', async () => {
    Platform.OS = 'android';
    let answer: (v: unknown) => void = () => undefined;
    library.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const back = jest.fn();
    const picked = pickFromPhotos(10, back);
    tell('background');
    expect(back).not.toHaveBeenCalled();
    tell('active');
    expect(back).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
    answer(photo);
    expect(files(await picked)).toHaveLength(1);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('a browser: coming back to the window is no sign that something was chosen', async () => {
    Platform.OS = 'web';
    library.mockResolvedValueOnce({ canceled: true, assets: null });
    const back = jest.fn();
    const picked = pickFromPhotos(10, back);
    tell('active');
    expect(await picked).toBeNull();
    expect(back).not.toHaveBeenCalled();
  });

  it('stops listening when the picker cannot open at all', async () => {
    library.mockRejectedValueOnce(new Error('no app for photos'));
    await expect(pickFromPhotos(10)).rejects.toThrow('no app for photos');
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
