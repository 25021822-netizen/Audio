import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, X } from 'lucide-react';
import { UserAccount } from '../types/music';
import { loginAccount, registerAccount } from '../utils/apiClient';

interface AuthModalProps {
  isOpen: boolean;
  initialMode?: 'login' | 'register';
  contextMessage?: string;
  onClose: () => void;
  onAuthenticated: (user: UserAccount) => void;
}

export function AuthModal({
  isOpen,
  initialMode = 'login',
  contextMessage,
  onClose,
  onAuthenticated,
}: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setError(null);
    }
  }, [isOpen, initialMode]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError('Vui lòng nhập đầy đủ email và mật khẩu.');
      return;
    }

    if (mode === 'register') {
      if (displayName.trim().length < 2) {
        setError('Tên hiển thị cần tối thiểu 2 ký tự.');
        return;
      }
      if (password.length < 6) {
        setError('Mật khẩu cần tối thiểu 6 ký tự.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Mật khẩu xác nhận không khớp.');
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const result =
        mode === 'register'
          ? await registerAccount({
              displayName: displayName.trim(),
              email: trimmedEmail,
              password,
            })
          : await loginAccount({
              email: trimmedEmail,
              password,
            });

      setPassword('');
      setConfirmPassword('');
      onAuthenticated(result.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xác thực tài khoản.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-[#16181D] border border-white/[0.1] rounded-xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 pb-3 border-b border-white/[0.08]">
          <h2 id="auth-modal-title" className="text-lg font-semibold text-[#F4F4F5] font-display">
            {mode === 'login' ? 'Đăng nhập tài khoản' : 'Đăng ký tài khoản mới'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại tài khoản"
            className="w-10 h-10 inline-flex items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F4F4F5] hover:bg-white/[0.06] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div
          className="grid grid-cols-2 gap-1 p-1 bg-[#111317] border border-white/[0.06] rounded-lg"
          role="tablist"
          aria-label="Chế độ tài khoản"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              mode === 'login'
                ? 'bg-[#E5A93C] text-[#0E0F12] font-semibold'
                : 'text-[#9CA3AF] hover:text-[#F4F4F5]'
            }`}
          >
            Đăng nhập
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            onClick={() => {
              setMode('register');
              setError(null);
            }}
            className={`py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              mode === 'register'
                ? 'bg-[#E5A93C] text-[#0E0F12] font-semibold'
                : 'text-[#9CA3AF] hover:text-[#F4F4F5]'
            }`}
          >
            Đăng ký tài khoản
          </button>
        </div>

        {contextMessage && (
          <p className="text-xs text-[#D1D5DB] bg-[#111317] border border-white/[0.06] rounded-lg px-3.5 py-2.5">
            {contextMessage}
          </p>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 text-xs text-[#FCA5A5] bg-[#DC2626]/10 border border-[#DC2626]/30 rounded-lg px-3.5 py-2.5"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <div className="space-y-1.5">
              <label htmlFor="auth-display-name" className="block text-xs font-medium text-[#D1D5DB]">
                Tên hiển thị
              </label>
              <input
                id="auth-display-name"
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Ví dụ: Minh Anh"
                className="w-full bg-[#111317] text-sm text-[#F4F4F5] placeholder-[#6B7280] px-3.5 py-2.5 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C]"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="auth-email" className="block text-xs font-medium text-[#D1D5DB]">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ten@example.com"
              className="w-full bg-[#111317] text-sm text-[#F4F4F5] placeholder-[#6B7280] px-3.5 py-2.5 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="auth-password" className="block text-xs font-medium text-[#D1D5DB]">
              Mật khẩu
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Tối thiểu 6 ký tự"
              className="w-full bg-[#111317] text-sm text-[#F4F4F5] placeholder-[#6B7280] px-3.5 py-2.5 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C]"
            />
          </div>

          {mode === 'register' && (
            <div className="space-y-1.5">
              <label
                htmlFor="auth-confirm-password"
                className="block text-xs font-medium text-[#D1D5DB]"
              >
                Nhập lại mật khẩu
              </label>
              <input
                id="auth-confirm-password"
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Xác nhận lại mật khẩu"
                className="w-full bg-[#111317] text-sm text-[#F4F4F5] placeholder-[#6B7280] px-3.5 py-2.5 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C]"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-2.5 px-4 text-sm font-semibold text-[#0E0F12] bg-[#E5A93C] hover:bg-[#F0B84D] disabled:opacity-60 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            {isSubmitting
              ? 'Đang xử lý...'
              : mode === 'login'
              ? 'Đăng nhập'
              : 'Tạo tài khoản'}
          </button>
        </form>
      </div>
    </div>
  );
}
