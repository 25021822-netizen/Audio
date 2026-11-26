export type RepeatMode = 'all' | 'one' | 'none';

export type StudioView = 'player' | 'playlist' | 'albums' | 'equalizer';

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  size: number;
  format: string;
  addedAt: number;
  order: number;
  coverUrl?: string;
  coverDataUrl?: string;
  objectUrl: string;
  uploaderName?: string;
  isOwner?: boolean;
  isCachedOffline?: boolean;
  isLocalOnly?: boolean;
  hasError?: boolean;
}

export interface StoredTrackRecord {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  size: number;
  format: string;
  addedAt: number;
  order: number;
  coverDataUrl?: string;
  uploaderName?: string;
  isOwner?: boolean;
  isLocalOnly?: boolean;
  cachedAt?: number;
  fileBlob: Blob;
}

export interface UserAccount {
  id: string;
  email: string;
  displayName: string;
  createdAt: number;
}

export interface AlbumTrackItem {
  id: string;
  trackId: string;
  title: string;
  artist: string;
  duration: number;
  format: string;
  position: number;
  addedAt: number;
}

export interface Album {
  id: string;
  title: string;
  description: string;
  coverIndex: number;
  createdAt: number;
  tracks: AlbumTrackItem[];
}

export interface EqPreset {
  id: string;
  name: string;
  gains: [number, number, number, number, number];
}

export const EQ_FREQUENCIES = [
  { freq: 60, label: '60 Hz' },
  { freq: 230, label: '230 Hz' },
  { freq: 910, label: '910 Hz' },
  { freq: 3600, label: '3.6 kHz' },
  { freq: 14000, label: '14 kHz' },
] as const;

export const EQ_PRESETS: EqPreset[] = [
  { id: 'flat', name: 'Mặc định', gains: [0, 0, 0, 0, 0] },
  { id: 'bass', name: 'Bass sâu', gains: [5.5, 3.5, 0, 0.5, 1] },
  { id: 'vocal', name: 'Vocal rõ', gains: [-2, 0.5, 4, 3.5, 1.5] },
  { id: 'acoustic', name: 'Acoustic', gains: [2.5, 1.5, 1, 2.5, 3] },
  { id: 'stage', name: 'Sân khấu', gains: [3.5, 1.5, -1, 2.5, 4.5] },
];

export const DEFAULT_COVERS = [
  '/src/assets/images/vinyl_hi_fi_cover_1795689106843.jpg',
  '/src/assets/images/acoustic_wave_cover_1795689107144.jpg',
] as const;
