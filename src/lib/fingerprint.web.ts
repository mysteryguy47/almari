/** No fingerprint unlock on the web. */
export type FingerprintResult = 'ok' | 'cancelled' | 'changed';

export async function fingerprintAvailable(): Promise<boolean> {
  return false;
}

export async function enrolFingerprint(_prompt: string): Promise<string | null> {
  return null;
}

export async function checkFingerprint(_prompt: string, _expected: string | undefined): Promise<FingerprintResult> {
  return 'cancelled';
}

export async function forgetFingerprint(): Promise<void> {}
