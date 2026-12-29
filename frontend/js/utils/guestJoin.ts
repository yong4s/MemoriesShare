const STORAGE_KEY = 'media_flow_guest_joins';
const MAX_ENTRIES = 20;

export interface GuestJoinRecord {
  event_uuid: string;
  user_id: number;
  display_name: string;
  joined_at: number;
}

type GuestJoinStore = Record<string, GuestJoinRecord>;

// Storage key for a link. Not the token itself: 53 bits of a high-entropy secret cannot be reversed into it.
const linkKey = (token: string): string => {
  let h1 = 0xde_ad_be_ef;
  let h2 = 0x41_c6_ce_57;
  for (let index = 0; index < token.length; index += 1) {
    const code = token.codePointAt(index) ?? 0;
    h1 = Math.imul(h1 ^ code, 2_654_435_761);
    h2 = Math.imul(h2 ^ code, 1_597_334_677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2_246_822_507) ^ Math.imul(h2 ^ (h2 >>> 13), 3_266_489_909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2_246_822_507) ^ Math.imul(h1 ^ (h1 >>> 13), 3_266_489_909);
  return (4_294_967_296 * (2_097_151 & h2) + (h1 >>> 0)).toString(36);
};

const readStore = (): GuestJoinStore => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as GuestJoinStore) : {};
  } catch {
    return {};
  }
};

/** What this browser stored when it joined through the link, if it did. */
export const getGuestJoin = (token: string): GuestJoinRecord | null => readStore()[linkKey(token)] ?? null;

export const rememberGuestJoin = (token: string, record: Omit<GuestJoinRecord, 'joined_at'>): void => {
  const store = readStore();
  store[linkKey(token)] = { ...record, joined_at: Date.now() };
  const newest = Object.entries(store)
    .sort(([, a], [, b]) => b.joined_at - a.joined_at)
    .slice(0, MAX_ENTRIES);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(newest)));
  } catch {
    // Storage full or blocked: the guest is simply asked for a name again next time.
  }
};
