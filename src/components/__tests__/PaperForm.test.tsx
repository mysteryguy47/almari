/**
 * 23 Dec 2026: on a phone short of memory Android closes Almari behind its camera. Almari opened on Home
 * again; the form, its pages and the photo just taken were gone. The form is written down while a picker is
 * in front, and opens again with everything it held.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import AddDocument from '@/app/doc/new';
import type { PaperDraft } from '@/lib/paper-draft';

const mockWritten = jest.fn();
const mockDrop = jest.fn();
const mockToast = jest.fn();
const mockHeld = jest.fn();
const mockPicked = jest.fn();
let mockParams: Record<string, string>;
let mockDraft: PaperDraft | undefined;
let mockPhoto: object | undefined;
const mockGone = new Set<string>();
let mockClaimed = false;
let mockLate: ((files: object[]) => void) | undefined;
let mockLocked = false;
jest.mock('@/lib/paper-draft', () => ({
  draftFor: (at?: string) => (at ? mockDraft : undefined),
  claimDraft: () => !mockClaimed && (mockClaimed = true),
  photoTaken: async () => mockPhoto,
  takeLate: (_: object, take: (files: object[]) => void) => {
    mockLate = take;
    return () => undefined;
  },
  dropDraft: async () => mockDrop(),
  stillThere: (uri: string) => !mockGone.has(uri),
  withDraft: (draft: object, _here: () => boolean, pick: (onBack: () => void) => Promise<unknown>) => {
    mockWritten(JSON.parse(JSON.stringify(draft)));
    return pick(() => undefined);
  },
}));
jest.mock('../Security', () => ({ useLockInFront: () => mockLocked }));
jest.mock('@/lib/pick', () => ({ pickFromCamera: async () => null, pickFromPhotos: async () => null, pickFromFiles: async () => mockPicked() ?? null }));
jest.mock('@/lib/prepare-file', () => ({ prepareFile: async (file: object) => ({ file }) }));
jest.mock('@/lib/ocr', () => ({ OCR_AVAILABLE: false, OCR_UNAVAILABLE_REASON: '', recognize: jest.fn() }));
jest.mock('@/lib/notify', () => ({ askOnceForReminders: jest.fn() }));
jest.mock('@/lib/paper-cache', () => ({ forgetCopies: jest.fn(), PAPER_IMAGE_CACHE: 'memory' }));
jest.mock('@/lib/device', () => ({ haptic: { tap: jest.fn(), success: jest.fn() } }));
jest.mock('@/lib/motion', () => ({ useFades: () => false, useMotion: () => false }));
jest.mock('@/lib/crypto', () => ({ initCrypto: jest.fn(), randomKey: jest.fn(), toB64: jest.fn() }));
let mockId = 0;
jest.mock('@/store/secrets', () => ({ newId: () => `id${++mockId}` }));
jest.mock('@/store/files', () => ({ saveFile: jest.fn(), fileUrl: jest.fn() }));
jest.mock('@/store/ui-store', () => ({ toast: (...args: unknown[]) => mockToast(...args) }));
jest.mock('@/store/app-store', () => ({ useApp: (pick: (s: object) => unknown) => pick({ saveDocument: jest.fn(), addDocVersion: jest.fn() }) }));
jest.mock('@/store/hooks', () => {
  const member = (id: string, fullName: string) => ({ id, fullName, kind: 'person', status: 'joined', relation: 'other', ids: {} });
  const family = {
    id: 'f1', name: 'Raos', storage: 'cloud', members: [member('me', 'Asha Rao'), member('ravi', 'Ravi Rao')], bankAccounts: [], vehicles: [],
    documents: [{ id: 'd1', templateId: 'pan', title: 'My PAN', number: 'ABCDE1234F', ownerId: 'me', files: [{ id: 'p1', name: 'pan.jpg', mime: 'image/jpeg', size: 9, kind: 'image' }], createdBy: 'me' }],
    tasks: [], notes: [], logins: [], cards: [], contacts: [], settings: {},
  };
  return { useCtx: () => ({ family, viewerId: 'me', viewer: family.members[0] }) };
});
jest.mock('expo-router', () => ({
  Redirect: () => null,
  router: { push: jest.fn(), replace: jest.fn() },
  useNavigation: () => ({ getState: () => undefined }),
  useLocalSearchParams: () => mockParams,
  usePreventRemove: (held: boolean) => {
    mockHeld(held);
    return () => undefined;
  },
}));
jest.mock('@/theme/ThemeProvider', () => {
  const { light } = jest.requireActual<typeof import('@/theme/tokens')>('@/theme/tokens');
  return { useTheme: () => ({ palette: light, textScale: 1 }), useLargeTap: () => null, useRoomyText: () => false };
});
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true, default: { View }, FadeIn: {}, FadeOut: {}, LinearTransition: {},
    useAnimatedStyle: () => ({}), useSharedValue: () => ({ get: () => 0, set: () => undefined }), withSpring: () => 0, withTiming: () => 0,
  };
});
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('../DocThumb', () => ({ DocThumb: () => null, useFileUrl: () => undefined }));
jest.mock('../Marks', () => ({ BankMark: () => null, DocMark: () => null, NumberPlate: () => null }));
jest.mock('../Icon', () => ({ Icon: () => null }));
jest.mock('../MemberPicker', () => ({ FAMILY: 'family', MemberPicker: () => null }));
jest.mock('../TemplatePicker', () => ({ TemplatePicker: () => null }));
jest.mock('../VehicleSheet', () => ({ VehicleSheet: () => null }));
jest.mock('../ItemBits', () => ({ HandOverNote: () => null, leaveHandedOver: jest.fn() }));
jest.mock('../SaveAnyway', () => ({ useSaveAnyway: () => ({ confirm: jest.fn(), sheet: null }) }));
jest.mock('../Sheet', () => ({ Sheet: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => (visible ? children : null) }));
jest.mock('../Cropper', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { Cropper: ({ visible, uri }: { visible: boolean; uri?: string }) => (visible ? <Text testID="cropping">{uri}</Text> : null) };
});
jest.mock('../Layout', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { Screen: View, Card: View, Section: View, useLift: () => undefined };
});
jest.mock('../Button', () => {
  const { Pressable, View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { ButtonRow: View, Button: ({ onPress, testID }: { onPress: () => void; testID: string }) => <Pressable testID={testID} onPress={onPress} /> };
});

const press = (id: string) => act(async () => void fireEvent.press(screen.getByTestId(id)));
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
const pages = () => screen.queryAllByTestId(/^file-\d+$/).length;
const page = { kind: 'new', id: 'a', picked: { uri: 'file:///cache/ImagePicker/a.jpg', name: 'photo-1.jpg', mime: 'image/jpeg', size: 9 } };
/** Every field away from what an untouched form has, so that one forgotten would show. */
const everything = {
  template: 'passport', ownerId: 'ravi', slots: [page], vehicleId: 'v1', accountId: 'a1', title: 'Old passport', titleEdited: true, number: 'A1234567',
  issueDate: '2020-01-02', expiryDate: '2030-01-01', halfDates: { issue: { why: 'Which month?', typed: ['1', '', '2020'] } }, original: 'Bank locker',
  nominee: 'Mummy', description: 'Blue one', onlyMe: true, versionLabel: 'Masked', moreOpen: true,
};
const draftOf = (form: object, more = {}): PaperDraft => ({ at: 7, camera: true, before: [], familyId: 'f1', viewerId: 'me', params: { template: 'passport' }, form, ...more });

beforeEach(() => {
  jest.clearAllMocks();
  mockGone.clear();
  mockPhoto = undefined;
  mockDraft = undefined;
  mockClaimed = false;
  mockLate = undefined;
  mockLocked = false;
  mockParams = { template: 'passport' };
});

it('what the form holds is written down before a picker opens, with how it was opened', async () => {
  await render(<AddDocument />);
  await press('pick-camera');
  expect(mockWritten).toHaveBeenLastCalledWith({
    camera: true, familyId: 'f1', viewerId: 'me', params: { template: 'passport' },
    form: expect.objectContaining({ template: 'passport', ownerId: 'me', slots: [], title: '', titleEdited: false, number: '', onlyMe: false }),
  });
  await press('pick-files');
  expect(mockWritten.mock.lastCall?.[0].camera).toBe(false);
});

it('comes back with every single thing it held', async () => {
  // Opened from "Add a paper": the kind was chosen on the page.
  mockParams = { category: 'identity', draft: '7' };
  mockDraft = draftOf(everything, { params: { category: 'identity' } });
  await render(<AddDocument />);
  await settle();
  expect(pages()).toBe(1);
  await press('pick-files');
  const written = mockWritten.mock.lastCall?.[0];
  expect(written.form).toEqual(everything);
  // Closed a second time, it is opened as the first time.
  expect(written.params).toEqual({ category: 'identity' });
});

it('with the photo taken meanwhile, open for cropping, and says what happened', async () => {
  mockParams = { template: 'passport', draft: '7' };
  mockDraft = draftOf(everything);
  mockPhoto = { uri: 'file:///cache/ImageManipulator/new.jpg', name: 'photo-2.jpg', mime: 'image/jpeg', size: 9 };
  await render(<AddDocument />);
  await settle();
  expect(pages()).toBe(2);
  expect(screen.getByTestId('cropping')).toHaveTextContent('file:///cache/ImageManipulator/new.jpg');
  expect(mockToast.mock.calls).toEqual([['Android had closed Almari. Your form and the photo are back.', { tone: 'info' }]]);
});

it('without a photo it says so once, and forgets what was written down', async () => {
  mockParams = { template: 'passport', draft: '7' };
  mockDraft = draftOf(everything);
  await render(<AddDocument />);
  await settle();
  expect(mockToast.mock.calls).toEqual([['Android had closed Almari. Your form is back; add the page again if it is missing.', { tone: 'info' }]]);
  expect(mockDrop).toHaveBeenCalledTimes(1);
});

it('nothing is brought in or said before the PIN: until then what was written down stays', async () => {
  mockParams = { template: 'passport', draft: '7' };
  mockDraft = draftOf(everything);
  mockPhoto = { uri: 'file:///cache/ImageManipulator/new.jpg', name: 'photo-2.jpg', mime: 'image/jpeg', size: 9 };
  mockLocked = true;
  const page1 = await render(<AddDocument />);
  await settle();
  expect(mockToast).not.toHaveBeenCalled();
  expect(mockDrop).not.toHaveBeenCalled();
  expect(pages()).toBe(1);
  mockLocked = false;
  await page1.rerender(<AddDocument />);
  await settle();
  expect(pages()).toBe(2);
  expect(mockToast).toHaveBeenCalledTimes(1);
  expect(mockDrop).toHaveBeenCalledTimes(1);
});

it('files that come only now go in too', async () => {
  mockParams = { template: 'passport', draft: '7' };
  mockDraft = draftOf(everything, { camera: false });
  await render(<AddDocument />);
  await settle();
  await act(async () => mockLate?.([{ uri: 'file:///cache/DocumentPicker/b.pdf', name: 'b.pdf', mime: 'application/pdf', size: 9 }]));
  await settle();
  expect(pages()).toBe(2);
});

it('leaving it asks first: nothing in it is saved yet', async () => {
  await render(<AddDocument />);
  expect(mockHeld.mock.lastCall?.[0]).toBe(false);
  mockParams = { template: 'passport', draft: '7' };
  mockDraft = draftOf(everything);
  await render(<AddDocument />);
  await settle();
  expect(mockHeld.mock.lastCall?.[0]).toBe(true);
});

it('a page Android has cleared away meanwhile is left out', async () => {
  mockParams = { template: 'passport', draft: '7' };
  mockDraft = draftOf(everything);
  mockGone.add(page.picked.uri);
  await render(<AddDocument />);
  await settle();
  expect(pages()).toBe(0);
});

it('an edited paper keeps its saved pages', async () => {
  mockParams = { id: 'd1', draft: '7' };
  const saved = { kind: 'saved', ref: { id: 'p1', name: 'pan.jpg', mime: 'image/jpeg', size: 9, kind: 'image' } };
  mockDraft = draftOf({ ...everything, template: 'pan', ownerId: 'me', slots: [saved, page], number: 'ABCDE1234F' }, { params: { id: 'd1' } });
  await render(<AddDocument />);
  await settle();
  expect(pages()).toBe(2);
});
