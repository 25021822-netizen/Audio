export interface ParsedAudioMeta {
  title: string;
  artist: string;
  album: string;
  duration: number;
  format: string;
  coverDataUrl?: string;
}

const AUDIO_EXTENSION_REGEX = /\.(mp3|wav|flac|ogg|oga|m4a|aac|opus|webm|weba)$/i;

export function isAudioFile(file: File): boolean {
  if (file.type && file.type.startsWith('audio/')) {
    return true;
  }
  return AUDIO_EXTENSION_REGEX.test(file.name);
}

export function extractFormatFromFile(file: File): string {
  const extMatch = file.name.match(/\.([a-z0-9]+)$/i);
  if (extMatch) {
    return extMatch[1].toUpperCase();
  }
  if (file.type && file.type.includes('/')) {
    return file.type.split('/')[1].toUpperCase();
  }
  return 'AUDIO';
}

export function parseFilenameMetadata(filename: string): { title: string; artist: string } {
  const baseName = filename.replace(/\.[^/.]+$/, '').replace(/_/g, ' ').trim();
  const separators = [' - ', ' – ', ' — '];
  for (const sep of separators) {
    const idx = baseName.indexOf(sep);
    if (idx > 0 && idx < baseName.length - sep.length) {
      return {
        artist: baseName.slice(0, idx).trim(),
        title: baseName.slice(idx + sep.length).trim(),
      };
    }
  }
  return {
    title: baseName || 'Bản nhạc không tên',
    artist: 'Nghệ sĩ chưa rõ',
  };
}

function decodeTextFrame(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const encoding = bytes[0];
  const payload = bytes.slice(1);

  try {
    if (encoding === 0) {
      return new TextDecoder('iso-8859-1').decode(payload).replace(/\0+$/, '').trim();
    }
    if (encoding === 1) {
      if (payload.length >= 2 && payload[0] === 0xff && payload[1] === 0xfe) {
        return new TextDecoder('utf-16le').decode(payload.slice(2)).replace(/\0+$/, '').trim();
      }
      if (payload.length >= 2 && payload[0] === 0xfe && payload[1] === 0xff) {
        return new TextDecoder('utf-16be').decode(payload.slice(2)).replace(/\0+$/, '').trim();
      }
      return new TextDecoder('utf-16le').decode(payload).replace(/\0+$/, '').trim();
    }
    if (encoding === 2) {
      return new TextDecoder('utf-16be').decode(payload).replace(/\0+$/, '').trim();
    }
    return new TextDecoder('utf-8').decode(payload).replace(/\0+$/, '').trim();
  } catch {
    return '';
  }
}

function extractApicDataUrl(bytes: Uint8Array): Promise<string | undefined> {
  return new Promise((resolve) => {
    try {
      if (bytes.length < 10) {
        resolve(undefined);
        return;
      }
      const encoding = bytes[0];
      let offset = 1;

      // Read MIME type (null-terminated ASCII)
      let mimeEnd = offset;
      while (mimeEnd < bytes.length && bytes[mimeEnd] !== 0) {
        mimeEnd++;
      }
      const mime = new TextDecoder('iso-8859-1').decode(bytes.slice(offset, mimeEnd)) || 'image/jpeg';
      offset = mimeEnd + 1;

      if (offset >= bytes.length) {
        resolve(undefined);
        return;
      }

      // Skip picture type byte
      offset += 1;

      // Skip description (null-terminated according to encoding)
      if (encoding === 1 || encoding === 2) {
        while (offset + 1 < bytes.length && !(bytes[offset] === 0 && bytes[offset + 1] === 0)) {
          offset += 2;
        }
        offset += 2;
      } else {
        while (offset < bytes.length && bytes[offset] !== 0) {
          offset += 1;
        }
        offset += 1;
      }

      if (offset >= bytes.length) {
        resolve(undefined);
        return;
      }

      const imageBytes = bytes.slice(offset);
      if (imageBytes.length < 32) {
        resolve(undefined);
        return;
      }

      const blob = new Blob([imageBytes], { type: mime.startsWith('image/') ? mime : 'image/jpeg' });
      const reader = new FileReader();
      reader.onload = () => {
        resolve(typeof reader.result === 'string' ? reader.result : undefined);
      };
      reader.onerror = () => resolve(undefined);
      reader.readAsDataURL(blob);
    } catch {
      resolve(undefined);
    }
  });
}

async function parseId3v2(file: File): Promise<{
  title?: string;
  artist?: string;
  album?: string;
  coverDataUrl?: string;
}> {
  try {
    const headerSlice = file.slice(0, 10);
    const headerBuf = await headerSlice.arrayBuffer();
    if (headerBuf.byteLength < 10) return {};

    const header = new Uint8Array(headerBuf);
    if (header[0] !== 0x49 || header[1] !== 0x44 || header[2] !== 0x33) {
      return {};
    }

    const majorVersion = header[3];
    if (majorVersion < 3 || majorVersion > 4) {
      return {};
    }

    const tagSize =
      ((header[6] & 0x7f) << 21) |
      ((header[7] & 0x7f) << 14) |
      ((header[8] & 0x7f) << 7) |
      (header[9] & 0x7f);

    const maxRead = Math.min(tagSize + 10, 1024 * 1024 * 2); // Cap at 2MB for safety
    const tagBuf = await file.slice(0, maxRead).arrayBuffer();
    const view = new Uint8Array(tagBuf);

    let offset = 10;
    const flags = header[5];
    const hasExtendedHeader = (flags & 0x40) !== 0;
    if (hasExtendedHeader && offset + 4 <= view.length) {
      const extSize =
        majorVersion === 4
          ? ((view[offset] & 0x7f) << 21) |
            ((view[offset + 1] & 0x7f) << 14) |
            ((view[offset + 2] & 0x7f) << 7) |
            (view[offset + 3] & 0x7f)
          : (view[offset] << 24) |
            (view[offset + 1] << 16) |
            (view[offset + 2] << 8) |
            view[offset + 3];
      offset += extSize;
    }

    const result: {
      title?: string;
      artist?: string;
      album?: string;
      coverDataUrl?: string;
    } = {};

    while (offset + 10 <= view.length) {
      const frameId = String.fromCharCode(
        view[offset],
        view[offset + 1],
        view[offset + 2],
        view[offset + 3]
      );
      if (!/^[A-Z0-9]{4}$/.test(frameId)) {
        break;
      }

      const frameSize =
        majorVersion === 4
          ? ((view[offset + 4] & 0x7f) << 21) |
            ((view[offset + 5] & 0x7f) << 14) |
            ((view[offset + 6] & 0x7f) << 7) |
            (view[offset + 7] & 0x7f)
          : (view[offset + 4] << 24) |
            (view[offset + 5] << 16) |
            (view[offset + 6] << 8) |
            view[offset + 7];

      offset += 10;
      if (frameSize <= 0 || offset + frameSize > view.length) {
        break;
      }

      const frameBytes = view.slice(offset, offset + frameSize);
      if (frameId === 'TIT2' && !result.title) {
        result.title = decodeTextFrame(frameBytes);
      } else if (frameId === 'TPE1' && !result.artist) {
        result.artist = decodeTextFrame(frameBytes);
      } else if (frameId === 'TALB' && !result.album) {
        result.album = decodeTextFrame(frameBytes);
      } else if (frameId === 'APIC' && !result.coverDataUrl) {
        result.coverDataUrl = await extractApicDataUrl(frameBytes);
      }

      offset += frameSize;
    }

    return result;
  } catch {
    return {};
  }
}

function probeAudioDuration(objectUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const audio = new Audio();
    audio.preload = 'metadata';

    const cleanup = () => {
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.src = '';
    };

    const timer = window.setTimeout(() => {
      cleanup();
      resolve(0);
    }, 3500);

    audio.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      cleanup();
      resolve(dur);
    };

    audio.onerror = () => {
      window.clearTimeout(timer);
      cleanup();
      resolve(0);
    };

    audio.src = objectUrl;
  });
}

export async function parseAudioFile(file: File, objectUrl: string): Promise<ParsedAudioMeta> {
  const fallback = parseFilenameMetadata(file.name);
  const format = extractFormatFromFile(file);

  const [id3, duration] = await Promise.all([
    parseId3v2(file),
    probeAudioDuration(objectUrl),
  ]);

  return {
    title: id3.title || fallback.title,
    artist: id3.artist || fallback.artist,
    album: id3.album || 'Tải lên từ thiết bị',
    duration,
    format,
    coverDataUrl: id3.coverDataUrl,
  };
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const totalSec = Math.floor(seconds);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 1) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${mb.toFixed(1)} MB`;
}

export function normalizeSearchText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesTrackSearch(
  track: { title: string; artist: string; album?: string; format?: string },
  normalizedQuery: string
): boolean {
  if (!normalizedQuery) return true;
  const haystacks = [track.title, track.artist, track.album || '', track.format || ''];
  return haystacks.some((field) => normalizeSearchText(field).includes(normalizedQuery));
}

