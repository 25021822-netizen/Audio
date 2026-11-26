import { useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  FolderPlus,
  GripVertical,
  Loader2,
  Music2,
  Plus,
  Search,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { Album, Track } from '../types/music';
import {
  formatFileSize,
  formatTime,
  matchesTrackSearch,
  normalizeSearchText,
} from '../utils/audioMetadata';
import { CoverArtwork } from './CoverArtwork';

interface PlaylistQueueProps {
  tracks: Track[];
  albums: Album[];
  activeAlbum: Album | null;
  currentTrackId: string | null;
  isPlaying: boolean;
  isOnline: boolean;
  cachingTrackIds: Set<string>;
  onSelectTrack: (trackId: string) => void;
  onRemoveTrack: (trackId: string) => void;
  onReorderTrack: (fromIndex: number, toIndex: number) => void;
  onOpenUpload: () => void;
  onAddTrackToAlbumClick: (track: Track) => void;
  onQuickAddToAlbum: (albumId: string, track: Track) => Promise<void>;
  onToggleOfflineTrack: (track: Track) => void;
  onExitAlbumFilter: () => void;
  searchQuery?: string;
  onSearchQueryChange?: (query: string) => void;
}

export function PlaylistQueue({
  tracks,
  albums,
  activeAlbum,
  currentTrackId,
  isPlaying,
  isOnline,
  cachingTrackIds,
  onSelectTrack,
  onRemoveTrack,
  onReorderTrack,
  onOpenUpload,
  onAddTrackToAlbumClick,
  onQuickAddToAlbum,
  onToggleOfflineTrack,
  onExitAlbumFilter,
  searchQuery,
  onSearchQueryChange,
}: PlaylistQueueProps) {
  const [localQuery, setLocalQuery] = useState('');
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [albumPickerTrackId, setAlbumPickerTrackId] = useState<string | null>(null);

  const query = searchQuery !== undefined ? searchQuery : localQuery;
  const setQuery = (next: string) => {
    if (onSearchQueryChange) {
      onSearchQueryChange(next);
    } else {
      setLocalQuery(next);
    }
  };

  const normalizedQuery = normalizeSearchText(query);
  const filteredTracks = normalizedQuery
    ? tracks.filter((t) => matchesTrackSearch(t, normalizedQuery))
    : tracks;

  const totalDuration = tracks.reduce((sum, t) => sum + (t.duration || 0), 0);
  const offlineCount = tracks.filter(
    (t) => t.isCachedOffline || t.objectUrl.startsWith('blob:')
  ).length;

  const handleDragStart = (e: DragEvent<HTMLDivElement>, index: number) => {
    if (normalizedQuery || activeAlbum) return;
    setDragIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(index));
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>, index: number) => {
    if (normalizedQuery || activeAlbum || dragIndex === null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverIndex !== index) {
      setDragOverIndex(index);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>, toIndex: number) => {
    e.preventDefault();
    if (normalizedQuery || activeAlbum || dragIndex === null) {
      setDragIndex(null);
      setDragOverIndex(null);
      return;
    }
    if (dragIndex !== toIndex) {
      onReorderTrack(dragIndex, toIndex);
    }
    setDragIndex(null);
    setDragOverIndex(null);
  };

  const handleDragEnd = () => {
    setDragIndex(null);
    setDragOverIndex(null);
  };

  return (
    <section
      id="playlist-section"
      aria-label="Danh sách phát liên tục"
      className="flex flex-col h-full bg-[#16181D] border border-white/[0.08] rounded-xl overflow-hidden"
    >
      {/* Header & Metadata */}
      <div className="p-5 pb-4 border-b border-white/[0.07] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[#F4F4F5] font-display">
              {activeAlbum ? `Album: ${activeAlbum.title}` : 'Kho nhạc chung của web'}
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#9CA3AF] mt-1 font-mono-tabular">
              {normalizedQuery ? (
                <span className="text-[#E5A93C]">
                  Tìm thấy {filteredTracks.length} / {tracks.length} bài hát
                </span>
              ) : (
                <span>{tracks.length} bài hát</span>
              )}
              <span aria-hidden="true">·</span>
              <span>Tổng thời lượng {formatTime(totalDuration)}</span>
              {offlineCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#E5A93C]">{offlineCount} bài đã lưu offline</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeAlbum && (
              <button
                type="button"
                onClick={onExitAlbumFilter}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#E5A93C] bg-[#E5A93C]/10 hover:bg-[#E5A93C]/20 border border-[#E5A93C]/30 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Xem kho nhạc chung
              </button>
            )}

            <button
              type="button"
              onClick={onOpenUpload}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#F4F4F5] bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
            >
              <Plus className="w-3.5 h-3.5 text-[#E5A93C]" />
              {isOnline ? 'Đăng nhạc lên kho' : 'Thêm nhạc ngoại tuyến'}
            </button>
          </div>
        </div>

        {/* Search bar */}
        <div className="relative">
          <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm theo tên bài hát, nghệ sĩ, album hoặc định dạng (hỗ trợ không dấu)..."
            aria-label="Tìm bài hát trong danh sách phát"
            className="w-full bg-[#111317] text-sm text-[#F4F4F5] placeholder-[#6B7280] pl-10 pr-9 py-2.5 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C] transition-colors"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Xóa từ khóa tìm kiếm"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 inline-flex items-center justify-center rounded text-[#9CA3AF] hover:text-[#F4F4F5]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Queue List */}
      <div className="flex-1 overflow-y-auto studio-scroll divide-y divide-white/[0.05] max-h-[540px] lg:max-h-[600px]">
        {filteredTracks.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-3">
            <Music2 className="w-8 h-8 text-[#6B7280] mx-auto" />
            <p className="text-sm text-[#9CA3AF]">
              {normalizedQuery
                ? `Không tìm thấy bài hát nào khớp với "${query}".`
                : 'Danh sách phát đang trống. Hãy tải file nhạc lên để tự động phát.'}
            </p>
            {normalizedQuery && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#E5A93C] bg-[#E5A93C]/10 hover:bg-[#E5A93C]/20 border border-[#E5A93C]/30 rounded-lg transition-colors"
              >
                Xóa bộ lọc tìm kiếm
              </button>
            )}
          </div>
        ) : (
          filteredTracks.map((track) => {
            const actualIndex = tracks.findIndex((t) => t.id === track.id);
            const isCurrent = track.id === currentTrackId;
            const isDragging = dragIndex === actualIndex;
            const isDropTarget = dragOverIndex === actualIndex && dragIndex !== actualIndex;
            const pickerOpen = albumPickerTrackId === track.id;
            const isPlayableNow =
              isOnline || Boolean(track.isCachedOffline) || track.objectUrl.startsWith('blob:');
            const isCaching = cachingTrackIds.has(track.id);

            return (
              <div key={track.id} className="relative">
                <div
                  draggable={!normalizedQuery && !activeAlbum}
                  onDragStart={(e) => handleDragStart(e, actualIndex)}
                  onDragOver={(e) => handleDragOver(e, actualIndex)}
                  onDrop={(e) => handleDrop(e, actualIndex)}
                  onDragEnd={handleDragEnd}
                  className={`group flex items-center gap-3 px-4 py-3 transition-colors ${
                    isCurrent ? 'bg-[#E5A93C]/[0.09]' : 'hover:bg-white/[0.04]'
                  } ${isDragging ? 'opacity-45' : ''} ${
                    !isPlayableNow ? 'opacity-55' : ''
                  } ${isDropTarget ? 'border-t-2 border-t-[#E5A93C]' : ''}`}
                >
                  {/* Drag grip */}
                  {!normalizedQuery && !activeAlbum && (
                    <span
                      className="hidden sm:inline-flex items-center justify-center text-[#6B7280] group-hover:text-[#9CA3AF] cursor-grab active:cursor-grabbing shrink-0"
                      title="Kéo để sắp xếp thứ tự"
                      aria-hidden="true"
                    >
                      <GripVertical className="w-4 h-4" />
                    </span>
                  )}

                  {/* Index / Playing Indicator */}
                  <button
                    type="button"
                    onClick={() => onSelectTrack(track.id)}
                    aria-label={`Phát ${track.title}`}
                    className="w-7 h-7 inline-flex items-center justify-center shrink-0 text-xs font-mono-tabular focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded"
                  >
                    {isCurrent && isPlaying ? (
                      <Volume2 className="w-4 h-4 text-[#E5A93C]" />
                    ) : (
                      <span
                        className={
                          isCurrent
                            ? 'text-[#E5A93C] font-semibold'
                            : 'text-[#6B7280] group-hover:text-[#D1D5DB]'
                        }
                      >
                        {String(actualIndex + 1).padStart(2, '0')}
                      </span>
                    )}
                  </button>

                  {/* Cover Thumbnail */}
                  <button
                    type="button"
                    onClick={() => onSelectTrack(track.id)}
                    className="w-10 h-10 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded-md"
                    aria-label={`Chọn bài ${track.title}`}
                  >
                    <CoverArtwork
                      src={track.coverDataUrl}
                      alt={`Ảnh bìa ${track.title}`}
                      fallbackIndex={actualIndex}
                      size="sm"
                      isPlaying={isCurrent && isPlaying}
                    />
                  </button>

                  {/* Title & Unboxed Metadata */}
                  <button
                    type="button"
                    onClick={() => onSelectTrack(track.id)}
                    className="flex-1 min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded px-1 py-0.5"
                  >
                    <p
                      className={`text-sm font-medium truncate ${
                        isCurrent ? 'text-[#E5A93C]' : 'text-[#F4F4F5]'
                      }`}
                    >
                      {track.title}
                    </p>
                    <div className="flex items-center gap-1.5 text-xs text-[#9CA3AF] truncate mt-0.5">
                      <span className="truncate">{track.artist}</span>
                      <span aria-hidden="true">·</span>
                      <span className="shrink-0">{track.format}</span>
                      <span aria-hidden="true">·</span>
                      <span className="shrink-0 font-mono-tabular">
                        {formatFileSize(track.size)}
                      </span>
                      {!activeAlbum && track.uploaderName && (
                        <>
                          <span aria-hidden="true" className="hidden sm:inline">·</span>
                          <span className="truncate hidden sm:inline text-[#6B7280]">
                            Đăng bởi {track.uploaderName}
                          </span>
                        </>
                      )}
                      {track.isLocalOnly ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0 text-[#E5A93C]">Chưa đồng bộ lên kho</span>
                        </>
                      ) : track.isCachedOffline ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0 text-[#E5A93C]">Đã lưu offline</span>
                        </>
                      ) : !isPlayableNow ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0 text-[#FCA5A5]">Cần mạng để phát</span>
                        </>
                      ) : null}
                    </div>
                    {track.hasError && (
                      <div className="flex items-center gap-1 text-xs text-[#FCA5A5] mt-0.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>Không thể giải mã tệp âm thanh</span>
                      </div>
                    )}
                  </button>

                  {/* Duration */}
                  <span className="font-mono-tabular text-xs text-[#9CA3AF] shrink-0 hidden sm:inline">
                    {track.duration > 0 ? formatTime(track.duration) : '--:--'}
                  </span>

                  {/* Row Actions (Offline download + Save to personal album + Reorder + Owner-only Delete) */}
                  <div className="flex items-center gap-0.5 shrink-0">
                    {!track.isLocalOnly && (
                      <button
                        type="button"
                        disabled={isCaching || (!isOnline && !track.isCachedOffline)}
                        onClick={() => onToggleOfflineTrack(track)}
                        title={
                          track.isCachedOffline
                            ? 'Đã lưu nghe offline (nhấn để gỡ khỏi bộ nhớ máy)'
                            : isOnline
                            ? 'Lưu bài hát để nghe khi không có mạng'
                            : 'Cần kết nối mạng để tải về'
                        }
                        aria-label={
                          track.isCachedOffline
                            ? `Gỡ ${track.title} khỏi bộ nhớ ngoại tuyến`
                            : `Tải ${track.title} để nghe ngoại tuyến`
                        }
                        className={`w-8 h-8 inline-flex items-center justify-center rounded-md transition-colors disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] ${
                          track.isCachedOffline
                            ? 'text-[#E5A93C] bg-[#E5A93C]/10 hover:bg-[#E5A93C]/20'
                            : 'text-[#9CA3AF] hover:text-[#E5A93C] hover:bg-white/[0.06]'
                        }`}
                      >
                        {isCaching ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : track.isCachedOffline ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}

                    {!track.isLocalOnly && (
                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => {
                          if (albums.length === 0) {
                            onAddTrackToAlbumClick(track);
                          } else {
                            setAlbumPickerTrackId(pickerOpen ? null : track.id);
                          }
                        }}
                        title={
                          isOnline ? 'Lưu vào album của bạn' : 'Cần mạng để cập nhật album'
                        }
                        aria-label={`Lưu ${track.title} vào album của bạn`}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#9CA3AF] hover:text-[#E5A93C] hover:bg-white/[0.06] disabled:opacity-35 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {!normalizedQuery && !activeAlbum && tracks.length > 1 && (
                      <>
                        <button
                          type="button"
                          disabled={actualIndex === 0}
                          onClick={() => onReorderTrack(actualIndex, actualIndex - 1)}
                          aria-label={`Đưa ${track.title} lên trên`}
                          className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#6B7280] hover:text-[#F4F4F5] hover:bg-white/[0.06] disabled:opacity-25 disabled:pointer-events-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={actualIndex === tracks.length - 1}
                          onClick={() => onReorderTrack(actualIndex, actualIndex + 1)}
                          aria-label={`Đưa ${track.title} xuống dưới`}
                          className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#6B7280] hover:text-[#F4F4F5] hover:bg-white/[0.06] disabled:opacity-25 disabled:pointer-events-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    {!activeAlbum && track.isOwner && (
                      <button
                        type="button"
                        onClick={() => onRemoveTrack(track.id)}
                        title="Xóa bài hát bạn đã đăng"
                        aria-label={`Xóa ${track.title} khỏi kho nhạc`}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#6B7280] hover:text-[#FCA5A5] hover:bg-[#DC2626]/15 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline Personal Album Picker Drawer */}
                {pickerOpen && albums.length > 0 && (
                  <div className="px-5 py-2.5 bg-[#111317] border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-[#9CA3AF]">Lưu vào album của bạn:</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {albums.map((alb) => (
                        <button
                          key={alb.id}
                          type="button"
                          onClick={() => {
                            void onQuickAddToAlbum(alb.id, track);
                            setAlbumPickerTrackId(null);
                          }}
                          className="px-2.5 py-1 text-xs font-medium text-[#F4F4F5] bg-[#1D2027] hover:bg-[#E5A93C] hover:text-[#0E0F12] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap"
                        >
                          + {alb.title}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          setAlbumPickerTrackId(null);
                          onAddTrackToAlbumClick(track);
                        }}
                        className="px-2.5 py-1 text-xs font-medium text-[#E5A93C] bg-[#E5A93C]/10 hover:bg-[#E5A93C]/20 border border-[#E5A93C]/30 rounded-md transition-colors whitespace-nowrap"
                      >
                        + Tạo album mới
                      </button>
                      <button
                        type="button"
                        onClick={() => setAlbumPickerTrackId(null)}
                        className="px-2 py-1 text-xs text-[#9CA3AF] hover:text-white"
                      >
                        Đóng
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {!normalizedQuery && !activeAlbum && tracks.length > 1 && (
        <div className="px-5 py-2.5 border-t border-white/[0.06] bg-[#121419] text-xs text-[#6B7280] flex items-center justify-between">
          <span>Mẹo: Kéo thả từng dòng hoặc dùng mũi tên để đổi thứ tự phát</span>
          <span className="font-mono-tabular hidden sm:inline">Tự động chuyển bài</span>
        </div>
      )}
    </section>
  );
}
