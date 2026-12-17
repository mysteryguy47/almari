import { askBeforeLeaving, setLeaveAsker } from '../leave-ask';

describe('asking before the back arrow leaves a form (re-test N27)', () => {
  it('goes ahead when no form has unsaved changes', () => {
    expect(askBeforeLeaving(() => undefined)).toBe(false);
  });

  it('asks the newest form, and the one below once the newest is gone', () => {
    const asked: string[] = [];
    const offA = setLeaveAsker(() => asked.push('A'));
    const offB = setLeaveAsker(() => asked.push('B'));
    expect(askBeforeLeaving(() => undefined)).toBe(true);
    offB();
    expect(askBeforeLeaving(() => undefined)).toBe(true);
    offA();
    expect(askBeforeLeaving(() => undefined)).toBe(false);
    expect(asked).toEqual(['B', 'A']);
  });

  it('hands the way out to the form, which leaves only if told to', () => {
    let pending: (() => void) | undefined;
    const off = setLeaveAsker((go) => {
      pending = go;
    });
    let left = false;
    askBeforeLeaving(() => {
      left = true;
    });
    expect(left).toBe(false);
    pending?.();
    expect(left).toBe(true);
    off();
  });

  it('taking a form away twice leaves the others alone', () => {
    const offA = setLeaveAsker(() => undefined);
    const offB = setLeaveAsker(() => undefined);
    offB();
    offB();
    expect(askBeforeLeaving(() => undefined)).toBe(true);
    offA();
    expect(askBeforeLeaving(() => undefined)).toBe(false);
  });
});
