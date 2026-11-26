import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, Check, Search, X } from 'lucide-react';
import { DEFAULT_COVERS, Track } from '../types/music';
import { formatTime, matchesTrackSearch, normalizeSearchText } from '../utils/audioMetadata';

interface CreateAlbumModalProps {
  isOpen: boolean;
  libraryTracks: Track[];
  initialSelectedTrackIds?: string[];
  onClose: () => void;
  onCreateAlbum: (payload: {
    title: string;
    description: string;
    coverIndex: number;
    selectedTracks: Track[];
  }) => Promise<void>;
}

const COVER_OPTIONS = [
  { index: 0, label: 'Đĩa than cổ điển' },
  { index: 1, label: 'Sóng đồng phòng thu' },
];

export function CreateAlbumModal({
  isOpen,
  libraryTracks,
  initialSelectedTrackIds,
  onClose,
  onCreateAlbum,
}: CreateAlbumModalProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [coverIndex, setCoverIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [trackSearch, setTrackSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setTitle('');
      setDescription('');
      setCoverIndex(0);
      setSelectedIds(initialSelectedTrackIds ? [...initialSelectedTrackIds] : []);
      setTrackSearch('');
      setError(null);
    }
  }, [isOpen, initialSelectedTrackIds]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const toggleTrack = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Vui lòng nhập tên album.');
      return;
    }

    const selectedTracks = libraryTracks.filter((t) => selectedIds.includes(t.id));
    setIsSubmitting(true);
    try {
      await onCreateAlbum({
        title: trimmedTitle,
        description: description.trim(),
        coverIndex,
        selectedTracks,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo album.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-album-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-[#16181D] border border-white/[0.1] rounded-xl p-6 space-y-5 max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 pb-3 border-b border-white/[0.08] shrink-0">
          <h2 id="create-album-title" className="text-lg font-semibold text-[#F4F4F5] font-display">
            Tạo album mới
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại tạo album"
            className="w-10 h-10 inline-flex items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F4F4F5] hover:bg-white/[0.06] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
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
          <div className="space-y-1.5">
            <label htmlFor="album-title-input" className="block text-xs font-medium text-[#D1D5DB]">
              Tên album
            </label>
            <input
              id="album-title-input"
              type="text"
              required
              maxLength={100}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ví dụ: Acoustic Đêm Khuya"
              className="w-full bg-[#111317] text-sm text-[#F4F4F5] placeholder-[#6B7280] px-3.5 py-2.5 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="album-desc-input" className="block text-xs font-medium text-[#D1D5DB]">
              Mô tả ngắn (không bắt buộc)
            </label>
            <input
              id="album-desc-input"
              type="text"
              maxLength={300}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Những bản nhạc nhẹ nhàng để nghe khi làm việc..."
              className="w-full bg-[#111317] text-sm text-[#F4F4F5] placeholder-[#6B7280] px-3.5 py-2.5 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C]"
            />
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#D1D5DB]">Chọn ảnh bìa</span>
            <div className="grid grid-cols-2 gap-3">
              {COVER_OPTIONS.map((option) => {
                const active = coverIndex === option.index;
                return (
                  <button
                    key={option.index}
                    type="button"
                    onClick={() => setCoverIndex(option.index)}
                    className={`flex items-center gap-3 p-2.5 rounded-lg border text-left transition-colors ${
                      active
                        ? 'border-[#E5A93C] bg-[#E5A93C]/10'
                        : 'border-white/[0.08] bg-[#111317] hover:bg-white/[0.04]'
                    }`}
                  >
                    <img
                      src={DEFAULT_COVERS[option.index]}
                      alt={option.label}
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 rounded-md object-cover shrink-0"
                    />
                    <span className="text-xs font-medium text-[#F4F4F5]">{option.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {libraryTracks.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#D1D5DB]">
                  Chọn bài hát từ kho nhạc chung ({selectedIds.length}/{libraryTracks.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(
                      selectedIds.length === libraryTracks.length
                        ? []
                        : libraryTracks.map((t) => t.id)
                    )
                  }
                  className="text-[#E5A93C] hover:underline whitespace-nowrap"
                >
                  {selectedIds.length === libraryTracks.length ? 'Bỏ chọn hết' : 'Chọn tất cả'}
                </button>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={trackSearch}
                  onChange={(e) => setTrackSearch(e.target.value)}
                  placeholder="Tìm bài hát trong kho nhạc chung..."
                  aria-label="Tìm bài hát để thêm vào album mới"
                  className="w-full bg-[#111317] text-xs text-[#F4F4F5] placeholder-[#6B7280] pl-8 pr-3 py-2 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C]"
                />
              </div>

              <div className="max-h-44 overflow-y-auto studio-scroll divide-y divide-white/[0.05] border border-white/[0.08] rounded-lg bg-[#111317]">
                {libraryTracks
                  .filter((track) =>
                    matchesTrackSearch(track, normalizeSearchText(trackSearch))
                  )
                  .map((track) => {
                    const checked = selectedIds.includes(track.id);
                    return (
                      <button
                        key={track.id}
                        type="button"
                        onClick={() => toggleTrack(track.id)}
                        className="w-full flex items-center gap-3 px-3 py-2 text-left hover:bg-white/[0.04] transition-colors"
                      >
                        <span
                          className={`w-4 h-4 rounded border inline-flex items-center justify-center shrink-0 ${
                            checked
                              ? 'bg-[#E5A93C] border-[#E5A93C] text-[#0E0F12]'
                              : 'border-white/[0.25]'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-medium text-[#F4F4F5] truncate">{track.title}</p>
                          <p className="text-[11px] text-[#9CA3AF] truncate">{track.artist}</p>
                        </div>
                        <span className="font-mono-tabular text-[11px] text-[#9CA3AF] shrink-0">
                          {track.duration > 0 ? formatTime(track.duration) : '--:--'}
                        </span>
                      </button>
                    );
                  })}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#D1D5DB] hover:text-white rounded-lg hover:bg-white/[0.06] transition-colors"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 text-xs sm:text-sm font-semibold text-[#0E0F12] bg-[#E5A93C] hover:bg-[#F0B84D] disabled:opacity-60 rounded-lg transition-colors"
            >
              {isSubmitting ? 'Đang tạo...' : 'Tạo album'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
