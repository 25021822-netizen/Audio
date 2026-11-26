import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword, hashSessionToken, verifyPassword } from './crypto.ts';

export interface SafeUser {
  id: string;
  email: string;
  displayName: string;
  createdAt: number;
}

export interface StoredTrackInput {
  id: string;
  userId: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  size: number;
  format: string;
  mimeType: string;
  tempFilePath: string;
  fileName: string;
  coverDataUrl: string | null;
  playOrder: number;
  createdAt: number;
}

export interface SignedUploadTarget {
  id: string;
  storagePath: string;
  signedUrl: string;
  token: string;
}

export interface ClientTrackDto {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  size: number;
  format: string;
  addedAt: number;
  order: number;
  coverDataUrl?: string;
  objectUrl: string;
}

export interface ClientAlbumDto {
  id: string;
  title: string;
  description: string;
  coverIndex: number;
  createdAt: number;
  tracks: Array<{
    id: string;
    trackId: string;
    title: string;
    artist: string;
    duration: number;
    format: string;
    position: number;
    addedAt: number;
  }>;
}

export interface DatabaseStore {
  readonly driver: 'supabase' | 'sqlite';
  findUserByEmail(
    email: string
  ): Promise<{ id: string; email: string; display_name: string; password_hash: string; created_at: number } | null>;
  createUser(input: {
    id: string;
    email: string;
    displayName: string;
    password: string;
    createdAt: number;
  }): Promise<SafeUser>;
  verifyUserLogin(email: string, password: string): Promise<SafeUser | null>;
  createSession(userId: string): Promise<{ token: string; expiresAt: number }>;
  findUserBySessionToken(token: string): Promise<SafeUser | null>;
  deleteSessionByToken(token: string): Promise<void>;

  listTracks(userId: string): Promise<ClientTrackDto[]>;
  getNextTrackOrder(userId: string): Promise<number>;
  createSignedUploadTargets(
    userId: string,
    files: Array<{ ext: string }>
  ): Promise<SignedUploadTarget[] | null>;
  insertTracks(items: StoredTrackInput[]): Promise<ClientTrackDto[]>;
  getTrackAudioInfo(
    trackId: string,
    userId: string
  ): Promise<{ fileName: string; mimeType: string; size: number } | null>;
  getSupabaseAudioSignedUrl(fileName: string): Promise<string | null>;
  reorderTracks(userId: string, orderedIds: string[]): Promise<void>;
  deleteTrack(trackId: string, userId: string): Promise<boolean>;
  clearTracks(userId: string): Promise<void>;

  listAlbums(userId: string): Promise<ClientAlbumDto[]>;
  createAlbum(input: {
    id: string;
    userId: string;
    title: string;
    description: string;
    coverIndex: number;
    createdAt: number;
    tracks: Array<{
      trackId: string;
      title: string;
      artist: string;
      duration: number;
      format: string;
    }>;
  }): Promise<ClientAlbumDto | null>;
  deleteAlbum(albumId: string, userId: string): Promise<boolean>;
  addTrackToAlbum(input: {
    albumId: string;
    userId: string;
    trackId: string;
    title: string;
    artist: string;
    duration: number;
    format: string;
  }): Promise<{ status: 'ok'; album: ClientAlbumDto } | { status: 'not_found' | 'conflict' }>;
  removeTrackFromAlbum(
    albumId: string,
    trackId: string,
    userId: string
  ): Promise<ClientAlbumDto | null>;
}

const SUPABASE_BUCKET = 'songnhac-audio';

class SupabaseStore implements DatabaseStore {
  readonly driver = 'supabase' as const;
  private readonly client: SupabaseClient;
  private bucketReady = false;

  constructor(url: string, serviceKey: string) {
    this.client = createClient(url, serviceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }

  private async ensureBucket(): Promise<void> {
    if (this.bucketReady) return;
    const { data } = await this.client.storage.getBucket(SUPABASE_BUCKET);
    if (!data) {
      await this.client.storage.createBucket(SUPABASE_BUCKET, { public: false });
    }
    this.bucketReady = true;
  }

  async findUserByEmail(email: string) {
    const { data, error } = await this.client
      .from('users')
      .select('id, email, display_name, password_hash, created_at')
      .eq('email', email)
      .maybeSingle();

    if (error) throw new Error(error.message);
    return data ?? null;
  }

  async createUser(input: {
    id: string;
    email: string;
    displayName: string;
    password: string;
    createdAt: number;
  }): Promise<SafeUser> {
    const passwordHash = hashPassword(input.password);
    const { error } = await this.client.from('users').insert({
      id: input.id,
      email: input.email,
      display_name: input.displayName,
      password_hash: passwordHash,
      created_at: input.createdAt,
    });

    if (error) throw new Error(error.message);

    return {
      id: input.id,
      email: input.email,
      displayName: input.displayName,
      createdAt: input.createdAt,
    };
  }

  async verifyUserLogin(email: string, password: string): Promise<SafeUser | null> {
    const row = await this.findUserByEmail(email);
    if (!row || !verifyPassword(password, row.password_hash)) {
      return null;
    }
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      createdAt: Number(row.created_at),
    };
  }

  async createSession(userId: string): Promise<{ token: string; expiresAt: number }> {
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashSessionToken(token);
    const now = Date.now();
    const expiresAt = now + 1000 * 60 * 60 * 24 * 14;

    await this.client.from('sessions').delete().lt('expires_at', now);
    const { error } = await this.client.from('sessions').insert({
      token_hash: tokenHash,
      user_id: userId,
      expires_at: expiresAt,
      created_at: now,
    });
    if (error) throw new Error(error.message);

    return { token, expiresAt };
  }

  async findUserBySessionToken(token: string): Promise<SafeUser | null> {
    if (!token || token.length < 16) return null;
    const tokenHash = hashSessionToken(token);
    const now = Date.now();

    const { data: sessionRow } = await this.client
      .from('sessions')
      .select('user_id, expires_at')
      .eq('token_hash', tokenHash)
      .gt('expires_at', now)
      .maybeSingle();

    if (!sessionRow) return null;

    const { data: userRow } = await this.client
      .from('users')
      .select('id, email, display_name, created_at')
      .eq('id', sessionRow.user_id)
      .maybeSingle();

    if (!userRow) return null;

    return {
      id: userRow.id as string,
      email: userRow.email as string,
      displayName: userRow.display_name as string,
      createdAt: Number(userRow.created_at),
    };
  }

  async deleteSessionByToken(token: string): Promise<void> {
    if (!token) return;
    const tokenHash = hashSessionToken(token);
    await this.client.from('sessions').delete().eq('token_hash', tokenHash);
  }

  async listTracks(userId: string): Promise<ClientTrackDto[]> {
    const { data, error } = await this.client
      .from('tracks')
      .select(
        'id, title, artist, album, duration, size, format, file_name, created_at, play_order, cover_data_url'
      )
      .eq('user_id', userId)
      .order('play_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (error) throw new Error(error.message);
    const rows = data ?? [];
    if (rows.length === 0) return [];

    // Sign playback URLs in batch so audio streams directly from Supabase CDN (supports Range & >4.5MB files on Vercel)
    const paths = rows
      .map((r) => r.file_name as string)
      .filter((p): p is string => Boolean(p));

    const signedMap = new Map<string, string>();
    if (paths.length > 0) {
      const { data: signedList } = await this.client.storage
        .from(SUPABASE_BUCKET)
        .createSignedUrls(paths, 3600);
      for (const item of signedList ?? []) {
        if (item.path && item.signedUrl) {
          signedMap.set(item.path, item.signedUrl);
        }
      }
    }

    return rows.map((row) => ({
      id: row.id as string,
      title: row.title as string,
      artist: row.artist as string,
      album: row.album as string,
      duration: Number(row.duration) || 0,
      size: Number(row.size) || 0,
      format: row.format as string,
      addedAt: Number(row.created_at),
      order: Number(row.play_order),
      coverDataUrl: (row.cover_data_url as string | null) ?? undefined,
      objectUrl:
        signedMap.get(row.file_name as string) ||
        `/api/tracks/${encodeURIComponent(row.id as string)}/audio`,
    }));
  }

  async getNextTrackOrder(userId: string): Promise<number> {
    const { data } = await this.client
      .from('tracks')
      .select('play_order')
      .eq('user_id', userId)
      .order('play_order', { ascending: false })
      .limit(1)
      .maybeSingle();

    return data && typeof data.play_order === 'number' ? data.play_order + 1 : 0;
  }

  async createSignedUploadTargets(
    userId: string,
    files: Array<{ ext: string }>
  ): Promise<SignedUploadTarget[]> {
    await this.ensureBucket();
    const targets: SignedUploadTarget[] = [];

    for (const file of files) {
      const id = crypto.randomUUID();
      const storagePath = `${userId}/${id}${file.ext}`;
      const { data, error } = await this.client.storage
        .from(SUPABASE_BUCKET)
        .createSignedUploadUrl(storagePath);

      if (error || !data) {
        throw new Error(error?.message || 'Không thể tạo liên kết tải lên.');
      }

      targets.push({
        id,
        storagePath,
        signedUrl: data.signedUrl,
        token: data.token,
      });
    }

    return targets;
  }

  async insertTracks(items: StoredTrackInput[]): Promise<ClientTrackDto[]> {
    await this.ensureBucket();
    const uploadedStorageKeys: string[] = [];

    try {
      const dbRows = [];
      for (const item of items) {
        let storagePath = item.fileName;

        // If tempFilePath is provided (proxy upload mode), upload buffer to Storage here
        if (item.tempFilePath) {
          storagePath = `${item.userId}/${path.basename(item.fileName)}`;
          const fileBuffer = fs.readFileSync(item.tempFilePath);
          const { error: uploadErr } = await this.client.storage
            .from(SUPABASE_BUCKET)
            .upload(storagePath, fileBuffer, {
              contentType: item.mimeType || 'audio/mpeg',
              upsert: false,
            });
          if (uploadErr) throw new Error(uploadErr.message);
          uploadedStorageKeys.push(storagePath);
        }

        dbRows.push({
          id: item.id,
          user_id: item.userId,
          title: item.title,
          artist: item.artist,
          album: item.album,
          duration: item.duration,
          size: item.size,
          format: item.format,
          mime_type: item.mimeType,
          file_name: storagePath,
          cover_data_url: item.coverDataUrl,
          play_order: item.playOrder,
          created_at: item.createdAt,
        });
      }

      const { error: insertErr } = await this.client.from('tracks').insert(dbRows);
      if (insertErr) throw new Error(insertErr.message);

      const paths = dbRows.map((r) => r.file_name);
      const signedMap = new Map<string, string>();
      if (paths.length > 0) {
        const { data: signedList } = await this.client.storage
          .from(SUPABASE_BUCKET)
          .createSignedUrls(paths, 3600);
        for (const s of signedList ?? []) {
          if (s.path && s.signedUrl) signedMap.set(s.path, s.signedUrl);
        }
      }

      return dbRows.map((row) => ({
        id: row.id,
        title: row.title,
        artist: row.artist,
        album: row.album,
        duration: Number(row.duration) || 0,
        size: Number(row.size) || 0,
        format: row.format,
        addedAt: Number(row.created_at),
        order: Number(row.play_order),
        coverDataUrl: row.cover_data_url ?? undefined,
        objectUrl:
          signedMap.get(row.file_name) ||
          `/api/tracks/${encodeURIComponent(row.id)}/audio`,
      }));
    } catch (err) {
      if (uploadedStorageKeys.length > 0) {
        await this.client.storage.from(SUPABASE_BUCKET).remove(uploadedStorageKeys);
      }
      throw err;
    } finally {
      for (const item of items) {
        if (item.tempFilePath && fs.existsSync(item.tempFilePath)) {
          try {
            fs.unlinkSync(item.tempFilePath);
          } catch {
            // Ignore cleanup errors
          }
        }
      }
    }
  }

  async getTrackAudioInfo(
    trackId: string,
    userId: string
  ): Promise<{ fileName: string; mimeType: string; size: number } | null> {
    const { data } = await this.client
      .from('tracks')
      .select('file_name, mime_type, size')
      .eq('id', trackId)
      .eq('user_id', userId)
      .maybeSingle();

    if (!data) return null;
    return {
      fileName: data.file_name as string,
      mimeType: (data.mime_type as string) || 'audio/mpeg',
      size: Number(data.size) || 0,
    };
  }

  async getSupabaseAudioSignedUrl(fileName: string): Promise<string | null> {
    const { data, error } = await this.client.storage
      .from(SUPABASE_BUCKET)
      .createSignedUrl(fileName, 3600);

    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  }

  async reorderTracks(userId: string, orderedIds: string[]): Promise<void> {
    await Promise.all(
      orderedIds.map((id, idx) =>
        this.client
          .from('tracks')
          .update({ play_order: idx })
          .eq('id', id)
          .eq('user_id', userId)
      )
    );
  }

  async deleteTrack(trackId: string, userId: string): Promise<boolean> {
    const { data: row } = await this.client
      .from('tracks')
      .select('file_name')
      .eq('id', trackId)
      .eq('user_id', userId)
      .maybeSingle();

    if (!row) return false;

    await this.client
      .from('album_tracks')
      .delete()
      .eq('track_id', trackId)
      .eq('user_id', userId);
    await this.client.from('tracks').delete().eq('id', trackId).eq('user_id', userId);

    if (typeof row.file_name === 'string') {
      await this.client.storage.from(SUPABASE_BUCKET).remove([row.file_name]);
    }
    return true;
  }

  async clearTracks(userId: string): Promise<void> {
    const { data: rows } = await this.client
      .from('tracks')
      .select('file_name')
      .eq('user_id', userId);

    await this.client.from('album_tracks').delete().eq('user_id', userId);
    await this.client.from('tracks').delete().eq('user_id', userId);

    const keys = (rows ?? [])
      .map((r) => r.file_name)
      .filter((name): name is string => typeof name === 'string');
    if (keys.length > 0) {
      await this.client.storage.from(SUPABASE_BUCKET).remove(keys);
    }
  }

  async listAlbums(userId: string): Promise<ClientAlbumDto[]> {
    const { data: albums, error: albumErr } = await this.client
      .from('albums')
      .select('id, user_id, title, description, cover_index, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (albumErr) throw new Error(albumErr.message);

    const { data: tracks, error: trackErr } = await this.client
      .from('album_tracks')
      .select('id, album_id, user_id, track_id, title, artist, duration, format, position, added_at')
      .eq('user_id', userId)
      .order('position', { ascending: true })
      .order('added_at', { ascending: true });

    if (trackErr) throw new Error(trackErr.message);

    const byAlbum = new Map<string, Array<Record<string, unknown>>>();
    for (const row of tracks ?? []) {
      const albumId = row.album_id as string;
      const list = byAlbum.get(albumId) ?? [];
      list.push(row as Record<string, unknown>);
      byAlbum.set(albumId, list);
    }

    return (albums ?? []).map((alb) => ({
      id: alb.id as string,
      title: alb.title as string,
      description: alb.description as string,
      coverIndex: Number(alb.cover_index) || 0,
      createdAt: Number(alb.created_at),
      tracks: (byAlbum.get(alb.id as string) ?? []).map((t) => ({
        id: t.id as string,
        trackId: t.track_id as string,
        title: t.title as string,
        artist: t.artist as string,
        duration: Number(t.duration) || 0,
        format: t.format as string,
        position: Number(t.position) || 0,
        addedAt: Number(t.added_at),
      })),
    }));
  }

  async createAlbum(input: {
    id: string;
    userId: string;
    title: string;
    description: string;
    coverIndex: number;
    createdAt: number;
    tracks: Array<{
      trackId: string;
      title: string;
      artist: string;
      duration: number;
      format: string;
    }>;
  }): Promise<ClientAlbumDto | null> {
    const { error: albumErr } = await this.client.from('albums').insert({
      id: input.id,
      user_id: input.userId,
      title: input.title,
      description: input.description,
      cover_index: input.coverIndex,
      created_at: input.createdAt,
    });
    if (albumErr) throw new Error(albumErr.message);

    if (input.tracks.length > 0) {
      const rows = input.tracks.map((t, idx) => ({
        id: crypto.randomUUID(),
        album_id: input.id,
        user_id: input.userId,
        track_id: t.trackId,
        title: t.title,
        artist: t.artist,
        duration: t.duration,
        format: t.format,
        position: idx,
        added_at: input.createdAt + idx,
      }));
      await this.client
        .from('album_tracks')
        .upsert(rows, { onConflict: 'album_id,track_id', ignoreDuplicates: true });
    }

    const albums = await this.listAlbums(input.userId);
    return albums.find((a) => a.id === input.id) ?? null;
  }

  async deleteAlbum(albumId: string, userId: string): Promise<boolean> {
    const { data } = await this.client
      .from('albums')
      .delete()
      .eq('id', albumId)
      .eq('user_id', userId)
      .select('id');

    return Boolean(data && data.length > 0);
  }

  async addTrackToAlbum(input: {
    albumId: string;
    userId: string;
    trackId: string;
    title: string;
    artist: string;
    duration: number;
    format: string;
  }): Promise<{ status: 'ok'; album: ClientAlbumDto } | { status: 'not_found' | 'conflict' }> {
    const { data: album } = await this.client
      .from('albums')
      .select('id')
      .eq('id', input.albumId)
      .eq('user_id', input.userId)
      .maybeSingle();

    if (!album) return { status: 'not_found' };

    const { data: existing } = await this.client
      .from('album_tracks')
      .select('id')
      .eq('album_id', input.albumId)
      .eq('track_id', input.trackId)
      .maybeSingle();

    if (existing) return { status: 'conflict' };

    const { data: maxPosRow } = await this.client
      .from('album_tracks')
      .select('position')
      .eq('album_id', input.albumId)
      .order('position', { ascending: false })
      .limit(1)
      .maybeSingle();

    const nextPos = maxPosRow && typeof maxPosRow.position === 'number' ? maxPosRow.position + 1 : 0;

    await this.client.from('album_tracks').insert({
      id: crypto.randomUUID(),
      album_id: input.albumId,
      user_id: input.userId,
      track_id: input.trackId,
      title: input.title,
      artist: input.artist,
      duration: input.duration,
      format: input.format,
      position: nextPos,
      added_at: Date.now(),
    });

    const albums = await this.listAlbums(input.userId);
    const updated = albums.find((a) => a.id === input.albumId);
    if (!updated) return { status: 'not_found' };
    return { status: 'ok', album: updated };
  }

  async removeTrackFromAlbum(
    albumId: string,
    trackId: string,
    userId: string
  ): Promise<ClientAlbumDto | null> {
    const { data } = await this.client
      .from('album_tracks')
      .delete()
      .eq('album_id', albumId)
      .eq('track_id', trackId)
      .eq('user_id', userId)
      .select('id');

    if (!data || data.length === 0) return null;

    const albums = await this.listAlbums(userId);
    return albums.find((a) => a.id === albumId) ?? null;
  }
}

let cachedStore: DatabaseStore | null = null;

export async function getStore(): Promise<DatabaseStore> {
  if (cachedStore) return cachedStore;

  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (supabaseUrl && supabaseServiceKey) {
    try {
      const parsed = new URL(supabaseUrl);
      if (parsed.protocol === 'https:') {
        cachedStore = new SupabaseStore(supabaseUrl, supabaseServiceKey);
        return cachedStore;
      }
    } catch {
      // Invalid URL format
    }
  }

  if (process.env.VERCEL === '1') {
    throw new Error(
      'Chưa cấu hình SUPABASE_URL và SUPABASE_SERVICE_ROLE_KEY trong Environment Variables của Vercel.'
    );
  }

  const { SqliteStore } = await import('./sqliteStore.ts');
  cachedStore = new SqliteStore();
  return cachedStore;
}
