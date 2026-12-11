import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  hashPassword,
  hashSessionToken,
  signUploadReceipt,
  verifyPassword,
} from './crypto.ts';
import { resolveSupabaseConfig } from './supabaseConfig.ts';

export interface SafeUser {
  id: string;
  email: string;
  displayName: string;
  createdAt: number;
}

export interface StoredTrackInput {
  id: string;
  userId: string | null;
  uploaderName: string;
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
  uploadReceipt: string;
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
  uploaderName?: string;
  isOwner?: boolean;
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

export interface HealthCheckResult {
  driver: 'supabase' | 'sqlite';
  ok: boolean;
  tablesReady: boolean;
  bucketReady: boolean;
  message: string;
}

export interface DatabaseStore {
  readonly driver: 'supabase' | 'sqlite';
  checkHealth(): Promise<HealthCheckResult>;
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

  listTracks(viewerUserId: string | null): Promise<ClientTrackDto[]>;
  getNextTrackOrder(): Promise<number>;
  createSignedUploadTargets(
    ownerKey: string,
    files: Array<{ ext: string }>
  ): Promise<SignedUploadTarget[] | null>;
  insertTracks(items: StoredTrackInput[], viewerUserId: string | null): Promise<ClientTrackDto[]>;
  getTrackAudioInfo(
    trackId: string
  ): Promise<{ fileName: string; mimeType: string; size: number } | null>;
  getSupabaseAudioSignedUrl(fileName: string): Promise<string | null>;
  deleteTrack(trackId: string, userId: string): Promise<'deleted' | 'not_found' | 'forbidden'>;

  listAlbums(userId: string): Promise<ClientAlbumDto[]>;
  createAlbum(input: {
    id: string;
    userId: string;
    title: string;
    description: string;
    coverIndex: number;
    createdAt: number;
    trackIds: string[];
  }): Promise<ClientAlbumDto | null>;
  deleteAlbum(albumId: string, userId: string): Promise<boolean>;
  addTrackToAlbum(input: {
    albumId: string;
    userId: string;
    trackId: string;
  }): Promise<{ status: 'ok'; album: ClientAlbumDto } | { status: 'not_found' | 'conflict' }>;
  removeTrackFromAlbum(
    albumId: string,
    trackId: string,
    userId: string
  ): Promise<ClientAlbumDto | null>;
}

const SUPABASE_BUCKET = 'songnhac-audio';
const SUPABASE_REQUEST_TIMEOUT_MS = 10_000;

async function supabaseFetchWithTimeout(
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1]
): Promise<Response> {
  const timeoutSignal = AbortSignal.timeout(SUPABASE_REQUEST_TIMEOUT_MS);
  const signal = init?.signal
    ? AbortSignal.any([init.signal, timeoutSignal])
    : timeoutSignal;
  return fetch(input, { ...init, signal });
}

class SupabaseStore implements DatabaseStore {
  readonly driver = 'supabase' as const;
  private readonly url: string;
  private readonly serviceKey: string;
  private readonly client: SupabaseClient;
  private bucketReady = false;

  constructor(url: string, serviceKey: string) {
    this.url = url;
    this.serviceKey = serviceKey;
    this.client = createClient(url, serviceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
      global: {
        fetch: supabaseFetchWithTimeout,
      },
    });
  }

  private async ensureBucket(): Promise<void> {
    if (this.bucketReady) return;
    const { data, error } = await this.client.storage.getBucket(SUPABASE_BUCKET);
    if (!error && data) {
      this.bucketReady = true;
      return;
    }

    const msg = error?.message ?? '';
    const isNotFound =
      !error ||
      /not found|does not exist|no such bucket/i.test(msg);

    if (!isNotFound) {
      throw new Error(msg || 'Không thể kiểm tra Supabase Storage bucket.');
    }

    const { error: createErr } = await this.client.storage.createBucket(SUPABASE_BUCKET, {
      public: false,
    });
    if (createErr && !/already exists|duplicate/i.test(createErr.message)) {
      throw new Error(createErr.message);
    }
    this.bucketReady = true;
  }

  async checkHealth(): Promise<HealthCheckResult> {
    // Fast single-attempt probe (avoids 4x PostgREST retry delay when URL is unreachable)
    const probeRes = await fetch(`${this.url}/rest/v1/`, {
      headers: {
        apikey: this.serviceKey,
        Authorization: `Bearer ${this.serviceKey}`,
      },
      signal: AbortSignal.timeout(5000),
    });

    if (probeRes.status === 401 || probeRes.status === 403) {
      throw new Error('Invalid API key');
    }

    const requiredTables = ['users', 'sessions', 'tracks', 'albums', 'album_tracks'] as const;
    const checks = await Promise.all(
      requiredTables.map(async (table) => {
        const col = table === 'sessions' ? 'token_hash' : 'id';
        const { error } = await this.client.from(table).select(col).limit(1);
        return { table, error };
      })
    );

    const firstTableErr = checks.find((c) => c.error)?.error;
    if (firstTableErr) {
      throw new Error(`${firstTableErr.message} ${firstTableErr.details ?? ''}`.trim());
    }

    await this.ensureBucket();

    return {
      driver: 'supabase',
      ok: true,
      tablesReady: true,
      bucketReady: true,
      message: 'Kết nối Supabase PostgreSQL & Storage hoạt động bình thường.',
    };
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

    const { error: cleanupErr } = await this.client
      .from('sessions')
      .delete()
      .lt('expires_at', now);
    if (cleanupErr) throw new Error(cleanupErr.message);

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

    const { data: sessionRow, error: sessionErr } = await this.client
      .from('sessions')
      .select('user_id, expires_at')
      .eq('token_hash', tokenHash)
      .gt('expires_at', now)
      .maybeSingle();

    if (sessionErr) throw new Error(sessionErr.message);
    if (!sessionRow) return null;

    const { data: userRow, error: userErr } = await this.client
      .from('users')
      .select('id, email, display_name, created_at')
      .eq('id', sessionRow.user_id)
      .maybeSingle();

    if (userErr) throw new Error(userErr.message);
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
    const { error } = await this.client.from('sessions').delete().eq('token_hash', tokenHash);
    if (error) throw new Error(error.message);
  }

  async listTracks(viewerUserId: string | null): Promise<ClientTrackDto[]> {
    const { data, error } = await this.client
      .from('tracks')
      .select(
        'id, user_id, uploader_name, title, artist, album, duration, size, format, file_name, created_at, play_order, cover_data_url'
      )
      .order('created_at', { ascending: false });

    if (error) throw new Error(error.message);
    const rows = data ?? [];
    if (rows.length === 0) return [];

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

    return rows.map((row, idx) => ({
      id: row.id as string,
      title: row.title as string,
      artist: row.artist as string,
      album: row.album as string,
      duration: Number(row.duration) || 0,
      size: Number(row.size) || 0,
      format: row.format as string,
      addedAt: Number(row.created_at),
      order: idx,
      coverDataUrl: (row.cover_data_url as string | null) ?? undefined,
      objectUrl:
        signedMap.get(row.file_name as string) ||
        `/api/tracks/${encodeURIComponent(row.id as string)}/audio`,
      uploaderName: (row.uploader_name as string) || 'Thành viên',
      isOwner: Boolean(viewerUserId && row.user_id === viewerUserId),
    }));
  }

  async getNextTrackOrder(): Promise<number> {
    const { data, error } = await this.client
      .from('tracks')
      .select('play_order')
      .order('play_order', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw new Error(error.message);
    return data && typeof data.play_order === 'number' ? data.play_order + 1 : 0;
  }

  async createSignedUploadTargets(
    ownerKey: string,
    files: Array<{ ext: string }>
  ): Promise<SignedUploadTarget[]> {
    await this.ensureBucket();
    const targets: SignedUploadTarget[] = [];

    for (const file of files) {
      const id = crypto.randomUUID();
      const storagePath = `${ownerKey}/${id}${file.ext}`;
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
        uploadReceipt: signUploadReceipt(id, storagePath, ownerKey),
      });
    }

    return targets;
  }

  async insertTracks(
    items: StoredTrackInput[],
    viewerUserId: string | null
  ): Promise<ClientTrackDto[]> {
    await this.ensureBucket();
    const uploadedStorageKeys: string[] = [];

    try {
      const dbRows = [];
      for (const item of items) {
        let storagePath = item.fileName;
        const folderPrefix = item.userId ?? 'guest';

        if (item.tempFilePath) {
          storagePath = `${folderPrefix}/${path.basename(item.fileName)}`;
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
          uploader_name: item.uploaderName,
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
        uploaderName: row.uploader_name,
        isOwner: Boolean(viewerUserId && row.user_id === viewerUserId),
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
    trackId: string
  ): Promise<{ fileName: string; mimeType: string; size: number } | null> {
    const { data, error } = await this.client
      .from('tracks')
      .select('file_name, mime_type, size')
      .eq('id', trackId)
      .maybeSingle();

    if (error) throw new Error(error.message);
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

  async deleteTrack(
    trackId: string,
    userId: string
  ): Promise<'deleted' | 'not_found' | 'forbidden'> {
    const { data: row, error: fetchErr } = await this.client
      .from('tracks')
      .select('user_id, file_name')
      .eq('id', trackId)
      .maybeSingle();

    if (fetchErr) throw new Error(fetchErr.message);
    if (!row) return 'not_found';
    if (row.user_id !== userId) return 'forbidden';

    const { error: albumTrackErr } = await this.client
      .from('album_tracks')
      .delete()
      .eq('track_id', trackId);
    if (albumTrackErr) throw new Error(albumTrackErr.message);

    const { error: deleteErr } = await this.client
      .from('tracks')
      .delete()
      .eq('id', trackId)
      .eq('user_id', userId);
    if (deleteErr) throw new Error(deleteErr.message);

    if (typeof row.file_name === 'string') {
      await this.client.storage.from(SUPABASE_BUCKET).remove([row.file_name]);
    }
    return 'deleted';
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
    trackIds: string[];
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

    if (input.trackIds.length > 0) {
      const uniqueIds = Array.from(new Set(input.trackIds)).slice(0, 200);
      const { data: sharedTracks, error: tracksErr } = await this.client
        .from('tracks')
        .select('id, title, artist, duration, format')
        .in('id', uniqueIds);

      if (tracksErr) throw new Error(tracksErr.message);

      const trackMap = new Map(
        (sharedTracks ?? []).map((t) => [t.id as string, t])
      );

      const rows = uniqueIds
        .map((tid, idx) => {
          const t = trackMap.get(tid);
          if (!t) return null;
          return {
            id: crypto.randomUUID(),
            album_id: input.id,
            user_id: input.userId,
            track_id: tid,
            title: t.title as string,
            artist: t.artist as string,
            duration: Number(t.duration) || 0,
            format: (t.format as string) || 'AUDIO',
            position: idx,
            added_at: input.createdAt + idx,
          };
        })
        .filter((r): r is NonNullable<typeof r> => r !== null);

      if (rows.length > 0) {
        const { error: upsertErr } = await this.client
          .from('album_tracks')
          .upsert(rows, { onConflict: 'album_id,track_id', ignoreDuplicates: true });
        if (upsertErr) throw new Error(upsertErr.message);
      }
    }

    const albums = await this.listAlbums(input.userId);
    return albums.find((a) => a.id === input.id) ?? null;
  }

  async deleteAlbum(albumId: string, userId: string): Promise<boolean> {
    const { data, error } = await this.client
      .from('albums')
      .delete()
      .eq('id', albumId)
      .eq('user_id', userId)
      .select('id');

    if (error) throw new Error(error.message);
    return Boolean(data && data.length > 0);
  }

  async addTrackToAlbum(input: {
    albumId: string;
    userId: string;
    trackId: string;
  }): Promise<{ status: 'ok'; album: ClientAlbumDto } | { status: 'not_found' | 'conflict' }> {
    const { data: album, error: albumErr } = await this.client
      .from('albums')
      .select('id')
      .eq('id', input.albumId)
      .eq('user_id', input.userId)
      .maybeSingle();

    if (albumErr) throw new Error(albumErr.message);
    if (!album) return { status: 'not_found' };

    const { data: sharedTrack, error: trackErr } = await this.client
      .from('tracks')
      .select('id, title, artist, duration, format')
      .eq('id', input.trackId)
      .maybeSingle();

    if (trackErr) throw new Error(trackErr.message);
    if (!sharedTrack) return { status: 'not_found' };

    const { data: existing, error: existingErr } = await this.client
      .from('album_tracks')
      .select('id')
      .eq('album_id', input.albumId)
      .eq('track_id', input.trackId)
      .maybeSingle();

    if (existingErr) throw new Error(existingErr.message);
    if (existing) return { status: 'conflict' };

    const { data: maxPosRow, error: maxPosErr } = await this.client
      .from('album_tracks')
      .select('position')
      .eq('album_id', input.albumId)
      .order('position', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (maxPosErr) throw new Error(maxPosErr.message);
    const nextPos = maxPosRow && typeof maxPosRow.position === 'number' ? maxPosRow.position + 1 : 0;

    const { error: insertErr } = await this.client.from('album_tracks').insert({
      id: crypto.randomUUID(),
      album_id: input.albumId,
      user_id: input.userId,
      track_id: input.trackId,
      title: sharedTrack.title as string,
      artist: sharedTrack.artist as string,
      duration: Number(sharedTrack.duration) || 0,
      format: (sharedTrack.format as string) || 'AUDIO',
      position: nextPos,
      added_at: Date.now(),
    });
    if (insertErr) throw new Error(insertErr.message);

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
    const { data, error } = await this.client
      .from('album_tracks')
      .delete()
      .eq('album_id', albumId)
      .eq('track_id', trackId)
      .eq('user_id', userId)
      .select('id');

    if (error) throw new Error(error.message);
    if (!data || data.length === 0) return null;

    const albums = await this.listAlbums(userId);
    return albums.find((a) => a.id === albumId) ?? null;
  }
}

let cachedStore: DatabaseStore | null = null;

export async function getStore(): Promise<DatabaseStore> {
  if (cachedStore) return cachedStore;

  const supabaseConfig = resolveSupabaseConfig();
  if (supabaseConfig) {
    cachedStore = new SupabaseStore(supabaseConfig.url, supabaseConfig.serviceKey);
    return cachedStore;
  }

  const { SqliteStore } = await import('./sqliteStore.ts');
  cachedStore = new SqliteStore();
  return cachedStore;
}
