/**
 * The bank and the branch an IFSC names, filled into the account form as it is typed. They follow
 * the IFSC: corrected by one digit, the branch of the mistyped one goes (before 23 Dec 2026 it
 * stayed, saved under More where nobody looks). What was typed by hand stays, and an answer that
 * comes after the IFSC has changed again is not used.
 */
import { useRef, useState } from 'react';

import { bankFromIfsc } from '@/domain/banks';
import { refill } from '@/domain/filled-in';
import { compactUpper } from '@/domain/validation';

import { lookupIfsc } from './ifsc';

type Set = (next: (current: string) => string) => void;
type Info = { status: 'looking' | 'unknown' | 'offline' } | { status: 'found'; text: string };

export function useIfscFill({ saved, setBank, setBranch }: {
  /** The account being edited, as it was saved: its branch belongs to its IFSC. */
  saved?: { ifsc?: string; bank: string; branch?: string };
  setBank: Set;
  setBranch: Set;
}) {
  const [info, setInfo] = useState<Info>();
  /** The IFSC in the field, and what the form filled in for it. */
  const last = useRef({ code: compactUpper(saved?.ifsc ?? ''), bank: bankFromIfsc(saved?.ifsc)?.name, branch: saved?.ifsc ? saved.branch : undefined });

  const fill = (bank: string | undefined, branch: string | undefined) => {
    const before = last.current;
    // A bank is only ever replaced: half an IFSC does not say which one, and the name is in plain sight.
    if (bank) setBank((now) => refill(now, before.bank, bank));
    setBranch((now) => refill(now, before.branch, branch));
    last.current = { ...before, bank: bank ?? before.bank, branch };
  };

  const onIfsc = (value: string) => {
    const code = compactUpper(value);
    if (code === last.current.code) return; // a space, or small letters: still the same one
    last.current = { ...last.current, code };
    const known = saved?.ifsc && code === compactUpper(saved.ifsc) ? saved.branch : undefined;
    fill(bankFromIfsc(code)?.name, known);
    if (code.length !== 11) return setInfo(undefined);
    setInfo({ status: 'looking' });
    void lookupIfsc(code).then((r) => {
      if (last.current.code !== code) return; // corrected while it was being looked up
      if (r.status !== 'found') return setInfo({ status: r.status });
      setInfo({ status: 'found', text: [r.info.bank, r.info.branch, r.info.city].filter(Boolean).join(' · ') });
      fill(r.info.bank, known ?? r.info.branch);
    });
  };

  return { info, onIfsc };
}
