import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  createSession as createSqliteSession,
  db as sqliteDb,
  deleteSessionByToken as deleteSqliteSession,
  deleteUploadFileSafely,
  findUserBySessionToken as findSqliteUserByToken,
  hashPassword,
  hashSessionToken,
  resolveSafeUploadPath,
  verifyPassword,
  type AlbumRow,
  type AlbumTrackRow,
  type SafeUser,
  type TrackRow,
  type UserRow,
} from './db.ts';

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
  findUserByEmail(email: string): Promise<UserRow | null>;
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

function mapTrackDto(row: {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  size: number;
  format: string;
  created_at: number;
  play_order: number;
  cover_data_url: string | null;
}): ClientTrackDto {
  return {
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
    objectUrl: `/api/tracks/${encodeURIComponent(row.id)}/audio`,
  };
}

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

  async findUserByEmail(email: string): Promise<UserRow | null> {
    const { data, error } = await this.client
      .from('users')
      .select('id, email, display_name, password_hash, created_at')
      .eq('email', email)
      .maybeSingle();

    if (error) throw new Error(error.message);
    return (data as UserRow | null) ?? null;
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
        'id, title, artist, album, duration, size, format, created_at, play_order, cover_data_url'
      )
      .eq('user_id', userId)
      .order('play_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => mapTrackDto(r as TrackRow));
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

  async insertTracks(items: StoredTrackInput[]): Promise<ClientTrackDto[]> {
    await this.ensureBucket();
    const uploadedStorageKeys: string[] = [];

    try {
      const dbRows = [];
      for (const item of items) {
        const storagePath = `${item.userId}/${item.fileName}`;
        const fileBuffer = fs.readFileSync(item.tempFilePath);
        const { error: uploadErr } = await this.client.storage
          .from(SUPABASE_BUCKET)
          .upload(storagePath, fileBuffer, {
            contentType: item.mimeType || 'audio/mpeg',
            upsert: false,
          });

        if (uploadErr) {
          throw new Error(uploadErr.message);
        }
        uploadedStorageKeys.push(storagePath);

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
      if (insertErr) {
        throw new Error(insertErr.message);
      }

      return dbRows.map((row) => mapTrackDto(row));
    } catch (err) {
      if (uploadedStorageKeys.length > 0) {
        await this.client.storage.from(SUPABASE_BUCKET).remove(uploadedStorageKeys);
      }
      throw err;
    } finally {
      for (const item of items) {
        deleteUploadFileSafely(item.fileName);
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

    const byAlbum = new Map<string, AlbumTrackRow[]>();
    for (const row of (tracks ?? []) as AlbumTrackRow[]) {
      const list = byAlbum.get(row.album_id) ?? [];
      list.push(row);
      byAlbum.set(row.album_id, list);
    }

    return ((albums ?? []) as AlbumRow[]).map((alb) => ({
      id: alb.id,
      title: alb.title,
      description: alb.description,
      coverIndex: Number(alb.cover_index) || 0,
      createdAt: Number(alb.created_at),
      tracks: (byAlbum.get(alb.id) ?? []).map((t) => ({
        id: t.id,
        trackId: t.track_id,
        title: t.title,
        artist: t.artist,
        duration: Number(t.duration) || 0,
        format: t.format,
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

class SqliteStore implements DatabaseStore {
  readonly driver = 'sqlite' as const;

  async findUserByEmail(email: string): Promise<UserRow | null> {
    const row = sqliteDb
      .prepare('SELECT id, email, display_name, password_hash, created_at FROM users WHERE email = ?')
      .get(email) as UserRow | undefined;
    return row ?? null;
  }

  async createUser(input: {
    id: string;
    email: string;
    displayName: string;
    password: string;
    createdAt: number;
  }): Promise<SafeUser> {
    const passwordHash = hashPassword(input.password);
    sqliteDb
      .prepare(
        'INSERT INTO users (id, email, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)'
      )
      .run(input.id, input.email, input.displayName, passwordHash, input.createdAt);

    return {
      id: input.id,
      email: input.email,
      displayName: input.displayName,
      createdAt: input.createdAt,
    };
  }

  async verifyUserLogin(email: string, password: string): Promise<SafeUser | null> {
    const row = await this.findUserByEmail(email);
    if (!row || !verifyPassword(password, row.password_hash)) return null;
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      createdAt: row.created_at,
    };
  }

  async createSession(userId: string): Promise<{ token: string; expiresAt: number }> {
    return createSqliteSession(userId);
  }

  async findUserBySessionToken(token: string): Promise<SafeUser | null> {
    return findSqliteUserByToken(token);
  }

  async deleteSessionByToken(token: string): Promise<void> {
    deleteSqliteSession(token);
  }

  async listTracks(userId: string): Promise<ClientTrackDto[]> {
    const rows = sqliteDb
      .prepare(
        `SELECT id, user_id, title, artist, album, duration, size, format, mime_type, file_name, cover_data_url, play_order, created_at
         FROM tracks
         WHERE user_id = ?
         ORDER BY play_order ASC, created_at ASC`
      )
      .all(userId) as TrackRow[];

    return rows.map((row) => mapTrackDto(row));
  }

  async getNextTrackOrder(userId: string): Promise<number> {
    const row = sqliteDb
      .prepare('SELECT COALESCE(MAX(play_order), -1) as maxOrder FROM tracks WHERE user_id = ?')
      .get(userId) as { maxOrder: number };
    return row.maxOrder + 1;
  }

  async insertTracks(items: StoredTrackInput[]): Promise<ClientTrackDto[]> {
    const inserted: ClientTrackDto[] = [];
    const tx = sqliteDb.transaction(() => {
      const stmt = sqliteDb.prepare(
        `INSERT INTO tracks
         (id, user_id, title, artist, album, duration, size, format, mime_type, file_name, cover_data_url, play_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const item of items) {
        stmt.run(
          item.id,
          item.userId,
          item.title,
          item.artist,
          item.album,
          item.duration,
          item.size,
          item.format,
          item.mimeType,
          item.fileName,
          item.coverDataUrl,
          item.playOrder,
          item.createdAt
        );
        inserted.push({
          id: item.id,
          title: item.title,
          artist: item.artist,
          album: item.album,
          duration: item.duration,
          size: item.size,
          format: item.format,
          addedAt: item.createdAt,
          order: item.playOrder,
          coverDataUrl: item.coverDataUrl ?? undefined,
          objectUrl: `/api/tracks/${encodeURIComponent(item.id)}/audio`,
        });
      }
    });

    tx();
    return inserted;
  }

  async getTrackAudioInfo(
    trackId: string,
    userId: string
  ): Promise<{ fileName: string; mimeType: string; size: number } | null> {
    const row = sqliteDb
      .prepare('SELECT file_name, mime_type, size FROM tracks WHERE id = ? AND user_id = ?')
      .get(trackId, userId) as
      | { file_name: string; mime_type: string; size: number }
      | undefined;

    if (!row) return null;
    const safePath = resolveSafeUploadPath(row.file_name);
    if (!safePath || !fs.existsSync(safePath)) return null;

    return {
      fileName: row.file_name,
      mimeType: row.mime_type || 'audio/mpeg',
      size: row.size,
    };
  }

  async getSupabaseAudioSignedUrl(_fileName: string): Promise<string | null> {
    return null;
  }

  async reorderTracks(userId: string, orderedIds: string[]): Promise<void> {
    const tx = sqliteDb.transaction(() => {
      const stmt = sqliteDb.prepare(
        'UPDATE tracks SET play_order = ? WHERE id = ? AND user_id = ?'
      );
      orderedIds.forEach((id, idx) => {
        stmt.run(idx, id, userId);
      });
    });
    tx();
  }

  async deleteTrack(trackId: string, userId: string): Promise<boolean> {
    const row = sqliteDb
      .prepare('SELECT file_name FROM tracks WHERE id = ? AND user_id = ?')
      .get(trackId, userId) as { file_name: string } | undefined;

    if (!row) return false;

    const tx = sqliteDb.transaction(() => {
      sqliteDb
        .prepare('DELETE FROM album_tracks WHERE track_id = ? AND user_id = ?')
        .run(trackId, userId);
      sqliteDb.prepare('DELETE FROM tracks WHERE id = ? AND user_id = ?').run(trackId, userId);
    });
    tx();

    deleteUploadFileSafely(row.file_name);
    return true;
  }

  async clearTracks(userId: string): Promise<void> {
    const rows = sqliteDb
      .prepare('SELECT file_name FROM tracks WHERE user_id = ?')
      .all(userId) as Array<{ file_name: string }>;

    const tx = sqliteDb.transaction(() => {
      sqliteDb.prepare('DELETE FROM album_tracks WHERE user_id = ?').run(userId);
      sqliteDb.prepare('DELETE FROM tracks WHERE user_id = ?').run(userId);
    });
    tx();

    for (const row of rows) {
      deleteUploadFileSafely(row.file_name);
    }
  }

  async listAlbums(userId: string): Promise<ClientAlbumDto[]> {
    const albums = sqliteDb
      .prepare(
        `SELECT id, user_id, title, description, cover_index, created_at
         FROM albums
         WHERE user_id = ?
         ORDER BY created_at DESC`
      )
      .all(userId) as AlbumRow[];

    const tracks = sqliteDb
      .prepare(
        `SELECT id, album_id, user_id, track_id, title, artist, duration, format, position, added_at
         FROM album_tracks
         WHERE user_id = ?
         ORDER BY position ASC, added_at ASC`
      )
      .all(userId) as AlbumTrackRow[];

    const tracksByAlbum = new Map<string, AlbumTrackRow[]>();
    for (const row of tracks) {
      const list = tracksByAlbum.get(row.album_id) ?? [];
      list.push(row);
      tracksByAlbum.set(row.album_id, list);
    }

    return albums.map((album) => ({
      id: album.id,
      title: album.title,
      description: album.description,
      coverIndex: album.cover_index,
      createdAt: album.created_at,
      tracks: (tracksByAlbum.get(album.id) ?? []).map((t) => ({
        id: t.id,
        trackId: t.track_id,
        title: t.title,
        artist: t.artist,
        duration: t.duration,
        format: t.format,
        position: t.position,
        addedAt: t.added_at,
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
    const tx = sqliteDb.transaction(() => {
      sqliteDb
        .prepare(
          'INSERT INTO albums (id, user_id, title, description, cover_index, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(input.id, input.userId, input.title, input.description, input.coverIndex, input.createdAt);

      const stmt = sqliteDb.prepare(
        `INSERT OR IGNORE INTO album_tracks
         (id, album_id, user_id, track_id, title, artist, duration, format, position, added_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      input.tracks.forEach((t, idx) => {
        stmt.run(
          crypto.randomUUID(),
          input.id,
          input.userId,
          t.trackId,
          t.title,
          t.artist,
          t.duration,
          t.format,
          idx,
          input.createdAt + idx
        );
      });
    });

    tx();
    const albums = await this.listAlbums(input.userId);
    return albums.find((a) => a.id === input.id) ?? null;
  }

  async deleteAlbum(albumId: string, userId: string): Promise<boolean> {
    const result = sqliteDb
      .prepare('DELETE FROM albums WHERE id = ? AND user_id = ?')
      .run(albumId, userId);
    return result.changes > 0;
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
    const album = sqliteDb
      .prepare('SELECT id FROM albums WHERE id = ? AND user_id = ?')
      .get(input.albumId, input.userId) as { id: string } | undefined;

    if (!album) return { status: 'not_found' };

    const existing = sqliteDb
      .prepare('SELECT id FROM album_tracks WHERE album_id = ? AND track_id = ?')
      .get(input.albumId, input.trackId) as { id: string } | undefined;

    if (existing) return { status: 'conflict' };

    const maxPosRow = sqliteDb
      .prepare('SELECT COALESCE(MAX(position), -1) as maxPos FROM album_tracks WHERE album_id = ?')
      .get(input.albumId) as { maxPos: number };

    sqliteDb
      .prepare(
        `INSERT INTO album_tracks
         (id, album_id, user_id, track_id, title, artist, duration, format, position, added_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        crypto.randomUUID(),
        input.albumId,
        input.userId,
        input.trackId,
        input.title,
        input.artist,
        input.duration,
        input.format,
        maxPosRow.maxPos + 1,
        Date.now()
      );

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
    const result = sqliteDb
      .prepare('DELETE FROM album_tracks WHERE album_id = ? AND track_id = ? AND user_id = ?')
      .run(albumId, trackId, userId);

    if (result.changes === 0) return null;

    const albums = await this.listAlbums(userId);
    return albums.find((a) => a.id === albumId) ?? null;
  }
}

let cachedStore: DatabaseStore | null = null;

export function getStore(): DatabaseStore {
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
      // Invalid URL format -> fallback safely
    }
  }

  cachedStore = new SqliteStore();
  return cachedStore;
}
