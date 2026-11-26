import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { getStore, type StoredTrackInput } from './store.ts';

export interface SafeUser {
  id: string;
  email: string;
  displayName: string;
  createdAt: number;
}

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

// Use OS temp dir lazily inside multer so module import never creates directories on read-only Vercel root
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, os.tmpdir());
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ALLOWED_AUDIO_EXTS.has(ext) ? ext : '.audio';
      cb(null, `songnhac-${crypto.randomUUID()}${safeExt}`);
    },
  }),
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
    const store = await getStore();
    const user = await store.findUserBySessionToken(token);
    if (!user) {
      res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' });
      return;
    }

    req.user = user;
    req.authSource = source;
    req.sessionToken = token;
    next();
  } catch (err) {
    res.status(503).json({
      error: err instanceof Error ? err.message : 'Không thể kết nối cơ sở dữ liệu.',
    });
  }
}

export function createExpressApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  // Auth: Register
  app.post('/api/auth/register', async (req: Request, res: Response) => {
    try {
      const store = await getStore();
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
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error && err.message.includes('SUPABASE_')
            ? err.message
            : 'Không thể tạo tài khoản lúc này. Vui lòng thử lại.',
      });
    }
  });

  // Auth: Login
  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      const store = await getStore();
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
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error && err.message.includes('SUPABASE_')
            ? err.message
            : 'Không thể đăng nhập lúc này. Vui lòng thử lại.',
      });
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

      const store = await getStore();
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
        const store = await getStore();
        await store.deleteSessionByToken(token);
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch {
      clearSessionCookie(req, res);
      res.json({ ok: true });
    }
  });

  // Tracks: List
  app.get('/api/tracks', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const store = await getStore();
      const tracks = await store.listTracks(req.user!.id);
      res.json({ tracks });
    } catch {
      res.status(500).json({ error: 'Không thể tải danh sách bài hát.' });
    }
  });

  // Tracks: Request direct signed upload URLs (bypasses Vercel 4.5MB limit for Supabase)
  app.post('/api/tracks/upload-url', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const store = await getStore();
      const body = req.body as { files?: unknown };
      if (!Array.isArray(body.files) || body.files.length === 0) {
        res.status(400).json({ error: 'Danh sách tệp không hợp lệ.' });
        return;
      }

      const sanitized = body.files.slice(0, 30).map((raw) => {
        const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
        const name = typeof item.fileName === 'string' ? item.fileName : '';
        const ext = path.extname(name).toLowerCase();
        return {
          ext: ALLOWED_AUDIO_EXTS.has(ext) ? ext : '.mp3',
        };
      });

      const targets = await store.createSignedUploadTargets(req.user!.id, sanitized);
      if (!targets) {
        res.json({ mode: 'proxy', uploads: [] });
        return;
      }

      res.json({ mode: 'direct', uploads: targets });
    } catch {
      res.status(500).json({ error: 'Không thể khởi tạo phiên tải lên.' });
    }
  });

  // Tracks: Finalize direct uploads into database
  app.post('/api/tracks/complete', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const store = await getStore();
      const body = req.body as { tracks?: unknown };
      if (!Array.isArray(body.tracks) || body.tracks.length === 0) {
        res.status(400).json({ error: 'Thiếu dữ liệu bài hát.' });
        return;
      }

      const userId = req.user!.id;
      const baseOrder = await store.getNextTrackOrder(userId);
      const now = Date.now();

      const items: StoredTrackInput[] = [];
      body.tracks.slice(0, 30).forEach((raw, idx) => {
        if (!raw || typeof raw !== 'object') return;
        const item = raw as Record<string, unknown>;
        const storagePath = typeof item.storagePath === 'string' ? item.storagePath : '';
        // Enforce user-owned storage prefix
        if (!storagePath.startsWith(`${userId}/`) || storagePath.includes('..')) {
          return;
        }

        const id =
          typeof item.id === 'string' && /^[0-9a-f-]{36}$/i.test(item.id)
            ? item.id
            : crypto.randomUUID();
        const title =
          typeof item.title === 'string' && item.title.trim()
            ? item.title.trim().slice(0, 160)
            : 'Bản nhạc';
        const artist =
          typeof item.artist === 'string' && item.artist.trim()
            ? item.artist.trim().slice(0, 120)
            : 'Nghệ sĩ chưa rõ';
        const album =
          typeof item.album === 'string' && item.album.trim()
            ? item.album.trim().slice(0, 120)
            : 'Tải lên tài khoản';
        const duration =
          typeof item.duration === 'number' && Number.isFinite(item.duration)
            ? Math.max(0, item.duration)
            : 0;
        const size =
          typeof item.size === 'number' && Number.isFinite(item.size)
            ? Math.max(0, Math.round(item.size))
            : 0;
        const format =
          typeof item.format === 'string' && item.format.trim()
            ? item.format.trim().slice(0, 16)
            : 'AUDIO';
        const mimeType =
          typeof item.mimeType === 'string' && item.mimeType.startsWith('audio/')
            ? item.mimeType
            : 'audio/mpeg';

        let coverDataUrl: string | null = null;
        if (
          typeof item.coverDataUrl === 'string' &&
          item.coverDataUrl.length <= 350000 &&
          SAFE_COVER_DATA_URL_REGEX.test(item.coverDataUrl)
        ) {
          coverDataUrl = item.coverDataUrl;
        }

        items.push({
          id,
          userId,
          title,
          artist,
          album,
          duration,
          size,
          format,
          mimeType,
          tempFilePath: '',
          fileName: storagePath,
          coverDataUrl,
          playOrder: baseOrder + idx,
          createdAt: now + idx,
        });
      });

      if (items.length === 0) {
        res.status(400).json({ error: 'Dữ liệu bài hát không hợp lệ.' });
        return;
      }

      const insertedTracks = await store.insertTracks(items);
      res.status(201).json({ tracks: insertedTracks });
    } catch {
      res.status(500).json({ error: 'Không thể lưu thông tin bài hát.' });
    }
  });

  // Tracks: Multipart fallback upload (local SQLite mode or small files)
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
        const store = await getStore();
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
          if (fs.existsSync(file.path)) {
            try {
              fs.unlinkSync(file.path);
            } catch {
              // Ignore cleanup errors
            }
          }
        }
        res.status(500).json({ error: 'Không thể lưu bài hát vào cơ sở dữ liệu.' });
      }
    }
  );

  // Tracks: Stream audio (redirects to signed CDN URL on Supabase, or streams local disk on SQLite)
  app.get('/api/tracks/:id/audio', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const store = await getStore();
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
        res.redirect(302, signedUrl);
        return;
      }

      const { resolveSafeSqliteUploadPath } = await import('./sqliteStore.ts');
      const filePath = resolveSafeSqliteUploadPath(info.fileName);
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
      const store = await getStore();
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
      const store = await getStore();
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
      const store = await getStore();
      await store.clearTracks(req.user!.id);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Không thể xóa danh sách bài hát.' });
    }
  });

  // Albums: List
  app.get('/api/albums', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const store = await getStore();
      const albums = await store.listAlbums(req.user!.id);
      res.json({ albums });
    } catch {
      res.status(500).json({ error: 'Không thể tải danh sách album.' });
    }
  });

  // Albums: Create
  app.post('/api/albums', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const store = await getStore();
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

  // Albums: Delete
  app.delete('/api/albums/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const store = await getStore();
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

  // Albums: Add track
  app.post(
    '/api/albums/:id/tracks',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const store = await getStore();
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

  // Albums: Remove track
  app.delete(
    '/api/albums/:id/tracks/:trackId',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const store = await getStore();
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

  return app;
}
