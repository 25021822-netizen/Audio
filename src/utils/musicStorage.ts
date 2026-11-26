import { Album, RepeatMode, StoredTrackRecord, Track, UserAccount } from '../types/music';

const DB_NAME = 'SongNhacDB';
const DB_VERSION = 2;
const STORE_TRACKS = 'tracks';
const STORE_ALBUMS = 'albums_cache';
const STORE_SESSION = 'session_cache';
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
      if (!db.objectStoreNames.contains(STORE_TRACKS)) {
        const store = db.createObjectStore(STORE_TRACKS, { keyPath: 'id' });
        store.createIndex('order', 'order', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_ALBUMS)) {
        db.createObjectStore(STORE_ALBUMS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SESSION)) {
        db.createObjectStore(STORE_SESSION, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Không thể mở bộ nhớ ngoại tuyến.'));
  });
}

function isAllowedAudioFetchUrl(rawUrl: string): boolean {
  if (rawUrl.startsWith('/api/')) {
    return true;
  }
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    if (parsed.protocol === 'https:') {
      return true;
    }
    if (parsed.protocol === 'http:' && parsed.origin === window.location.origin) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function loadStoredTracks(): Promise<StoredTrackRecord[]> {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_TRACKS, 'readonly');
      const store = tx.objectStore(STORE_TRACKS);
      const request = store.getAll();

      request.onsuccess = () => {
        const records = (request.result as StoredTrackRecord[]) || [];
        records.sort((a, b) => a.order - b.order || b.addedAt - a.addedAt);
        resolve(records);
      };
      request.onerror = () => reject(request.error);
    });
  } catch {
    return [];
  }
}

export function storedRecordToTrack(record: StoredTrackRecord): Track {
  return {
    id: record.id,
    title: record.title,
    artist: record.artist,
    album: record.album,
    duration: record.duration,
    size: record.size,
    format: record.format,
    addedAt: record.addedAt,
    order: record.order,
    coverDataUrl: record.coverDataUrl,
    uploaderName: record.uploaderName,
    isOwner: record.isOwner,
    isLocalOnly: Boolean(record.isLocalOnly),
    isCachedOffline: true,
    objectUrl: URL.createObjectURL(record.fileBlob),
  };
}

export async function loadOfflineTracksAsPlayable(): Promise<Track[]> {
  const records = await loadStoredTracks();
  return records.map(storedRecordToTrack);
}

export async function getAllOfflineTrackIds(): Promise<Set<string>> {
  const records = await loadStoredTracks();
  return new Set(records.map((r) => r.id));
}

export async function getOfflineTrackRecord(id: string): Promise<StoredTrackRecord | null> {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_TRACKS, 'readonly');
      const store = tx.objectStore(STORE_TRACKS);
      const req = store.get(id);
      req.onsuccess = () => resolve((req.result as StoredTrackRecord) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function saveTrackRecords(records: StoredTrackRecord[]): Promise<void> {
  if (records.length === 0) return;
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_TRACKS, 'readwrite');
    const store = tx.objectStore(STORE_TRACKS);
    for (const record of records) {
      store.put(record);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Không thể lưu bài hát vào bộ nhớ máy.'));
  });
}

export async function cacheSharedTrackForOffline(
  track: Track,
  authToken: string | null
): Promise<string> {
  const existing = await getOfflineTrackRecord(track.id);
  if (existing) {
    return track.objectUrl.startsWith('blob:')
      ? track.objectUrl
      : URL.createObjectURL(existing.fileBlob);
  }

  let fileBlob: Blob;

  if (track.objectUrl.startsWith('blob:')) {
    const blobRes = await fetch(track.objectUrl);
    if (!blobRes.ok) {
      throw new Error(`Không thể đọc dữ liệu âm thanh của "${track.title}".`);
    }
    fileBlob = await blobRes.blob();
  } else {
    if (!isAllowedAudioFetchUrl(track.objectUrl)) {
      throw new Error('Nguồn âm thanh không hợp lệ để lưu ngoại tuyến.');
    }

    const headers = new Headers();
    const isSameOriginApi = track.objectUrl.startsWith('/api/');
    if (isSameOriginApi && authToken) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }

    const response = await fetch(track.objectUrl, {
      headers: isSameOriginApi ? headers : undefined,
      credentials: isSameOriginApi ? 'include' : 'omit',
    });

    if (!response.ok) {
      throw new Error(`Không thể tải "${track.title}" về bộ nhớ ngoại tuyến.`);
    }

    fileBlob = await response.blob();
  }

  const record: StoredTrackRecord = {
    id: track.id,
    title: track.title,
    artist: track.artist,
    album: track.album,
    duration: track.duration,
    size: track.size || fileBlob.size,
    format: track.format,
    addedAt: track.addedAt,
    order: track.order,
    coverDataUrl: track.coverDataUrl,
    uploaderName: track.uploaderName,
    isOwner: track.isOwner,
    isLocalOnly: false,
    cachedAt: Date.now(),
    fileBlob,
  };

  await saveTrackRecords([record]);
  return URL.createObjectURL(fileBlob);
}

export async function saveOfflineUploadedTrack(input: {
  file: File;
  title: string;
  artist: string;
  album: string;
  duration: number;
  format: string;
  coverDataUrl?: string;
  uploaderName?: string;
  order: number;
}): Promise<Track> {
  const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const record: StoredTrackRecord = {
    id,
    title: input.title,
    artist: input.artist,
    album: input.album,
    duration: input.duration,
    size: input.file.size,
    format: input.format,
    addedAt: Date.now(),
    order: input.order,
    coverDataUrl: input.coverDataUrl,
    uploaderName: input.uploaderName || 'Thiết bị này (offline)',
    isOwner: true,
    isLocalOnly: true,
    cachedAt: Date.now(),
    fileBlob: input.file,
  };

  await saveTrackRecords([record]);
  return storedRecordToTrack(record);
}

export async function updateTrackOrders(
  updates: Array<{ id: string; order: number }>
): Promise<void> {
  if (updates.length === 0) return;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_TRACKS, 'readwrite');
      const store = tx.objectStore(STORE_TRACKS);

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
      const tx = db.transaction(STORE_TRACKS, 'readwrite');
      const store = tx.objectStore(STORE_TRACKS);
      store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage delete errors
  }
}

export async function saveAlbumsCache(albums: Album[]): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_ALBUMS, 'readwrite');
      const store = tx.objectStore(STORE_ALBUMS);
      store.clear();
      for (const album of albums) {
        store.put(album);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore album cache failures
  }
}

export async function loadAlbumsCache(): Promise<Album[]> {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ALBUMS, 'readonly');
      const store = tx.objectStore(STORE_ALBUMS);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = (req.result as Album[]) || [];
        list.sort((a, b) => b.createdAt - a.createdAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveCachedUser(user: UserAccount | null): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SESSION, 'readwrite');
      const store = tx.objectStore(STORE_SESSION);
      if (user) {
        store.put({ key: 'last_user', user });
      } else {
        store.delete('last_user');
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore session cache errors
  }
}

export async function loadCachedUser(): Promise<UserAccount | null> {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SESSION, 'readonly');
      const store = tx.objectStore(STORE_SESSION);
      const req = store.get('last_user');
      req.onsuccess = () => {
        const row = req.result as { key: string; user?: UserAccount } | undefined;
        resolve(row?.user ?? null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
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
