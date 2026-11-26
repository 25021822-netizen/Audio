import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Disc3,
  Download,
  Loader2,
  LogIn,
  Play,
  Plus,
  Search,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { Album, DEFAULT_COVERS, Track, UserAccount } from '../types/music';
import { formatTime, matchesTrackSearch, normalizeSearchText } from '../utils/audioMetadata';

interface AlbumSectionProps {
  user: UserAccount | null;
  albums: Album[];
  libraryTracks: Track[];
  activeAlbumId: string | null;
  isOnline: boolean;
  isCachingAlbumId: string | null;
  onOpenAuth: (mode: 'login' | 'register', message?: string) => void;
  onOpenCreateAlbum: () => void;
  onPlayAlbum: (album: Album) => void;
  onPlayTrackFromAlbum: (album: Album, trackId: string) => void;
  onAddTrackToAlbum: (albumId: string, track: Track) => Promise<void>;
  onRemoveTrackFromAlbum: (albumId: string, trackId: string) => Promise<void>;
  onDeleteAlbum: (albumId: string) => Promise<void>;
  onCacheAlbumOffline: (album: Album) => Promise<void>;
}

export function AlbumSection({
  user,
  albums,
  libraryTracks,
  activeAlbumId,
  isOnline,
  isCachingAlbumId,
  onOpenAuth,
  onOpenCreateAlbum,
  onPlayAlbum,
  onPlayTrackFromAlbum,
  onAddTrackToAlbum,
  onRemoveTrackFromAlbum,
  onDeleteAlbum,
  onCacheAlbumOffline,
}: AlbumSectionProps) {
  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showAddPicker, setShowAddPicker] = useState(false);
  const [albumListQuery, setAlbumListQuery] = useState('');
  const [detailTrackQuery, setDetailTrackQuery] = useState('');
  const [addPickerQuery, setAddPickerQuery] = useState('');

  const selectedAlbum = albums.find((a) => a.id === selectedAlbumId) ?? null;

  if (!user) {
    return (
      <section
        aria-label="Quản lý album cá nhân"
        className="bg-[#16181D] border border-white/[0.08] rounded-xl p-8 sm:p-10 text-center space-y-5 max-w-2xl mx-auto"
      >
        <Disc3 className="w-10 h-10 text-[#E5A93C] mx-auto" />
        <div className="space-y-2">
          <h2 className="text-xl font-bold text-[#F4F4F5] font-display">
            Đăng nhập để tạo và lưu trữ Album riêng
          </h2>
          <p className="text-sm text-[#9CA3AF] max-w-md mx-auto leading-relaxed">
            Sắp xếp các bản nhạc bạn đã tải lên thành từng album theo chủ đề và lưu trực tiếp vào
            tài khoản của bạn.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => onOpenAuth('login', 'Đăng nhập để xem và tạo album của riêng bạn.')}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#0E0F12] bg-[#E5A93C] hover:bg-[#F0B84D] rounded-lg transition-colors whitespace-nowrap"
          >
            <LogIn className="w-4 h-4" />
            Đăng nhập
          </button>
          <button
            type="button"
            onClick={() => onOpenAuth('register', 'Tạo tài khoản mới để lưu danh sách album.')}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-[#F4F4F5] bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap"
          >
            <UserPlus className="w-4 h-4" />
            Đăng ký tài khoản
          </button>
        </div>
      </section>
    );
  }

  // Detail view for a selected album
  if (selectedAlbum) {
    const albumTrackIds = new Set(selectedAlbum.tracks.map((t) => t.trackId));
    const availableToAdd = libraryTracks.filter((t) => !albumTrackIds.has(t.id));
    const normalizedPickerQuery = normalizeSearchText(addPickerQuery);
    const filteredAvailableToAdd = normalizedPickerQuery
      ? availableToAdd.filter((t) => matchesTrackSearch(t, normalizedPickerQuery))
      : availableToAdd;

    const normalizedDetailQuery = normalizeSearchText(detailTrackQuery);
    const filteredAlbumTracks = normalizedDetailQuery
      ? selectedAlbum.tracks.filter((item) => matchesTrackSearch(item, normalizedDetailQuery))
      : selectedAlbum.tracks;

    const totalDuration = selectedAlbum.tracks.reduce((acc, t) => acc + (t.duration || 0), 0);
    const libraryMap = new Map(libraryTracks.map((t) => [t.id, t]));
    const uncachedInAlbum = selectedAlbum.tracks.filter((item) => {
      const lib = libraryMap.get(item.trackId);
      return lib && !lib.isCachedOffline;
    }).length;
    const allCachedInAlbum =
      selectedAlbum.tracks.length > 0 &&
      selectedAlbum.tracks.every((item) => Boolean(libraryMap.get(item.trackId)?.isCachedOffline));
    const isCachingThisAlbum = isCachingAlbumId === selectedAlbum.id;

    return (
      <section
        aria-label={`Chi tiết album ${selectedAlbum.title}`}
        className="bg-[#16181D] border border-white/[0.08] rounded-xl overflow-hidden"
      >
        <div className="p-6 border-b border-white/[0.07] space-y-5">
          <button
            type="button"
            onClick={() => {
              setSelectedAlbumId(null);
              setShowAddPicker(false);
              setDetailTrackQuery('');
              setAddPickerQuery('');
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9CA3AF] hover:text-[#F4F4F5] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Quay lại danh sách album
          </button>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-5">
            <div className="flex items-center gap-5">
              <img
                src={DEFAULT_COVERS[selectedAlbum.coverIndex % DEFAULT_COVERS.length]}
                alt={`Ảnh bìa album ${selectedAlbum.title}`}
                referrerPolicy="no-referrer"
                className="w-24 h-24 rounded-xl object-cover border border-white/[0.1] shrink-0"
              />
              <div className="space-y-1.5 min-w-0">
                <h2 className="text-xl sm:text-2xl font-bold text-[#F4F4F5] font-display truncate">
                  {selectedAlbum.title}
                </h2>
                {selectedAlbum.description && (
                  <p className="text-sm text-[#9CA3AF] line-clamp-2">{selectedAlbum.description}</p>
                )}
                <div className="flex items-center gap-2 text-xs text-[#9CA3AF] font-mono-tabular">
                  <span>{selectedAlbum.tracks.length} bài hát</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatTime(totalDuration)}</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => onPlayAlbum(selectedAlbum)}
                disabled={selectedAlbum.tracks.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#0E0F12] bg-[#E5A93C] hover:bg-[#F0B84D] disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap"
              >
                <Play className="w-4 h-4 fill-current" />
                Phát album
              </button>

              {selectedAlbum.tracks.length > 0 && (
                <button
                  type="button"
                  disabled={
                    isCachingThisAlbum ||
                    allCachedInAlbum ||
                    !isOnline ||
                    uncachedInAlbum === 0
                  }
                  onClick={() => void onCacheAlbumOffline(selectedAlbum)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs sm:text-sm font-medium rounded-lg border transition-colors whitespace-nowrap disabled:opacity-60 ${
                    allCachedInAlbum
                      ? 'text-[#E5A93C] bg-[#E5A93C]/12 border-[#E5A93C]/35'
                      : 'text-[#F4F4F5] bg-white/[0.06] hover:bg-white/[0.1] border-white/[0.08]'
                  }`}
                >
                  {isCachingThisAlbum ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-[#E5A93C]" />
                      Đang lưu offline...
                    </>
                  ) : allCachedInAlbum ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-[#E5A93C]" />
                      Đã lưu offline
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4 text-[#E5A93C]" />
                      Lưu album offline ({uncachedInAlbum})
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                disabled={!isOnline}
                onClick={() => setShowAddPicker((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs sm:text-sm font-medium text-[#F4F4F5] bg-white/[0.06] hover:bg-white/[0.1] disabled:opacity-40 border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4 text-[#E5A93C]" />
                Thêm bài từ thư viện
              </button>
            </div>
          </div>

          {showAddPicker && (
            <div className="bg-[#111317] border border-white/[0.08] rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-[#D1D5DB]">
                  Chọn bài hát để thêm vào album này
                </p>
                <button
                  type="button"
                  onClick={() => setShowAddPicker(false)}
                  className="text-xs text-[#9CA3AF] hover:text-[#F4F4F5]"
                >
                  Đóng
                </button>
              </div>
              {availableToAdd.length > 0 && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={addPickerQuery}
                    onChange={(e) => setAddPickerQuery(e.target.value)}
                    placeholder="Tìm nhanh bài hát trong thư viện..."
                    aria-label="Tìm bài hát để thêm vào album"
                    className="w-full bg-[#16181D] text-xs text-[#F4F4F5] placeholder-[#6B7280] pl-8 pr-8 py-2 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C]"
                  />
                  {addPickerQuery && (
                    <button
                      type="button"
                      onClick={() => setAddPickerQuery('')}
                      aria-label="Xóa từ khóa tìm bài"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#F4F4F5]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
              {availableToAdd.length === 0 ? (
                <p className="text-xs text-[#6B7280]">
                  Tất cả bài hát trong thư viện hiện tại đều đã có trong album này (hoặc bạn chưa
                  tải file nhạc nào lên).
                </p>
              ) : filteredAvailableToAdd.length === 0 ? (
                <p className="text-xs text-[#6B7280]">
                  Không tìm thấy bài hát phù hợp với &quot;{addPickerQuery}&quot;.
                </p>
              ) : (
                <div className="max-h-44 overflow-y-auto studio-scroll divide-y divide-white/[0.05]">
                  {filteredAvailableToAdd.map((track) => (
                    <div
                      key={track.id}
                      className="flex items-center justify-between gap-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="text-[#F4F4F5] font-medium truncate">{track.title}</p>
                        <p className="text-[#9CA3AF] truncate">{track.artist}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onAddTrackToAlbum(selectedAlbum.id, track)}
                        className="px-3 py-1.5 text-xs font-medium text-[#0E0F12] bg-[#E5A93C] hover:bg-[#F0B84D] rounded-md whitespace-nowrap shrink-0"
                      >
                        Thêm
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {selectedAlbum.tracks.length > 0 && (
            <div className="relative">
              <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={detailTrackQuery}
                onChange={(e) => setDetailTrackQuery(e.target.value)}
                placeholder="Tìm bài hát trong album này..."
                aria-label="Tìm bài hát trong album"
                className="w-full bg-[#111317] text-sm text-[#F4F4F5] placeholder-[#6B7280] pl-10 pr-9 py-2.5 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C] transition-colors"
              />
              {detailTrackQuery && (
                <button
                  type="button"
                  onClick={() => setDetailTrackQuery('')}
                  aria-label="Xóa từ khóa tìm bài hát trong album"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 inline-flex items-center justify-center rounded text-[#9CA3AF] hover:text-[#F4F4F5]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Album Tracklist */}
        <div className="divide-y divide-white/[0.05]">
          {selectedAlbum.tracks.length === 0 ? (
            <div className="py-12 px-6 text-center text-sm text-[#9CA3AF]">
              Album này chưa có bài hát nào. Nhấn &quot;Thêm bài từ thư viện&quot; để thêm nhạc.
            </div>
          ) : filteredAlbumTracks.length === 0 ? (
            <div className="py-12 px-6 text-center text-sm text-[#9CA3AF]">
              Không tìm thấy bài hát nào khớp với &quot;{detailTrackQuery}&quot; trong album này.
            </div>
          ) : (
            filteredAlbumTracks.map((item, idx) => {
              const matchedTrack = libraryMap.get(item.trackId);
              const localAvailable = Boolean(
                matchedTrack &&
                  (isOnline ||
                    matchedTrack.isCachedOffline ||
                    matchedTrack.objectUrl.startsWith('blob:'))
              );
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-4 px-5 py-3 hover:bg-white/[0.03] transition-colors"
                >
                  <button
                    type="button"
                    disabled={!localAvailable}
                    onClick={() => onPlayTrackFromAlbum(selectedAlbum, item.trackId)}
                    className="flex items-center gap-3.5 flex-1 min-w-0 text-left disabled:opacity-50"
                  >
                    <span className="font-mono-tabular text-xs text-[#6B7280] w-6 shrink-0">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-[#F4F4F5] truncate">{item.title}</p>
                      <div className="flex items-center gap-1.5 text-xs text-[#9CA3AF] truncate mt-0.5">
                        <span className="truncate">{item.artist}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.format}</span>
                        {matchedTrack?.isCachedOffline ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#E5A93C]">Đã lưu offline</span>
                          </>
                        ) : !localAvailable ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-[#FBBF24]">
                              <AlertTriangle className="w-3 h-3" />
                              {isOnline ? 'Chưa có file trên kho' : 'Chưa tải để nghe offline'}
                            </span>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </button>

                  <span className="font-mono-tabular text-xs text-[#9CA3AF] shrink-0">
                    {item.duration > 0 ? formatTime(item.duration) : '--:--'}
                  </span>

                  <button
                    type="button"
                    disabled={!isOnline}
                    onClick={() => void onRemoveTrackFromAlbum(selectedAlbum.id, item.trackId)}
                    title={isOnline ? `Xóa ${item.title} khỏi album` : 'Cần mạng để sửa album'}
                    aria-label={`Xóa ${item.title} khỏi album`}
                    className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#6B7280] hover:text-[#FCA5A5] hover:bg-[#DC2626]/15 disabled:opacity-35 transition-colors shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </section>
    );
  }

  const normalizedAlbumQuery = normalizeSearchText(albumListQuery);
  const filteredAlbums = normalizedAlbumQuery
    ? albums.filter(
        (alb) =>
          normalizeSearchText(alb.title).includes(normalizedAlbumQuery) ||
          normalizeSearchText(alb.description).includes(normalizedAlbumQuery) ||
          alb.tracks.some((t) => matchesTrackSearch(t, normalizedAlbumQuery))
      )
    : albums;

  return (
    <section aria-label="Album cá nhân" className="space-y-6">
      <div className="bg-[#16181D] border border-white/[0.08] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-[#F4F4F5] font-display">
              Album của {user.displayName}
            </h2>
            <p className="text-xs text-[#9CA3AF] mt-1 font-mono-tabular">
              {normalizedAlbumQuery
                ? `Tìm thấy ${filteredAlbums.length} / ${albums.length} album`
                : `${albums.length} album đã lưu`}
            </p>
          </div>

          <button
            type="button"
            disabled={!isOnline}
            onClick={onOpenCreateAlbum}
            title={isOnline ? 'Tạo album mới' : 'Cần kết nối mạng để tạo album mới'}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#0E0F12] bg-[#E5A93C] hover:bg-[#F0B84D] disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Tạo album mới
          </button>
        </div>

        {albums.length > 0 && (
          <div className="relative">
            <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={albumListQuery}
              onChange={(e) => setAlbumListQuery(e.target.value)}
              placeholder="Tìm album hoặc tên bài hát trong album..."
              aria-label="Tìm album"
              className="w-full bg-[#111317] text-sm text-[#F4F4F5] placeholder-[#6B7280] pl-10 pr-9 py-2.5 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C] transition-colors"
            />
            {albumListQuery && (
              <button
                type="button"
                onClick={() => setAlbumListQuery('')}
                aria-label="Xóa từ khóa tìm album"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 inline-flex items-center justify-center rounded text-[#9CA3AF] hover:text-[#F4F4F5]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {albums.length === 0 ? (
        <div className="bg-[#16181D] border border-white/[0.08] rounded-xl py-14 px-6 text-center space-y-4">
          <Disc3 className="w-10 h-10 text-[#6B7280] mx-auto" />
          <div className="space-y-1">
            <p className="text-base font-medium text-[#F4F4F5]">Bạn chưa có album nào</p>
            <p className="text-sm text-[#9CA3AF]">
              Tạo album đầu tiên để gom nhóm và phát liên tục theo chủ đề yêu thích.
            </p>
          </div>
          <button
            type="button"
            disabled={!isOnline}
            onClick={onOpenCreateAlbum}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#0E0F12] bg-[#E5A93C] hover:bg-[#F0B84D] disabled:opacity-45 rounded-lg transition-colors"
          >
            <Plus className="w-4 h-4" />
            Tạo album đầu tiên
          </button>
        </div>
      ) : filteredAlbums.length === 0 ? (
        <div className="bg-[#16181D] border border-white/[0.08] rounded-xl py-12 px-6 text-center space-y-3">
          <Disc3 className="w-8 h-8 text-[#6B7280] mx-auto" />
          <p className="text-sm text-[#9CA3AF]">
            Không tìm thấy album nào khớp với &quot;{albumListQuery}&quot;.
          </p>
          <button
            type="button"
            onClick={() => setAlbumListQuery('')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#E5A93C] bg-[#E5A93C]/10 hover:bg-[#E5A93C]/20 border border-[#E5A93C]/30 rounded-lg transition-colors"
          >
            Xem tất cả album
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredAlbums.map((album) => {
            const totalDuration = album.tracks.reduce((sum, t) => sum + (t.duration || 0), 0);
            const isActiveAlbum = activeAlbumId === album.id;

            return (
              <article
                key={album.id}
                className={`bg-[#16181D] border rounded-xl overflow-hidden flex flex-col justify-between transition-colors ${
                  isActiveAlbum ? 'border-[#E5A93C]/70' : 'border-white/[0.08]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedAlbumId(album.id)}
                  className="text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                >
                  <div className="aspect-square w-full overflow-hidden bg-[#111317]">
                    <img
                      src={DEFAULT_COVERS[album.coverIndex % DEFAULT_COVERS.length]}
                      alt={`Ảnh bìa album ${album.title}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                    />
                  </div>
                  <div className="p-4 space-y-1.5">
                    <h3 className="text-base font-semibold text-[#F4F4F5] font-display truncate">
                      {album.title}
                    </h3>
                    {album.description && (
                      <p className="text-xs text-[#9CA3AF] line-clamp-1">{album.description}</p>
                    )}
                    <div className="flex items-center gap-1.5 text-xs text-[#9CA3AF] font-mono-tabular pt-0.5">
                      <span>{album.tracks.length} bài hát</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatTime(totalDuration)}</span>
                    </div>
                  </div>
                </button>

                <div className="px-4 pb-4 pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onPlayAlbum(album)}
                    disabled={album.tracks.length === 0}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0E0F12] bg-[#E5A93C] hover:bg-[#F0B84D] disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    {isActiveAlbum ? 'Đang phát' : 'Phát album'}
                  </button>

                  {confirmDeleteId === album.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          void onDeleteAlbum(album.id);
                          setConfirmDeleteId(null);
                        }}
                        className="px-2.5 py-1.5 text-xs font-medium text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-md"
                      >
                        Xóa
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-1.5 text-xs text-[#9CA3AF] hover:text-white"
                      >
                        Hủy
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={!isOnline}
                      onClick={() => setConfirmDeleteId(album.id)}
                      title={isOnline ? `Xóa album ${album.title}` : 'Cần kết nối mạng để xóa album'}
                      aria-label={`Xóa album ${album.title}`}
                      className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#6B7280] hover:text-[#FCA5A5] hover:bg-[#DC2626]/15 disabled:opacity-35 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
