import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword, hashSessionToken, verifyPassword } from './crypto.ts';
import type {
  ClientAlbumDto,
  ClientTrackDto,
  DatabaseStore,
  HealthCheckResult,
  SafeUser,
  StoredTrackInput,
} from './store.ts';

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  created_at: number;
}

interface TrackRow {
  id: string;
  user_id: string | null;
  uploader_name: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  size: number;
  format: string;
  mime_type: string;
  file_name: string;
  cover_data_url: string | null;
  play_order: number;
  created_at: number;
}

interface AlbumRow {
  id: string;
  user_id: string;
  title: string;
  description: string;
  cover_index: number;
  created_at: number;
}

interface AlbumTrackRow {
  id: string;
  album_id: string;
  user_id: string;
  track_id: string;
  title: string;
  artist: string;
  duration: number;
  format: string;
  position: number;
  added_at: number;
}

let sqliteInstance: Database.Database | null = null;
let cachedDataDir: string | null = null;
let cachedUploadsDir: string | null = null;

function ensureSqlite(): {
  db: Database.Database;
  uploadsDir: string;
} {
  if (sqliteInstance && cachedUploadsDir) {
    return { db: sqliteInstance, uploadsDir: cachedUploadsDir };
  }

  const dataDir = path.resolve(process.cwd(), 'data');
  const uploadsDir = path.resolve(dataDir, 'uploads');

  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }

  const db = new Database(path.join(dataDir, 'songnhac.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

    CREATE TABLE IF NOT EXISTS tracks (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      uploader_name TEXT NOT NULL DEFAULT 'Thành viên',
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      album TEXT NOT NULL DEFAULT '',
      duration REAL NOT NULL DEFAULT 0,
      size INTEGER NOT NULL DEFAULT 0,
      format TEXT NOT NULL DEFAULT 'AUDIO',
      mime_type TEXT NOT NULL DEFAULT 'audio/mpeg',
      file_name TEXT NOT NULL,
      cover_data_url TEXT,
      play_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tracks_created_at ON tracks(created_at DESC);

    CREATE TABLE IF NOT EXISTS albums (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      cover_index INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_albums_user_id ON albums(user_id);

    CREATE TABLE IF NOT EXISTS album_tracks (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      track_id TEXT NOT NULL,
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      duration REAL NOT NULL DEFAULT 0,
      format TEXT NOT NULL DEFAULT 'AUDIO',
      position INTEGER NOT NULL DEFAULT 0,
      added_at INTEGER NOT NULL,
      UNIQUE(album_id, track_id),
      FOREIGN KEY (album_id) REFERENCES albums(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_album_tracks_album_id ON album_tracks(album_id);
  `);

  // Safe migration if existing tracks table had NOT NULL user_id or lacked uploader_name
  const cols = db.prepare('PRAGMA table_info(tracks)').all() as Array<{
    name: string;
    notnull: number;
  }>;
  const userIdCol = cols.find((c) => c.name === 'user_id');
  const hasUploaderName = cols.some((c) => c.name === 'uploader_name');

  if ((userIdCol && userIdCol.notnull === 1) || !hasUploaderName) {
    db.pragma('foreign_keys = OFF');
    const migrateTx = db.transaction(() => {
      db.exec(`
        CREATE TABLE tracks_v2 (
          id TEXT PRIMARY KEY,
          user_id TEXT,
          uploader_name TEXT NOT NULL DEFAULT 'Thành viên',
          title TEXT NOT NULL,
          artist TEXT NOT NULL,
          album TEXT NOT NULL DEFAULT '',
          duration REAL NOT NULL DEFAULT 0,
          size INTEGER NOT NULL DEFAULT 0,
          format TEXT NOT NULL DEFAULT 'AUDIO',
          mime_type TEXT NOT NULL DEFAULT 'audio/mpeg',
          file_name TEXT NOT NULL,
          cover_data_url TEXT,
          play_order INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
        );
      `);
      if (hasUploaderName) {
        db.exec(`
          INSERT INTO tracks_v2
          (id, user_id, uploader_name, title, artist, album, duration, size, format, mime_type, file_name, cover_data_url, play_order, created_at)
          SELECT id, user_id, uploader_name, title, artist, album, duration, size, format, mime_type, file_name, cover_data_url, play_order, created_at FROM tracks;
        `);
      } else {
        db.exec(`
          INSERT INTO tracks_v2
          (id, user_id, uploader_name, title, artist, album, duration, size, format, mime_type, file_name, cover_data_url, play_order, created_at)
          SELECT t.id, t.user_id, COALESCE(u.display_name, 'Thành viên'), t.title, t.artist, t.album, t.duration, t.size, t.format, t.mime_type, t.file_name, t.cover_data_url, t.play_order, t.created_at
          FROM tracks t LEFT JOIN users u ON u.id = t.user_id;
        `);
      }
      db.exec(`
        DROP TABLE tracks;
        ALTER TABLE tracks_v2 RENAME TO tracks;
        CREATE INDEX IF NOT EXISTS idx_tracks_created_at ON tracks(created_at DESC);
      `);
    });
    migrateTx();
    db.pragma('foreign_keys = ON');
  }

  sqliteInstance = db;
  cachedDataDir = dataDir;
  cachedUploadsDir = uploadsDir;
  return { db, uploadsDir };
}

export function getSqliteUploadsDir(): string {
  return ensureSqlite().uploadsDir;
}

export function resolveSafeSqliteUploadPath(fileName: string): string | null {
  const { uploadsDir } = ensureSqlite();
  const safeBase = path.basename(fileName);
  if (!safeBase || safeBase === '.' || safeBase === '..') return null;
  const resolved = path.resolve(uploadsDir, safeBase);
  if (!resolved.startsWith(uploadsDir + path.sep)) return null;
  return resolved;
}

function deleteUploadFileSafely(fileName: string): void {
  const safePath = resolveSafeSqliteUploadPath(fileName);
  if (!safePath) return;
  try {
    if (fs.existsSync(safePath)) {
      fs.unlinkSync(safePath);
    }
  } catch {
    // Ignore cleanup errors
  }
}

export class SqliteStore implements DatabaseStore {
  readonly driver = 'sqlite' as const;

  async checkHealth(): Promise<HealthCheckResult> {
    ensureSqlite();
    return {
      driver: 'sqlite',
      ok: true,
      tablesReady: true,
      bucketReady: true,
      message: 'Đang dùng cơ sở dữ liệu cục bộ SQLite (chưa cấu hình Supabase).',
    };
  }

  async findUserByEmail(email: string): Promise<UserRow | null> {
    const { db } = ensureSqlite();
    const row = db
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
    const { db } = ensureSqlite();
    const passwordHash = hashPassword(input.password);
    db.prepare(
      'INSERT INTO users (id, email, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(input.id, input.email, input.displayName, passwordHash, input.createdAt);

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
    const { db } = ensureSqlite();
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashSessionToken(token);
    const now = Date.now();
    const expiresAt = now + 1000 * 60 * 60 * 24 * 14;

    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
    db.prepare(
      'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
    ).run(tokenHash, userId, expiresAt, now);

    return { token, expiresAt };
  }

  async findUserBySessionToken(token: string): Promise<SafeUser | null> {
    if (!token || token.length < 16) return null;
    const { db } = ensureSqlite();
    const tokenHash = hashSessionToken(token);
    const now = Date.now();

    const row = db
      .prepare(
        `SELECT u.id, u.email, u.display_name, u.created_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`
      )
      .get(tokenHash, now) as
      | { id: string; email: string; display_name: string; created_at: number }
      | undefined;

    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      createdAt: row.created_at,
    };
  }

  async deleteSessionByToken(token: string): Promise<void> {
    if (!token) return;
    const { db } = ensureSqlite();
    const tokenHash = hashSessionToken(token);
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  async listTracks(viewerUserId: string | null): Promise<ClientTrackDto[]> {
    const { db } = ensureSqlite();
    const rows = db
      .prepare(
        `SELECT id, user_id, uploader_name, title, artist, album, duration, size, format, mime_type, file_name, cover_data_url, play_order, created_at
         FROM tracks
         ORDER BY created_at DESC`
      )
      .all() as TrackRow[];

    return rows.map((row, idx) => ({
      id: row.id,
      title: row.title,
      artist: row.artist,
      album: row.album,
      duration: row.duration,
      size: row.size,
      format: row.format,
      addedAt: row.created_at,
      order: idx,
      coverDataUrl: row.cover_data_url ?? undefined,
      objectUrl: `/api/tracks/${encodeURIComponent(row.id)}/audio`,
      uploaderName: row.uploader_name || 'Thành viên',
      isOwner: Boolean(viewerUserId && row.user_id === viewerUserId),
    }));
  }

  async getNextTrackOrder(): Promise<number> {
    const { db } = ensureSqlite();
    const row = db
      .prepare('SELECT COALESCE(MAX(play_order), -1) as maxOrder FROM tracks')
      .get() as { maxOrder: number };
    return row.maxOrder + 1;
  }

  async createSignedUploadTargets(): Promise<null> {
    return null;
  }

  async insertTracks(
    items: StoredTrackInput[],
    viewerUserId: string | null
  ): Promise<ClientTrackDto[]> {
    const { db, uploadsDir } = ensureSqlite();
    const inserted: ClientTrackDto[] = [];

    const tx = db.transaction(() => {
      const stmt = db.prepare(
        `INSERT INTO tracks
         (id, user_id, uploader_name, title, artist, album, duration, size, format, mime_type, file_name, cover_data_url, play_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const item of items) {
        if (item.tempFilePath) {
          const targetPath = path.resolve(uploadsDir, path.basename(item.fileName));
          if (targetPath !== path.resolve(item.tempFilePath)) {
            fs.copyFileSync(item.tempFilePath, targetPath);
            fs.unlinkSync(item.tempFilePath);
          }
        }

        stmt.run(
          item.id,
          item.userId,
          item.uploaderName,
          item.title,
          item.artist,
          item.album,
          item.duration,
          item.size,
          item.format,
          item.mimeType,
          path.basename(item.fileName),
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
          uploaderName: item.uploaderName,
          isOwner: Boolean(viewerUserId && item.userId === viewerUserId),
        });
      }
    });

    tx();
    return inserted;
  }

  async getTrackAudioInfo(
    trackId: string
  ): Promise<{ fileName: string; mimeType: string; size: number } | null> {
    const { db } = ensureSqlite();
    const row = db
      .prepare('SELECT file_name, mime_type, size FROM tracks WHERE id = ?')
      .get(trackId) as
      | { file_name: string; mime_type: string; size: number }
      | undefined;

    if (!row) return null;
    const safePath = resolveSafeSqliteUploadPath(row.file_name);
    if (!safePath || !fs.existsSync(safePath)) return null;

    return {
      fileName: row.file_name,
      mimeType: row.mime_type || 'audio/mpeg',
      size: row.size,
    };
  }

  async getSupabaseAudioSignedUrl(): Promise<string | null> {
    return null;
  }

  async deleteTrack(
    trackId: string,
    userId: string
  ): Promise<'deleted' | 'not_found' | 'forbidden'> {
    const { db } = ensureSqlite();
    const row = db
      .prepare('SELECT user_id, file_name FROM tracks WHERE id = ?')
      .get(trackId) as { user_id: string | null; file_name: string } | undefined;

    if (!row) return 'not_found';
    if (row.user_id !== userId) return 'forbidden';

    const tx = db.transaction(() => {
      db.prepare('DELETE FROM album_tracks WHERE track_id = ?').run(trackId);
      db.prepare('DELETE FROM tracks WHERE id = ? AND user_id = ?').run(trackId, userId);
    });
    tx();

    deleteUploadFileSafely(row.file_name);
    return 'deleted';
  }

  async listAlbums(userId: string): Promise<ClientAlbumDto[]> {
    const { db } = ensureSqlite();
    const albums = db
      .prepare(
        `SELECT id, user_id, title, description, cover_index, created_at
         FROM albums
         WHERE user_id = ?
         ORDER BY created_at DESC`
      )
      .all(userId) as AlbumRow[];

    const tracks = db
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
    trackIds: string[];
  }): Promise<ClientAlbumDto | null> {
    const { db } = ensureSqlite();
    const tx = db.transaction(() => {
      db.prepare(
        'INSERT INTO albums (id, user_id, title, description, cover_index, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(input.id, input.userId, input.title, input.description, input.coverIndex, input.createdAt);

      const lookupStmt = db.prepare(
        'SELECT id, title, artist, duration, format FROM tracks WHERE id = ?'
      );
      const insertStmt = db.prepare(
        `INSERT OR IGNORE INTO album_tracks
         (id, album_id, user_id, track_id, title, artist, duration, format, position, added_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      const uniqueIds = Array.from(new Set(input.trackIds)).slice(0, 200);
      uniqueIds.forEach((tid, idx) => {
        const sharedTrack = lookupStmt.get(tid) as
          | { id: string; title: string; artist: string; duration: number; format: string }
          | undefined;
        if (!sharedTrack) return;

        insertStmt.run(
          crypto.randomUUID(),
          input.id,
          input.userId,
          sharedTrack.id,
          sharedTrack.title,
          sharedTrack.artist,
          sharedTrack.duration,
          sharedTrack.format,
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
    const { db } = ensureSqlite();
    const result = db
      .prepare('DELETE FROM albums WHERE id = ? AND user_id = ?')
      .run(albumId, userId);
    return result.changes > 0;
  }

  async addTrackToAlbum(input: {
    albumId: string;
    userId: string;
    trackId: string;
  }): Promise<{ status: 'ok'; album: ClientAlbumDto } | { status: 'not_found' | 'conflict' }> {
    const { db } = ensureSqlite();
    const album = db
      .prepare('SELECT id FROM albums WHERE id = ? AND user_id = ?')
      .get(input.albumId, input.userId) as { id: string } | undefined;

    if (!album) return { status: 'not_found' };

    const sharedTrack = db
      .prepare('SELECT id, title, artist, duration, format FROM tracks WHERE id = ?')
      .get(input.trackId) as
      | { id: string; title: string; artist: string; duration: number; format: string }
      | undefined;

    if (!sharedTrack) return { status: 'not_found' };

    const existing = db
      .prepare('SELECT id FROM album_tracks WHERE album_id = ? AND track_id = ?')
      .get(input.albumId, input.trackId) as { id: string } | undefined;

    if (existing) return { status: 'conflict' };

    const maxPosRow = db
      .prepare('SELECT COALESCE(MAX(position), -1) as maxPos FROM album_tracks WHERE album_id = ?')
      .get(input.albumId) as { maxPos: number };

    db.prepare(
      `INSERT INTO album_tracks
       (id, album_id, user_id, track_id, title, artist, duration, format, position, added_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      input.albumId,
      input.userId,
      sharedTrack.id,
      sharedTrack.title,
      sharedTrack.artist,
      sharedTrack.duration,
      sharedTrack.format,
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
    const { db } = ensureSqlite();
    const result = db
      .prepare('DELETE FROM album_tracks WHERE album_id = ? AND track_id = ? AND user_id = ?')
      .run(albumId, trackId, userId);

    if (result.changes === 0) return null;

    const albums = await this.listAlbums(userId);
    return albums.find((a) => a.id === albumId) ?? null;
  }
}

void cachedDataDir;
