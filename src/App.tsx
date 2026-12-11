import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CloudUpload,
  Disc3,
  FolderPlus,
  ListMusic,
  LogIn,
  LogOut,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Upload,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AlbumSection } from './components/AlbumSection';
import { AudioVisualizer } from './components/AudioVisualizer';
import { AuthModal } from './components/AuthModal';
import { CoverArtwork } from './components/CoverArtwork';
import { CreateAlbumModal } from './components/CreateAlbumModal';
import { EqualizerPanel } from './components/EqualizerPanel';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PlaylistQueue } from './components/PlaylistQueue';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ShortcutModal } from './components/ShortcutModal';
import { PendingUploadItem, UploadMetadataModal } from './components/UploadMetadataModal';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  Album,
  DEFAULT_COVERS,
  EQ_FREQUENCIES,
  EQ_PRESETS,
  RepeatMode,
  StoredTrackRecord,
  StudioView,
  Track,
  UserAccount,
} from './types/music';
import {
  addTrackToAlbumApi,
  createAlbumApi,
  deleteAlbumApi,
  deleteTrackFromDb,
  fetchAlbums,
  fetchAuthenticatedAudioBlobUrl,
  fetchCurrentSession,
  fetchSharedTracks,
  getAuthToken,
  logoutAccount,
  removeTrackFromAlbumApi,
  uploadTracksToDb,
} from './utils/apiClient';
import {
  formatTime,
  isAudioFile,
  matchesTrackSearch,
  normalizeSearchText,
  parseAudioFile,
} from './utils/audioMetadata';
import {
  cacheSharedTrackForOffline,
  deleteStoredTrack,
  getOfflineTrackRecord,
  loadAlbumsCache,
  loadCachedUser,
  loadPreferences,
  loadStoredTracks,
  saveAlbumsCache,
  saveCachedUser,
  saveOfflineUploadedTrack,
  savePreferences,
  saveTrackRecords,
  storedRecordToTrack,
} from './utils/musicStorage';

interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'error';
  actionLabel?: string;
  onAction?: () => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5] as const;
const SEEK_STEP_SECONDS = 10;

function revokeBlobUrls(list: Track[]): void {
  for (const track of list) {
    if (track.objectUrl.startsWith('blob:')) {
      URL.revokeObjectURL(track.objectUrl);
    }
  }
}

function mergeSharedWithStoredRecords(
  sharedTracks: Track[],
  storedRecords: StoredTrackRecord[]
): Track[] {
  const storedById = new Map(storedRecords.map((r) => [r.id, r]));

  const mergedShared = sharedTracks.map((track) => {
    const cached = storedById.get(track.id);
    if (!cached) return track;
    return {
      ...track,
      isCachedOffline: true,
      objectUrl: URL.createObjectURL(cached.fileBlob),
    };
  });

  const sharedIds = new Set(sharedTracks.map((t) => t.id));
  const localOnlyTracks = storedRecords
    .filter((r) => r.isLocalOnly && !sharedIds.has(r.id))
    .map(storedRecordToTrack);

  return [...localOnlyTracks, ...mergedShared];
}

export default function App() {
  const initialPrefs = useMemo(() => loadPreferences(), []);

  const [tracks, setTracks] = useState<Track[]>([]);
  const [isInitializing, setIsInitializing] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [currentTrackId, setCurrentTrackId] = useState<string | null>(initialPrefs.lastTrackId);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const [repeatMode, setRepeatMode] = useState<RepeatMode>(initialPrefs.repeatMode);
  const [isShuffle, setIsShuffle] = useState<boolean>(initialPrefs.isShuffle);
  const [volume, setVolume] = useState<number>(initialPrefs.volume);
  const [isMuted, setIsMuted] = useState<boolean>(initialPrefs.isMuted);
  const [playbackRate, setPlaybackRate] = useState<number>(initialPrefs.playbackRate);
  const [eqPresetId, setEqPresetId] = useState<string>(initialPrefs.eqPresetId);
  const [eqGains, setEqGains] = useState<[number, number, number, number, number]>(
    initialPrefs.eqGains
  );

  const [activeView, setActiveView] = useState<StudioView>('player');
  const [isShortcutOpen, setIsShortcutOpen] = useState(false);
  const [isWindowDragging, setIsWindowDragging] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null);

  // Auth & Album state
  const [user, setUser] = useState<UserAccount | null>(null);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [activeAlbumId, setActiveAlbumId] = useState<string | null>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>('login');
  const [authContextMessage, setAuthContextMessage] = useState<string | undefined>(undefined);
  const [isCreateAlbumOpen, setIsCreateAlbumOpen] = useState(false);
  const [preselectedAlbumTrackIds, setPreselectedAlbumTrackIds] = useState<string[]>([]);
  const pendingCreateAlbumRef = useRef(false);
  const pendingAlbumTrackIdRef = useRef<string | null>(null);

  // Global song search state
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchResultsOpen, setIsSearchResultsOpen] = useState(false);

  // Pending upload prompt state (asks user for song title & artist)
  const [pendingUploadItems, setPendingUploadItems] = useState<PendingUploadItem[]>([]);
  const skippedFilesCountRef = useRef(0);

  // Offline / PWA state
  const isOnline = useOnlineStatus();
  const [cachingTrackIds, setCachingTrackIds] = useState<Set<string>>(() => new Set());
  const [isCachingAlbumId, setIsCachingAlbumId] = useState<string | null>(null);
  const [isSyncingLocalTracks, setIsSyncingLocalTracks] = useState(false);
  const wasOfflineRef = useRef(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const filtersRef = useRef<BiquadFilterNode[]>([]);
  const dragDepthRef = useRef(0);
  const playedHistoryRef = useRef<string[]>([]);
  const shouldAutoPlayRef = useRef(false);
  const tracksRef = useRef<Track[]>([]);
  const blobFallbackAttemptedRef = useRef<Set<string>>(new Set());

  tracksRef.current = tracks;

  const showToast = useCallback(
    (text: string, tone: 'info' | 'error' = 'info', actionLabel?: string, onAction?: () => void) => {
      setToast({
        id: Date.now(),
        text,
        tone,
        actionLabel,
        onAction,
      });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const durationMs = toast.tone === 'error' ? 9000 : 5000;
    const timer = window.setTimeout(() => {
      setToast(null);
    }, durationMs);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    savePreferences({
      repeatMode,
      isShuffle,
      volume,
      isMuted,
      playbackRate,
      eqPresetId,
      eqGains,
      lastTrackId: currentTrackId,
    });
  }, [repeatMode, isShuffle, volume, isMuted, playbackRate, eqPresetId, eqGains, currentTrackId]);

  // Initial load: load online catalog merged with IndexedDB offline cache, or pure offline cache when offline
  useEffect(() => {
    let active = true;

    async function bootstrap() {
      try {
        const storedRecords = await loadStoredTracks();
        if (!active) return;

        let loadedOnline = false;
        if (navigator.onLine) {
          try {
            const [session, sharedTracks] = await Promise.all([
              fetchCurrentSession().catch(() => ({ user: null })),
              fetchSharedTracks(),
            ]);
            if (!active) return;

            let userAlbums: Album[] = [];
            if (session.user) {
              setUser(session.user);
              void saveCachedUser(session.user);
              userAlbums = await fetchAlbums().catch(() => []);
              void saveAlbumsCache(userAlbums);
            } else {
              setUser(null);
              void saveCachedUser(null);
              void saveAlbumsCache([]);
            }

            if (!active) return;
            const merged = mergeSharedWithStoredRecords(sharedTracks, storedRecords);
            setTracks(merged);
            setAlbums(userAlbums);
            setCurrentTrackId((prev) =>
              prev && merged.some((t) => t.id === prev)
                ? prev
                : merged.length > 0
                ? merged[0].id
                : null
            );
            loadedOnline = true;
          } catch (err) {
            loadedOnline = false;
            if (active && err instanceof Error && !(err instanceof TypeError)) {
              showToast(err.message, 'error');
            }
          }
        }

        if (!loadedOnline && active) {
          const [cachedUser, cachedAlbums] = await Promise.all([
            loadCachedUser(),
            loadAlbumsCache(),
          ]);
          if (!active) return;

          const offlineTracks = storedRecords.map(storedRecordToTrack);
          setUser(cachedUser);
          setAlbums(cachedAlbums);
          setTracks(offlineTracks);
          setCurrentTrackId((prev) =>
            prev && offlineTracks.some((t) => t.id === prev)
              ? prev
              : offlineTracks.length > 0
              ? offlineTracks[0].id
              : null
          );
        }
      } finally {
        if (active) {
          setIsInitializing(false);
        }
      }
    }

    void bootstrap();

    return () => {
      active = false;
      revokeBlobUrls(tracksRef.current);
    };
  }, []);

  // Keep cached albums synced in IndexedDB whenever updated online
  useEffect(() => {
    if (isOnline && user) {
      void saveAlbumsCache(albums);
    }
  }, [albums, isOnline, user]);

  // Refresh shared library when coming back online
  useEffect(() => {
    if (!isOnline) {
      wasOfflineRef.current = true;
      return;
    }

    if (!wasOfflineRef.current) return;
    wasOfflineRef.current = false;

    let active = true;
    async function syncAfterReconnect() {
      try {
        const [storedRecords, session, sharedTracks] = await Promise.all([
          loadStoredTracks(),
          fetchCurrentSession().catch(() => ({ user: null })),
          fetchSharedTracks(),
        ]);
        if (!active) return;

        let nextAlbums: Album[] = [];
        if (session.user) {
          setUser(session.user);
          void saveCachedUser(session.user);
          nextAlbums = await fetchAlbums().catch(() => []);
          void saveAlbumsCache(nextAlbums);
        }

        const merged = mergeSharedWithStoredRecords(sharedTracks, storedRecords);
        revokeBlobUrls(tracksRef.current);
        setTracks(merged);
        if (session.user) {
          setAlbums(nextAlbums);
        }
        showToast('Đã kết nối lại mạng và cập nhật kho nhạc.');
      } catch {
        // Keep current offline list if reconnect check fails
      }
    }

    void syncAfterReconnect();
    return () => {
      active = false;
    };
  }, [isOnline, showToast]);

  const openAuthModal = useCallback((mode: 'login' | 'register', message?: string) => {
    setAuthModalMode(mode);
    setAuthContextMessage(message);
    setIsAuthModalOpen(true);
  }, []);

  const handleAuthenticated = useCallback(
    async (authedUser: UserAccount) => {
      setUser(authedUser);
      void saveCachedUser(authedUser);
      setActiveAlbumId(null);
      blobFallbackAttemptedRef.current.clear();

      try {
        const [storedRecords, sharedTracks, dbAlbums] = await Promise.all([
          loadStoredTracks(),
          fetchSharedTracks(),
          fetchAlbums(),
        ]);
        const merged = mergeSharedWithStoredRecords(sharedTracks, storedRecords);
        revokeBlobUrls(tracksRef.current);
        setTracks(merged);
        setAlbums(dbAlbums);
        void saveAlbumsCache(dbAlbums);
        setCurrentTrackId((prev) =>
          prev && merged.some((t) => t.id === prev)
            ? prev
            : merged.length > 0
            ? merged[0].id
            : null
        );
      } catch {
        setAlbums([]);
      }

      showToast(`Xin chào ${authedUser.displayName}!`);

      if (pendingCreateAlbumRef.current) {
        pendingCreateAlbumRef.current = false;
        const pendingId = pendingAlbumTrackIdRef.current;
        pendingAlbumTrackIdRef.current = null;
        setPreselectedAlbumTrackIds(pendingId ? [pendingId] : []);
        setIsCreateAlbumOpen(true);
      }
    },
    [showToast]
  );

  const handleLogout = useCallback(async () => {
    await logoutAccount();
    setUser(null);
    void saveCachedUser(null);
    void saveAlbumsCache([]);
    setAlbums([]);
    setActiveAlbumId(null);
    blobFallbackAttemptedRef.current.clear();

    try {
      const [storedRecords, sharedTracks] = await Promise.all([
        loadStoredTracks(),
        fetchSharedTracks(),
      ]);
      const merged = mergeSharedWithStoredRecords(sharedTracks, storedRecords);
      revokeBlobUrls(tracksRef.current);
      setTracks(merged);
      setCurrentTrackId((prev) =>
        prev && merged.some((t) => t.id === prev)
          ? prev
          : merged.length > 0
          ? merged[0].id
          : null
      );
    } catch {
      // Keep current shared tracks if refresh fails
    }
    showToast('Đã đăng xuất tài khoản.');
  }, [showToast]);

  const activeAlbum = useMemo(
    () => albums.find((a) => a.id === activeAlbumId) ?? null,
    [albums, activeAlbumId]
  );

  const queueTracks = useMemo(() => {
    if (!activeAlbum) return tracks;
    const trackMap = new Map(tracks.map((t) => [t.id, t]));
    const resolved: Track[] = [];
    for (const item of activeAlbum.tracks) {
      const local = trackMap.get(item.trackId);
      if (local) resolved.push(local);
    }
    return resolved;
  }, [tracks, activeAlbum]);

  // Initialize Web Audio API Graph once on user gesture
  const ensureAudioGraph = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;

    try {
      if (!audioCtxRef.current) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;

        const ctx = new AudioCtx();
        const source = ctx.createMediaElementSource(audio);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.82;

        const filters = EQ_FREQUENCIES.map((band, idx) => {
          const filter = ctx.createBiquadFilter();
          filter.type =
            idx === 0 ? 'lowshelf' : idx === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
          filter.frequency.value = band.freq;
          filter.Q.value = 1.1;
          filter.gain.value = eqGains[idx] ?? 0;
          return filter;
        });

        let previousNode: AudioNode = source;
        for (const filter of filters) {
          previousNode.connect(filter);
          previousNode = filter;
        }
        previousNode.connect(analyser);
        analyser.connect(ctx.destination);

        audioCtxRef.current = ctx;
        sourceNodeRef.current = source;
        filtersRef.current = filters;
        setAnalyserNode(analyser);
      }

      if (audioCtxRef.current.state === 'suspended') {
        await audioCtxRef.current.resume();
      }
    } catch {
      // Fallback to standard <audio> output if Web Audio API fails
    }
  }, [eqGains]);

  useEffect(() => {
    filtersRef.current.forEach((filter, idx) => {
      if (filter && typeof eqGains[idx] === 'number') {
        filter.gain.value = eqGains[idx];
      }
    });
  }, [eqGains]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = isMuted ? 0 : volume;
    audio.muted = isMuted;
  }, [volume, isMuted]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = playbackRate;
  }, [playbackRate]);

  const currentIndex = useMemo(
    () => queueTracks.findIndex((t) => t.id === currentTrackId),
    [queueTracks, currentTrackId]
  );

  const currentTrack = useMemo(
    () => tracks.find((t) => t.id === currentTrackId) ?? null,
    [tracks, currentTrackId]
  );

  const playAudioElement = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;

    await ensureAudioGraph();
    try {
      await audio.play();
      setIsPlaying(true);
    } catch {
      setIsPlaying(false);
      showToast('Nhấn nút Phát để bắt đầu nghe nhạc.', 'info');
    }
  }, [ensureAudioGraph, showToast]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!currentTrack) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      return;
    }

    const resolvedAbsolute = currentTrack.objectUrl.startsWith('/')
      ? `${window.location.origin}${currentTrack.objectUrl}`
      : currentTrack.objectUrl;

    if (audio.src !== resolvedAbsolute) {
      audio.src = currentTrack.objectUrl;
      audio.playbackRate = playbackRate;
      setCurrentTime(0);
      setDuration(currentTrack.duration || 0);
    }

    if (shouldAutoPlayRef.current) {
      shouldAutoPlayRef.current = false;
      void playAudioElement();
    }
  }, [currentTrack, playbackRate, playAudioElement]);

  useEffect(() => {
    if (!('mediaSession' in navigator) || !currentTrack) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: activeAlbum?.title || currentTrack.album,
        artwork: [
          {
            src:
              currentTrack.coverDataUrl ||
              DEFAULT_COVERS[Math.max(0, currentIndex) % DEFAULT_COVERS.length],
            sizes: '512x512',
            type: 'image/jpeg',
          },
        ],
      });
    } catch {
      // Ignore MediaMetadata errors
    }
  }, [currentTrack, currentIndex, activeAlbum]);

  const selectAndPlayTrack = useCallback(
    (trackId: string) => {
      const target = tracksRef.current.find((t) => t.id === trackId);
      if (
        target &&
        !isOnline &&
        !target.isCachedOffline &&
        !target.objectUrl.startsWith('blob:')
      ) {
        showToast(
          `"${target.title}" chưa được lưu ngoại tuyến. Hãy kết nối mạng để phát.`,
          'error'
        );
        return;
      }

      if (trackId === currentTrackId && audioRef.current) {
        if (isPlaying) {
          audioRef.current.pause();
          setIsPlaying(false);
        } else {
          void playAudioElement();
        }
        return;
      }

      shouldAutoPlayRef.current = true;
      setCurrentTrackId(trackId);
      if (!playedHistoryRef.current.includes(trackId)) {
        playedHistoryRef.current.push(trackId);
      }
    },
    [currentTrackId, isOnline, isPlaying, playAudioElement, showToast]
  );

  const togglePlayPause = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || queueTracks.length === 0) return;

    if (!currentTrackId || !queueTracks.some((t) => t.id === currentTrackId)) {
      const firstPlayable = isOnline
        ? queueTracks[0]
        : queueTracks.find((t) => t.isCachedOffline || t.objectUrl.startsWith('blob:'));
      if (!firstPlayable) {
        showToast('Chưa có bài hát nào được lưu để nghe ngoại tuyến.', 'error');
        return;
      }
      shouldAutoPlayRef.current = true;
      setCurrentTrackId(firstPlayable.id);
      return;
    }

    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      void playAudioElement();
    }
  }, [queueTracks, currentTrackId, isOnline, isPlaying, playAudioElement, showToast]);

  const handleNextTrack = useCallback(
    (autoTriggered = false) => {
      const candidatePool = isOnline
        ? queueTracks
        : queueTracks.filter((t) => t.isCachedOffline || t.objectUrl.startsWith('blob:'));

      if (candidatePool.length === 0) {
        setIsPlaying(false);
        return;
      }

      if (autoTriggered && repeatMode === 'one' && currentTrackId) {
        const audio = audioRef.current;
        if (audio) {
          audio.currentTime = 0;
          void playAudioElement();
        }
        return;
      }

      let nextTrack: Track | undefined;

      if (isShuffle && candidatePool.length > 1) {
        const unplayed = candidatePool.filter(
          (t) => t.id !== currentTrackId && !playedHistoryRef.current.includes(t.id) && !t.hasError
        );
        if (unplayed.length > 0) {
          nextTrack = unplayed[Math.floor(Math.random() * unplayed.length)];
        } else if (repeatMode === 'all' || !autoTriggered) {
          playedHistoryRef.current = currentTrackId ? [currentTrackId] : [];
          const pool = candidatePool.filter((t) => t.id !== currentTrackId && !t.hasError);
          nextTrack =
            pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : candidatePool[0];
        }
      } else {
        const idx = candidatePool.findIndex((t) => t.id === currentTrackId);
        const nextIdx = idx + 1;
        if (nextIdx < candidatePool.length) {
          nextTrack = candidatePool[nextIdx];
        } else if (repeatMode === 'all' || !autoTriggered) {
          nextTrack = candidatePool[0];
        }
      }

      if (!nextTrack) {
        setIsPlaying(false);
        return;
      }

      if (nextTrack.id === currentTrackId && audioRef.current) {
        audioRef.current.currentTime = 0;
        void playAudioElement();
        return;
      }

      shouldAutoPlayRef.current = true;
      setCurrentTrackId(nextTrack.id);
      if (!playedHistoryRef.current.includes(nextTrack.id)) {
        playedHistoryRef.current.push(nextTrack.id);
      }
    },
    [queueTracks, repeatMode, currentTrackId, isOnline, isShuffle, playAudioElement]
  );

  const handlePrevTrack = useCallback(() => {
    if (queueTracks.length === 0) return;
    const audio = audioRef.current;

    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }

    const idx = queueTracks.findIndex((t) => t.id === currentTrackId);
    const prevIdx = idx <= 0 ? queueTracks.length - 1 : idx - 1;
    const prevTrack = queueTracks[prevIdx];
    if (!prevTrack) return;

    shouldAutoPlayRef.current = true;
    setCurrentTrackId(prevTrack.id);
  }, [queueTracks, currentTrackId]);

  const handleSeek = useCallback((newTime: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const clamped = Math.max(0, Math.min(audio.duration || newTime, newTime));
    audio.currentTime = clamped;
    setCurrentTime(clamped);
  }, []);

  const handleSeekBy = useCallback(
    (deltaSeconds: number) => {
      const audio = audioRef.current;
      if (!audio || !currentTrack) return;
      const target = Math.max(
        0,
        Math.min(duration || audio.duration || 0, audio.currentTime + deltaSeconds)
      );
      audio.currentTime = target;
      setCurrentTime(target);
    },
    [currentTrack, duration]
  );

  const cycleRepeatMode = useCallback(() => {
    setRepeatMode((prev) => {
      if (prev === 'all') return 'one';
      if (prev === 'one') return 'none';
      return 'all';
    });
  }, []);

  const handleAudioFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const audioFiles = files.filter(isAudioFile);
      if (audioFiles.length === 0) {
        showToast(
          'Không tìm thấy định dạng âm thanh hợp lệ (hỗ trợ MP3, WAV, FLAC, M4A, OGG, AAC).',
          'error'
        );
        return;
      }

      skippedFilesCountRef.current = files.length - audioFiles.length;

      try {
        const parsedItems = await Promise.all(
          audioFiles.map(async (file, index) => {
            const tempUrl = URL.createObjectURL(file);
            const meta = await parseAudioFile(file, tempUrl);
            const detectedArtist =
              meta.artist === 'Nghệ sĩ chưa rõ' ? '' : meta.artist;
            return {
              key: `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`,
              file,
              tempUrl,
              title: meta.title,
              artist: detectedArtist,
              album: meta.album,
              duration: meta.duration,
              format: meta.format,
              coverDataUrl: meta.coverDataUrl,
            } satisfies PendingUploadItem;
          })
        );

        setPendingUploadItems((prev) => {
          for (const old of prev) {
            if (old.tempUrl.startsWith('blob:')) {
              URL.revokeObjectURL(old.tempUrl);
            }
          }
          return parsedItems;
        });
      } catch {
        showToast('Không thể đọc thông tin tệp âm thanh.', 'error');
      }
    },
    [showToast]
  );

  const handleCancelUploadModal = useCallback(() => {
    setPendingUploadItems((prev) => {
      for (const item of prev) {
        if (item.tempUrl.startsWith('blob:')) {
          URL.revokeObjectURL(item.tempUrl);
        }
      }
      return [];
    });
    skippedFilesCountRef.current = 0;
  }, []);

  const handleConfirmUpload = useCallback(
    async (finalItems: PendingUploadItem[]) => {
      if (finalItems.length === 0) return;

      setIsUploading(true);

      const saveOfflineBatch = async (reasonOffline: boolean) => {
        const baseOrder = tracksRef.current.length;
        const offlineTracks = await Promise.all(
          finalItems.map((item, index) =>
            saveOfflineUploadedTrack({
              file: item.file,
              title: item.title,
              artist: item.artist,
              album: item.album,
              duration: item.duration,
              format: item.format,
              coverDataUrl: item.coverDataUrl,
              uploaderName: user?.displayName || 'Thiết bị này (offline)',
              order: baseOrder + index,
            })
          )
        );

        for (const item of finalItems) {
          if (item.tempUrl.startsWith('blob:')) {
            URL.revokeObjectURL(item.tempUrl);
          }
        }

        const wasPlaying = isPlaying;
        const hadTracks = tracksRef.current.length > 0;

        setPendingUploadItems([]);
        setTracks((prev) => [...offlineTracks, ...prev]);
        setActiveAlbumId(null);

        if (offlineTracks.length > 0) {
          const firstNewId = offlineTracks[0].id;
          if (!wasPlaying || !hadTracks) {
            shouldAutoPlayRef.current = true;
            setCurrentTrackId(firstNewId);
            playedHistoryRef.current = [firstNewId];
          }
          showToast(
            reasonOffline
              ? `Đang ngoại tuyến: đã lưu ${offlineTracks.length} bài hát vào thiết bị để phát ngay.`
              : `Không thể kết nối máy chủ: đã lưu ${offlineTracks.length} bài hát vào bộ nhớ ngoại tuyến.`
          );
        }
      };

      try {
        if (!navigator.onLine) {
          await saveOfflineBatch(true);
          return;
        }

        let newTracks: Track[];
        try {
          newTracks = await uploadTracksToDb(
            finalItems.map((item) => ({
              file: item.file,
              title: item.title,
              artist: item.artist,
              album: item.album,
              duration: item.duration,
              format: item.format,
              coverDataUrl: item.coverDataUrl,
            }))
          );
        } catch (uploadErr) {
          if (!navigator.onLine || uploadErr instanceof TypeError) {
            await saveOfflineBatch(false);
            return;
          }
          throw uploadErr;
        }

        for (const item of finalItems) {
          if (item.tempUrl.startsWith('blob:')) {
            URL.revokeObjectURL(item.tempUrl);
          }
        }

        const wasPlaying = isPlaying;
        const hadTracks = tracksRef.current.length > 0;

        setPendingUploadItems([]);
        setTracks((prev) => [...newTracks, ...prev]);
        setActiveAlbumId(null);

        if (newTracks.length > 0) {
          const firstNewId = newTracks[0].id;
          if (!wasPlaying || !hadTracks) {
            shouldAutoPlayRef.current = true;
            setCurrentTrackId(firstNewId);
            playedHistoryRef.current = [firstNewId];
            showToast(
              `Đã thêm ${newTracks.length} bài hát vào kho nhạc chung và bắt đầu phát liên tục.`
            );
          } else {
            showToast(
              `Đã thêm ${newTracks.length} bài hát vào kho nhạc chung.`,
              'info',
              'Phát ngay',
              () => {
                shouldAutoPlayRef.current = true;
                setCurrentTrackId(firstNewId);
              }
            );
          }
        }

        const skipped = skippedFilesCountRef.current;
        skippedFilesCountRef.current = 0;
        if (skipped > 0) {
          showToast(
            `Đã thêm ${newTracks.length} file nhạc (bỏ qua ${skipped} tệp không phải âm thanh).`,
            'info'
          );
        }
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Không thể tải tệp âm thanh lên.',
          'error'
        );
        throw err;
      } finally {
        setIsUploading(false);
      }
    },
    [isPlaying, showToast, user]
  );

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handleAudioFiles(e.target.files);
      e.target.value = '';
    }
  };

  const handleToggleOfflineTrack = useCallback(
    async (track: Track) => {
      if (track.isLocalOnly) return;

      if (track.isCachedOffline) {
        await deleteStoredTrack(track.id);
        setTracks((prev) =>
          prev.map((t) => {
            if (t.id !== track.id) return t;
            if (t.objectUrl.startsWith('blob:')) {
              URL.revokeObjectURL(t.objectUrl);
            }
            return {
              ...t,
              isCachedOffline: false,
              objectUrl: `/api/tracks/${encodeURIComponent(t.id)}/audio`,
            };
          })
        );
        showToast(`Đã gỡ "${track.title}" khỏi bộ nhớ ngoại tuyến.`);
        return;
      }

      if (!isOnline) {
        showToast('Cần kết nối mạng để tải bài hát về nghe ngoại tuyến.', 'error');
        return;
      }

      setCachingTrackIds((prev) => {
        const next = new Set(prev);
        next.add(track.id);
        return next;
      });

      try {
        const blobUrl = await cacheSharedTrackForOffline(track, getAuthToken());
        setTracks((prev) =>
          prev.map((t) =>
            t.id === track.id
              ? {
                  ...t,
                  isCachedOffline: true,
                  objectUrl: blobUrl,
                }
              : t
          )
        );
        showToast(`Đã lưu "${track.title}" để nghe ngoại tuyến.`);
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Không thể lưu bài hát vào bộ nhớ máy.',
          'error'
        );
      } finally {
        setCachingTrackIds((prev) => {
          const next = new Set(prev);
          next.delete(track.id);
          return next;
        });
      }
    },
    [isOnline, showToast]
  );

  const handleCacheAlbumOffline = useCallback(
    async (album: Album) => {
      if (!isOnline) {
        showToast('Cần kết nối mạng để tải album về nghe ngoại tuyến.', 'error');
        return;
      }

      const trackMap = new Map(tracksRef.current.map((t) => [t.id, t]));
      const targets = album.tracks
        .map((item) => trackMap.get(item.trackId))
        .filter((t): t is Track => Boolean(t && !t.isCachedOffline));

      if (targets.length === 0) {
        showToast(`Tất cả bài hát trong "${album.title}" đã sẵn sàng ngoại tuyến.`);
        return;
      }

      setIsCachingAlbumId(album.id);
      let savedCount = 0;

      try {
        for (const target of targets) {
          const blobUrl = await cacheSharedTrackForOffline(target, getAuthToken());
          savedCount += 1;
          setTracks((prev) =>
            prev.map((t) =>
              t.id === target.id
                ? {
                    ...t,
                    isCachedOffline: true,
                    objectUrl: blobUrl,
                  }
                : t
            )
          );
        }
        showToast(`Đã lưu ${savedCount} bài hát trong "${album.title}" để nghe ngoại tuyến.`);
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : `Đã lưu ${savedCount}/${targets.length} bài hát trong album.`,
          'error'
        );
      } finally {
        setIsCachingAlbumId(null);
      }
    },
    [isOnline, showToast]
  );

  const handleSyncLocalTracks = useCallback(async () => {
    if (!isOnline) {
      showToast('Vui lòng kết nối mạng để đồng bộ bài hát lên kho chung.', 'error');
      return;
    }

    const localTracks = tracksRef.current.filter((t) => t.isLocalOnly);
    if (localTracks.length === 0) return;

    setIsSyncingLocalTracks(true);
    try {
      const uploadPayload: Array<{
        oldId: string;
        record: StoredTrackRecord;
        file: File;
      }> = [];

      for (const localTrack of localTracks) {
        const record = await getOfflineTrackRecord(localTrack.id);
        if (!record) continue;
        const ext = (record.format || 'mp3').toLowerCase();
        const file = new File([record.fileBlob], `${record.title}.${ext}`, {
          type: record.fileBlob.type || 'audio/mpeg',
        });
        uploadPayload.push({ oldId: localTrack.id, record, file });
      }

      if (uploadPayload.length === 0) {
        showToast('Không tìm thấy tệp âm thanh cục bộ để đồng bộ.', 'error');
        return;
      }

      const uploaded = await uploadTracksToDb(
        uploadPayload.map(({ record, file }) => ({
          file,
          title: record.title,
          artist: record.artist,
          album: record.album,
          duration: record.duration,
          format: record.format,
          coverDataUrl: record.coverDataUrl,
        }))
      );

      const replacementMap = new Map<string, Track>();
      const newCachedRecords: StoredTrackRecord[] = [];

      for (let i = 0; i < uploadPayload.length; i += 1) {
        const oldEntry = uploadPayload[i];
        const serverTrack = uploaded[i];
        if (!serverTrack) continue;

        newCachedRecords.push({
          ...oldEntry.record,
          id: serverTrack.id,
          isLocalOnly: false,
          isOwner: serverTrack.isOwner ?? true,
          uploaderName: serverTrack.uploaderName,
        });

        replacementMap.set(oldEntry.oldId, {
          ...serverTrack,
          isCachedOffline: true,
          isLocalOnly: false,
          objectUrl: URL.createObjectURL(oldEntry.record.fileBlob),
        });
      }

      if (newCachedRecords.length > 0) {
        await saveTrackRecords(newCachedRecords);
      }
      for (const { oldId } of uploadPayload) {
        await deleteStoredTrack(oldId);
      }

      setTracks((prev) =>
        prev.map((t) => {
          const next = replacementMap.get(t.id);
          if (!next) return t;
          if (t.objectUrl.startsWith('blob:')) {
            URL.revokeObjectURL(t.objectUrl);
          }
          return next;
        })
      );

      setCurrentTrackId((prev) => {
        if (!prev) return prev;
        const next = replacementMap.get(prev);
        return next ? next.id : prev;
      });

      showToast(`Đã đồng bộ ${uploaded.length} bài hát lên kho nhạc chung.`);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Không thể đồng bộ bài hát lên kho chung.',
        'error'
      );
    } finally {
      setIsSyncingLocalTracks(false);
    }
  }, [isOnline, showToast]);

  const handleRemoveTrack = useCallback(
    async (trackId: string) => {
      const target = tracksRef.current.find((t) => t.id === trackId);
      if (target?.isLocalOnly) {
        await deleteStoredTrack(trackId);
      } else {
        try {
          await deleteTrackFromDb(trackId);
          await deleteStoredTrack(trackId);
        } catch (err) {
          showToast(
            err instanceof Error ? err.message : 'Không thể xóa bài hát khỏi kho chung.',
            'error'
          );
          return;
        }
      }

      setTracks((prev) => {
        const idx = prev.findIndex((t) => t.id === trackId);
        if (idx === -1) return prev;
        const removed = prev[idx];
        if (removed.objectUrl.startsWith('blob:')) {
          URL.revokeObjectURL(removed.objectUrl);
        }

        const nextList = prev.filter((t) => t.id !== trackId);

        if (trackId === currentTrackId) {
          if (nextList.length === 0) {
            setCurrentTrackId(null);
            setIsPlaying(false);
          } else {
            const replacement = nextList[Math.min(idx, nextList.length - 1)];
            shouldAutoPlayRef.current = isPlaying;
            setCurrentTrackId(replacement.id);
          }
        }

        return nextList;
      });

      setAlbums((prev) =>
        prev.map((alb) => ({
          ...alb,
          tracks: alb.tracks.filter((t) => t.trackId !== trackId),
        }))
      );
      showToast(
        target?.isLocalOnly
          ? 'Đã xóa bài hát khỏi bộ nhớ thiết bị.'
          : 'Đã xóa bài hát bạn đã đăng khỏi kho nhạc chung.'
      );
    },
    [currentTrackId, isPlaying, showToast]
  );

  const handleReorderTrack = useCallback((fromIndex: number, toIndex: number) => {
    setTracks((prev) => {
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= prev.length ||
        toIndex >= prev.length ||
        fromIndex === toIndex
      ) {
        return prev;
      }

      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next.map((t, idx) => ({ ...t, order: idx }));
    });
  }, []);

  // Album handlers
  const handleOpenCreateAlbum = useCallback(
    (initialTrack?: Track) => {
      const preselect = initialTrack ? [initialTrack.id] : [];
      if (!user) {
        pendingCreateAlbumRef.current = true;
        pendingAlbumTrackIdRef.current = initialTrack?.id ?? null;
        openAuthModal(
          'login',
          initialTrack
            ? `Đăng nhập hoặc đăng ký để lưu "${initialTrack.title}" vào album riêng của bạn.`
            : 'Đăng nhập hoặc đăng ký tài khoản để tạo và lưu album phát của riêng bạn.'
        );
        return;
      }
      setPreselectedAlbumTrackIds(preselect);
      setIsCreateAlbumOpen(true);
    },
    [user, openAuthModal]
  );

  const handleCreateAlbum = useCallback(
    async (payload: {
      title: string;
      description: string;
      coverIndex: number;
      selectedTracks: Track[];
    }) => {
      const created = await createAlbumApi({
        title: payload.title,
        description: payload.description,
        coverIndex: payload.coverIndex,
        tracks: payload.selectedTracks,
      });
      setAlbums((prev) => [created, ...prev]);
      showToast(`Đã tạo album "${created.title}".`);
    },
    [showToast]
  );

  const handleDeleteAlbum = useCallback(
    async (albumId: string) => {
      await deleteAlbumApi(albumId);
      setAlbums((prev) => prev.filter((a) => a.id !== albumId));
      if (activeAlbumId === albumId) {
        setActiveAlbumId(null);
      }
      showToast('Đã xóa album.');
    },
    [activeAlbumId, showToast]
  );

  const handleAddTrackToAlbum = useCallback(
    async (albumId: string, track: Track) => {
      if (!user) {
        openAuthModal('login', 'Đăng nhập để thêm bài hát vào album.');
        return;
      }
      try {
        const updatedAlbum = await addTrackToAlbumApi(albumId, track);
        setAlbums((prev) => prev.map((a) => (a.id === albumId ? updatedAlbum : a)));
        showToast(`Đã thêm "${track.title}" vào album "${updatedAlbum.title}".`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Không thể thêm vào album.', 'error');
      }
    },
    [user, openAuthModal, showToast]
  );

  const handleRemoveTrackFromAlbum = useCallback(
    async (albumId: string, trackId: string) => {
      try {
        const updatedAlbum = await removeTrackFromAlbumApi(albumId, trackId);
        setAlbums((prev) => prev.map((a) => (a.id === albumId ? updatedAlbum : a)));
        showToast('Đã gỡ bài hát khỏi album.');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Không thể gỡ bài hát.', 'error');
      }
    },
    [showToast]
  );

  const handlePlayAlbum = useCallback(
    (album: Album) => {
      const trackMap = new Map(tracks.map((t) => [t.id, t]));
      const playable = album.tracks
        .map((item) => trackMap.get(item.trackId))
        .filter((t): t is Track => Boolean(t));

      if (playable.length === 0) {
        showToast('Album này chưa có bài hát nào để phát.', 'error');
        return;
      }

      setActiveAlbumId(album.id);
      setActiveView('player');
      shouldAutoPlayRef.current = true;
      setCurrentTrackId(playable[0].id);
      playedHistoryRef.current = [playable[0].id];
      showToast(`Đang phát album "${album.title}" (${playable.length} bài).`);
    },
    [tracks, showToast]
  );

  const handlePlayTrackFromAlbum = useCallback(
    (album: Album, trackId: string) => {
      const found = tracks.find((t) => t.id === trackId);
      if (!found) {
        showToast('Không tìm thấy tệp nhạc của bài hát này.', 'error');
        return;
      }
      setActiveAlbumId(album.id);
      setActiveView('player');
      shouldAutoPlayRef.current = true;
      setCurrentTrackId(trackId);
    },
    [tracks, showToast]
  );

  const handleSelectEqPreset = (presetId: string) => {
    const found = EQ_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setEqPresetId(found.id);
    setEqGains([...found.gains] as [number, number, number, number, number]);
  };

  const handleChangeEqBand = (index: number, value: number) => {
    setEqPresetId('custom');
    setEqGains((prev) => {
      const next = [...prev] as [number, number, number, number, number];
      next[index] = value;
      return next;
    });
  };

  const handleResetEq = () => {
    setEqPresetId('flat');
    setEqGains([0, 0, 0, 0, 0]);
  };

  useEffect(() => {
    const onDragEnter = (e: globalThis.DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
        dragDepthRef.current += 1;
        setIsWindowDragging(true);
      }
    };

    const onDragOver = (e: globalThis.DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
      }
    };

    const onDragLeave = (e: globalThis.DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) {
          setIsWindowDragging(false);
        }
      }
    };

    const onDrop = (e: globalThis.DragEvent) => {
      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        e.preventDefault();
        dragDepthRef.current = 0;
        setIsWindowDragging(false);
        void handleAudioFiles(e.dataTransfer.files);
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);

    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleAudioFiles]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        pendingUploadItems.length > 0 ||
        isAuthModalOpen ||
        isCreateAlbumOpen ||
        isShortcutOpen
      ) {
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        if (e.shiftKey) {
          handleNextTrack(false);
        } else {
          handleSeekBy(SEEK_STEP_SECONDS);
        }
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        if (e.shiftKey) {
          handlePrevTrack();
        } else {
          handleSeekBy(-SEEK_STEP_SECONDS);
        }
      } else if (e.key.toLowerCase() === 'l') {
        handleSeekBy(SEEK_STEP_SECONDS);
      } else if (e.key.toLowerCase() === 'j') {
        handleSeekBy(-SEEK_STEP_SECONDS);
      } else if (e.key.toLowerCase() === 'n') {
        handleNextTrack(false);
      } else if (e.key.toLowerCase() === 'p') {
        handlePrevTrack();
      } else if (e.key.toLowerCase() === 's') {
        setIsShuffle((prev) => !prev);
      } else if (e.key.toLowerCase() === 'r') {
        cycleRepeatMode();
      } else if (e.key.toLowerCase() === 'm') {
        setIsMuted((prev) => !prev);
      } else if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setIsSearchResultsOpen(true);
      } else if (e.key.toLowerCase() === 'u') {
        fileInputRef.current?.click();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    pendingUploadItems.length,
    isAuthModalOpen,
    isCreateAlbumOpen,
    isShortcutOpen,
    togglePlayPause,
    handleNextTrack,
    handlePrevTrack,
    handleSeekBy,
    cycleRepeatMode,
  ]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setIsSearchResultsOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, []);

  const normalizedGlobalQuery = useMemo(
    () => normalizeSearchText(searchQuery),
    [searchQuery]
  );

  const globalSearchMatches = useMemo(() => {
    if (!normalizedGlobalQuery) return [];
    return tracks.filter((t) => matchesTrackSearch(t, normalizedGlobalQuery)).slice(0, 8);
  }, [tracks, normalizedGlobalQuery]);

  const handleEmptyDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleAudioFiles(e.dataTransfer.files);
    }
  };

  const cachedTracksCount = useMemo(
    () => tracks.filter((t) => t.isCachedOffline || t.objectUrl.startsWith('blob:')).length,
    [tracks]
  );

  const localOnlyCount = useMemo(
    () => tracks.filter((t) => t.isLocalOnly).length,
    [tracks]
  );

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const volumePct = isMuted ? 0 : volume * 100;

  const repeatLabel =
    repeatMode === 'all'
      ? 'Lặp toàn bộ danh sách'
      : repeatMode === 'one'
      ? 'Lặp lại 1 bài'
      : 'Không lặp lại';

  return (
    <div className="min-h-screen flex flex-col bg-[#0E0F12] text-[#F4F4F5]">
      <audio
        ref={audioRef}
        preload="metadata"
        onTimeUpdate={() => {
          if (audioRef.current) {
            setCurrentTime(audioRef.current.currentTime);
          }
        }}
        onLoadedMetadata={() => {
          if (audioRef.current && Number.isFinite(audioRef.current.duration)) {
            const realDur = audioRef.current.duration;
            setDuration(realDur);
            if (currentTrack && currentTrack.duration === 0 && realDur > 0) {
              setTracks((prev) =>
                prev.map((t) => (t.id === currentTrack.id ? { ...t, duration: realDur } : t))
              );
            }
          }
        }}
        onEnded={() => handleNextTrack(true)}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onError={async () => {
          if (!currentTrack) return;

          if (!currentTrack.objectUrl.startsWith('blob:')) {
            const cachedRecord = await getOfflineTrackRecord(currentTrack.id);
            if (cachedRecord) {
              const offlineBlobUrl = URL.createObjectURL(cachedRecord.fileBlob);
              setTracks((prev) =>
                prev.map((t) =>
                  t.id === currentTrack.id
                    ? { ...t, isCachedOffline: true, objectUrl: offlineBlobUrl }
                    : t
                )
              );
              shouldAutoPlayRef.current = true;
              return;
            }
          }

          // If streaming from /api/tracks/:id/audio failed (e.g. iframe blocked cookies), retry via Bearer fetch -> blob URL
          if (
            currentTrack.objectUrl.startsWith('/api/') &&
            !blobFallbackAttemptedRef.current.has(currentTrack.id)
          ) {
            blobFallbackAttemptedRef.current.add(currentTrack.id);
            const blobUrl = await fetchAuthenticatedAudioBlobUrl(currentTrack.objectUrl);
            if (blobUrl) {
              setTracks((prev) =>
                prev.map((t) => (t.id === currentTrack.id ? { ...t, objectUrl: blobUrl } : t))
              );
              shouldAutoPlayRef.current = true;
              return;
            }
          }

          setTracks((prev) =>
            prev.map((t) => (t.id === currentTrack.id ? { ...t, hasError: true } : t))
          );
          showToast(
            `Không thể phát "${currentTrack.title}". Đang chuyển sang bài tiếp theo.`,
            'error'
          );
          window.setTimeout(() => {
            handleNextTrack(true);
          }, 1200);
        }}
      />

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a,.aac,.opus,.webm"
        onChange={handleFileInputChange}
        className="sr-only"
        aria-label="Chọn file nhạc từ máy tính"
      />

      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#0E0F12]/90 backdrop-blur-md border-b border-white/[0.08]">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveView('player');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="text-lg font-bold tracking-tight text-[#F4F4F5] font-display whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded"
          >
            Sóng Nhạc
          </a>

          <nav
            aria-label="Điều hướng chính"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            <button
              type="button"
              onClick={() => setActiveView('player')}
              className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded-t ${
                activeView === 'player'
                  ? 'text-[#F4F4F5] border-[#E5A93C]'
                  : 'text-[#9CA3AF] border-transparent hover:text-[#F4F4F5]'
              }`}
            >
              Trình phát
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveView('playlist');
                const el = document.getElementById('playlist-section');
                el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
              }}
              className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded-t ${
                activeView === 'playlist'
                  ? 'text-[#F4F4F5] border-[#E5A93C]'
                  : 'text-[#9CA3AF] border-transparent hover:text-[#F4F4F5]'
              }`}
            >
              Danh sách phát
            </button>
            <button
              type="button"
              onClick={() => setActiveView('albums')}
              className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded-t ${
                activeView === 'albums'
                  ? 'text-[#F4F4F5] border-[#E5A93C]'
                  : 'text-[#9CA3AF] border-transparent hover:text-[#F4F4F5]'
              }`}
            >
              Album
            </button>
            <button
              type="button"
              onClick={() => setActiveView('equalizer')}
              className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded-t ${
                activeView === 'equalizer'
                  ? 'text-[#F4F4F5] border-[#E5A93C]'
                  : 'text-[#9CA3AF] border-transparent hover:text-[#F4F4F5]'
              }`}
            >
              Bộ chỉnh âm
            </button>
            <button
              type="button"
              onClick={() => setIsShortcutOpen(true)}
              className="whitespace-nowrap shrink-0 py-1 text-[#9CA3AF] border-b-2 border-transparent hover:text-[#F4F4F5] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded-t"
            >
              Phím tắt
            </button>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton />

            {user ? (
              <div className="flex items-center gap-2.5">
                <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-[#D1D5DB] whitespace-nowrap max-w-[140px] truncate">
                  <User className="w-3.5 h-3.5 text-[#E5A93C] shrink-0" />
                  <span className="truncate">{user.displayName}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium text-[#F4F4F5] bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                >
                  <LogOut className="w-4 h-4 text-[#9CA3AF]" />
                  Đăng xuất
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-[#0E0F12] bg-[#E5A93C] hover:bg-[#F0B84D] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <LogIn className="w-4 h-4" />
                Đăng nhập
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Feedback Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-40 max-w-md bg-[#1D2027] border border-white/[0.12] rounded-xl px-4 py-3 flex items-center gap-3 shadow-2xl"
        >
          {toast.tone === 'error' ? (
            <AlertCircle className="w-4 h-4 text-[#FCA5A5] shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-[#E5A93C] shrink-0" />
          )}
          <p className="text-xs sm:text-sm text-[#F4F4F5] flex-1">{toast.text}</p>
          {toast.actionLabel && toast.onAction && (
            <button
              type="button"
              onClick={() => {
                toast.onAction?.();
                setToast(null);
              }}
              className="px-2.5 py-1 text-xs font-semibold text-[#0E0F12] bg-[#E5A93C] hover:bg-[#F0B84D] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {toast.actionLabel}
            </button>
          )}
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Đóng thông báo"
            className="text-[#9CA3AF] hover:text-[#F4F4F5] p-1 rounded"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Fullscreen Drag & Drop Overlay */}
      {isWindowDragging && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-50 bg-[#0E0F12]/85 backdrop-blur-md flex items-center justify-center p-6"
        >
          <div className="w-full max-w-xl border-2 border-dashed border-[#E5A93C] bg-[#16181D] rounded-2xl p-10 text-center space-y-3">
            <FolderPlus className="w-12 h-12 text-[#E5A93C] mx-auto" />
            <h2 className="text-xl font-semibold text-[#F4F4F5] font-display">
              Thả file nhạc vào đây để phát ngay
            </h2>
            <p className="text-sm text-[#9CA3AF]">
              Hỗ trợ chọn nhiều bài cùng lúc (MP3, WAV, FLAC, M4A, OGG, AAC)
            </p>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main
        id="top"
        className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 space-y-6"
      >
        <OfflineIndicator isOnline={isOnline} cachedTracksCount={cachedTracksCount} />

        {/* Workspace Library, Search & Action Bar */}
        {(tracks.length > 0 || activeView === 'albums' || user !== null) && (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-[#16181D] border border-white/[0.08] rounded-xl px-4 py-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#9CA3AF] font-mono-tabular shrink-0">
              <span>{isOnline ? 'Kho nhạc chung' : 'Kho nhạc ngoại tuyến'}</span>
              <span aria-hidden="true">·</span>
              <span>{tracks.length} bài hát</span>
              {cachedTracksCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#E5A93C]">{cachedTracksCount} bài offline</span>
                </>
              )}
              {user && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {user.displayName} ({albums.length} album)
                  </span>
                </>
              )}
            </div>

            {tracks.length > 0 && (
              <div ref={searchContainerRef} className="relative flex-1 lg:max-w-md">
                <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onFocus={() => setIsSearchResultsOpen(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setIsSearchResultsOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      if (searchQuery) {
                        setSearchQuery('');
                      } else {
                        setIsSearchResultsOpen(false);
                        searchInputRef.current?.blur();
                      }
                    } else if (e.key === 'Enter' && globalSearchMatches.length > 0) {
                      e.preventDefault();
                      const first = globalSearchMatches[0];
                      setActiveAlbumId(null);
                      setActiveView('player');
                      selectAndPlayTrack(first.id);
                      setIsSearchResultsOpen(false);
                    }
                  }}
                  placeholder="Tìm kiếm bài hát, nghệ sĩ, album... (/)"
                  aria-label="Tìm kiếm nhanh bài hát trong toàn bộ thư viện"
                  className="w-full bg-[#111317] text-xs sm:text-sm text-[#F4F4F5] placeholder-[#6B7280] pl-9 pr-8 py-2 rounded-lg border border-white/[0.08] focus:outline-none focus:border-[#E5A93C] transition-colors"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      searchInputRef.current?.focus();
                    }}
                    aria-label="Xóa từ khóa tìm kiếm"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 inline-flex items-center justify-center rounded text-[#9CA3AF] hover:text-[#F4F4F5]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}

                {isSearchResultsOpen && normalizedGlobalQuery && (
                  <div
                    role="listbox"
                    aria-label="Kết quả tìm kiếm bài hát"
                    className="absolute left-0 right-0 top-full mt-2 z-40 bg-[#1A1D24] border border-white/[0.12] rounded-xl shadow-2xl overflow-hidden"
                  >
                    {globalSearchMatches.length === 0 ? (
                      <div className="px-4 py-4 text-xs text-[#9CA3AF] text-center">
                        Không tìm thấy bài hát nào khớp với &quot;{searchQuery}&quot;.
                      </div>
                    ) : (
                      <div className="divide-y divide-white/[0.06] max-h-80 overflow-y-auto studio-scroll">
                        {globalSearchMatches.map((track, idx) => {
                          const isCurrent = track.id === currentTrackId;
                          return (
                            <button
                              key={track.id}
                              type="button"
                              onClick={() => {
                                setActiveAlbumId(null);
                                setActiveView('player');
                                selectAndPlayTrack(track.id);
                                setIsSearchResultsOpen(false);
                              }}
                              className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-left transition-colors ${
                                isCurrent ? 'bg-[#E5A93C]/12' : 'hover:bg-white/[0.05]'
                              }`}
                            >
                              <div className="w-9 h-9 shrink-0">
                                <CoverArtwork
                                  src={track.coverDataUrl}
                                  alt={`Ảnh bìa ${track.title}`}
                                  fallbackIndex={idx}
                                  size="sm"
                                  isPlaying={isCurrent && isPlaying}
                                />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p
                                  className={`text-xs sm:text-sm font-medium truncate ${
                                    isCurrent ? 'text-[#E5A93C]' : 'text-[#F4F4F5]'
                                  }`}
                                >
                                  {track.title}
                                </p>
                                <div className="flex items-center gap-1.5 text-[11px] text-[#9CA3AF] truncate">
                                  <span className="truncate">{track.artist}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="shrink-0">{track.format}</span>
                                  {track.duration > 0 && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-mono-tabular shrink-0">
                                        {formatTime(track.duration)}
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                              <span className="text-xs font-medium text-[#E5A93C] shrink-0">
                                {isCurrent && isPlaying ? 'Đang phát' : 'Phát ngay'}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className="px-3.5 py-2 bg-[#121419] border-t border-white/[0.06] flex items-center justify-between text-[11px] text-[#9CA3AF]">
                      <span>Enter để phát bài đầu tiên</span>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveAlbumId(null);
                          setActiveView('playlist');
                          setIsSearchResultsOpen(false);
                        }}
                        className="text-[#E5A93C] hover:underline font-medium"
                      >
                        Xem tất cả trong danh sách
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {isOnline && localOnlyCount > 0 && (
                <button
                  type="button"
                  disabled={isSyncingLocalTracks}
                  onClick={() => void handleSyncLocalTracks()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#E5A93C] bg-[#E5A93C]/12 hover:bg-[#E5A93C]/20 border border-[#E5A93C]/35 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  <CloudUpload className="w-3.5 h-3.5" />
                  {isSyncingLocalTracks
                    ? 'Đang đồng bộ...'
                    : `Đồng bộ ${localOnlyCount} bài lên kho`}
                </button>
              )}

              <button
                type="button"
                disabled={!isOnline}
                onClick={() => handleOpenCreateAlbum()}
                title={isOnline ? 'Tạo album mới' : 'Cần kết nối mạng để tạo album mới'}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#F4F4F5] bg-white/[0.06] hover:bg-white/[0.11] disabled:opacity-40 border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap"
              >
                <Disc3 className="w-3.5 h-3.5 text-[#E5A93C]" />
                Tạo album
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#0E0F12] bg-[#E5A93C] hover:bg-[#F0B84D] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                {isUploading
                  ? 'Đang lưu nhạc...'
                  : isOnline
                  ? 'Tải nhạc lên'
                  : 'Thêm nhạc offline'}
              </button>
            </div>
          </div>
        )}

        {/* Mobile view switcher */}
        {(tracks.length > 0 || activeView === 'albums') && (
          <div className="flex md:hidden items-center gap-1 p-1 bg-[#16181D] border border-white/[0.08] rounded-lg">
            <button
              type="button"
              onClick={() => setActiveView('player')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeView === 'player'
                  ? 'bg-[#E5A93C] text-[#0E0F12] font-semibold'
                  : 'text-[#9CA3AF] hover:text-[#F4F4F5]'
              }`}
            >
              <ListMusic className="w-3.5 h-3.5" />
              Phát
            </button>
            <button
              type="button"
              onClick={() => setActiveView('playlist')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeView === 'playlist'
                  ? 'bg-[#E5A93C] text-[#0E0F12] font-semibold'
                  : 'text-[#9CA3AF] hover:text-[#F4F4F5]'
              }`}
            >
              Danh sách
            </button>
            <button
              type="button"
              onClick={() => setActiveView('albums')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeView === 'albums'
                  ? 'bg-[#E5A93C] text-[#0E0F12] font-semibold'
                  : 'text-[#9CA3AF] hover:text-[#F4F4F5]'
              }`}
            >
              Album
            </button>
            <button
              type="button"
              onClick={() => setActiveView('equalizer')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeView === 'equalizer'
                  ? 'bg-[#E5A93C] text-[#0E0F12] font-semibold'
                  : 'text-[#9CA3AF] hover:text-[#F4F4F5]'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              EQ
            </button>
          </div>
        )}

        {isInitializing ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-pulse">
            <div className="lg:col-span-5 h-[520px] bg-[#16181D] border border-white/[0.06] rounded-xl" />
            <div className="lg:col-span-7 h-[520px] bg-[#16181D] border border-white/[0.06] rounded-xl" />
          </div>
        ) : activeView === 'albums' ? (
          <AlbumSection
            user={user}
            albums={albums}
            libraryTracks={tracks}
            activeAlbumId={activeAlbumId}
            isOnline={isOnline}
            isCachingAlbumId={isCachingAlbumId}
            onOpenAuth={openAuthModal}
            onOpenCreateAlbum={handleOpenCreateAlbum}
            onPlayAlbum={handlePlayAlbum}
            onPlayTrackFromAlbum={handlePlayTrackFromAlbum}
            onAddTrackToAlbum={handleAddTrackToAlbum}
            onRemoveTrackFromAlbum={handleRemoveTrackFromAlbum}
            onDeleteAlbum={handleDeleteAlbum}
            onCacheAlbumOffline={handleCacheAlbumOffline}
          />
        ) : tracks.length === 0 ? (
          /* Empty State: Editorial Split Hero & Interactive Upload Dropzone */
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch min-h-[540px]">
            <div className="lg:col-span-7 flex flex-col justify-between bg-[#16181D] border border-white/[0.08] rounded-2xl p-7 sm:p-10 space-y-8">
              <div className="space-y-4">
                <p className="text-xs font-medium text-[#E5A93C] tracking-wide">
                  Kho nhạc chung &amp; album cá nhân
                </p>
                <h1 className="text-3xl sm:text-4xl lg:text-[42px] leading-[1.15] font-bold text-[#F4F4F5] font-display text-balance">
                  Đăng bài hát lên kho chung, mọi người cùng nghe và lưu vào album riêng.
                </h1>
                <p className="text-base text-[#9CA3AF] leading-relaxed max-w-xl">
                  Mỗi bài hát bạn tải lên sẽ được thêm vào kho nhạc của cả trang web để phát liên
                  tục. Đăng nhập tài khoản để lưu các bài hát yêu thích vào album phát của riêng bạn.
                </p>
              </div>

              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={handleEmptyDrop}
                className="border border-dashed border-white/[0.18] hover:border-[#E5A93C]/70 bg-[#111317] rounded-xl p-6 sm:p-8 transition-colors flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5"
              >
                <div className="space-y-1.5">
                  <h2 className="text-base font-semibold text-[#F4F4F5] font-display">
                    Kéo thả file âm thanh vào đây
                  </h2>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#9CA3AF] font-mono-tabular">
                    <span>MP3</span>
                    <span aria-hidden="true">·</span>
                    <span>WAV</span>
                    <span aria-hidden="true">·</span>
                    <span>FLAC</span>
                    <span aria-hidden="true">·</span>
                    <span>M4A</span>
                    <span aria-hidden="true">·</span>
                    <span>OGG</span>
                    <span aria-hidden="true">·</span>
                    <span>AAC</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isUploading}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#0E0F12] bg-[#E5A93C] hover:bg-[#F0B84D] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <Upload className="w-4 h-4" />
                  {isUploading ? 'Đang tải...' : 'Chọn file nhạc'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-white/[0.06] text-xs text-[#9CA3AF]">
                <div>
                  <p className="text-[#F4F4F5] font-medium">Lưu trữ theo tài khoản</p>
                  <p className="mt-1">Lưu danh sách bài hát, thứ tự phát và album riêng của bạn.</p>
                </div>
                <div>
                  <p className="text-[#F4F4F5] font-medium">Phát tự động liên tục</p>
                  <p className="mt-1">Tự động phát ngay khi tải lên và chuyển bài không ngắt quãng.</p>
                </div>
                <div>
                  <p className="text-[#F4F4F5] font-medium">Tua &amp; chỉnh âm trực tiếp</p>
                  <p className="mt-1">Tua đi/tua lại 10 giây và tinh chỉnh 5 dải tần EQ.</p>
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 relative rounded-2xl overflow-hidden border border-white/[0.08] bg-[#16181D] min-h-[300px]">
              <img
                src={DEFAULT_COVERS[0]}
                alt="Đĩa than Hi-Fi dưới ánh sáng studio ấm"
                referrerPolicy="no-referrer"
                className="w-full h-full lg:h-full object-cover"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-[#0E0F12]/90 via-[#0E0F12]/25 to-transparent"
              />
              <div className="absolute bottom-0 inset-x-0 p-6 space-y-1">
                <p className="text-sm font-medium text-[#F4F4F5]">
                  Âm thanh nguyên bản không nén
                </p>
                <p className="text-xs text-[#D1D5DB]">
                  Phát trực tuyến mượt mà · Hỗ trợ tua nhanh và lặp danh sách liên tục
                </p>
              </div>
            </div>
          </section>
        ) : (
          /* Populated Studio Workspace */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Left Column: Now Playing Deck OR Equalizer */}
            <div
              className={`lg:col-span-5 flex flex-col gap-6 ${
                activeView === 'playlist' ? 'hidden md:flex' : 'flex'
              }`}
            >
              {activeView === 'equalizer' ? (
                <EqualizerPanel
                  gains={eqGains}
                  activePresetId={eqPresetId}
                  onSelectPreset={handleSelectEqPreset}
                  onChangeBand={handleChangeEqBand}
                  onReset={handleResetEq}
                />
              ) : null}

              <section
                aria-label="Bộ điều khiển đang phát"
                className={`bg-[#16181D] border border-white/[0.08] rounded-xl p-6 flex flex-col justify-between gap-5 ${
                  activeView === 'equalizer' ? 'hidden lg:flex' : 'flex'
                }`}
              >
                <div className="space-y-5">
                  <div className="aspect-square w-full max-w-[300px] mx-auto">
                    <CoverArtwork
                      src={currentTrack?.coverDataUrl}
                      alt={currentTrack ? `Ảnh bìa ${currentTrack.title}` : 'Ảnh bìa bản nhạc'}
                      fallbackIndex={Math.max(0, currentIndex)}
                      size="lg"
                      isPlaying={isPlaying}
                    />
                  </div>

                  <div className="text-center space-y-1.5">
                    <h1 className="text-xl sm:text-2xl font-bold text-[#F4F4F5] font-display truncate">
                      {currentTrack?.title ?? 'Chọn một bài hát'}
                    </h1>
                    <div className="flex items-center justify-center flex-wrap gap-1.5 text-sm text-[#9CA3AF]">
                      <span className="truncate max-w-[200px]">
                        {currentTrack?.artist ?? 'Nghệ sĩ'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate max-w-[160px]">
                        {activeAlbum?.title || currentTrack?.album || 'Danh sách cá nhân'}
                      </span>
                      {currentTrack && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular text-xs">{currentTrack.format}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="px-1">
                  <AudioVisualizer analyser={analyserNode} isPlaying={isPlaying} />
                </div>

                <div className="space-y-2">
                  <input
                    type="range"
                    min={0}
                    max={duration || 0}
                    step={0.1}
                    value={Math.min(currentTime, duration || 0)}
                    disabled={!currentTrack || duration === 0}
                    onChange={(e) => handleSeek(parseFloat(e.target.value))}
                    aria-label="Thanh tua thời gian bài hát"
                    style={{
                      background: `linear-gradient(to right, #E5A93C 0%, #E5A93C ${progressPct}%, rgba(255,255,255,0.14) ${progressPct}%, rgba(255,255,255,0.14) 100%)`,
                      height: '4px',
                      borderRadius: '9999px',
                    }}
                    className="studio-range w-full"
                  />
                  <div className="flex items-center justify-between text-xs text-[#9CA3AF] font-mono-tabular">
                    <span>{formatTime(currentTime)}</span>
                    <span>{duration > 0 ? formatTime(duration) : '--:--'}</span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsShuffle((prev) => !prev)}
                    aria-pressed={isShuffle}
                    aria-label={isShuffle ? 'Tắt phát ngẫu nhiên' : 'Bật phát ngẫu nhiên'}
                    title={isShuffle ? 'Đang phát ngẫu nhiên' : 'Phát theo thứ tự'}
                    className={`w-9 h-9 inline-flex items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] ${
                      isShuffle
                        ? 'text-[#E5A93C] bg-[#E5A93C]/12'
                        : 'text-[#9CA3AF] hover:text-[#F4F4F5] hover:bg-white/[0.06]'
                    }`}
                  >
                    <Shuffle className="w-4 h-4" />
                  </button>

                  <div className="flex items-center gap-1.5 sm:gap-2.5">
                    <button
                      type="button"
                      onClick={handlePrevTrack}
                      aria-label="Bài trước"
                      title="Bài trước (P)"
                      className="w-10 h-10 inline-flex items-center justify-center rounded-full text-[#D1D5DB] hover:text-[#F4F4F5] hover:bg-white/[0.08] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                    >
                      <SkipBack className="w-5 h-5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSeekBy(-SEEK_STEP_SECONDS)}
                      disabled={!currentTrack}
                      aria-label="Tua lùi 10 giây"
                      title="Tua lùi 10 giây (J hoặc ←)"
                      className="w-10 h-10 inline-flex flex-col items-center justify-center rounded-full text-[#D1D5DB] hover:text-[#F4F4F5] hover:bg-white/[0.08] disabled:opacity-40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span className="text-[9px] font-mono-tabular leading-none mt-0.5">-10s</span>
                    </button>

                    <button
                      type="button"
                      onClick={togglePlayPause}
                      aria-label={isPlaying ? 'Tạm dừng' : 'Phát nhạc'}
                      title={isPlaying ? 'Tạm dừng (Space)' : 'Phát nhạc (Space)'}
                      className="w-14 h-14 inline-flex items-center justify-center rounded-full bg-[#E5A93C] hover:bg-[#F0B84D] text-[#0E0F12] transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white shrink-0"
                    >
                      {isPlaying ? (
                        <Pause className="w-6 h-6 fill-current" />
                      ) : (
                        <Play className="w-6 h-6 fill-current ml-0.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSeekBy(SEEK_STEP_SECONDS)}
                      disabled={!currentTrack}
                      aria-label="Tua tới 10 giây"
                      title="Tua tới 10 giây (L hoặc →)"
                      className="w-10 h-10 inline-flex flex-col items-center justify-center rounded-full text-[#D1D5DB] hover:text-[#F4F4F5] hover:bg-white/[0.08] disabled:opacity-40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                    >
                      <RotateCw className="w-4 h-4" />
                      <span className="text-[9px] font-mono-tabular leading-none mt-0.5">+10s</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleNextTrack(false)}
                      aria-label="Bài tiếp theo"
                      title="Bài tiếp theo (N)"
                      className="w-10 h-10 inline-flex items-center justify-center rounded-full text-[#D1D5DB] hover:text-[#F4F4F5] hover:bg-white/[0.08] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                    >
                      <SkipForward className="w-5 h-5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={cycleRepeatMode}
                    aria-label={repeatLabel}
                    title={repeatLabel}
                    className={`w-9 h-9 inline-flex items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] ${
                      repeatMode !== 'none'
                        ? 'text-[#E5A93C] bg-[#E5A93C]/12'
                        : 'text-[#9CA3AF] hover:text-[#F4F4F5] hover:bg-white/[0.06]'
                    }`}
                  >
                    {repeatMode === 'one' ? (
                      <Repeat1 className="w-4 h-4" />
                    ) : (
                      <Repeat className="w-4 h-4" />
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-white/[0.07]">
                  <div className="flex items-center gap-2.5 flex-1 min-w-[140px]">
                    <button
                      type="button"
                      onClick={() => setIsMuted((prev) => !prev)}
                      aria-label={isMuted ? 'Bật âm thanh' : 'Tắt tiếng'}
                      className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#9CA3AF] hover:text-[#F4F4F5] hover:bg-white/[0.06] transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
                    >
                      {isMuted || volume === 0 ? (
                        <VolumeX className="w-4 h-4 text-[#FCA5A5]" />
                      ) : (
                        <Volume2 className="w-4 h-4" />
                      )}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={isMuted ? 0 : volume}
                      aria-label="Âm lượng"
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        setVolume(v);
                        if (v > 0 && isMuted) setIsMuted(false);
                      }}
                      style={{
                        background: `linear-gradient(to right, #E5A93C 0%, #E5A93C ${volumePct}%, rgba(255,255,255,0.14) ${volumePct}%, rgba(255,255,255,0.14) 100%)`,
                        height: '4px',
                        borderRadius: '9999px',
                      }}
                      className="studio-range w-full max-w-[130px]"
                    />
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div
                      className="inline-flex items-center bg-[#111317] border border-white/[0.06] rounded-lg p-0.5"
                      role="group"
                      aria-label="Tốc độ phát"
                    >
                      {SPEED_OPTIONS.map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => setPlaybackRate(rate)}
                          className={`px-2 py-1 text-[11px] font-mono-tabular rounded-md transition-colors whitespace-nowrap ${
                            playbackRate === rate
                              ? 'bg-[#1D2027] text-[#E5A93C] font-semibold'
                              : 'text-[#9CA3AF] hover:text-[#F4F4F5]'
                          }`}
                        >
                          {rate}x
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setActiveView((prev) => (prev === 'equalizer' ? 'player' : 'equalizer'))
                      }
                      aria-pressed={activeView === 'equalizer'}
                      aria-label="Mở bộ chỉnh âm"
                      title="Bộ chỉnh âm 5 dải"
                      className={`hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] ${
                        activeView === 'equalizer'
                          ? 'bg-[#E5A93C] text-[#0E0F12] border-[#E5A93C] font-semibold'
                          : 'bg-white/[0.04] text-[#D1D5DB] border-white/[0.08] hover:bg-white/[0.08]'
                      }`}
                    >
                      <Sliders className="w-3.5 h-3.5" />
                      EQ
                    </button>
                  </div>
                </div>
              </section>
            </div>

            {/* Right Column: Continuous Playlist Queue */}
            <div
              className={`lg:col-span-7 ${
                activeView === 'playlist' ? 'block' : 'hidden md:block'
              }`}
            >
              <PlaylistQueue
                tracks={queueTracks}
                albums={albums}
                activeAlbum={activeAlbum}
                currentTrackId={currentTrackId}
                isPlaying={isPlaying}
                isOnline={isOnline}
                cachingTrackIds={cachingTrackIds}
                onSelectTrack={selectAndPlayTrack}
                onRemoveTrack={(id) => void handleRemoveTrack(id)}
                onReorderTrack={handleReorderTrack}
                onOpenUpload={() => fileInputRef.current?.click()}
                onAddTrackToAlbumClick={(track) => handleOpenCreateAlbum(track)}
                onQuickAddToAlbum={handleAddTrackToAlbum}
                onToggleOfflineTrack={(track) => void handleToggleOfflineTrack(track)}
                onExitAlbumFilter={() => setActiveAlbumId(null)}
                searchQuery={searchQuery}
                onSearchQueryChange={setSearchQuery}
              />
            </div>
          </div>
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-white/[0.06] mt-auto">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-4 text-xs text-[#6B7280]">
          <span>Sóng Nhạc · Kho nhạc chung trực tuyến &amp; album cá nhân</span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="hover:text-[#D1D5DB] transition-colors whitespace-nowrap"
            >
              Đăng nhạc lên kho
            </button>
            <button
              type="button"
              onClick={() => setActiveView('albums')}
              className="hover:text-[#D1D5DB] transition-colors whitespace-nowrap"
            >
              Album
            </button>
            <button
              type="button"
              onClick={() => setIsShortcutOpen(true)}
              className="hover:text-[#D1D5DB] transition-colors whitespace-nowrap"
            >
              Phím tắt
            </button>
          </div>
        </div>
      </footer>

      <ShortcutModal isOpen={isShortcutOpen} onClose={() => setIsShortcutOpen(false)} />

      <AuthModal
        isOpen={isAuthModalOpen}
        initialMode={authModalMode}
        contextMessage={authContextMessage}
        onClose={() => {
          setIsAuthModalOpen(false);
          pendingCreateAlbumRef.current = false;
          pendingAlbumTrackIdRef.current = null;
        }}
        onAuthenticated={handleAuthenticated}
      />

      <CreateAlbumModal
        isOpen={isCreateAlbumOpen}
        libraryTracks={tracks}
        initialSelectedTrackIds={preselectedAlbumTrackIds}
        onClose={() => {
          setIsCreateAlbumOpen(false);
          setPreselectedAlbumTrackIds([]);
        }}
        onCreateAlbum={handleCreateAlbum}
      />

      <UploadMetadataModal
        isOpen={pendingUploadItems.length > 0}
        items={pendingUploadItems}
        isSubmitting={isUploading}
        onCancel={handleCancelUploadModal}
        onConfirm={handleConfirmUpload}
      />
    </div>
  );
}
