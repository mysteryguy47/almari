import * as ImagePicker from 'expo-image-picker';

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
