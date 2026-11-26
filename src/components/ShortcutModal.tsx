import { useEffect } from 'react';
import { X } from 'lucide-react';

interface ShortcutModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const SHORTCUTS = [
  { key: 'Space', desc: 'Phát hoặc tạm dừng bài hát hiện tại' },
  { key: '← / → hoặc J / L', desc: 'Tua lùi hoặc tua tới 10 giây' },
  { key: 'N', desc: 'Chuyển sang bài hát tiếp theo' },
  { key: 'P', desc: 'Quay lại bài hát trước đó' },
  { key: 'S', desc: 'Bật / tắt chế độ phát ngẫu nhiên' },
  { key: 'R', desc: 'Đổi chế độ lặp (Toàn bộ / 1 bài / Tắt)' },
  { key: 'M', desc: 'Tắt tiếng hoặc bật lại âm thanh' },
  { key: '/', desc: 'Tìm kiếm nhanh bài hát, nghệ sĩ' },
  { key: 'U', desc: 'Mở hộp thoại tải thêm file nhạc lên' },
];

export function ShortcutModal({ isOpen, onClose }: ShortcutModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-[#16181D] border border-white/[0.1] rounded-xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 pb-3 border-b border-white/[0.08]">
          <h2 id="shortcuts-title" className="text-lg font-semibold text-[#F4F4F5] font-display">
            Phím tắt điều khiển nhanh
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng bảng phím tắt"
            className="w-10 h-10 inline-flex items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F4F4F5] hover:bg-white/[0.06] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="divide-y divide-white/[0.06]">
          {SHORTCUTS.map((item) => (
            <div key={item.key} className="flex items-center justify-between gap-4 py-2.5">
              <span className="text-sm text-[#D1D5DB]">{item.desc}</span>
              <kbd className="font-mono-tabular text-xs font-medium text-[#F4F4F5] bg-[#1D2027] border border-white/[0.1] rounded-md px-2.5 py-1 whitespace-nowrap shrink-0">
                {item.key}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
