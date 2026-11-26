import { WifiOff } from 'lucide-react';

interface OfflineIndicatorProps {
  isOnline: boolean;
  cachedTracksCount: number;
}

export function OfflineIndicator({ isOnline, cachedTracksCount }: OfflineIndicatorProps) {
  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-[#1D2027] border border-[#E5A93C]/35 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
    >
      <div className="flex items-center gap-2.5 text-[#F4F4F5]">
        <WifiOff className="w-4 h-4 text-[#E5A93C] shrink-0" />
        <span>
          <strong className="font-semibold text-[#E5A93C]">Chế độ ngoại tuyến</strong>
          {' · '}
          Đang phát nhạc từ bộ nhớ máy ({cachedTracksCount} bài đã lưu offline).
        </span>
      </div>
      <span className="text-[#9CA3AF] font-mono-tabular">
        Bạn vẫn có thể thêm file nhạc từ thiết bị để nghe ngay
      </span>
    </div>
  );
}
