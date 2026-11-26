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

export async function fetchUserTracks(): Promise<Track[]> {
  const data = await apiRequest<{ tracks: Track[] }>('/api/tracks');
  return data.tracks || [];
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
  const formData = new FormData();
  const metadataPayload = items.map((item) => ({
    title: item.title,
    artist: item.artist,
    album: item.album,
    duration: item.duration,
    format: item.format,
    coverDataUrl: item.coverDataUrl,
  }));

  for (const item of items) {
    formData.append('files', item.file);
  }
  formData.append('metadata', JSON.stringify(metadataPayload));

  const data = await apiRequest<{ tracks: Track[] }>('/api/tracks', {
    method: 'POST',
    body: formData,
  });

  return data.tracks || [];
}

export async function reorderTracksInDb(orderedIds: string[]): Promise<void> {
  await apiRequest<{ ok: boolean }>('/api/tracks/reorder', {
    method: 'PATCH',
    body: JSON.stringify({ orderedIds }),
  });
}

export async function deleteTrackFromDb(trackId: string): Promise<void> {
  await apiRequest<{ ok: boolean }>(`/api/tracks/${encodeURIComponent(trackId)}`, {
    method: 'DELETE',
  });
}

export async function clearTracksInDb(): Promise<void> {
  await apiRequest<{ ok: boolean }>('/api/tracks', {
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
