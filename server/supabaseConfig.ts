export interface ResolvedSupabaseConfig {
  url: string;
  serviceKey: string;
}

function cleanEnvValue(value: string | undefined): string {
  if (!value) return '';
  let trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isSupabaseAnonJwt(key: string): boolean {
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
    const payload = JSON.parse(payloadJson) as { role?: unknown };
    return payload.role === 'anon';
  } catch {
    return false;
  }
}

export function getSupabaseSecretKey(): string {
  return (
    cleanEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY) ||
    cleanEnvValue(process.env.SUPABASE_SECRET_KEY)
  );
}

export function resolveSupabaseConfig(): ResolvedSupabaseConfig | null {
  const rawUrl =
    cleanEnvValue(process.env.SUPABASE_URL) ||
    cleanEnvValue(process.env.NEXT_PUBLIC_SUPABASE_URL) ||
    cleanEnvValue(process.env.VITE_SUPABASE_URL);

  const serviceKey = getSupabaseSecretKey();
  const anonKeyFallback =
    cleanEnvValue(process.env.SUPABASE_ANON_KEY) ||
    cleanEnvValue(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) ||
    cleanEnvValue(process.env.VITE_SUPABASE_ANON_KEY) ||
    cleanEnvValue(process.env.SUPABASE_PUBLISHABLE_KEY);

  if (!rawUrl && !serviceKey && !anonKeyFallback) {
    if (process.env.VERCEL === '1') {
      throw new Error(
        'Chưa cấu hình SUPABASE_URL và SUPABASE_SERVICE_ROLE_KEY trong Environment Variables của Vercel.'
      );
    }
    return null;
  }

  if (!rawUrl) {
    throw new Error(
      'Thiếu SUPABASE_URL. Vui lòng thêm Project URL (dạng https://<project-ref>.supabase.co) vào biến môi trường.'
    );
  }

  if (/^postgres(ql)?:\/\//i.test(rawUrl)) {
    throw new Error(
      'SUPABASE_URL đang là chuỗi kết nối PostgreSQL. Vui lòng nhập Project URL dạng https://<project-ref>.supabase.co.'
    );
  }

  const normalizedUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(rawUrl)
    ? rawUrl
    : `https://${rawUrl}`;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(normalizedUrl);
  } catch {
    throw new Error(
      'SUPABASE_URL không hợp lệ. Vui lòng nhập đúng định dạng https://<project-ref>.supabase.co.'
    );
  }

  const isLocalHost =
    parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '127.0.0.1';
  if (parsedUrl.protocol !== 'https:' && !(isLocalHost && parsedUrl.protocol === 'http:')) {
    throw new Error(
      'SUPABASE_URL phải sử dụng giao thức https:// (ví dụ https://<project-ref>.supabase.co).'
    );
  }

  if (/^db\.[a-z0-9-]+\.supabase\.co$/i.test(parsedUrl.hostname)) {
    throw new Error(
      'SUPABASE_URL đang là địa chỉ máy chủ PostgreSQL (db.*.supabase.co). Vui lòng dùng Project URL trong Supabase Project Settings -> API (dạng https://<project-ref>.supabase.co).'
    );
  }

  if (
    parsedUrl.hostname === 'supabase.com' ||
    parsedUrl.hostname.endsWith('.supabase.com')
  ) {
    throw new Error(
      'SUPABASE_URL đang là liên kết trang quản trị Supabase. Vui lòng lấy Project URL trong Project Settings -> API (dạng https://<project-ref>.supabase.co).'
    );
  }

  if (!serviceKey) {
    if (anonKeyFallback) {
      throw new Error(
        'Khóa đang dùng là Anon/Publishable key. Máy chủ cần SUPABASE_SERVICE_ROLE_KEY (hoặc Secret key sb_secret_...) trong Supabase Project Settings -> API.'
      );
    }
    throw new Error(
      'Thiếu SUPABASE_SERVICE_ROLE_KEY (hoặc SUPABASE_SECRET_KEY) trong biến môi trường máy chủ.'
    );
  }

  if (serviceKey.startsWith('sb_publishable_') || isSupabaseAnonJwt(serviceKey)) {
    throw new Error(
      'Khóa đang dùng là Publishable/Anon key. Máy chủ cần SUPABASE_SERVICE_ROLE_KEY (hoặc Secret key sb_secret_...) trong Supabase Project Settings -> API.'
    );
  }

  return {
    url: parsedUrl.origin,
    serviceKey,
  };
}
