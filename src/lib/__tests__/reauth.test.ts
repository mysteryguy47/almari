/**
 * "Is it you?" before a secret, not asked again for two minutes. 23 Dec 2026: those two minutes went by the
 * phone's date and time, so setting the clock back made them last as long as one liked.
 */
import { useUi } from '@/store/ui-store';

import { ensureReauth } from '../reauth';

let mockSteady = 1_000_000;
jest.mock('@/lib/steady-clock', () => ({
  moment: () => ({ steady: mockSteady, wall: Date.now() }),
  msSince: (then: { steady: number }) => mockSteady - then.steady,
}));
jest.mock('@/store/app-store', () => ({ useApp: { getState: () => ({ device: { pinHash: 'set' } }) } }));

const asked = () => useUi.getState().reauth?.reason;

beforeEach(() => useUi.getState().lock());
afterEach(() => jest.restoreAllMocks());

it('does not ask again for two minutes after the PIN, then asks', async () => {
  useUi.getState().unlock();
  mockSteady += 119_000;
  expect(await ensureReauth('Show the number')).toBe(true);
  mockSteady += 2_000;
  const answer = ensureReauth('Show the number');
  expect(asked()).toBe('Show the number');
  useUi.getState().finishReauth(true);
  expect(await answer).toBe(true);
  expect(await ensureReauth('Copy it')).toBe(true);
});

it('a clock set back does not make the two minutes longer', async () => {
  useUi.getState().unlock();
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() - 3_600_000);
  mockSteady += 121_000;
  void ensureReauth('Show the number');
  expect(asked()).toBe('Show the number');
});

it('asks even just after unlocking for what cannot be undone', () => {
  useUi.getState().unlock();
  void ensureReauth('Delete the family', { fresh: true });
  expect(asked()).toBe('Delete the family');
});

it('locking answers an open question with no', async () => {
  useUi.getState().unlock();
  const answer = ensureReauth('Delete the family', { fresh: true });
  useUi.getState().lock();
  expect(await answer).toBe(false);
  expect(asked()).toBeUndefined();
  useUi.getState().unlock();
  expect(asked()).toBeUndefined();
});

it('locking takes a message away that is still up', () => {
  useUi.getState().unlock();
  useUi.getState().showToast('PAN card deleted', { action: { label: 'Undo', onPress: () => undefined } });
  useUi.getState().lock();
  expect(useUi.getState().toast).toBeUndefined();
});
