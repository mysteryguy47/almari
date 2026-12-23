import { render, screen } from '@testing-library/react-native';

import { doc, family, member } from '@/domain/__tests__/factory';

import { HandOverNote, leaveHandedOver, restoredBy } from '../ItemBits';

const mockRouter = { dismiss: jest.fn() };
const mockGoBack = jest.fn();
const mockGoHome = jest.fn();
const mockToast = jest.fn();
jest.mock('expo-router', () => ({ get router() { return mockRouter; } }));
jest.mock('../Button', () => ({ Button: () => null }));
jest.mock('../Fields', () => ({ ToggleRow: () => null }));
jest.mock('../Icon', () => ({ Icon: () => null }));
jest.mock('../Layout', () => ({ Card: ({ children }: { children: unknown }) => children, Section: () => null, goBack: () => mockGoBack(), goHome: () => mockGoHome() }));
jest.mock('../MemberPicker', () => ({ FAMILY: '__family__', MemberPicker: () => null }));
jest.mock('../Sheet', () => ({ Sheet: () => null }));
jest.mock('../SlideToConfirm', () => ({ SlideToConfirm: () => null }));
jest.mock('@/store/app-store', () => ({ useApp: () => undefined }));
jest.mock('@/store/hooks', () => ({ useCtx: () => undefined }));
jest.mock('@/store/ui-store', () => ({ toast: (...a: unknown[]) => mockToast(...a) }));
jest.mock('@/theme/ThemeProvider', () => {
  const { light } = jest.requireActual<typeof import('@/theme/tokens')>('@/theme/tokens');
  return { useTheme: () => ({ palette: light, dark: false, textScale: 1 }), useLargeTap: () => null, useRoomyText: () => false };
});

const shut = family({ personalSharing: 'private', members: [member('papa', { relation: 'Papa' }), member('mummy', { relation: 'Mummy' }), member('nani', { relation: 'Nani', status: 'invited' }), member('kabir', { kind: 'profile' })] });
const note = () => screen.queryByTestId('hand-over')?.props.children as unknown;
const said = () => [note()].flat(3).join('');

beforeEach(() => jest.clearAllMocks());

describe('saving for another adult, where personal papers are private (23 Dec 2026)', () => {
  it('says before saving that only they can open it', async () => {
    await render(<HandOverNote family={shut} viewerId="papa" ownerId="mummy" />);
    expect(said()).toBe('This family keeps personal papers private. Once you save this, only Mummy can open it.');
  });

  it('and for someone invited, from when they join', async () => {
    await render(<HandOverNote family={shut} viewerId="papa" ownerId="nani" />);
    expect(said()).toBe('This family keeps personal papers private. Once Nani joins, only Nani can open this.');
  });

  it('says nothing for yourself, a child, the family, or where everyone sees everything', async () => {
    for (const ownerId of ['papa', 'kabir', undefined]) {
      await render(<HandOverNote family={shut} viewerId="papa" ownerId={ownerId} />);
      expect(note()).toBeUndefined();
    }
    await render(<HandOverNote family={family()} viewerId="papa" ownerId="mummy" />);
    expect(note()).toBeUndefined();
  });

  it('ends where the form was opened, not on a page that says "Not available"', () => {
    leaveHandedOver(shut.members[1]);
    expect(mockToast).toHaveBeenCalledWith('Saved. Now only Mummy can open it.', { tone: 'success' });
    expect(mockGoBack).toHaveBeenCalledTimes(1);
    expect(mockRouter.dismiss).not.toHaveBeenCalled();
  });

  it('for a paper saved before, leaves its own page too', () => {
    const search = { name: 'search' }, paper = { name: 'doc/[id]', params: { id: 'pan' } }, form = { name: 'doc/new', params: { id: 'pan' } };
    leaveHandedOver(shut.members[1], { index: 2, routes: [search, paper, form] }, 'pan');
    expect(mockRouter.dismiss).toHaveBeenCalledWith(2);
    expect(mockGoBack).not.toHaveBeenCalled();
    // Opened by its address: the paper's page is the first one. It stayed, and said "Not available".
    leaveHandedOver(shut.members[1], { index: 1, routes: [paper, form] }, 'pan');
    expect(mockGoHome).toHaveBeenCalledTimes(1);
    // Renewed from the To-do: only the form is left.
    leaveHandedOver(shut.members[1], { index: 1, routes: [{ name: '(tabs)' }, form] }, 'pan');
    expect(mockGoBack).toHaveBeenCalledTimes(1);
    expect(mockRouter.dismiss).toHaveBeenCalledTimes(1);
  });
});

describe('the question before deleting (23 Dec 2026)', () => {
  it('does not say that anyone can restore what only you see', () => {
    expect(restoredBy(family(), doc('d', { ownerId: 'papa', createdBy: 'papa', onlyMe: true }))).toBe('Only you can restore it.');
    expect(restoredBy(shut, doc('d', { ownerId: 'papa', createdBy: 'papa' }))).toBe('Only you can restore it.');
  });

  it('says anyone can for what the family sees', () => {
    for (const d of [doc('d', { scope: 'common' }), doc('d', { ownerId: 'kabir' }), doc('d', { ownerId: 'nani' })]) expect(restoredBy(shut, d)).toBe('Anyone in the family can restore it.');
    expect(restoredBy(family(), doc('d', { ownerId: 'mummy' }))).toBe('Anyone in the family can restore it.');
    expect(restoredBy(undefined, undefined)).toBe('Anyone in the family can restore it.');
  });
});
