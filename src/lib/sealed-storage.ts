/**
 * On Android nothing needs to outlive a page reload: the app's own state is saved in the vault,
 * so these keep nothing (see sealed-storage.web.ts for the browser).
 */
export type SealedArea = 'session' | 'local';

export async function saveSealed(_which: SealedArea, _name: string, _text: string | undefined): Promise<void> {
  return undefined;
}

export async function loadSealed(_which: SealedArea, _name: string): Promise<string | undefined> {
  return undefined;
}
