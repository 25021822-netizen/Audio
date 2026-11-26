import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, Music, Upload, X } from 'lucide-react';
import { formatFileSize, formatTime } from '../utils/audioMetadata';
import { CoverArtwork } from './CoverArtwork';

export interface PendingUploadItem {
  key: string;
  file: File;
  tempUrl: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  format: string;
  coverDataUrl?: string;
}

interface UploadMetadataModalProps {
  isOpen: boolean;
  items: PendingUploadItem[];
  isSubmitting: boolean;
  onCancel: () => void;
  onConfirm: (finalItems: PendingUploadItem[]) => Promise<void>;
}

export function UploadMetadataModal({
  isOpen,
  items,
  isSubmitting,
  onCancel,
  onConfirm,
}: UploadMetadataModalProps) {
  const [drafts, setDrafts] = useState<PendingUploadItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setDrafts(items.map((item) => ({ ...item })));
      setError(null);
    }
  }, [isOpen, items]);

  useEffect(() => {
    if (!isOpen || isSubmitting) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, isSubmitting, onCancel]);

  if (!isOpen || drafts.length === 0) return null;

  const isSingle = drafts.length === 1;

  const updateDraft = (
    key: string,
    field: 'title' | 'artist' | 'album',
    value: string
  ) => {
    setDrafts((prev) =>
      prev.map((item) => (item.key === key ? { ...item, [field]: value } : item))
    );
  };

  const applyFirstArtistToAll = () => {
    const firstArtist = drafts[0]?.artist.trim();
    if (!firstArtist) {
      setError('Vui lòng nhập tên tác giả ở bài đầu tiên trước khi áp dụng cho tất cả.');
      return;
    }
    setError(null);
    setDrafts((prev) => prev.map((item) => ({ ...item, artist: firstArtist })));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    for (let i = 0; i < drafts.length; i++) {
      const item = drafts[i];
      if (!item.title.trim()) {
        setError(
          isSingle
            ? 'Vui lòng nhập tên bài hát.'
            : `Vui lòng nhập tên bài hát cho tệp số ${i + 1} (${item.file.name}).`
        );
        return;
      }
      if (!item.artist.trim()) {
        setError(
          isSingle
            ? 'Vui lòng nhập tên tác giả / nghệ sĩ.'
            : `Vui lòng nhập tên tác giả cho bài "${item.title.trim()}".`
        );
        return;
      }
    }

    const sanitized = drafts.map((item) => ({
      ...item,
      title: item.title.trim().slice(0, 160),
      artist: item.artist.trim().slice(0, 120),
      album: item.album.trim().slice(0, 120) || 'Tải lên từ thiết bị',
    }));

    try {
      await onConfirm(sanitized);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải bài hát lên.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-meta-title"
      onClick={() => {
        if (!isSubmitting) onCancel();
      }}
    >
      <div
        className={`w-full ${
          isSingle ? 'max-w-lg' : 'max-w-2xl'
        } bg-[#16181D] border border-white/[0.1] rounded-xl p-6 space-y-5 max-h-[90vh] flex flex-col`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 pb-3 border-b border-white/[0.08] shrink-0">
          <div>
            <h2 id="upload-meta-title" className="text-lg font-semibold text-[#F4F4F5] font-display">
              {isSingle
                ? 'Nhập thông tin bài hát'
                : `Nhập thông tin ${drafts.length} bài hát tải lên`}
            </h2>
            <p className="text-xs text-[#9CA3AF] mt-0.5">
              Xác nhận tên bài hát và tác giả trước khi đưa vào danh sách phát.
            </p>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onCancel}
            aria-label="Hủy tải nhạc lên"
            className="w-10 h-10 inline-flex items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F4F4F5] hover:bg-white/[0.06] disabled:opacity-40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 text-xs text-[#FCA5A5] bg-[#DC2626]/10 border border-[#DC2626]/30 rounded-lg px-3.5 py-2.5 shrink-0"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 overflow-y-auto studio-scroll pr-1">
          {isSingle ? (
            <>
              <div className="flex items-center gap-3.5 p-3 rounded-lg bg-[#111317] border border-white/[0.07]">
                <div className="w-12 h-12 shrink-0">
                  <CoverArtwork
                    src={drafts[0].coverDataUrl}
                    alt={drafts[0].file.name}
                    fallbackIndex={0}
                    size="sm"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-[#F4F4F5] truncate">
                    {drafts[0].file.name}
                  </p>
                  <div className="flex items-center gap-1.5 text-[11px] text-[#9CA3AF] font-mono-tabular mt-0.5">
                    <span>{drafts[0].format}</span>
                    {drafts[0].duration > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatTime(drafts[0].duration)}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{formatFileSize(drafts[0].file.size)}</span>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="upload-track-title"
                  className="block text-xs font-medium text-[#D1D5DB]"
                >
                  Tên bài hát <span className="text-[#E5A93C]">*</span>
                </label>
                <input
                  id="upload-track-title"
                  type="text"
                  required
                  maxLength={160}
                  autoFocus={!drafts[0].title || Boolean(drafts[0].artist)}
                  value={drafts[0].title}
                  onChange={(e) => updateDraft(drafts[0].key, 'title', e.target.value)}
                  placeholder="Nhập tên bài hát..."
                  className="w-full bg-[#111317] text-sm text-[#F4F4F5] placeholder-[#6B7280] px-3.5 py-2.5 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="upload-track-artist"
                  className="block text-xs font-medium text-[#D1D5DB]"
                >
                  Tác giả / Nghệ sĩ <span className="text-[#E5A93C]">*</span>
                </label>
                <input
                  id="upload-track-artist"
                  type="text"
                  required
                  maxLength={120}
                  autoFocus={Boolean(drafts[0].title) && !drafts[0].artist}
                  value={drafts[0].artist}
                  onChange={(e) => updateDraft(drafts[0].key, 'artist', e.target.value)}
                  placeholder="Ví dụ: Trịnh Công Sơn, Mỹ Tâm..."
                  className="w-full bg-[#111317] text-sm text-[#F4F4F5] placeholder-[#6B7280] px-3.5 py-2.5 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="upload-track-album"
                  className="block text-xs font-medium text-[#D1D5DB]"
                >
                  Album (không bắt buộc)
                </label>
                <input
                  id="upload-track-album"
                  type="text"
                  maxLength={120}
                  value={drafts[0].album}
                  onChange={(e) => updateDraft(drafts[0].key, 'album', e.target.value)}
                  placeholder="Tải lên từ thiết bị"
                  className="w-full bg-[#111317] text-sm text-[#F4F4F5] placeholder-[#6B7280] px-3.5 py-2.5 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C]"
                />
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-[#9CA3AF]">
                  Điền tên bài và tác giả cho từng tệp bên dưới
                </span>
                <button
                  type="button"
                  onClick={applyFirstArtistToAll}
                  className="text-xs font-medium text-[#E5A93C] hover:underline"
                >
                  Áp dụng tác giả bài 1 cho tất cả
                </button>
              </div>

              <div className="space-y-3 max-h-[46vh] overflow-y-auto studio-scroll pr-1">
                {drafts.map((item, idx) => (
                  <div
                    key={item.key}
                    className="p-3.5 rounded-lg bg-[#111317] border border-white/[0.08] space-y-3"
                  >
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <Music className="w-3.5 h-3.5 text-[#E5A93C] shrink-0" />
                        <span className="font-mono-tabular text-[#6B7280] shrink-0">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="text-[#D1D5DB] truncate">{item.file.name}</span>
                      </div>
                      <span className="font-mono-tabular text-[11px] text-[#9CA3AF] shrink-0">
                        {item.format} · {formatFileSize(item.file.size)}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label
                          htmlFor={`upload-title-${item.key}`}
                          className="block text-[11px] font-medium text-[#9CA3AF]"
                        >
                          Tên bài hát <span className="text-[#E5A93C]">*</span>
                        </label>
                        <input
                          id={`upload-title-${item.key}`}
                          type="text"
                          required
                          maxLength={160}
                          value={item.title}
                          onChange={(e) => updateDraft(item.key, 'title', e.target.value)}
                          placeholder="Tên bài hát..."
                          className="w-full bg-[#16181D] text-xs sm:text-sm text-[#F4F4F5] placeholder-[#6B7280] px-3 py-2 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C]"
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor={`upload-artist-${item.key}`}
                          className="block text-[11px] font-medium text-[#9CA3AF]"
                        >
                          Tác giả / Nghệ sĩ <span className="text-[#E5A93C]">*</span>
                        </label>
                        <input
                          id={`upload-artist-${item.key}`}
                          type="text"
                          required
                          maxLength={120}
                          value={item.artist}
                          onChange={(e) => updateDraft(item.key, 'artist', e.target.value)}
                          placeholder="Tên tác giả..."
                          className="w-full bg-[#16181D] text-xs sm:text-sm text-[#F4F4F5] placeholder-[#6B7280] px-3 py-2 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C]"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-white/[0.08]">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onCancel}
              className="px-4 py-2 text-xs font-medium text-[#D1D5DB] hover:text-white rounded-lg hover:bg-white/[0.06] disabled:opacity-50 transition-colors"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs sm:text-sm font-semibold text-[#0E0F12] bg-[#E5A93C] hover:bg-[#F0B84D] disabled:opacity-60 rounded-lg transition-colors"
            >
              <Upload className="w-4 h-4" />
              {isSubmitting ? 'Đang tải lên...' : 'Tải lên & Phát ngay'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
