import { useState } from 'react';
import { Download, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled || (!isInstallable && !isIOS)) {
    return null;
  }

  return (
    <>
      {isInstallable && (
        <button
          type="button"
          onClick={() => void promptInstall()}
          title="Cài đặt ứng dụng để mở nhanh và nghe nhạc ngoại tuyến"
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-[#E5A93C] bg-[#E5A93C]/12 hover:bg-[#E5A93C]/20 border border-[#E5A93C]/35 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Cài ứng dụng</span>
          <span className="sm:hidden">Cài app</span>
        </button>
      )}

      {isIOS && !isInstallable && (
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          title="Hướng dẫn cài đặt ứng dụng trên iPhone / iPad"
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-[#E5A93C] bg-[#E5A93C]/12 hover:bg-[#E5A93C]/20 border border-[#E5A93C]/35 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
        >
          <Smartphone className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Cài trên iOS</span>
          <span className="sm:hidden">Cài app</span>
        </button>
      )}

      {showIOSGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ios-install-title"
          className="fixed inset-0 z-50 bg-[#0E0F12]/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-[#16181D] border border-white/[0.1] rounded-2xl p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h2
                  id="ios-install-title"
                  className="text-lg font-bold text-[#F4F4F5] font-display"
                >
                  Cài Sóng Nhạc trên iPhone / iPad
                </h2>
                <p className="text-xs text-[#9CA3AF]">
                  Mở như ứng dụng độc lập và nghe các bài đã lưu ngay cả khi mất mạng.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                aria-label="Đóng hướng dẫn"
                className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F4F4F5] hover:bg-white/[0.06]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ol className="space-y-3 text-sm text-[#D1D5DB]">
              <li className="flex items-start gap-3 bg-[#111317] border border-white/[0.06] rounded-xl p-3.5">
                <span className="w-6 h-6 inline-flex items-center justify-center rounded-md bg-[#E5A93C]/15 text-[#E5A93C] text-xs font-mono-tabular font-semibold shrink-0">
                  1
                </span>
                <div className="space-y-1">
                  <p className="font-medium text-[#F4F4F5] flex items-center gap-1.5">
                    Nhấn nút Chia sẻ <Share className="w-4 h-4 text-[#E5A93C] inline" /> ở thanh
                    trình duyệt Safari
                  </p>
                  <p className="text-xs text-[#9CA3AF]">
                    Biểu tượng ô vuông có mũi tên hướng lên ở phía dưới màn hình.
                  </p>
                </div>
              </li>

              <li className="flex items-start gap-3 bg-[#111317] border border-white/[0.06] rounded-xl p-3.5">
                <span className="w-6 h-6 inline-flex items-center justify-center rounded-md bg-[#E5A93C]/15 text-[#E5A93C] text-xs font-mono-tabular font-semibold shrink-0">
                  2
                </span>
                <div className="space-y-1">
                  <p className="font-medium text-[#F4F4F5] flex items-center gap-1.5">
                    Chọn &quot;Thêm vào MH chính&quot;{' '}
                    <PlusSquare className="w-4 h-4 text-[#E5A93C] inline" />
                  </p>
                  <p className="text-xs text-[#9CA3AF]">
                    Cuộn xuống trong menu chia sẻ và nhấn Thêm (Add) để hoàn tất.
                  </p>
                </div>
              </li>
            </ol>

            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2.5 text-sm font-semibold text-[#0E0F12] bg-[#E5A93C] hover:bg-[#F0B84D] rounded-lg transition-colors"
            >
              Đã hiểu
            </button>
          </div>
        </div>
      )}
    </>
  );
}
