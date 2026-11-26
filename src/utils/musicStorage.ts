import { RepeatMode, StoredTrackRecord } from '../types/music';

const DB_NAME = 'SongNhacDB';
const DB_VERSION = 1;
const STORE_NAME = 'tracks';
const PREFS_KEY = 'songnhac_player_prefs_v1';

export interface PlayerPreferences {
  repeatMode: RepeatMode;
  isShuffle: boolean;
  volume: number;
  isMuted: boolean;
  playbackRate: number;
  eqPresetId: string;
  eqGains: [number, number, number, number, number];
  lastTrackId: string | null;
}

export const DEFAULT_PREFS: PlayerPreferences = {
  repeatMode: 'all',
  isShuffle: false,
  volume: 0.85,
  isMuted: false,
  playbackRate: 1,
  eqPresetId: 'flat',
  eqGains: [0, 0, 0, 0, 0],
  lastTrackId: null,
};

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB không khả dụng trên trình duyệt này.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('order', 'order', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Không thể mở bộ nhớ cục bộ.'));
  });
}

export async function loadStoredTracks(): Promise<StoredTrackRecord[]> {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const request = store.getAll();

      request.onsuccess = () => {
        const records = (request.result as StoredTrackRecord[]) || [];
        records.sort((a, b) => a.order - b.order || a.addedAt - b.addedAt);
        resolve(records);
      };
      request.onerror = () => reject(request.error);
    });
  } catch {
    return [];
  }
}

export async function saveTrackRecords(records: StoredTrackRecord[]): Promise<void> {
  if (records.length === 0) return;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const record of records) {
        store.put(record);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful fallback if IndexedDB quota is exceeded
  }
}

export async function updateTrackOrders(
  updates: Array<{ id: string; order: number }>
): Promise<void> {
  if (updates.length === 0) return;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      for (const item of updates) {
        const getReq = store.get(item.id);
        getReq.onsuccess = () => {
          const existing = getReq.result as StoredTrackRecord | undefined;
          if (existing) {
            existing.order = item.order;
            store.put(existing);
          }
        };
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage update errors
  }
}

export async function deleteStoredTrack(id: string): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage delete errors
  }
}

export async function clearAllStoredTracks(): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore clear errors
  }
}

export function loadPreferences(): PlayerPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<PlayerPreferences>;
    return {
      ...DEFAULT_PREFS,
      ...parsed,
      eqGains:
        Array.isArray(parsed.eqGains) && parsed.eqGains.length === 5
          ? (parsed.eqGains as [number, number, number, number, number])
          : DEFAULT_PREFS.eqGains,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePreferences(prefs: PlayerPreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota errors
  }
}
