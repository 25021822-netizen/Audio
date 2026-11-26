import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { deleteUploadFileSafely, resolveSafeUploadPath, uploadsDir, type SafeUser } from './server/db.ts';
import { getStore, type StoredTrackInput } from './server/store.ts';

interface AuthenticatedRequest extends Request {
  user?: SafeUser;
  authSource?: 'bearer' | 'cookie';
  sessionToken?: string;
}

const SESSION_COOKIE_NAME = 'songnhac_session';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_AUDIO_EXTS = new Set([
  '.mp3',
  '.wav',
  '.flac',
  '.ogg',
  '.oga',
  '.m4a',
  '.aac',
  '.opus',
  '.webm',
  '.weba',
]);
const SAFE_COVER_DATA_URL_REGEX = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_AUDIO_EXTS.has(ext) ? ext : '.audio';
    cb(null, `${crypto.randomUUID()}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 50 * 1024 * 1024,
    files: 30,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const isAudioMime = file.mimetype.startsWith('audio/');
    if (isAudioMime || ALLOWED_AUDIO_EXTS.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Định dạng tệp không phải âm thanh hợp lệ.'));
    }
  },
});

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;

  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

function setSessionCookie(req: Request, res: Response, token: string, expiresAt: number): void {
  const maxAgeSec = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function extractAuthContext(req: AuthenticatedRequest): {
  token: string | null;
  source: 'bearer' | 'cookie' | null;
} {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const bearerToken = authHeader.slice(7).trim();
    if (bearerToken) {
      return { token: bearerToken, source: 'bearer' };
    }
  }

  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }

  return { token: null, source: null };
}

async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const { token, source } = extractAuthContext(req);
  if (!token || !source) {
    res.status(401).json({ error: 'Bạn cần đăng nhập để thực hiện thao tác này.' });
    return;
  }

  const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
  if (source === 'cookie' && isMutating) {
    const requestedWith = req.headers['x-requested-with'];
    if (requestedWith !== 'SongNhacClient') {
      res.status(403).json({ error: 'Yêu cầu không hợp lệ.' });
      return;
    }
  }

  try {
    const user = await getStore().findUserBySessionToken(token);
    if (!user) {
      res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' });
      return;
    }

    req.user = user;
    req.authSource = source;
    req.sessionToken = token;
    next();
  } catch {
    res.status(500).json({ error: 'Không thể xác thực phiên đăng nhập.' });
  }
}

async function startServer(): Promise<void> {
  const app = express();
  const store = getStore();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));

  // Auth: Register
  app.post('/api/auth/register', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        email?: unknown;
        password?: unknown;
        displayName?: unknown;
      };

      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const displayName =
        typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 60) : '';

      if (!EMAIL_REGEX.test(email) || email.length > 120) {
        res.status(400).json({ error: 'Địa chỉ email không hợp lệ.' });
        return;
      }
      if (displayName.length < 2) {
        res.status(400).json({ error: 'Tên hiển thị cần tối thiểu 2 ký tự.' });
        return;
      }
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({ error: 'Mật khẩu cần từ 6 đến 128 ký tự.' });
        return;
      }

      const existing = await store.findUserByEmail(email);
      if (existing) {
        res.status(409).json({ error: 'Email này đã được đăng ký tài khoản.' });
        return;
      }

      const userId = crypto.randomUUID();
      const now = Date.now();
      const user = await store.createUser({
        id: userId,
        email,
        displayName,
        password,
        createdAt: now,
      });

      const { token, expiresAt } = await store.createSession(userId);
      setSessionCookie(req, res, token, expiresAt);

      res.status(201).json({ token, user });
    } catch {
      res.status(500).json({ error: 'Không thể tạo tài khoản lúc này. Vui lòng thử lại.' });
    }
  });

  // Auth: Login
  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      const body = req.body as { email?: unknown; password?: unknown };
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';

      if (!EMAIL_REGEX.test(email) || !password) {
        res.status(400).json({ error: 'Vui lòng nhập đầy đủ email và mật khẩu.' });
        return;
      }

      const user = await store.verifyUserLogin(email, password);
      if (!user) {
        res.status(401).json({ error: 'Email hoặc mật khẩu không chính xác.' });
        return;
      }

      const { token, expiresAt } = await store.createSession(user.id);
      setSessionCookie(req, res, token, expiresAt);

      res.json({ token, user });
    } catch {
      res.status(500).json({ error: 'Không thể đăng nhập lúc này. Vui lòng thử lại.' });
    }
  });

  // Auth: Session check
  app.get('/api/auth/me', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { token } = extractAuthContext(req);
      if (!token) {
        res.json({ user: null });
        return;
      }

      const user = await store.findUserBySessionToken(token);
      if (!user) {
        clearSessionCookie(req, res);
        res.json({ user: null });
        return;
      }

      res.json({ user, token });
    } catch {
      res.json({ user: null });
    }
  });

  // Auth: Logout
  app.post('/api/auth/logout', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { token, source } = extractAuthContext(req);
      if (source === 'cookie' && req.headers['x-requested-with'] !== 'SongNhacClient') {
        res.status(403).json({ error: 'Yêu cầu không hợp lệ.' });
        return;
      }
      if (token) {
        await store.deleteSessionByToken(token);
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch {
      clearSessionCookie(req, res);
      res.json({ ok: true });
    }
  });

  // Tracks: List all tracks for authenticated user
  app.get('/api/tracks', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const tracks = await store.listTracks(req.user!.id);
      res.json({ tracks });
    } catch {
      res.status(500).json({ error: 'Không thể tải danh sách bài hát.' });
    }
  });

  // Tracks: Upload audio files
  app.post(
    '/api/tracks',
    requireAuth,
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      upload.array('files', 30)(req, res, (err: unknown) => {
        if (err) {
          const message =
            err instanceof Error ? err.message : 'Không thể tải tệp âm thanh lên máy chủ.';
          res.status(400).json({ error: message });
          return;
        }
        next();
      });
    },
    async (req: AuthenticatedRequest, res: Response) => {
      const uploadedFiles = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (uploadedFiles.length === 0) {
        res.status(400).json({ error: 'Vui lòng chọn ít nhất một tệp âm thanh.' });
        return;
      }

      let metaList: Array<Record<string, unknown>> = [];
      const rawMeta = (req.body as { metadata?: unknown })?.metadata;
      if (typeof rawMeta === 'string') {
        try {
          const parsed = JSON.parse(rawMeta) as unknown;
          if (Array.isArray(parsed)) {
            metaList = parsed as Array<Record<string, unknown>>;
          }
        } catch {
          metaList = [];
        }
      }

      try {
        const userId = req.user!.id;
        const baseOrder = await store.getNextTrackOrder(userId);
        const now = Date.now();

        const items: StoredTrackInput[] = uploadedFiles.map((file, idx) => {
          const meta = metaList[idx] ?? {};
          const fallbackName = path.basename(file.originalname, path.extname(file.originalname));
          const title =
            typeof meta.title === 'string' && meta.title.trim()
              ? meta.title.trim().slice(0, 160)
              : fallbackName.slice(0, 160) || 'Bản nhạc';
          const artist =
            typeof meta.artist === 'string' && meta.artist.trim()
              ? meta.artist.trim().slice(0, 120)
              : 'Nghệ sĩ chưa rõ';
          const album =
            typeof meta.album === 'string' && meta.album.trim()
              ? meta.album.trim().slice(0, 120)
              : 'Tải lên tài khoản';
          const duration =
            typeof meta.duration === 'number' && Number.isFinite(meta.duration)
              ? Math.max(0, meta.duration)
              : 0;
          const extFormat = path.extname(file.originalname).replace('.', '').toUpperCase();
          const format =
            typeof meta.format === 'string' && meta.format.trim()
              ? meta.format.trim().slice(0, 16)
              : extFormat || 'AUDIO';

          let coverDataUrl: string | null = null;
          if (
            typeof meta.coverDataUrl === 'string' &&
            meta.coverDataUrl.length <= 350000 &&
            SAFE_COVER_DATA_URL_REGEX.test(meta.coverDataUrl)
          ) {
            coverDataUrl = meta.coverDataUrl;
          }

          return {
            id: crypto.randomUUID(),
            userId,
            title,
            artist,
            album,
            duration,
            size: file.size,
            format,
            mimeType: file.mimetype.startsWith('audio/') ? file.mimetype : 'audio/mpeg',
            tempFilePath: file.path,
            fileName: file.filename,
            coverDataUrl,
            playOrder: baseOrder + idx,
            createdAt: now + idx,
          };
        });

        const insertedTracks = await store.insertTracks(items);
        res.status(201).json({ tracks: insertedTracks });
      } catch {
        for (const file of uploadedFiles) {
          deleteUploadFileSafely(file.filename);
        }
        res.status(500).json({ error: 'Không thể lưu bài hát vào cơ sở dữ liệu.' });
      }
    }
  );

  // Tracks: Stream audio with HTTP Range support (Supabase Storage or local disk)
  app.get('/api/tracks/:id/audio', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const trackId = typeof req.params.id === 'string' ? req.params.id : '';
      const info = await store.getTrackAudioInfo(trackId, req.user!.id);
      if (!info) {
        res.status(404).json({ error: 'Không tìm thấy bài hát.' });
        return;
      }

      if (store.driver === 'supabase') {
        const signedUrl = await store.getSupabaseAudioSignedUrl(info.fileName);
        if (!signedUrl) {
          res.status(404).json({ error: 'Không tìm thấy tệp âm thanh.' });
          return;
        }

        const headers = new Headers();
        if (typeof req.headers.range === 'string') {
          headers.set('Range', req.headers.range);
        }

        const upstream = await fetch(signedUrl, { headers });
        if (!upstream.ok && upstream.status !== 206) {
          res.status(404).json({ error: 'Không thể đọc tệp âm thanh.' });
          return;
        }

        res.status(upstream.status);
        res.setHeader('Content-Type', upstream.headers.get('content-type') || info.mimeType);
        res.setHeader('Accept-Ranges', 'bytes');
        const contentRange = upstream.headers.get('content-range');
        if (contentRange) res.setHeader('Content-Range', contentRange);
        const contentLength = upstream.headers.get('content-length');
        if (contentLength) res.setHeader('Content-Length', contentLength);
        res.setHeader('Cache-Control', 'private, max-age=3600');

        if (upstream.body) {
          Readable.fromWeb(upstream.body as unknown as NodeReadableStream<Uint8Array>).pipe(res);
        } else {
          res.end();
        }
        return;
      }

      const filePath = resolveSafeUploadPath(info.fileName);
      if (!filePath || !fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Tệp âm thanh không tồn tại.' });
        return;
      }

      const stat = fs.statSync(filePath);
      const totalSize = stat.size;
      const range = req.headers.range;

      if (range) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(range.trim());
        if (!match) {
          res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
          return;
        }

        const start = parseInt(match[1], 10);
        const end = match[2] ? Math.min(parseInt(match[2], 10), totalSize - 1) : totalSize - 1;

        if (start >= totalSize || start > end) {
          res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
          return;
        }

        const chunkSize = end - start + 1;
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${totalSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': chunkSize,
          'Content-Type': info.mimeType,
          'Cache-Control': 'private, max-age=3600',
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          'Accept-Ranges': 'bytes',
          'Content-Length': totalSize,
          'Content-Type': info.mimeType,
          'Cache-Control': 'private, max-age=3600',
        });
        fs.createReadStream(filePath).pipe(res);
      }
    } catch {
      res.status(500).json({ error: 'Không thể phát tệp âm thanh.' });
    }
  });

  // Tracks: Reorder playlist
  app.patch('/api/tracks/reorder', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = req.body as { orderedIds?: unknown };
      if (!Array.isArray(body.orderedIds)) {
        res.status(400).json({ error: 'Danh sách thứ tự không hợp lệ.' });
        return;
      }

      const orderedIds = body.orderedIds.filter((id): id is string => typeof id === 'string');
      await store.reorderTracks(req.user!.id, orderedIds);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Không thể cập nhật thứ tự phát.' });
    }
  });

  // Tracks: Delete single track
  app.delete('/api/tracks/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const trackId = typeof req.params.id === 'string' ? req.params.id : '';
      const deleted = await store.deleteTrack(trackId, req.user!.id);
      if (!deleted) {
        res.status(404).json({ error: 'Không tìm thấy bài hát.' });
        return;
      }
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Không thể xóa bài hát.' });
    }
  });

  // Tracks: Clear all tracks
  app.delete('/api/tracks', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      await store.clearTracks(req.user!.id);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Không thể xóa danh sách bài hát.' });
    }
  });

  // Albums: List all albums
  app.get('/api/albums', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const albums = await store.listAlbums(req.user!.id);
      res.json({ albums });
    } catch {
      res.status(500).json({ error: 'Không thể tải danh sách album.' });
    }
  });

  // Albums: Create album
  app.post('/api/albums', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = req.body as {
        title?: unknown;
        description?: unknown;
        coverIndex?: unknown;
        tracks?: unknown;
      };

      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 100) : '';
      const description =
        typeof body.description === 'string' ? body.description.trim().slice(0, 300) : '';
      const coverIndex =
        typeof body.coverIndex === 'number' && Number.isInteger(body.coverIndex)
          ? Math.max(0, Math.min(1, body.coverIndex))
          : 0;

      if (title.length < 1) {
        res.status(400).json({ error: 'Tên album không được để trống.' });
        return;
      }

      const initialTracks = Array.isArray(body.tracks)
        ? body.tracks
            .slice(0, 200)
            .map((raw) => {
              if (!raw || typeof raw !== 'object') return null;
              const item = raw as Record<string, unknown>;
              const trackId =
                typeof item.trackId === 'string' ? item.trackId.trim().slice(0, 120) : '';
              if (!trackId) return null;
              return {
                trackId,
                title:
                  typeof item.title === 'string' ? item.title.trim().slice(0, 160) : 'Bản nhạc',
                artist:
                  typeof item.artist === 'string'
                    ? item.artist.trim().slice(0, 120)
                    : 'Nghệ sĩ chưa rõ',
                duration:
                  typeof item.duration === 'number' && Number.isFinite(item.duration)
                    ? Math.max(0, item.duration)
                    : 0,
                format:
                  typeof item.format === 'string' ? item.format.trim().slice(0, 20) : 'AUDIO',
              };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null)
        : [];

      const created = await store.createAlbum({
        id: crypto.randomUUID(),
        userId: req.user!.id,
        title,
        description,
        coverIndex,
        createdAt: Date.now(),
        tracks: initialTracks,
      });

      res.status(201).json({ album: created });
    } catch {
      res.status(500).json({ error: 'Không thể tạo album mới.' });
    }
  });

  // Albums: Delete album
  app.delete('/api/albums/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const albumId = typeof req.params.id === 'string' ? req.params.id : '';
      const deleted = await store.deleteAlbum(albumId, req.user!.id);
      if (!deleted) {
        res.status(404).json({ error: 'Không tìm thấy album.' });
        return;
      }
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Không thể xóa album.' });
    }
  });

  // Albums: Add track to album
  app.post(
    '/api/albums/:id/tracks',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const albumId = typeof req.params.id === 'string' ? req.params.id : '';
        const body = req.body as Record<string, unknown>;
        const trackId = typeof body.trackId === 'string' ? body.trackId.trim().slice(0, 120) : '';
        if (!trackId) {
          res.status(400).json({ error: 'Thiếu mã bài hát.' });
          return;
        }

        const result = await store.addTrackToAlbum({
          albumId,
          userId: req.user!.id,
          trackId,
          title: typeof body.title === 'string' ? body.title.trim().slice(0, 160) : 'Bản nhạc',
          artist:
            typeof body.artist === 'string' ? body.artist.trim().slice(0, 120) : 'Nghệ sĩ chưa rõ',
          duration:
            typeof body.duration === 'number' && Number.isFinite(body.duration)
              ? Math.max(0, body.duration)
              : 0,
          format: typeof body.format === 'string' ? body.format.trim().slice(0, 20) : 'AUDIO',
        });

        if (result.status === 'ok') {
          res.status(201).json({ album: result.album });
          return;
        }
        if (result.status === 'conflict') {
          res.status(409).json({ error: 'Bài hát này đã có trong album.' });
          return;
        }
        res.status(404).json({ error: 'Không tìm thấy album.' });
      } catch {
        res.status(500).json({ error: 'Không thể thêm bài hát vào album.' });
      }
    }
  );

  // Albums: Remove track from album
  app.delete(
    '/api/albums/:id/tracks/:trackId',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const albumId = typeof req.params.id === 'string' ? req.params.id : '';
        const trackId = typeof req.params.trackId === 'string' ? req.params.trackId : '';
        const updated = await store.removeTrackFromAlbum(albumId, trackId, req.user!.id);
        if (!updated) {
          res.status(404).json({ error: 'Không tìm thấy bài hát trong album.' });
          return;
        }
        res.json({ album: updated });
      } catch {
        res.status(500).json({ error: 'Không thể gỡ bài hát khỏi album.' });
      }
    }
  );

  const isProduction = process.env.NODE_ENV === 'production';
  if (!isProduction) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Not found');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Song Nhac server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
