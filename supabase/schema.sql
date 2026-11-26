-- Chạy tệp SQL này trong Supabase SQL Editor của dự án bạn
-- để tạo hoặc cập nhật toàn bộ bảng và bucket lưu trữ cho ứng dụng Sóng Nhạc.

CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON public.sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON public.sessions(expires_at);

CREATE TABLE IF NOT EXISTS public.tracks (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  uploader_name TEXT NOT NULL DEFAULT 'Thành viên',
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  album TEXT NOT NULL DEFAULT '',
  duration DOUBLE PRECISION NOT NULL DEFAULT 0,
  size BIGINT NOT NULL DEFAULT 0,
  format TEXT NOT NULL DEFAULT 'AUDIO',
  mime_type TEXT NOT NULL DEFAULT 'audio/mpeg',
  file_name TEXT NOT NULL,
  cover_data_url TEXT,
  play_order INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);

-- Nâng cấp an toàn nếu bảng tracks đã tồn tại từ phiên bản trước
ALTER TABLE public.tracks ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.tracks ADD COLUMN IF NOT EXISTS uploader_name TEXT NOT NULL DEFAULT 'Thành viên';

CREATE INDEX IF NOT EXISTS idx_tracks_user_order ON public.tracks(user_id, play_order);
CREATE INDEX IF NOT EXISTS idx_tracks_created_at ON public.tracks(created_at DESC);

CREATE TABLE IF NOT EXISTS public.albums (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  cover_index INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_albums_user_id ON public.albums(user_id);

CREATE TABLE IF NOT EXISTS public.album_tracks (
  id TEXT PRIMARY KEY,
  album_id TEXT NOT NULL REFERENCES public.albums(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  track_id TEXT NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  duration DOUBLE PRECISION NOT NULL DEFAULT 0,
  format TEXT NOT NULL DEFAULT 'AUDIO',
  position INTEGER NOT NULL DEFAULT 0,
  added_at BIGINT NOT NULL,
  UNIQUE(album_id, track_id)
);

CREATE INDEX IF NOT EXISTS idx_album_tracks_album_id ON public.album_tracks(album_id);

-- Tạo private storage bucket cho tệp âm thanh
INSERT INTO storage.buckets (id, name, public)
VALUES ('songnhac-audio', 'songnhac-audio', false)
ON CONFLICT (id) DO NOTHING;

-- Bật Row Level Security trên toàn bộ bảng (server dùng Service Role Key để truy vấn an toàn)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tracks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.albums ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.album_tracks ENABLE ROW LEVEL SECURITY;
