/**
 * The vault lock is the web's (vault.web.ts, report H1). On Android the saved data is
 * encrypted with a key in Android Keystore and kept in the app's private storage, where no
 * other app or copied file can reach it; the PIN stays a check in the app (app-store.ts).
 * These stand-ins let shared code call the same functions on both.
 */
import type { PinWait } from '@/domain/family-rules';
import type { ClockReading } from '@/lib/steady-clock';

export const VAULT_LOCK = false;

type ThemePref = 'system' | 'light' | 'dark';
type TextSizePref = 'normal' | 'large';
export type PinResult = { status: 'ok' } | { status: 'wrong'; attemptsLeft: number } | { status: 'wait'; left: number };
export interface VaultInfo {
  locked: boolean;
  account?: { email: string };
  hasWords: boolean;
  failures: number;
  wait?: PinWait;
  theme?: ThemePref;
  textSize?: TextSizePref;
}
export interface AccountUnlock {
  userId: string;
  email: string;
  deviceId: string;
  box: string;
}

const NONE: VaultInfo = { locked: false, hasWords: false, failures: 0 };

export const startVault = async (): Promise<VaultInfo> => NONE;
export const info = (): VaultInfo => NONE;
export const isOpen = (): boolean => true;
export const hasPin = (): boolean => false;
export const hasWordsKey = (): boolean => false;
// Never reached on a phone (its PIN is checked in app-store.ts). If it ever were, it says no
// rather than letting any PIN through (re-test N32).
export const checkPin = async (_pin: string, _reading?: ClockReading): Promise<PinResult> => ({ status: 'wrong', attemptsLeft: 0 });
export const unlockWithPin = checkPin;
export const keepWait = async (_reading?: ClockReading): Promise<void> => undefined;
export const recoverWithWords = async (_words: string[]): Promise<boolean> => false;
export const recoverWithAccount = async (_secret: string): Promise<boolean> => false;
export const accountUnlock = (): AccountUnlock | undefined => undefined;
export const recoveredPeople = async (_stateKey: string): Promise<{ dob?: string; phone?: string }[]> => [];
export const finishRecovery = async (_pin: string): Promise<void> => undefined;
export const setPin = async (_pin: string): Promise<void> => undefined;
export const removePin = async (): Promise<void> => undefined;
export const setWordsKey = async (_key: Uint8Array | null): Promise<void> => undefined;
export const setAccountKey = async (
  _account: { userId: string; email: string; deviceId: string } | null,
  _save?: (secret: string) => Promise<void>,
): Promise<void> => undefined;
export const accountKeyFor = (_userId: string, _deviceId: string, _email: string): boolean => true;
export const noteLook = async (_look: { theme: ThemePref; textSize?: TextSizePref }): Promise<void> => undefined;
export const lockNow = async (_flush: () => Promise<void>): Promise<void> => undefined;
export const eraseThisBrowser = async (): Promise<void> => undefined;
