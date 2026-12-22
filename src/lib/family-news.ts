/** The news from every family on this device (domain/family-news.ts), for the cards on Home. */
import { removalsToApprove, sharingNews, type RemovalNews, type SharingNews } from '@/domain/family-news';
import type { ID } from '@/domain/types';
import { viewerIdIn, type PersistedState } from '@/store/app-store';
import { FAMILY_RECORD_ID } from '@/sync/model';

interface InFamily {
  familyId: ID;
  familyName: string;
}

export interface FamilyNews {
  /** Families whose setting for personal papers this device should note without a word. */
  learn: ID[];
  sharing: (SharingNews & InFamily)[];
  removals: (RemovalNews & InFamily)[];
}

export function familyNews(state: PersistedState, now: number = Date.now()): FamilyNews {
  const news: FamilyNews = { learn: [], sharing: [], removals: [] };
  for (const family of Object.values(state.families)) {
    if (family.isSample || family.storage === 'local') continue; // nobody else opens these
    const viewerId = viewerIdIn(state, family);
    // While a family is still arriving it holds the ordinary setting, until its own record comes:
    // that is nobody's change.
    if (!viewerId || !state.cloud?.sync[family.id]?.base[FAMILY_RECORD_ID]) continue;
    const place = { familyId: family.id, familyName: family.name };
    const sharing = sharingNews(family, viewerId, state.device.sharingKnown?.[family.id], now);
    if (sharing === 'learn') news.learn.push(family.id);
    else if (sharing) news.sharing.push({ ...sharing, ...place });
    for (const removal of removalsToApprove(family, viewerId)) news.removals.push({ ...removal, ...place });
  }
  return news;
}
