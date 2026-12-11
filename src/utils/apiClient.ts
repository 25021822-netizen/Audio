import { Album, Track, UserAccount } from '../types/music';

let inMemoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('X-Requested-With', 'SongNhacClient');

  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (inMemoryAuthToken) {
    headers.set('Authorization', `Bearer ${inMemoryAuthToken}`);
  }

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
  } & T;

  if (!response.ok) {
    throw new Error(payload.error || 'Đã xảy ra lỗi kết nối máy chủ.');
  }

  return payload;
}

export async function fetchCurrentSession(): Promise<{ user: UserAccount | null; token?: string }> {
  const data = await apiRequest<{ user: UserAccount | null; token?: string }>('/api/auth/me');
  if (data.token) {
    setAuthToken(data.token);
  }
  return data;
}

export async function registerAccount(input: {
  displayName: string;
  email: string;
  password: string;
}): Promise<{ user: UserAccount; token: string }> {
  const data = await apiRequest<{ user: UserAccount; token: string }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  setAuthToken(data.token);
  return data;
}

export async function loginAccount(input: {
  email: string;
  password: string;
}): Promise<{ user: UserAccount; token: string }> {
  const data = await apiRequest<{ user: UserAccount; token: string }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  setAuthToken(data.token);
  return data;
}

export async function logoutAccount(): Promise<void> {
  try {
    await apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  } finally {
    setAuthToken(null);
  }
}

export interface HealthStatusResponse {
  driver: 'supabase' | 'sqlite';
  ok: boolean;
  tablesReady: boolean;
  bucketReady: boolean;
  message: string;
}

export async function fetchHealthStatus(): Promise<HealthStatusResponse> {
  const response = await fetch('/api/health', { credentials: 'include' });
  const payload = (await response.json().catch(() => ({}))) as Partial<HealthStatusResponse>;
  return {
    driver: payload.driver === 'sqlite' ? 'sqlite' : 'supabase',
    ok: Boolean(payload.ok),
    tablesReady: Boolean(payload.tablesReady),
    bucketReady: Boolean(payload.bucketReady),
    message: payload.message || 'Không thể kiểm tra trạng thái kết nối cơ sở dữ liệu.',
  };
}

export async function fetchSharedTracks(): Promise<Track[]> {
  const data = await apiRequest<{ tracks: Track[] }>('/api/tracks');
  return data.tracks || [];
}

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const UPLOAD_BATCH_SIZE = 25;

interface SignedUploadPrepResponse {
  mode: 'direct' | 'proxy';
  uploads: Array<{
    id: string;
    storagePath: string;
    signedUrl: string;
    token: string;
    uploadReceipt: string;
  }>;
}

export async function uploadTracksToDb(
  items: Array<{
    file: File;
    title: string;
    artist: string;
    album: string;
    duration: number;
    format: string;
    coverDataUrl?: string;
  }>
): Promise<Track[]> {
  for (const item of items) {
    if (item.file.size > MAX_UPLOAD_BYTES) {
      throw new Error(
        `Tệp "${item.file.name}" vượt quá giới hạn 50 MB mỗi bài hát.`
      );
    }
  }

  const allInserted: Track[] = [];

  for (let start = 0; start < items.length; start += UPLOAD_BATCH_SIZE) {
    const batch = items.slice(start, start + UPLOAD_BATCH_SIZE);

    const prep = await apiRequest<SignedUploadPrepResponse>('/api/tracks/upload-url', {
      method: 'POST',
      body: JSON.stringify({
        files: batch.map((item) => ({
          fileName: item.file.name,
          mimeType: item.file.type,
          size: item.file.size,
        })),
      }),
    });

    if (prep.mode === 'direct' && Array.isArray(prep.uploads) && prep.uploads.length === batch.length) {
      await Promise.all(
        batch.map(async (item, idx) => {
          const target = prep.uploads[idx];
          const uploadFormData = new FormData();
          uploadFormData.append('cacheControl', '3600');
          uploadFormData.append('', item.file);

          const uploadRes = await fetch(target.signedUrl, {
            method: 'PUT',
            headers: {
              'x-upsert': 'false',
            },
            body: uploadFormData,
          });

          if (!uploadRes.ok) {
            const storageErr = (await uploadRes.json().catch(() => ({}))) as {
              message?: string;
              error?: string;
            };
            const detail = storageErr.message || storageErr.error;
            throw new Error(
              detail
                ? `Lỗi tải tệp "${item.file.name}" lên Supabase Storage: ${detail}`
                : `Không thể tải tệp "${item.file.name}" lên Supabase Storage (HTTP ${uploadRes.status}).`
            );
          }
        })
      );

      const completed = await apiRequest<{ tracks: Track[] }>('/api/tracks/complete', {
        method: 'POST',
        body: JSON.stringify({
          tracks: batch.map((item, idx) => ({
            id: prep.uploads[idx].id,
            storagePath: prep.uploads[idx].storagePath,
            uploadReceipt: prep.uploads[idx].uploadReceipt,
            title: item.title,
            artist: item.artist,
            album: item.album,
            duration: item.duration,
            size: item.file.size,
            format: item.format,
            mimeType: item.file.type || 'audio/mpeg',
            coverDataUrl: item.coverDataUrl,
          })),
        }),
      });

      allInserted.push(...(completed.tracks || []));
      continue;
    }

    const formData = new FormData();
    const metadataPayload = batch.map((item) => ({
      title: item.title,
      artist: item.artist,
      album: item.album,
      duration: item.duration,
      format: item.format,
      coverDataUrl: item.coverDataUrl,
    }));

    for (const item of batch) {
      formData.append('files', item.file);
    }
    formData.append('metadata', JSON.stringify(metadataPayload));

    const data = await apiRequest<{ tracks: Track[] }>('/api/tracks', {
      method: 'POST',
      body: formData,
    });

    allInserted.push(...(data.tracks || []));
  }

  return allInserted;
}

export async function deleteTrackFromDb(trackId: string): Promise<void> {
  await apiRequest<{ ok: boolean }>(`/api/tracks/${encodeURIComponent(trackId)}`, {
    method: 'DELETE',
  });
}

export async function fetchAuthenticatedAudioBlobUrl(audioPath: string): Promise<string | null> {
  try {
    const headers = new Headers();
    if (inMemoryAuthToken) {
      headers.set('Authorization', `Bearer ${inMemoryAuthToken}`);
    }
    const response = await fetch(audioPath, {
      headers,
      credentials: 'include',
    });
    if (!response.ok) return null;
    const blob = await response.blob();
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

export async function fetchAlbums(): Promise<Album[]> {
  const data = await apiRequest<{ albums: Album[] }>('/api/albums');
  return data.albums || [];
}

export async function createAlbumApi(input: {
  title: string;
  description: string;
  coverIndex: number;
  tracks: Track[];
}): Promise<Album> {
  const data = await apiRequest<{ album: Album }>('/api/albums', {
    method: 'POST',
    body: JSON.stringify({
      title: input.title,
      description: input.description,
      coverIndex: input.coverIndex,
      tracks: input.tracks.map((t) => ({
        trackId: t.id,
        title: t.title,
        artist: t.artist,
        duration: t.duration,
        format: t.format,
      })),
    }),
  });
  return data.album;
}

export async function deleteAlbumApi(albumId: string): Promise<void> {
  await apiRequest<{ ok: boolean }>(`/api/albums/${encodeURIComponent(albumId)}`, {
    method: 'DELETE',
  });
}

export async function addTrackToAlbumApi(albumId: string, track: Track): Promise<Album> {
  const data = await apiRequest<{ album: Album }>(
    `/api/albums/${encodeURIComponent(albumId)}/tracks`,
    {
      method: 'POST',
      body: JSON.stringify({
        trackId: track.id,
        title: track.title,
        artist: track.artist,
        duration: track.duration,
        format: track.format,
      }),
    }
  );
  return data.album;
}

export async function removeTrackFromAlbumApi(albumId: string, trackId: string): Promise<Album> {
  const data = await apiRequest<{ album: Album }>(
    `/api/albums/${encodeURIComponent(albumId)}/tracks/${encodeURIComponent(trackId)}`,
    {
      method: 'DELETE',
    }
  );
  return data.album;
}
