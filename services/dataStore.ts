/**
 * Centralized Data Synchronization Store
 * - Explicit 6-state model: loading | loaded | empty | error | offline | refreshing
 * - In-flight request deduplication
 * - Role/user-scoped cache keys
 * - Stale-response protection (generation counter reset on account switch/logout)
 * - Last-updated timestamps
 * - Automatic invalidation after mutations
 */

import { db, DatabaseSchema, getAuthToken } from './persistence';

export type DataStatus = 'loading' | 'loaded' | 'empty' | 'error' | 'offline' | 'refreshing';

export interface CollectionState<T> {
  data: T;
  status: DataStatus;
  error: string | null;
  lastUpdated: string | null;
  hasLoaded: boolean;
}

const inFlight = new Map<string, Promise<any>>();
const cache = new Map<string, { data: any; timestamp: string; generation: number }>();
let storeGeneration = 0;

function getScopePrefix(): string {
  const token = getAuthToken();
  if (!token) return 'anon';
  // Use last 12 chars of token signature as non-sensitive scope bucket
  return token.slice(-12);
}

function makeKey(collection: string, subKey = ''): string {
  return `${storeGeneration}:${getScopePrefix()}:${collection}:${subKey}`;
}

/** Clear ALL cached data & invalidate any in-flight responses (call on logout / account switch). */
export function resetDataStore(): void {
  storeGeneration += 1;
  inFlight.clear();
  cache.clear();
}

/** Invalidate cached entries for one or more collections (after mutations). */
export function invalidateCollections(collections: Array<keyof DatabaseSchema | string>): void {
  const targets = new Set(collections.map(String));
  for (const key of Array.from(cache.keys())) {
    const parts = key.split(':');
    if (parts.length >= 3 && targets.has(parts[2])) {
      cache.delete(key);
    }
  }
}

export function getLastUpdated(collection: keyof DatabaseSchema): string | null {
  const entry = cache.get(makeKey(String(collection)));
  return entry?.timestamp || null;
}

/**
 * Fetch a collection with deduplication, stale-response guard, and strict error reporting.
 * Never swallows network failures into misleading empty arrays on initial load.
 */
export async function fetchCollectionStrict<K extends keyof DatabaseSchema>(
  collection: K,
  options?: { force?: boolean; subKey?: string }
): Promise<{ data: DatabaseSchema[K]; timestamp: string; fromCache: boolean }> {
  const key = makeKey(String(collection), options?.subKey || '');
  const currentGen = storeGeneration;

  if (!options?.force && cache.has(key)) {
    const hit = cache.get(key)!;
    if (hit.generation === currentGen) {
      return { data: hit.data as DatabaseSchema[K], timestamp: hit.timestamp, fromCache: true };
    }
  }

  if (inFlight.has(key)) {
    return inFlight.get(key)!;
  }

  const promise = (async () => {
    try {
      const data = await db.getAllStrict(collection);
      const timestamp = new Date().toISOString();
      if (currentGen === storeGeneration) {
        cache.set(key, { data, timestamp, generation: currentGen });
      }
      return { data, timestamp, fromCache: false };
    } finally {
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, promise);
  return promise;
}

export function getCurrentGeneration(): number {
  return storeGeneration;
}
