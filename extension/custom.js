// Automatyczne pomijanie reklam i potwierdzanie obecności w YouTube Music
let ytmCachedPlayerEl = null;
let ytmConfirmCheckTick = 0;
setInterval(() => {
    if (document.hidden) {
        return;
    }
    if (!ytmCachedPlayerEl || !ytmCachedPlayerEl.isConnected) {
        ytmCachedPlayerEl = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
    }
    if (ytmCachedPlayerEl && ytmCachedPlayerEl.classList.contains('ad-showing')) {
        const skipBtn = ytmCachedPlayerEl.querySelector('.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button');
        if (skipBtn) {
            skipBtn.click();
        }
        const adOverlay = ytmCachedPlayerEl.querySelector('video');
        if (adOverlay && !isNaN(adOverlay.duration)) {
            adOverlay.currentTime = adOverlay.duration;
        }
    }

    ytmConfirmCheckTick = (ytmConfirmCheckTick + 1) % 2;
    if (ytmConfirmCheckTick === 0) {
        const confirmDialog = document.querySelector('ytmusic-you-there-renderer button');
        if (confirmDialog) {
            confirmDialog.click();
        }
    }
}, 4500);
const { ipcRenderer, webFrame } = (typeof window !== 'undefined' && window.__prismElectronBridge) ? window.__prismElectronBridge : require('electron');

(function initDiscordRpcTracker() {
    if (typeof window === 'undefined' || window.location.hostname !== 'music.youtube.com') {
        return;
    }

    let hadActiveTrack = false;
    let boundVideoEl = null;
    let cachedBarEl = null;
    let barObserver = null;
    let updateTimer = null;
    let lastEmittedStateKey = '';
    let lastSentRpcKey = '';
    let lastSentRpcCurTime = 0;
    let lastSentRpcWallTs = 0;
    let lastSentThumbarPlaying = null;

    function getPlayerBar() {
        if (!cachedBarEl || !cachedBarEl.isConnected) {
            cachedBarEl = document.querySelector('ytmusic-player-bar');
        }
        return cachedBarEl;
    }

    function getTrackUrl(bar) {
        const linkEl = (bar && bar.querySelector('a.yt-simple-endpoint[href*="watch?v="]'))
            || document.querySelector('a.ytp-title-link[href*="v="]');
        const candidate = (linkEl && linkEl.getAttribute('href')) || window.location.href;
        try {
            const parsed = new URL(candidate, 'https://music.youtube.com');
            const videoId = parsed.searchParams.get('v');
            if (videoId) {
                return `https://music.youtube.com/watch?v=${videoId}`;
            }
        }
        catch (_err) {}
        return '';
    }

    function parseTimeSeconds(str) {
        if (typeof str !== 'string') return NaN;
        const clean = str.trim();
        if (!/^\d+(?::\d{1,2}){1,2}$/.test(clean)) return NaN;
        const parts = clean.split(':').map(Number);
        if (parts.some((n) => !Number.isFinite(n))) return NaN;
        if (parts.length === 2) return parts[0] * 60 + parts[1];
        if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
        return NaN;
    }

    function getMainVideoElement() {
        return document.querySelector('#movie_player video, ytmusic-player video, video');
    }

    function getAccuratePlaybackTime(videoEl, bar) {
        let uiCurrent = NaN;
        let uiDuration = NaN;

        const timeInfoEl = bar ? bar.querySelector('.time-info') : document.querySelector('ytmusic-player-bar .time-info');
        if (timeInfoEl && timeInfoEl.textContent && timeInfoEl.textContent.includes('/')) {
            const parts = timeInfoEl.textContent.split('/');
            if (parts.length >= 2) {
                const parsedCur = parseTimeSeconds(parts[0]);
                const parsedDur = parseTimeSeconds(parts[1]);
                if (Number.isFinite(parsedCur) && Number.isFinite(parsedDur) && parsedDur > 0) {
                    uiCurrent = parsedCur;
                    uiDuration = parsedDur;
                }
            }
        }

        if (!Number.isFinite(uiDuration)) {
            const progressBar = bar ? bar.querySelector('#progress-bar') : document.querySelector('#progress-bar.ytmusic-player-bar');
            if (progressBar) {
                const rawVal = progressBar.value !== undefined ? Number(progressBar.value) : Number(progressBar.getAttribute('aria-valuenow'));
                const rawMax = progressBar.max !== undefined ? Number(progressBar.max) : Number(progressBar.getAttribute('aria-valuemax'));
                if (Number.isFinite(rawVal) && Number.isFinite(rawMax) && rawMax > 0) {
                    uiCurrent = rawVal;
                    uiDuration = rawMax;
                }
            }
        }

        const vidCur = videoEl && Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : NaN;
        const vidDur = videoEl && Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : NaN;

        if (Number.isFinite(uiDuration) && uiDuration > 0) {
            const matchesVideo = Number.isFinite(vidDur)
                && Number.isFinite(vidCur)
                && Math.abs(vidDur - uiDuration) < 2
                && Math.abs(vidCur - uiCurrent) < 2;
            return {
                currentTime: matchesVideo ? vidCur : uiCurrent,
                duration: uiDuration
            };
        }

        return {
            currentTime: Number.isFinite(vidCur) ? vidCur : 0,
            duration: Number.isFinite(vidDur) ? vidDur : NaN
        };
    }

    function sendRpcUpdate() {
        if (document.querySelector('.ad-showing')) {
            return;
        }

        const bar = getPlayerBar();
        const titleEl = bar ? bar.querySelector('.title') : null;
        const bylineEl = bar ? bar.querySelector('.byline') : null;
        const videoEl = getMainVideoElement();
        const thumbEl = bar ? bar.querySelector('img.image') : null;
        const meta = navigator.mediaSession && navigator.mediaSession.metadata;

        const rawTitle = (titleEl && titleEl.textContent && titleEl.textContent.trim())
            || (meta && meta.title && meta.title.trim())
            || '';

        if (!rawTitle || !videoEl) {
            if (hadActiveTrack) {
                hadActiveTrack = false;
                lastEmittedStateKey = '';
                lastSentRpcKey = '';
                ipcRenderer.send('ytm-discord-rpc-clear');
                window.dispatchEvent(new CustomEvent('ytm-playback-state', { detail: { coverUrl: '', isPlaying: false } }));
            }
            return;
        }

        hadActiveTrack = true;
        const isPlaying = !videoEl.paused;
        const title = rawTitle;
        const rawByline = bylineEl && bylineEl.textContent ? bylineEl.textContent.split('•')[0].trim() : '';
        const artist = rawByline || (meta && meta.artist && meta.artist.trim()) || 'Nieznany wykonawca';
        const album = (meta && meta.album && meta.album.trim()) || '';

        let coverUrl = 'https://music.youtube.com/img/favicon_144.png';
        if (thumbEl && thumbEl.src && thumbEl.src.startsWith('http')) {
            coverUrl = thumbEl.src.replace(/w\d+-h\d+/, 'w512-h512').replace(/=s\d+/, '=s512');
        } else if (meta && Array.isArray(meta.artwork) && meta.artwork.length > 0) {
            const bestArt = meta.artwork[meta.artwork.length - 1];
            if (bestArt && bestArt.src && bestArt.src.startsWith('http')) {
                coverUrl = bestArt.src.replace(/w\d+-h\d+/, 'w512-h512').replace(/=s\d+/, '=s512');
            }
        }

        const trackUrl = getTrackUrl(bar);
        let videoId = '';
        if (trackUrl) {
            const vMatch = trackUrl.match(/[?&]v=([^&]+)/);
            if (vMatch) videoId = vMatch[1];
        }

        if (lastSentThumbarPlaying !== isPlaying) {
            lastSentThumbarPlaying = isPlaying;
            ipcRenderer.send('ytm-playback-thumbar', isPlaying);
        }

        const stateKey = `${coverUrl}|${isPlaying}|${title}|${rawByline}|${videoId}`;
        if (stateKey !== lastEmittedStateKey) {
            lastEmittedStateKey = stateKey;
            window.dispatchEvent(new CustomEvent('ytm-playback-state', {
                detail: {
                    coverUrl,
                    isPlaying,
                    title,
                    artist,
                    album,
                    videoId
                }
            }));
        }
        if (!isPlaying) {
            const pausedKey = `paused|${title}|${artist}|${album}|${coverUrl}|${trackUrl}`;
            if (pausedKey === lastSentRpcKey) {
                return;
            }
            lastSentRpcKey = pausedKey;
            lastSentRpcCurTime = 0;
            lastSentRpcWallTs = 0;
            ipcRenderer.send('ytm-discord-rpc', {
                title,
                artist,
                album,
                isPlaying: false,
                currentTime: 0,
                duration: NaN,
                coverUrl,
                trackUrl
            });
            return;
        }

        const { currentTime, duration } = getAccuratePlaybackTime(videoEl, bar);
        const playingKey = `playing|${title}|${artist}|${album}|${coverUrl}|${trackUrl}|${Number.isFinite(duration) ? Math.round(duration) : 0}`;
        const now = Date.now();
        if (playingKey === lastSentRpcKey && lastSentRpcWallTs > 0) {
            const expectedCur = lastSentRpcCurTime + (now - lastSentRpcWallTs) / 1000;
            if (Math.abs(currentTime - expectedCur) < 1.8) {
                return;
            }
        }
        lastSentRpcKey = playingKey;
        lastSentRpcCurTime = currentTime;
        lastSentRpcWallTs = now;

        ipcRenderer.send('ytm-discord-rpc', {
            title,
            artist,
            album,
            isPlaying: true,
            currentTime,
            duration,
            coverUrl,
            trackUrl
        });
    }

    function scheduleImmediateUpdate() {
        if (updateTimer) {
            clearTimeout(updateTimer);
        }
        updateTimer = setTimeout(() => {
            updateTimer = null;
            sendRpcUpdate();
        }, 120);
    }

    function attachObservers() {
        const videoEl = getMainVideoElement();
        if (videoEl && videoEl !== boundVideoEl) {
            if (boundVideoEl) {
                ['play', 'pause', 'seeked', 'loadedmetadata', 'ended'].forEach((evt) => {
                    boundVideoEl.removeEventListener(evt, scheduleImmediateUpdate);
                });
            }
            boundVideoEl = videoEl;
            ['play', 'pause', 'seeked', 'loadedmetadata', 'ended'].forEach((evt) => {
                videoEl.addEventListener(evt, scheduleImmediateUpdate);
            });
        }

        const playerBar = getPlayerBar();
        if (playerBar && !barObserver) {
            barObserver = new MutationObserver((mutations) => {
                const relevant = mutations.some((m) => {
                    const node = m.target;
                    const el = node && node.nodeType === 3 ? node.parentElement : node;
                    if (!el || !el.closest) return true;
                    return !el.closest('.time-info, #progress-bar, .ytm-title-clip, .ytm-byline-clip');
                });
                if (relevant) {
                    scheduleImmediateUpdate();
                }
            });
            barObserver.observe(playerBar, {
                childList: true,
                subtree: true,
                characterData: true,
                attributes: true,
                attributeFilter: ['src', 'title', 'href']
            });
        }
    }

    attachObservers();
    setInterval(() => {
        if (document.hidden || (boundVideoEl && boundVideoEl.isConnected && boundVideoEl.paused && lastSentRpcKey.startsWith('paused|'))) {
            return;
        }
        attachObservers();
        sendRpcUpdate();
    }, 12000);
})();

// === Zaawansowana personalizacja całego UI i motywu YouTube Music ===
(function initUiCustomizer() {
    if (typeof window === 'undefined' || window.location.hostname !== 'music.youtube.com') {
        return;
    }

    const LOCAL_STORAGE_KEY = 'ytm_custom_theme_v1';
    const DEFAULT_THEME = {
        enabled: true,
        preset: 'adaptive-glass',
        appleGlassUi: true,
        redesignGlassRestoredV2: true,
        bgColor: '#07070b',
        surfaceColor: '#12121a',
        accentColor: '#ff375f',
        adaptiveAccent: true,
        textColor: '#ffffff',
        mutedTextColor: '#c4c4d4',
        radius: 14,
        glassBlur: true,
        surfaceOpacity: 66,
        ambientBg: true,
        ambientDarkness: 52,
        ambientBlur: 65,
        customBgUrl: '',
        playerBarPosition: 'bottom',
        floatingPlayerBar: true,
        centeredControls: true,
        sidebarMode: 'default',
        cardStyle: 'glass',
        spinCover: false,
        compactDensity: false,
        showBorders: false,
        hideUpgrade: false,
        hideScrollbars: false,
        hideCommunity: false,
        hidePodcasts: false,
        hideMusicVideos: false,
        hideSamples: false,
        hideCharts: false,
        hideMoodChips: false,
        hideCastBtn: false,
        hiddenShelfTitles: [],
        hiddenKeywords: '',
        homeWhitelistMode: false,
        allowedHomeTitles: ['Posłuchaj jeszcze raz', 'Szybki wybór', 'Składanki na bazie utworu'],
        hiddenSelectors: [],
        fontFamily: 'default',
        uiScale: 100,
        customCss: '',
        savedPresets: [],
        discordRpcEnabled: true,
        minimizeToTray: false,
        globalShortcuts: true,
        sponsorBlockEnabled: true,
        wheelVolume: true,
        logVolume: false,
        skipDisliked: false,
        preferAudioVersion: false,
        normalizeAudio: false,
        eqEnabled: false,
        eqPreset: 'flat',
        eqBands: [0, 0, 0, 0, 0],
        smoothFade: true,
        crossfadeEnabled: false,
        crossfadeSec: 2,
        nightMode: false,
        audioBalance: 0,
        language: 'pl',
        audioOutputId: 'default',
        blockedTerms: '',
        visualizerEnabled: false,
        bassBoost: 0,
        hideHomeBannerCut: true,
        resumeOnLaunch: true,
        antiRepeat: true,
        autoPauseOnMute: true,
        customShortcuts: {
            toggle: 'CommandOrControl+Alt+Space',
            next: 'CommandOrControl+Alt+Right',
            prev: 'CommandOrControl+Alt+Left',
            like: 'CommandOrControl+Alt+L',
            mute: 'CommandOrControl+Alt+M'
        }
    };

    const SHORTCUT_ACTION_LABELS = [
        ['toggle', 'Odtwórz / Pauza'],
        ['next', 'Następny utwór'],
        ['prev', 'Poprzedni utwór'],
        ['like', 'Polub utwór'],
        ['mute', 'Wycisz / Odcisz']
    ];

    const EQ_FREQUENCIES = [60, 230, 910, 3600, 14000];
    const EQ_PRESETS = {
        flat: { label: 'Płaski (0 dB)', bands: [0, 0, 0, 0, 0] },
        bass: { label: 'Bass Boost', bands: [7, 4, 0, -1, 1] },
        vocal: { label: 'Wokal / Czysty', bands: [-2, 1, 5, 4, 1] },
        club: { label: 'Klubowy / EDM', bands: [6, 3, -1, 3, 5] },
        rock: { label: 'Rock', bands: [4, 2, -1, 3, 5] },
        classic: { label: 'Akustyczny / Klasyk', bands: [2, 1, 0, 2, 4] }
    };

    const PRESETS = [
        {
            id: 'adaptive-glass',
            name: 'Dynamic Glass (Apple)',
            enabled: true,
            appleGlassUi: true,
            bgColor: '#07070b',
            surfaceColor: '#12121a',
            accentColor: '#ff375f',
            adaptiveAccent: true,
            textColor: '#ffffff',
            mutedTextColor: '#c4c4d4',
            radius: 14,
            glassBlur: true,
            surfaceOpacity: 66,
            ambientBg: true,
            ambientDarkness: 52,
            ambientBlur: 65,
            floatingPlayerBar: true,
            centeredControls: true,
            cardStyle: 'glass',
            showBorders: false
        },
        {
            id: 'default',
            name: 'Klasyczny YT',
            enabled: false,
            appleGlassUi: false,
            bgColor: '#030303',
            surfaceColor: '#121212',
            accentColor: '#ff0033',
            adaptiveAccent: false,
            textColor: '#ffffff',
            mutedTextColor: '#aaaaaa',
            radius: 8,
            glassBlur: false,
            surfaceOpacity: 92,
            ambientBg: false,
            floatingPlayerBar: false,
            centeredControls: false,
            cardStyle: 'default',
            spinCover: false,
            compactDensity: false,
            showBorders: false
        },
        {
            id: 'amoled',
            name: 'AMOLED Black',
            enabled: true,
            appleGlassUi: false,
            bgColor: '#000000',
            surfaceColor: '#0a0a0a',
            accentColor: '#ff2d55',
            adaptiveAccent: false,
            textColor: '#ffffff',
            mutedTextColor: '#9ca3af',
            radius: 10,
            glassBlur: true,
            surfaceOpacity: 85,
            ambientBg: false,
            cardStyle: 'bordered',
            showBorders: true
        },
        {
            id: 'spotify',
            name: 'Spotify Style',
            enabled: true,
            bgColor: '#121212',
            surfaceColor: '#181818',
            accentColor: '#1db954',
            adaptiveAccent: false,
            textColor: '#ffffff',
            mutedTextColor: '#b3b3b3',
            radius: 10,
            glassBlur: true,
            surfaceOpacity: 88,
            ambientBg: false,
            centeredControls: true,
            floatingPlayerBar: false,
            cardStyle: 'default',
            showBorders: false
        },
        {
            id: 'discord',
            name: 'Discord Blurple',
            enabled: true,
            appleGlassUi: false,
            bgColor: '#1e1f22',
            surfaceColor: '#2b2d31',
            accentColor: '#5865f2',
            adaptiveAccent: false,
            textColor: '#f2f3f5',
            mutedTextColor: '#b5bac1',
            radius: 12,
            glassBlur: true,
            surfaceOpacity: 86,
            cardStyle: 'bordered',
            showBorders: true
        },
        {
            id: 'midnight-purple',
            name: 'Midnight Purple',
            enabled: true,
            appleGlassUi: false,
            bgColor: '#0d0a1a',
            surfaceColor: '#17112e',
            accentColor: '#a855f7',
            adaptiveAccent: false,
            textColor: '#f5f3ff',
            mutedTextColor: '#b7a9d9',
            radius: 14,
            glassBlur: true,
            surfaceOpacity: 78,
            ambientBg: true,
            ambientDarkness: 65,
            cardStyle: 'glass'
        },
        {
            id: 'ocean-blue',
            name: 'Ocean Blue',
            enabled: true,
            appleGlassUi: false,
            bgColor: '#07111e',
            surfaceColor: '#0e1e33',
            accentColor: '#38bdf8',
            adaptiveAccent: false,
            textColor: '#f0f9ff',
            mutedTextColor: '#94b8d8',
            radius: 12,
            glassBlur: true,
            surfaceOpacity: 80,
            cardStyle: 'glass'
        },
        {
            id: 'emerald',
            name: 'Emerald Float',
            enabled: true,
            appleGlassUi: false,
            bgColor: '#06130e',
            surfaceColor: '#0c221a',
            accentColor: '#10b981',
            adaptiveAccent: false,
            textColor: '#ecfdf5',
            mutedTextColor: '#96c7b4',
            radius: 14,
            glassBlur: true,
            surfaceOpacity: 76,
            floatingPlayerBar: true,
            cardStyle: 'glass'
        },
        {
            id: 'cyberpunk',
            name: 'Cyberpunk Neon',
            enabled: true,
            appleGlassUi: false,
            bgColor: '#0b0614',
            surfaceColor: '#180c2b',
            accentColor: '#00f5d4',
            adaptiveAccent: false,
            textColor: '#fdf4ff',
            mutedTextColor: '#d8b4fe',
            radius: 6,
            glassBlur: true,
            surfaceOpacity: 82,
            cardStyle: 'bordered',
            showBorders: true
        },
        {
            id: 'light-clean',
            name: 'Jasny (Light)',
            enabled: true,
            appleGlassUi: false,
            bgColor: '#f4f5f7',
            surfaceColor: '#ffffff',
            accentColor: '#e11d48',
            adaptiveAccent: false,
            textColor: '#111827',
            mutedTextColor: '#4b5563',
            radius: 12,
            glassBlur: true,
            surfaceOpacity: 88,
            ambientBg: false,
            cardStyle: 'bordered',
            showBorders: true
        }
    ];

    const FONT_OPTIONS = [
        { id: 'default', label: 'Domyślna (YouTube)', css: '' },
        { id: 'segoe', label: 'Segoe UI (Windows)', css: "'Segoe UI', sans-serif" },
        { id: 'inter', label: 'Inter / System UI', css: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" },
        { id: 'rounded', label: 'Miękka (Trebuchet / Verdana)', css: "'Trebuchet MS', Verdana, sans-serif" },
        { id: 'mono', label: 'Monospace (Consolas)', css: "Consolas, 'Cascadia Mono', monospace" }
    ];

    let currentTheme = { ...DEFAULT_THEME };
    let currentCoverUrl = '';
    let dynamicAccentColor = null;
    let isCurrentlyPlaying = false;
    let saveTimer = null;
    let activeTab = 'colors';
    let lastExtractedCover = '';
    let currentTrackMeta = { title: '', artist: '', album: '', videoId: '' };
    const syncCallbacks = new Set();

    function hexToRgb(hex) {
        const clean = String(hex || '').replace('#', '');
        if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
            return { r: 18, g: 18, b: 18 };
        }
        return {
            r: parseInt(clean.slice(0, 2), 16),
            g: parseInt(clean.slice(2, 4), 16),
            b: parseInt(clean.slice(4, 6), 16)
        };
    }

    function rgba(hex, alpha) {
        const { r, g, b } = hexToRgb(hex);
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }

    function isLightColor(hex) {
        const { r, g, b } = hexToRgb(hex);
        return (0.2126 * r + 0.7152 * g + 0.0722 * b) > 140;
    }

    function sanitizeHex(val, fallback) {
        return /^#[0-9a-fA-F]{6}$/.test(val || '') ? val : fallback;
    }

    function clampNum(val, min, max, fallback) {
        const n = Number(val);
        return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
    }

    function normalizeTheme(raw) {
        const t = { ...DEFAULT_THEME, ...(raw || {}) };
        t.enabled = Boolean(t.enabled);
        t.appleGlassUi = raw && raw.appleGlassUi !== undefined ? Boolean(raw.appleGlassUi) : DEFAULT_THEME.appleGlassUi;
        t.redesignGlassRestoredV2 = raw && raw.redesignGlassRestoredV2 !== undefined ? Boolean(raw.redesignGlassRestoredV2) : false;
        delete t.studioUi;
        delete t.redesignGlassRestored;
        delete t.redesignV2Applied;
        delete t.redesignV3Applied;
        t.bgColor = sanitizeHex(t.bgColor, DEFAULT_THEME.bgColor);
        t.surfaceColor = sanitizeHex(t.surfaceColor, DEFAULT_THEME.surfaceColor);
        t.accentColor = sanitizeHex(t.accentColor, DEFAULT_THEME.accentColor);
        t.adaptiveAccent = Boolean(t.adaptiveAccent);
        t.textColor = sanitizeHex(t.textColor, DEFAULT_THEME.textColor);
        t.mutedTextColor = sanitizeHex(t.mutedTextColor, DEFAULT_THEME.mutedTextColor);
        t.radius = clampNum(t.radius, 0, 24, DEFAULT_THEME.radius);
        t.glassBlur = Boolean(t.glassBlur);
        t.surfaceOpacity = clampNum(t.surfaceOpacity, 35, 100, DEFAULT_THEME.surfaceOpacity);
        t.ambientBg = Boolean(t.ambientBg);
        t.ambientDarkness = clampNum(t.ambientDarkness, 10, 92, DEFAULT_THEME.ambientDarkness);
        t.ambientBlur = clampNum(t.ambientBlur, 0, 80, DEFAULT_THEME.ambientBlur);
        t.customBgUrl = typeof t.customBgUrl === 'string' ? t.customBgUrl.trim() : '';
        t.playerBarPosition = ['bottom', 'top'].includes(t.playerBarPosition) ? t.playerBarPosition : 'bottom';
        t.floatingPlayerBar = Boolean(t.floatingPlayerBar);
        t.centeredControls = Boolean(t.centeredControls);
        t.sidebarMode = ['default', 'compact', 'hidden'].includes(t.sidebarMode) ? t.sidebarMode : 'default';
        t.cardStyle = ['default', 'glass', 'bordered'].includes(t.cardStyle) ? t.cardStyle : 'default';
        t.spinCover = Boolean(t.spinCover);
        t.compactDensity = Boolean(t.compactDensity);
        t.showBorders = Boolean(t.showBorders);
        t.hideUpgrade = Boolean(t.hideUpgrade);
        t.hideScrollbars = Boolean(t.hideScrollbars);
        t.hideCommunity = Boolean(t.hideCommunity);
        t.hidePodcasts = Boolean(t.hidePodcasts);
        t.hideMusicVideos = Boolean(t.hideMusicVideos);
        t.hideSamples = Boolean(t.hideSamples);
        t.hideCharts = Boolean(t.hideCharts);
        t.hideMoodChips = Boolean(t.hideMoodChips);
        t.hideCastBtn = Boolean(t.hideCastBtn);
        t.hiddenShelfTitles = Array.isArray(t.hiddenShelfTitles)
            ? Array.from(new Set(t.hiddenShelfTitles.map((s) => String(s || '').trim()).filter(Boolean))).slice(0, 60)
            : [];
        t.hiddenKeywords = typeof t.hiddenKeywords === 'string' ? t.hiddenKeywords : '';
        t.homeWhitelistMode = Boolean(t.homeWhitelistMode);
        t.allowedHomeTitles = Array.isArray(t.allowedHomeTitles)
            ? Array.from(new Set(t.allowedHomeTitles.map((s) => String(s || '').trim()).filter(Boolean))).slice(0, 40)
            : [...DEFAULT_THEME.allowedHomeTitles];
        t.hiddenSelectors = Array.isArray(t.hiddenSelectors)
            ? Array.from(new Set(t.hiddenSelectors.map((s) => String(s || '').trim()).filter(Boolean))).slice(0, 60)
            : [];
        delete t.id;
        delete t.name;
        t.fontFamily = FONT_OPTIONS.some((f) => f.id === t.fontFamily) ? t.fontFamily : 'default';
        t.uiScale = clampNum(t.uiScale, 85, 120, DEFAULT_THEME.uiScale);
        t.customCss = typeof t.customCss === 'string' ? t.customCss : '';
        t.savedPresets = Array.isArray(t.savedPresets)
            ? t.savedPresets.filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string').slice(0, 12)
            : [];
        t.discordRpcEnabled = raw && raw.discordRpcEnabled !== undefined ? Boolean(raw.discordRpcEnabled) : DEFAULT_THEME.discordRpcEnabled;
        t.minimizeToTray = Boolean(t.minimizeToTray);
        t.globalShortcuts = raw && raw.globalShortcuts !== undefined ? Boolean(raw.globalShortcuts) : DEFAULT_THEME.globalShortcuts;
        t.sponsorBlockEnabled = raw && raw.sponsorBlockEnabled !== undefined ? Boolean(raw.sponsorBlockEnabled) : DEFAULT_THEME.sponsorBlockEnabled;
        t.wheelVolume = raw && raw.wheelVolume !== undefined ? Boolean(raw.wheelVolume) : DEFAULT_THEME.wheelVolume;
        t.logVolume = Boolean(t.logVolume);
        t.skipDisliked = Boolean(t.skipDisliked);
        t.preferAudioVersion = Boolean(t.preferAudioVersion);
        t.normalizeAudio = Boolean(t.normalizeAudio);
        t.eqEnabled = Boolean(t.eqEnabled);
        t.eqPreset = Object.prototype.hasOwnProperty.call(EQ_PRESETS, t.eqPreset) || t.eqPreset === 'custom' ? t.eqPreset : 'flat';
        t.eqBands = Array.isArray(t.eqBands) && t.eqBands.length === 5
            ? t.eqBands.map((v) => clampNum(v, -12, 12, 0))
            : [0, 0, 0, 0, 0];
        t.smoothFade = raw && raw.smoothFade !== undefined ? Boolean(raw.smoothFade) : DEFAULT_THEME.smoothFade;
        t.crossfadeEnabled = Boolean(t.crossfadeEnabled);
        t.crossfadeSec = clampNum(t.crossfadeSec, 1, 4, DEFAULT_THEME.crossfadeSec);
        t.nightMode = Boolean(t.nightMode);
        t.audioBalance = clampNum(t.audioBalance, -100, 100, 0);
        t.audioOutputId = typeof raw?.audioOutputId === 'string' && raw.audioOutputId.trim() ? raw.audioOutputId.trim().slice(0, 128) : 'default';
        t.blockedTerms = typeof t.blockedTerms === 'string' ? t.blockedTerms : '';
        t.language = raw && raw.language === 'en' ? 'en' : 'pl';
        t.visualizerEnabled = Boolean(t.visualizerEnabled);
        t.bassBoost = clampNum(t.bassBoost, 0, 12, 0);
        t.hideHomeBannerCut = raw && raw.hideHomeBannerCut !== undefined ? Boolean(raw.hideHomeBannerCut) : DEFAULT_THEME.hideHomeBannerCut;
        t.resumeOnLaunch = raw && raw.resumeOnLaunch !== undefined ? Boolean(raw.resumeOnLaunch) : DEFAULT_THEME.resumeOnLaunch;
        t.antiRepeat = raw && raw.antiRepeat !== undefined ? Boolean(raw.antiRepeat) : DEFAULT_THEME.antiRepeat;
        t.autoPauseOnMute = raw && raw.autoPauseOnMute !== undefined ? Boolean(raw.autoPauseOnMute) : DEFAULT_THEME.autoPauseOnMute;
        const scOut = { ...DEFAULT_THEME.customShortcuts };
        if (raw && raw.customShortcuts && typeof raw.customShortcuts === 'object') {
            Object.keys(DEFAULT_THEME.customShortcuts).forEach((k) => {
                if (Object.prototype.hasOwnProperty.call(raw.customShortcuts, k)) {
                    const s = typeof raw.customShortcuts[k] === 'string' ? raw.customShortcuts[k].trim() : '';
                    if (s.length <= 48 && !/[\r\n]/.test(s)) scOut[k] = s;
                }
            });
        }
        t.customShortcuts = scOut;
        return t;
    }

    function sanitizeThemeForExport(themeObj) {
        return normalizeTheme(themeObj);
    }

    function sanitizeStatsForImport(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const sanitizeBucket = (obj) => {
            const out = {};
            if (!obj || typeof obj !== 'object') return out;
            Object.entries(obj).slice(0, 300).forEach(([k, v]) => {
                if (!k || !v || typeof v !== 'object') return;
                out[String(k).slice(0, 180)] = {
                    ...(v.title ? { title: String(v.title).slice(0, 180) } : {}),
                    ...(v.artist !== undefined ? { artist: String(v.artist || '').slice(0, 180) } : {}),
                    plays: Math.max(0, Math.round(Number(v.plays) || 0)),
                    seconds: Math.max(0, Math.round(Number(v.seconds) || 0))
                };
            });
            return out;
        };
        return {
            totalSeconds: Math.max(0, Math.round(Number(raw.totalSeconds) || 0)),
            totalTracks: Math.max(0, Math.round(Number(raw.totalTracks) || 0)),
            artists: sanitizeBucket(raw.artists),
            tracks: sanitizeBucket(raw.tracks),
            lastTrack: raw.lastTrack && typeof raw.lastTrack === 'object' && raw.lastTrack.videoId
                ? {
                    videoId: String(raw.lastTrack.videoId).slice(0, 32),
                    title: String(raw.lastTrack.title || '').slice(0, 180),
                    artist: String(raw.lastTrack.artist || '').slice(0, 180),
                    time: Math.max(0, Math.round(Number(raw.lastTrack.time) || 0)),
                    updatedAt: Number(raw.lastTrack.updatedAt) || Date.now()
                }
                : null,
            recentHistory: Array.isArray(raw.recentHistory)
                ? raw.recentHistory
                    .filter((it) => it && it.videoId && it.title)
                    .slice(0, 20)
                    .map((it) => ({
                        videoId: String(it.videoId).slice(0, 32),
                        title: String(it.title).slice(0, 180),
                        artist: String(it.artist || '').slice(0, 180),
                        playedAt: Number(it.playedAt) || Date.now()
                    }))
                : []
        };
    }

    function downloadJsonBackup({ includeTheme = true, includeStats = true } = {}) {
        const stamp = new Date().toISOString().slice(0, 10);
        let payload;
        let filename;
        if (includeTheme && includeStats) {
            payload = {
                prismplayBackup: 1,
                exportedAt: new Date().toISOString(),
                theme: sanitizeThemeForExport(currentTheme),
                stats: listeningStats
            };
            filename = `PrismPlay-backup-${stamp}.json`;
        } else if (includeStats) {
            payload = {
                prismplayStats: 1,
                exportedAt: new Date().toISOString(),
                stats: listeningStats
            };
            filename = `PrismPlay-stats-${stamp}.json`;
        } else {
            payload = sanitizeThemeForExport(currentTheme);
            filename = `PrismPlay-theme-${stamp}.json`;
        }
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast(`Wyeksportowano: ${filename}`);
    }

    function applyImportedBackupObject(parsed) {
        if (!parsed || typeof parsed !== 'object') {
            throw new Error('Invalid JSON');
        }
        let importedTheme = false;
        let importedStats = false;

        const incomingTheme = parsed.theme && typeof parsed.theme === 'object'
            ? parsed.theme
            : (!parsed.stats && (parsed.bgColor || parsed.accentColor || parsed.preset || parsed.customCss !== undefined) ? parsed : null);

        if (incomingTheme) {
            updateAndSave({
                ...incomingTheme
            }, true);
            importedTheme = true;
        }

        const incomingStatsRaw = parsed.stats && typeof parsed.stats === 'object'
            ? parsed.stats
            : ((typeof parsed.totalSeconds === 'number' || (parsed.artists && parsed.tracks)) ? parsed : null);

        if (incomingStatsRaw) {
            const cleanStats = sanitizeStatsForImport(incomingStatsRaw);
            if (cleanStats) {
                listeningStats = cleanStats;
                ipcRenderer.invoke('ytm-stats-save', listeningStats).catch(() => {});
                syncAllPanels();
                importedStats = true;
            }
        }

        if (!importedTheme && !importedStats) {
            throw new Error('Unrecognized backup format');
        }
        const msg = importedTheme && importedStats
            ? 'Zaimportowano motyw i statystyki'
            : (importedStats ? 'Zaimportowano statystyki słuchania' : 'Zaimportowano konfigurację motywu');
        showToast(msg);
    }

    function pickAndImportJsonFile(onDone) {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.style.display = 'none';
        input.addEventListener('change', () => {
            const file = input.files && input.files[0];
            input.remove();
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
                try {
                    const parsed = JSON.parse(String(reader.result || ''));
                    applyImportedBackupObject(parsed);
                    if (typeof onDone === 'function') onDone(true);
                }
                catch (_err) {
                    showToast('Nieprawidłowy plik JSON');
                    if (typeof onDone === 'function') onDone(false);
                }
            };
            reader.readAsText(file, 'utf8');
        });
        document.body.appendChild(input);
        input.click();
    }

    function ensureStyleEl(id) {
        let el = document.getElementById(id);
        if (!el) {
            el = document.createElement('style');
            el.id = id;
            (document.head || document.documentElement).appendChild(el);
        }
        return el;
    }

    function getEffectiveAccent(theme) {
        if (theme.adaptiveAccent && dynamicAccentColor) {
            return dynamicAccentColor;
        }
        return theme.accentColor;
    }

    let lastAmbientKey = '';
    let ambientLoadToken = 0;
    let ambientImgObj = null;
    let pendingAmbientImg = null;

    function paintAmbientCanvas(canvas, img, effBlur, brightness) {
        if (!canvas || !img) return;
        const size = 128;
        if (canvas.width !== size) canvas.width = size;
        if (canvas.height !== size) canvas.height = size;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        const scaledBlur = effBlur > 0 ? Math.max(2, Math.round(effBlur * 0.28)) : 0;
        ctx.save();
        ctx.fillStyle = '#07070b';
        ctx.fillRect(0, 0, size, size);
        ctx.filter = `${scaledBlur > 0 ? `blur(${scaledBlur}px) ` : ''}saturate(130%) brightness(${brightness})`;
        const bleed = scaledBlur * 2;
        ctx.drawImage(img, -bleed, -bleed, size + bleed * 2, size + bleed * 2);
        ctx.restore();
    }

    function ensureAmbientNodes() {
        let bgCanvas = document.getElementById('ytm-ambient-bg');
        if (!bgCanvas && document.body) {
            bgCanvas = document.createElement('canvas');
            bgCanvas.id = 'ytm-ambient-bg';
            bgCanvas.width = 128;
            bgCanvas.height = 128;
            document.body.insertBefore(bgCanvas, document.body.firstChild);
        }
        const playerPage = document.querySelector('ytmusic-player-page');
        let playerCanvas = playerPage ? playerPage.querySelector('#ytm-player-ambient-bg') : null;
        if (playerPage && !playerCanvas) {
            playerCanvas = document.createElement('canvas');
            playerCanvas.id = 'ytm-player-ambient-bg';
            playerCanvas.width = 128;
            playerCanvas.height = 128;
            playerPage.insertBefore(playerCanvas, playerPage.firstChild);
        }
        return { bgCanvas, playerCanvas };
    }

    function updateAmbientLayer() {
        const hasCustomBg = currentTheme.enabled && /^https?:\/\//i.test(currentTheme.customBgUrl);
        const useAmbient = currentTheme.enabled && (currentTheme.ambientBg || hasCustomBg);
        const existingBg = document.getElementById('ytm-ambient-bg');
        const existingPlayerBg = document.getElementById('ytm-player-ambient-bg');

        if (!useAmbient || document.hidden) {
            lastAmbientKey = '';
            ambientLoadToken += 1;
            if (pendingAmbientImg) {
                pendingAmbientImg.onload = null;
                pendingAmbientImg.onerror = null;
                pendingAmbientImg.src = '';
                pendingAmbientImg = null;
            }
            if (!useAmbient) {
                ambientImgObj = null;
            }
            document.documentElement.style.removeProperty('--ytm-ambient-url');
            document.documentElement.style.removeProperty('--ytm-ambient-filter');
            if (existingBg) {
                if (existingBg.tagName !== 'CANVAS' && document.hidden) existingBg.style.backgroundImage = 'none';
                if (existingBg.style.display !== 'none') existingBg.style.display = 'none';
            }
            if (existingPlayerBg && existingPlayerBg.style.display !== 'none') {
                existingPlayerBg.style.display = 'none';
            }
            return;
        }

        const imgUrl = hasCustomBg ? currentTheme.customBgUrl : currentCoverUrl;
        if (!imgUrl || !/^https?:\/\//i.test(imgUrl)) {
            lastAmbientKey = '';
            document.documentElement.style.removeProperty('--ytm-ambient-url');
            document.documentElement.style.removeProperty('--ytm-ambient-filter');
            if (existingBg && existingBg.style.display !== 'none') existingBg.style.display = 'none';
            if (existingPlayerBg && existingPlayerBg.style.display !== 'none') existingPlayerBg.style.display = 'none';
            return;
        }

        const { bgCanvas, playerCanvas } = ensureAmbientNodes();
        if (!bgCanvas) return;

        const brightness = ((100 - currentTheme.ambientDarkness) / 100).toFixed(2);
        const effBlur = currentTheme.ambientBlur > 0 ? Math.max(8, Math.min(36, Math.round(currentTheme.ambientBlur * 0.54))) : 0;
        const ambientKey = `${imgUrl}|${currentTheme.ambientDarkness}|${currentTheme.ambientBlur}|${Boolean(playerCanvas)}`;
        if (bgCanvas.style.display === 'block' && ambientKey === lastAmbientKey) {
            return;
        }
        lastAmbientKey = ambientKey;

        // When sharp custom wallpaper (blur == 0) is requested, use CSS background cleanly; otherwise pre-blur once on small canvas (zero per-frame CSS blur!)
        if (effBlur === 0 && hasCustomBg) {
            const safeUrl = `url("${imgUrl.replace(/"/g, '\\"')}")`;
            const filterVal = `saturate(130%) brightness(${brightness})`;
            bgCanvas.style.display = 'block';
            bgCanvas.style.backgroundImage = safeUrl;
            bgCanvas.style.filter = filterVal;
            document.documentElement.style.setProperty('--ytm-ambient-url', safeUrl);
            document.documentElement.style.setProperty('--ytm-ambient-filter', filterVal);
            if (playerCanvas) playerCanvas.style.display = 'none';
            return;
        }

        bgCanvas.style.backgroundImage = 'none';
        bgCanvas.style.filter = 'none';
        document.documentElement.style.removeProperty('--ytm-ambient-url');
        document.documentElement.style.removeProperty('--ytm-ambient-filter');
        bgCanvas.style.display = 'block';
        if (playerCanvas) playerCanvas.style.display = 'block';

        const token = ++ambientLoadToken;
        if (pendingAmbientImg) {
            pendingAmbientImg.onload = null;
            pendingAmbientImg.onerror = null;
            pendingAmbientImg.src = '';
            pendingAmbientImg = null;
        }
        if (ambientImgObj && ambientImgObj.datasetSrc === imgUrl && ambientImgObj.complete && ambientImgObj.naturalWidth > 0) {
            paintAmbientCanvas(bgCanvas, ambientImgObj, effBlur, brightness);
            paintAmbientCanvas(playerCanvas, ambientImgObj, effBlur, brightness);
            return;
        }
        const img = new Image();
        img.decoding = 'async';
        img.datasetSrc = imgUrl;
        pendingAmbientImg = img;
        img.onload = () => {
            if (pendingAmbientImg === img) pendingAmbientImg = null;
            if (token !== ambientLoadToken || document.hidden) return;
            ambientImgObj = img;
            paintAmbientCanvas(bgCanvas, img, effBlur, brightness);
            paintAmbientCanvas(playerCanvas, img, effBlur, brightness);
        };
        img.onerror = () => {
            if (pendingAmbientImg === img) pendingAmbientImg = null;
        };
        img.src = imgUrl;
    }

    function maybeExtractAdaptiveAccent(coverUrl) {
        if (!currentTheme.enabled || !currentTheme.adaptiveAccent) return;
        if (!coverUrl || !/^https?:\/\//i.test(coverUrl) || coverUrl === lastExtractedCover) return;
        lastExtractedCover = coverUrl;
        ipcRenderer.invoke('ytm-extract-accent', coverUrl).then((hex) => {
            if (coverUrl !== lastExtractedCover || !currentTheme.enabled || !currentTheme.adaptiveAccent) return;
            if (hex && /^#[0-9a-fA-F]{6}$/.test(hex) && hex !== dynamicAccentColor) {
                dynamicAccentColor = hex;
                const nextCss = buildThemeCss(currentTheme);
                if (nextCss !== lastAppliedThemeCss) {
                    lastAppliedThemeCss = nextCss;
                    const styleEl = ensureStyleEl('ytm-custom-theme-style');
                    styleEl.textContent = nextCss;
                }
            }
        }).catch(() => {});
    }

    function buildThemeCss(theme) {
        const bg = theme.bgColor;
        const surface = theme.surfaceColor;
        const accent = getEffectiveAccent(theme);
        const text = theme.textColor;
        const muted = theme.mutedTextColor;
        const lightMode = isLightColor(bg);
        const opacityFrac = (theme.surfaceOpacity / 100).toFixed(2);
        const surfaceAlpha = theme.glassBlur || theme.surfaceOpacity < 100
            ? rgba(surface, opacityFrac)
            : surface;
        const hasBackdrop = theme.enabled && (theme.ambientBg || /^https?:\/\//i.test(theme.customBgUrl));
        const glassMode = Boolean(theme.enabled && theme.appleGlassUi);
        const appBg = hasBackdrop
            ? rgba(bg, lightMode ? 0.50 : (glassMode ? 0.24 : 0.42))
            : (glassMode && !lightMode ? 'transparent' : bg);
        const accentSoft = rgba(accent, lightMode ? 0.16 : 0.22);
        const hoverBg = rgba(text, lightMode ? 0.06 : 0.075);
        const borderCol = rgba(text, lightMode ? 0.14 : (glassMode ? 0.12 : 0.11));
        const radius = `${theme.radius}px`;
        const blurRule = '';

        let css = '';

        if (theme.enabled) {
            css += `
@keyframes ytm-spin-cover {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

:root, html, body, ytmusic-app {
  color-scheme: ${lightMode ? 'light' : 'dark'};
  --ytm-bg: ${bg};
  --ytm-surface: ${surface};
  --ytm-surface-alpha: ${surfaceAlpha};
  --ytm-accent: ${accent};
  --ytm-text: ${text};
  --ytm-muted: ${muted};
  --ytm-radius: ${radius};
  --ytmusic-background: ${appBg} !important;
  --yt-spec-base-background: ${appBg} !important;
  --yt-spec-raised-background: ${surface} !important;
  --yt-spec-menu-background: ${surface} !important;
  --yt-spec-brand-background-solid: ${surface} !important;
  --yt-spec-additive-background: ${hoverBg} !important;
  --yt-spec-text-primary: ${text} !important;
  --yt-spec-text-secondary: ${muted} !important;
  --yt-spec-icon-active-other: ${text} !important;
  --yt-spec-icon-inactive: ${muted} !important;
  --yt-spec-static-brand-red: ${accent} !important;
  --yt-spec-call-to-action: ${accent} !important;
  --yt-spec-themed-blue: ${accent} !important;
  --ytmusic-setting-item-toggle-active-color: ${accent} !important;
  --paper-slider-active-color: ${accent} !important;
  --paper-slider-knob-color: ${accent} !important;
  --paper-slider-knob-start-color: ${accent} !important;
  --paper-slider-knob-start-border-color: ${accent} !important;
  --ytmusic-player-bar-background: ${surfaceAlpha} !important;
  --ytmusic-search-background: ${surfaceAlpha} !important;
}

#ytm-ambient-bg {
  position: fixed;
  inset: -12px;
  width: calc(100% + 24px);
  height: calc(100% + 24px);
  object-fit: cover;
  z-index: 0;
  pointer-events: none;
  background-size: cover;
  background-position: center;
  transform: translateZ(0);
  contain: strict;
}
#ytm-player-ambient-bg {
  position: absolute;
  inset: -12px;
  width: calc(100% + 24px);
  height: calc(100% + 24px);
  object-fit: cover;
  z-index: -1;
  pointer-events: none;
  transform: translateZ(0);
  contain: strict;
}

ytmusic-app {
  position: relative;
  z-index: 1;
}

html, body {
  background-color: ${bg} !important;
  color: ${text} !important;
}

ytmusic-app, ytmusic-app-layout, #browse-page,
ytmusic-browse-response, ytmusic-search-page,
ytmusic-player-page, #player-page, #main-panel, #side-panel {
  background-color: ${appBg} !important;
  color: ${text} !important;
}
${theme.hideHomeBannerCut ? `
ytmusic-browse-response .background-gradient,
ytmusic-browse-response #background,
ytmusic-browse-response #header-background {
  background: transparent !important;
  background-image: none !important;
}
ytmusic-browse-response ytmusic-fullbleed-thumbnail-renderer {
  opacity: 0 !important;
  pointer-events: none !important;
}
` : ''}

#nav-bar-background.ytmusic-app-layout,
ytmusic-player-bar {
  background: ${surfaceAlpha} !important;
  ${blurRule}
}
ytmusic-nav-bar,
#player-bar-background.ytmusic-app-layout {
  background: transparent !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}

ytmusic-search-box,
.search-box.ytmusic-search-box,
#suggestion-list.ytmusic-search-box {
  background-color: ${surface} !important;
  color: ${text} !important;
  border-radius: ${radius} !important;
}

ytmusic-search-box input {
  color: ${text} !important;
}

ytmusic-search-box:focus-within .search-box {
  box-shadow: 0 0 0 1.5px ${accent} !important;
}

ytmusic-guide-renderer,
#guide-wrapper,
#mini-guide-background,
tp-yt-app-drawer #contentContainer,
ytmusic-multi-page-menu-renderer,
tp-yt-paper-listbox,
ytmusic-menu-popup-renderer,
tp-yt-paper-dialog,
ytmusic-settings-page {
  background-color: ${surface} !important;
  color: ${text} !important;
}

ytmusic-guide-entry-renderer[active] paper-item,
ytmusic-guide-entry-renderer[active] tp-yt-paper-item,
ytmusic-guide-entry-renderer[active] a {
  background-color: ${accentSoft} !important;
  border-radius: ${radius} !important;
}

ytmusic-guide-entry-renderer:hover,
ytmusic-responsive-list-item-renderer:hover,
ytmusic-player-queue-item:hover {
  background-color: ${hoverBg} !important;
  border-radius: ${radius} !important;
}

ytmusic-responsive-list-item-renderer {
  padding-left: 10px !important;
  padding-right: 10px !important;
  box-sizing: border-box !important;
}

ytmusic-player-queue-item[selected],
ytmusic-responsive-list-item-renderer[play-button-state="playing"] {
  background-color: ${accentSoft} !important;
  border-radius: ${radius} !important;
}

tp-yt-paper-tabs #selectionBar {
  background-color: ${accent} !important;
}

.tab-header.selected.ytmusic-player-page,
yt-tab-shape[aria-selected="true"] {
  color: ${accent} !important;
}

#progress-bar.ytmusic-player-bar #primaryProgress.tp-yt-paper-progress,
tp-yt-paper-progress #primaryProgress,
#progress-bar.ytmusic-player-bar #sliderKnobInner.tp-yt-paper-slider,
#volume-slider #sliderKnobInner.tp-yt-paper-slider,
.slider-knob-inner.tp-yt-paper-slider {
  background-color: ${accent} !important;
  border-color: ${accent} !important;
}

ytmusic-chip-cloud-chip-renderer[is-selected] a.ytmusic-chip-cloud-chip-renderer {
  background-color: ${accent} !important;
  color: #ffffff !important;
}

ytmusic-nav-bar yt-icon,
ytmusic-player-bar yt-icon,
ytmusic-guide-renderer yt-icon,
ytmusic-menu-popup-renderer yt-icon {
  color: ${text} !important;
}

.title,
yt-formatted-string.title,
h1, h2, h3,
ytmusic-nav-bar,
ytmusic-player-bar {
  color: ${text} !important;
}

.byline,
.subtitle,
yt-formatted-string.byline,
.secondary-flex-columns,
.time-info.ytmusic-player-bar {
  color: ${muted} !important;
}

ytmusic-two-row-item-renderer .image-wrapper,
ytmusic-responsive-list-item-renderer .thumbnail,
ytmusic-player-bar img.image,
ytmusic-detail-header-renderer .thumbnail,
ytmusic-player#player,
.thumbnail-overlay {
  border-radius: ${radius} !important;
  overflow: hidden !important;
}

::-webkit-scrollbar-track {
  background: ${bg} !important;
}

::-webkit-scrollbar-thumb {
  background: ${rgba(muted, 0.35)} !important;
}

::-webkit-scrollbar-thumb:hover {
  background: ${accent} !important;
}
`;

            if (glassMode) {
                css += `
html {
  background-color: ${bg} !important;
  color: ${text} !important;
}
body {
  background-color: transparent !important;
  color: ${text} !important;
}
body::before {
  content: "";
  position: fixed;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  background-image:
    radial-gradient(circle at 18% 12%, ${rgba(accent, 0.22)} 0%, transparent 46%),
    radial-gradient(circle at 82% 82%, ${rgba('#7c3aed', 0.16)} 0%, transparent 48%),
    radial-gradient(circle at 50% 45%, ${rgba(surface, 0.55)} 0%, ${bg} 100%);
  transform: translateZ(0);
}
ytmusic-app, ytmusic-app-layout, #browse-page,
ytmusic-browse-response, ytmusic-search-page,
#main-panel,
ytmusic-browse-response #header,
ytmusic-browse-response ytmusic-feed-filter-chip-bar-renderer,
ytmusic-feed-filter-chip-bar-renderer #chips-wrapper,
ytmusic-feed-filter-chip-bar-renderer #background,
ytmusic-app-layout > #header {
  background-color: transparent !important;
  background-image: none !important;
}
ytmusic-app-layout #nav-bar-divider {
  border-color: transparent !important;
  background: transparent !important;
}
ytmusic-responsive-list-item-renderer,
ytmusic-player-queue-item {
  contain: layout style;
}
ytmusic-carousel-shelf-renderer,
ytmusic-shelf-renderer {
  contain: layout style;
}
ytmusic-player-page,
#player-page,
ytmusic-player-page.ytmusic-app-layout {
  background-color: ${bg} !important;
  isolation: isolate !important;
  overflow: hidden !important;
}
${hasBackdrop ? `
ytmusic-player-page::before {
  content: "";
  position: absolute;
  inset: -45px;
  z-index: -2;
  pointer-events: none;
  background-image: var(--ytm-ambient-url, none);
  background-size: cover;
  background-position: center;
  filter: var(--ytm-ambient-filter, none);
}
` : `
ytmusic-player-page,
#player-page,
ytmusic-player-page.ytmusic-app-layout {
  background-image: radial-gradient(ellipse 68% 60% at 32% 48%, ${rgba(accent, 0.28)} 0%, transparent 72%) !important;
}
`}
ytmusic-browse-response, ytmusic-search-page {
  background: ${hasBackdrop ? rgba(bg, lightMode ? 0.35 : 0.18) : 'transparent'} !important;
}
#nav-bar-background.ytmusic-app-layout {
  background: linear-gradient(180deg, ${rgba(surface, 0.78)} 0%, ${rgba(surface, 0.36)} 100%) !important;
  border-bottom: 1px solid ${rgba(text, 0.08)} !important;
}
ytmusic-search-box,
.search-box.ytmusic-search-box {
  background: ${rgba(text, 0.075)} !important;
  border: 1px solid ${rgba(text, 0.12)} !important;
  border-radius: 999px !important;
  transition: border-color 0.15s ease !important;
}
ytmusic-search-box:focus-within .search-box {
  background: ${rgba(surface, 0.88)} !important;
  border-color: ${rgba(accent, 0.72)} !important;
  box-shadow: 0 0 0 2px ${rgba(accent, 0.22)} !important;
}
#suggestion-list.ytmusic-search-box {
  background: ${rgba(surface, 0.96)} !important;
  backdrop-filter: blur(8px) !important;
  border: 1px solid ${rgba(text, 0.12)} !important;
  border-radius: 16px !important;
  margin-top: 6px !important;
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.52) !important;
}
.ytm-nav-icon-btn,
#ytm-theme-toggle-btn {
  background: ${rgba(text, 0.08)} !important;
  border-color: ${rgba(text, 0.12)} !important;
}
.ytm-nav-icon-btn:hover,
#ytm-theme-toggle-btn:hover {
  background: ${rgba(text, 0.15)} !important;
  border-color: ${rgba(accent, 0.55)} !important;
}
ytmusic-guide-renderer,
#guide-wrapper {
  background: ${rgba(surface, 0.72)} !important;
  border-right: 1px solid ${rgba(text, 0.07)} !important;
  ${blurRule}
}
ytmusic-guide-entry-renderer paper-item,
ytmusic-guide-entry-renderer tp-yt-paper-item,
ytmusic-guide-entry-renderer a {
  border-radius: 12px !important;
  transition: background 0.16s ease !important;
}
ytmusic-guide-entry-renderer[active] paper-item,
ytmusic-guide-entry-renderer[active] tp-yt-paper-item,
ytmusic-guide-entry-renderer[active] a {
  background: ${rgba(accent, 0.20)} !important;
  box-shadow: inset 0 0 0 1px ${rgba(accent, 0.32)} !important;
}
ytmusic-chip-cloud-chip-renderer a.ytmusic-chip-cloud-chip-renderer {
  border-radius: 999px !important;
  background: ${rgba(text, 0.07)} !important;
  border: 1px solid ${rgba(text, 0.11)} !important;
  transition: background 0.16s ease, border-color 0.16s ease, transform 0.14s ease !important;
}
ytmusic-chip-cloud-chip-renderer a.ytmusic-chip-cloud-chip-renderer:hover {
  background: ${rgba(text, 0.13)} !important;
  border-color: ${rgba(text, 0.22)} !important;
}
ytmusic-chip-cloud-chip-renderer[is-selected] a.ytmusic-chip-cloud-chip-renderer {
  background: ${accent} !important;
  border-color: transparent !important;
  box-shadow: 0 4px 16px ${rgba(accent, 0.42)} !important;
}
ytmusic-carousel-shelf-basic-header-renderer .title,
ytmusic-shelf-header-renderer .title {
  letter-spacing: -0.02em !important;
  font-weight: 700 !important;
}
ytmusic-player#player {
  border-radius: ${Math.max(16, theme.radius)}px !important;
  overflow: hidden !important;
  border: 1px solid ${rgba('#ffffff', 0.14)} !important;
  box-shadow: 0 20px 44px rgba(0, 0, 0, 0.52) !important;
}
#side-panel.ytmusic-player-page {
  background: ${rgba(surface, 0.62)} !important;
  border: 1px solid ${rgba(text, 0.10)} !important;
  border-radius: ${Math.max(16, theme.radius + 2)}px !important;
  padding: 12px 14px !important;
  box-sizing: border-box !important;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.36) !important;
  overflow: hidden !important;
}
#side-panel tp-yt-paper-tabs {
  background: ${rgba(text, 0.06)} !important;
  border-radius: 12px !important;
  padding: 4px !important;
  margin-bottom: 10px !important;
  border: 1px solid ${rgba(text, 0.07)} !important;
}
#side-panel tp-yt-paper-tabs #selectionBar {
  display: none !important;
  height: 0 !important;
}
#side-panel tp-yt-paper-tab {
  border-radius: 9px !important;
  transition: background 0.18s ease, color 0.18s ease !important;
}
#side-panel tp-yt-paper-tab.iron-selected,
#side-panel tp-yt-paper-tab[aria-selected="true"] {
  background: ${rgba(text, 0.14)} !important;
  color: ${text} !important;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.25) !important;
}
ytmusic-player-queue-item {
  border-radius: 12px !important;
  padding-left: 8px !important;
  padding-right: 8px !important;
  margin-bottom: 2px !important;
  transition: background 0.16s ease !important;
}
ytmusic-player-queue-item[selected],
ytmusic-responsive-list-item-renderer[play-button-state="playing"] {
  background: ${rgba(accent, 0.20)} !important;
  box-shadow: inset 3px 0 0 ${accent}, 0 4px 16px rgba(0, 0, 0, 0.22) !important;
}
ytmusic-player-bar {
  background: ${rgba(surface, Math.min(0.90, Number(opacityFrac) + 0.16).toFixed(2))} !important;
  border-top: 1px solid ${rgba(text, 0.12)} !important;
}
ytmusic-player-bar img.image {
  border-radius: 10px !important;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45) !important;
}
#progress-bar.ytmusic-player-bar {
  --paper-slider-height: 4px !important;
}
#progress-bar.ytmusic-player-bar #primaryProgress.tp-yt-paper-progress {
  box-shadow: 0 0 10px ${rgba(accent, 0.55)} !important;
}
`;
            }

            if (theme.cardStyle === 'glass') {
                css += `
ytmusic-two-row-item-renderer,
ytmusic-playlist-panel-video-renderer {
  background: ${rgba(surface, 0.45)} !important;
  border: 1px solid ${borderCol} !important;
  border-radius: ${radius} !important;
  padding: 10px !important;
  transition: transform 0.15s ease, border-color 0.15s ease !important;
}
ytmusic-two-row-item-renderer:hover {
  transform: translateY(-2px) !important;
  border-color: ${rgba(accent, 0.6)} !important;
}
`;
            } else if (theme.cardStyle === 'bordered') {
                css += `
ytmusic-two-row-item-renderer {
  background: ${surface} !important;
  border: 1px solid ${borderCol} !important;
  border-radius: ${radius} !important;
  padding: 10px !important;
  transition: border-color 0.18s ease !important;
}
ytmusic-two-row-item-renderer:hover {
  border-color: ${accent} !important;
}
`;
            }

            if (theme.spinCover) {
                css += `
ytmusic-player-bar img.image {
  border-radius: 50% !important;
  animation: ytm-spin-cover 16s linear infinite !important;
  animation-play-state: paused !important;
  border: 2px solid ${rgba(accent, 0.65)} !important;
  box-shadow: none !important;
  box-sizing: border-box !important;
}
html.ytm-is-playing:not(.ytm-doc-hidden) ytmusic-player-bar img.image {
  animation-play-state: running !important;
}
`;
            }

            if (theme.compactDensity) {
                css += `
ytmusic-responsive-list-item-renderer {
  min-height: 54px !important;
  height: auto !important;
  --ytmusic-list-item-height: 54px !important;
  padding: 5px 10px !important;
  margin-bottom: 4px !important;
  box-sizing: border-box !important;
  contain: layout style;
}
ytmusic-responsive-list-item-renderer ytmusic-thumbnail-renderer.thumbnail,
ytmusic-responsive-list-item-renderer .left-items {
  width: 42px !important;
  height: 42px !important;
  min-width: 42px !important;
}
ytmusic-player-queue-item {
  min-height: 48px !important;
  padding-top: 5px !important;
  padding-bottom: 5px !important;
  contain: layout style;
}
ytmusic-carousel-shelf-renderer {
  margin-bottom: 18px !important;
}
`;
            }

            if (theme.showBorders) {
                css += `
ytmusic-nav-bar {
  border-bottom: 1px solid ${borderCol} !important;
}
ytmusic-guide-renderer, #guide-wrapper {
  border-right: 1px solid ${borderCol} !important;
}
ytmusic-player-bar {
  border-top: 1px solid ${borderCol} !important;
}
`;
            }

            const isTopBar = theme.playerBarPosition === 'top';
            if (isTopBar) {
                css += `
ytmusic-player-bar {
  top: ${theme.floatingPlayerBar || theme.centeredControls ? '68px' : '64px'} !important;
  bottom: auto !important;
  z-index: 25 !important;
}
#player-bar-background.ytmusic-app-layout {
  top: 64px !important;
  bottom: auto !important;
}
#browse-page, ytmusic-search-page, ytmusic-player-page {
  padding-top: 74px !important;
}
`;
            }

            if (theme.floatingPlayerBar || theme.centeredControls) {
                css += `
#player-bar-background.ytmusic-app-layout {
  display: none !important;
}
${!isTopBar ? `
ytmusic-player-page,
#player-page,
ytmusic-player-page.ytmusic-app-layout {
  bottom: 0 !important;
  height: calc(100vh - var(--ytmusic-nav-bar-height, 64px)) !important;
}
` : ''}
`;
            }

            if (theme.floatingPlayerBar) {
                css += `
ytmusic-player-bar {
  ${isTopBar ? 'top: 68px !important; bottom: auto !important;' : 'bottom: 12px !important;'}
  left: 16px !important;
  right: 16px !important;
  width: calc(100% - 32px) !important;
  border-radius: ${Math.max(12, theme.radius)}px !important;
  border: 1px solid ${borderCol} !important;
  box-shadow: 0 12px 34px rgba(0,0,0,0.45) !important;
}
ytmusic-player-bar #progress-bar.ytmusic-player-bar {
  left: 14px !important;
  width: calc(100% - 28px) !important;
  overflow: hidden !important;
}
#browse-page, ytmusic-search-page, ytmusic-player-page {
  ${isTopBar ? 'padding-top: 78px !important;' : 'padding-bottom: 92px !important; box-sizing: border-box !important;'}
}
${!isTopBar ? `
ytmusic-player-page #side-panel.ytmusic-player-page {
  max-height: calc(100vh - 228px) !important;
  height: calc(100vh - 228px) !important;
  box-sizing: border-box !important;
}
` : ''}
`;
            }

            if (theme.centeredControls) {
                css += `
ytmusic-player-page ytmusic-player-bar,
ytmusic-player-bar[hidden],
ytmusic-player-bar[aria-hidden="true"] {
  display: none !important;
}
@media (min-width: 780px) {
  ytmusic-app > ytmusic-player-bar:not([hidden]):not([aria-hidden="true"]),
  ytmusic-app-layout > ytmusic-player-bar:not([hidden]):not([aria-hidden="true"]) {
    display: flex !important;
    align-items: center !important;
    justify-content: center !important;
    gap: 16px !important;
    width: fit-content !important;
    max-width: calc(100% - 32px) !important;
    left: 50% !important;
    right: auto !important;
    transform: translateX(-50%) !important;
    ${isTopBar
        ? 'top: 68px !important; bottom: auto !important;'
        : `bottom: ${theme.floatingPlayerBar ? '12px' : '8px'} !important;`}
    z-index: 25 !important;
    padding: 0 14px !important;
    border-radius: ${Math.max(12, theme.radius)}px !important;
    border: 1px solid ${borderCol} !important;
    box-shadow: 0 12px 34px rgba(0,0,0,0.45) !important;
  }
  ytmusic-player-bar #progress-bar.ytmusic-player-bar {
    left: 14px !important;
    width: calc(100% - 28px) !important;
    overflow: hidden !important;
  }
  ytmusic-player-bar .middle-controls {
    order: 1 !important;
    flex: 0 1 auto !important;
    justify-content: flex-start !important;
    min-width: 0 !important;
    max-width: 380px !important;
    padding-left: 4px !important;
    margin: 0 !important;
  }
  ytmusic-player-bar .content-info-wrapper {
    max-width: 230px !important;
    min-width: 0 !important;
  }
  ytmusic-player-bar .left-controls {
    order: 2 !important;
    flex: 0 0 auto !important;
    justify-content: center !important;
    width: auto !important;
    margin: 0 !important;
  }
  ytmusic-player-bar .right-controls {
    order: 3 !important;
    flex: 0 0 auto !important;
    justify-content: flex-end !important;
    width: auto !important;
    margin: 0 !important;
  }
}
${!isTopBar && !theme.floatingPlayerBar ? `
ytmusic-player-page #side-panel.ytmusic-player-page {
  max-height: calc(100vh - 228px) !important;
  height: calc(100vh - 228px) !important;
  box-sizing: border-box !important;
}
` : ''}
`;
                if (isTopBar) {
                    css += `
@media (min-width: 1080px) {
  ytmusic-nav-bar {
    justify-content: flex-start !important;
  }
  ytmusic-nav-bar .left-content {
    flex: 0 0 auto !important;
    width: auto !important;
    margin-right: 12px !important;
  }
  ytmusic-nav-bar .center-content {
    flex: 0 1 240px !important;
    width: 240px !important;
    max-width: 240px !important;
    min-width: 160px !important;
    margin: 0 !important;
    padding: 0 !important;
  }
  ytmusic-nav-bar ytmusic-search-box {
    width: 100% !important;
    max-width: 240px !important;
    margin: 0 !important;
  }
  ytmusic-nav-bar #right-content {
    margin-left: auto !important;
    flex: 0 0 auto !important;
  }
  ytmusic-player-bar {
    top: 6px !important;
    bottom: auto !important;
    height: 52px !important;
    min-height: 52px !important;
    --ytmusic-player-bar-height: 52px;
    left: calc(50% + 140px) !important;
    transform: translateX(-50%) !important;
    max-width: calc(100vw - 530px) !important;
    z-index: 30 !important;
    box-shadow: 0 6px 20px rgba(0,0,0,0.4) !important;
  }
  #browse-page, ytmusic-search-page, ytmusic-player-page {
    padding-top: 8px !important;
    padding-bottom: 24px !important;
  }
}
`;
                }
            }

            if (theme.sidebarMode === 'compact') {
                css += `
ytmusic-app-layout {
  --ytmusic-guide-width: 72px !important;
}
ytmusic-guide-renderer {
  width: 72px !important;
}
ytmusic-guide-entry-renderer .title {
  display: none !important;
}
`;
            } else if (theme.sidebarMode === 'hidden') {
                css += `
ytmusic-app-layout {
  --ytmusic-guide-width: 0px !important;
}
#guide-wrapper, ytmusic-guide-renderer, #mini-guide-background, ytmusic-mini-guide-renderer {
  display: none !important;
}
`;
            }

            if (theme.hideScrollbars) {
                css += `
::-webkit-scrollbar {
  width: 0px !important;
  height: 0px !important;
}
`;
            }

            const fontOpt = FONT_OPTIONS.find((f) => f.id === theme.fontFamily);
            if (fontOpt && fontOpt.css) {
                css += `
ytmusic-app, ytmusic-app input, ytmusic-app button,
yt-formatted-string, .title, .byline, .subtitle {
  font-family: ${fontOpt.css} !important;
}
`;
            }
        }

        // Ukrywanie elementów działa niezależnie od tego, czy własne kolory są włączone
        css += `
[data-ytm-hidden="1"] {
  display: none !important;
}
`;
        if (theme.hideUpgrade) {
            css += `
ytmusic-guide-entry-renderer a[href*="premium"],
ytmusic-guide-entry-renderer a[href*="paid_memberships"],
ytmusic-guide-entry-renderer[is-upgrade],
ytmusic-pivot-bar-item-renderer[tab-id="SPunlimited"],
ytmusic-mealbar-promo-renderer,
ytmusic-statement-banner-renderer {
  display: none !important;
}
`;
        }
        if (theme.hideSamples) {
            css += `
ytmusic-guide-renderer ytmusic-guide-entry-renderer:has(a[href="/samples"]),
ytmusic-guide-entry-renderer a[href="/samples"],
ytmusic-pivot-bar-item-renderer[tab-id="FEmusic_samples"] {
  display: none !important;
}
`;
        }
        if (theme.hidePodcasts) {
            css += `
ytmusic-guide-renderer ytmusic-guide-entry-renderer:has(a[href*="podcasts"]),
ytmusic-guide-entry-renderer a[href*="podcasts"] {
  display: none !important;
}
`;
        }
        if (theme.hideMoodChips) {
            css += `
ytmusic-feed-filter-chip-bar-renderer,
#chips.ytmusic-feed-filter-chip-bar-renderer {
  display: none !important;
}
`;
        }
        if (theme.hideCastBtn) {
            css += `
ytmusic-cast-button,
#right-content ytmusic-cast-button {
  display: none !important;
}
`;
        }
        if (Array.isArray(theme.hiddenSelectors) && theme.hiddenSelectors.length > 0) {
            const frag = document.createDocumentFragment();
            theme.hiddenSelectors.forEach((sel) => {
                try {
                    frag.querySelector(sel);
                    css += `\n${sel} {\n  display: none !important;\n}\n`;
                }
                catch (_err) {}
            });
        }

        return `${css}\n${theme.customCss || ''}`;
    }

    const SHELF_SELECTOR = 'ytmusic-carousel-shelf-renderer, ytmusic-immersive-carousel-shelf-renderer, ytmusic-shelf-renderer, ytmusic-taste-builder-renderer';

    function getShelfTitle(shelf) {
        if (!shelf) return '';
        const titleEl = shelf.querySelector(
            'ytmusic-carousel-shelf-basic-header-renderer .title, ytmusic-shelf-header-renderer .title, #header .title, h2.title, h2, yt-formatted-string.title'
        );
        return titleEl && titleEl.textContent ? titleEl.textContent.replace(/\s+/g, ' ').trim() : '';
    }

    function isHomeRoute() {
        return window.location.pathname === '/' || window.location.pathname === '';
    }

    function shouldHideShelf(title, theme, shelf) {
        if (shelf && shelf.closest && shelf.closest('ytmusic-search-page')) {
            return false;
        }
        if (!title) return false;
        const lower = title.toLowerCase();
        if (theme.hiddenShelfTitles.some((t) => t.toLowerCase() === lower)) {
            return true;
        }
        if (theme.hiddenKeywords) {
            const keywords = theme.hiddenKeywords.split(',').map((k) => k.trim().toLowerCase()).filter(Boolean);
            if (keywords.some((kw) => lower.includes(kw))) {
                return true;
            }
        }
        if (theme.hideCommunity && /^(od społeczności|from the community|community playlists|od słuchaczy)$/i.test(lower)) {
            return true;
        }
        if (theme.hidePodcasts && /(podcast|programy|episodes for later|odcinki|audycje)/i.test(lower)) {
            return true;
        }
        if (theme.hideMusicVideos && /^(polecane teledyski|teledyski|recommended music videos|music videos|wideo)$/i.test(lower)) {
            return true;
        }
        if (theme.hideSamples && /^(samples|krótkie klipy|shorts)$/i.test(lower)) {
            return true;
        }
        if (theme.hideCharts && /^(listy przebojów|charts|popularne|trending|na czasie)$/i.test(lower)) {
            return true;
        }
        if (theme.homeWhitelistMode && isHomeRoute()) {
            const inBrowse = !shelf || Boolean(shelf.closest('ytmusic-browse-response'));
            if (inBrowse && !theme.allowedHomeTitles.some((a) => a.toLowerCase() === lower)) {
                return true;
            }
        }
        return false;
    }

    let hadAnyHiddenShelves = false;
    function applyHiddenElements() {
        const bars = document.getElementsByTagName('ytmusic-player-bar');
        if (bars.length > 1) {
            let primaryBar = null;
            for (let i = 0; i < bars.length; i++) {
                const b = bars[i];
                if (!b.closest('ytmusic-player-page') && !b.hasAttribute('hidden') && b.getAttribute('aria-hidden') !== 'true') {
                    primaryBar = b;
                    break;
                }
            }
            for (let i = 0; i < bars.length; i++) {
                const b = bars[i];
                if (primaryBar && b !== primaryBar) {
                    if (b.getAttribute('data-ytm-hidden') !== '1') {
                        b.setAttribute('data-ytm-hidden', '1');
                        b.style.setProperty('display', 'none', 'important');
                    }
                }
            }
        }

        const anyShelfRule = currentTheme.hideCommunity
            || currentTheme.hidePodcasts
            || currentTheme.hideMusicVideos
            || currentTheme.hideSamples
            || currentTheme.hideCharts
            || currentTheme.homeWhitelistMode
            || currentTheme.hiddenShelfTitles.length > 0
            || Boolean(currentTheme.hiddenKeywords);

        if (!anyShelfRule && !hadAnyHiddenShelves) {
            return;
        }

        let anyHiddenNow = false;
        const shelves = document.querySelectorAll(SHELF_SELECTOR);
        shelves.forEach((shelf) => {
            const title = getShelfTitle(shelf);
            const hide = anyShelfRule && shouldHideShelf(title, currentTheme, shelf);
            const isHidden = shelf.getAttribute('data-ytm-hidden') === '1';
            if (hide) {
                anyHiddenNow = true;
                if (!isHidden) {
                    shelf.setAttribute('data-ytm-hidden', '1');
                    shelf.style.setProperty('display', 'none', 'important');
                }
            } else if (isHidden) {
                shelf.removeAttribute('data-ytm-hidden');
                shelf.style.removeProperty('display');
            }
        });
        hadAnyHiddenShelves = anyHiddenNow;
    }

    let lastAppliedThemeCss = '';
    let lastAppliedZoomFactor = 1;
    function applyTheme(theme) {
        currentTheme = normalizeTheme(theme);
        if (!currentTheme.adaptiveAccent) {
            dynamicAccentColor = null;
            lastExtractedCover = '';
        } else if (currentCoverUrl) {
            maybeExtractAdaptiveAccent(currentCoverUrl);
        }
        const nextCss = buildThemeCss(currentTheme);
        if (nextCss !== lastAppliedThemeCss) {
            lastAppliedThemeCss = nextCss;
            const styleEl = ensureStyleEl('ytm-custom-theme-style');
            styleEl.textContent = nextCss;
        }
        applyHiddenElements();
        updateAmbientLayer();
        if (typeof syncAudioEngine === 'function') {
            syncAudioEngine();
        }
        try {
            const zoomFactor = currentTheme.enabled ? (currentTheme.uiScale / 100) : 1;
            if (zoomFactor !== lastAppliedZoomFactor) {
                lastAppliedZoomFactor = zoomFactor;
                webFrame.setZoomFactor(zoomFactor);
            }
        }
        catch (_err) {}
    }

    function saveTheme(theme, immediate = false) {
        const normalized = normalizeTheme(theme);
        try {
            window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(normalized));
        }
        catch (_err) {}
        if (saveTimer) {
            clearTimeout(saveTimer);
            saveTimer = null;
        }
        if (immediate) {
            ipcRenderer.invoke('ytm-theme-save', normalized).catch(() => {});
            return;
        }
        saveTimer = setTimeout(() => {
            saveTimer = null;
            ipcRenderer.invoke('ytm-theme-save', normalized).catch(() => {});
        }, 150);
    }

    function syncAllPanels() {
        syncCallbacks.forEach((fn) => {
            try { fn(); } catch (_err) {}
        });
    }

    function updateAndSave(patch, immediate = false) {
        const next = { ...currentTheme, ...patch };
        applyTheme(next);
        saveTheme(next, immediate);
        syncAllPanels();
    }

    function injectUiCss() {
        const uiStyle = ensureStyleEl('ytm-theme-ui-style');
        uiStyle.textContent = `
::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
::-webkit-scrollbar-track {
  background: #030303;
}
::-webkit-scrollbar-thumb {
  background: #333333;
  border-radius: 4px;
}
::-webkit-scrollbar-thumb:hover {
  background: #555555;
}
ytmusic-mealbar-promo-renderer,
ytmusic-statement-banner-renderer {
  display: none !important;
}
#ytm-theme-toggle-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: 1px solid rgba(255,255,255,0.16);
  background: rgba(255,255,255,0.08);
  color: #ffffff;
  cursor: pointer;
  margin-right: 10px;
  transition: background 0.15s ease, transform 0.15s ease;
  flex-shrink: 0;
}
#ytm-theme-toggle-btn:hover {
  background: rgba(255,255,255,0.18);
  transform: scale(1.06);
}
#ytm-theme-toggle-btn.ytm-floating {
  position: fixed;
  right: 18px;
  bottom: 88px;
  z-index: 99998;
  width: 42px;
  height: 42px;
  background: #18181b;
  box-shadow: 0 6px 20px rgba(0,0,0,0.45);
}
#ytm-theme-panel {
  position: fixed;
  top: 66px;
  right: 20px;
  width: 446px;
  max-height: calc(100vh - 150px);
  overflow-y: auto;
  z-index: 99999;
  background: rgba(17, 17, 22, 0.94);
  backdrop-filter: blur(14px) saturate(130%);
  -webkit-backdrop-filter: blur(14px) saturate(130%);
  color: #f4f4f5;
  border: 1px solid rgba(255,255,255,0.12);
  border-radius: 16px;
  box-shadow: 0 24px 60px rgba(0,0,0,0.78), inset 0 1px 0 rgba(255,255,255,0.06);
  padding: 16px;
  font-family: 'Segoe UI', system-ui, -apple-system, Roboto, sans-serif;
  font-size: 13px;
  line-height: 1.4;
  display: none;
  box-sizing: border-box;
}
#ytm-theme-panel::-webkit-scrollbar,
.ytm-embedded-customizer::-webkit-scrollbar {
  width: 5px;
}
#ytm-theme-panel::-webkit-scrollbar-track,
.ytm-embedded-customizer::-webkit-scrollbar-track {
  background: transparent;
}
#ytm-theme-panel::-webkit-scrollbar-thumb,
.ytm-embedded-customizer::-webkit-scrollbar-thumb {
  background: rgba(255,255,255,0.16);
  border-radius: 999px;
}
#ytm-theme-panel.open {
  display: block;
}
.ytm-embedded-customizer {
  background: #141418;
  color: #f4f4f5;
  padding: 16px;
  border-radius: 14px;
  border: 1px solid rgba(255,255,255,0.12);
  font-family: 'Segoe UI', system-ui, -apple-system, Roboto, sans-serif;
  font-size: 13px;
  line-height: 1.4;
  max-height: 540px;
  overflow-y: auto;
  box-sizing: border-box;
}
#ytm-theme-panel *, .ytm-embedded-customizer * {
  box-sizing: border-box;
}
#ytm-theme-panel input[type="checkbox"],
.ytm-embedded-customizer input[type="checkbox"] {
  -webkit-appearance: none;
  appearance: none;
  position: relative;
  width: 38px;
  height: 22px;
  border-radius: 999px;
  background: rgba(255,255,255,0.14);
  border: 1px solid rgba(255,255,255,0.10);
  cursor: pointer;
  flex-shrink: 0;
  margin: 0;
  transition: background 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease;
}
#ytm-theme-panel input[type="checkbox"]::after,
.ytm-embedded-customizer input[type="checkbox"]::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #e4e4e7;
  box-shadow: 0 1px 3px rgba(0,0,0,0.45);
  transition: transform 0.18s ease, background 0.18s ease;
}
#ytm-theme-panel input[type="checkbox"]:checked,
.ytm-embedded-customizer input[type="checkbox"]:checked {
  background: var(--ytm-accent, #ff0033);
  border-color: var(--ytm-accent, #ff0033);
  box-shadow: 0 0 10px color-mix(in srgb, var(--ytm-accent, #ff0033) 40%, transparent);
}
#ytm-theme-panel input[type="checkbox"]:checked::after,
.ytm-embedded-customizer input[type="checkbox"]:checked::after {
  transform: translateX(16px);
  background: #ffffff;
}
.ytm-tp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid rgba(255,255,255,0.08);
  user-select: none;
}
.ytm-tp-header.draggable {
  cursor: move;
}
.ytm-tp-title {
  font-size: 15px;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: #ffffff;
}
.ytm-tp-close {
  background: rgba(255,255,255,0.07);
  color: #d4d4d8;
  border: 1px solid rgba(255,255,255,0.08);
  border-radius: 8px;
  width: 28px;
  height: 28px;
  cursor: pointer;
  font-size: 14px;
  transition: background 0.15s ease, color 0.15s ease;
}
.ytm-tp-close:hover {
  background: rgba(255,255,255,0.16);
  color: #ffffff;
}
.ytm-tp-quickbar {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  margin-bottom: 10px;
}
.ytm-tp-pill {
  border: 1px solid rgba(255,255,255,0.11);
  background: rgba(255,255,255,0.04);
  color: #d4d4d8;
  border-radius: 10px;
  padding: 6px 8px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  text-align: center;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}
.ytm-tp-pill:hover {
  background: rgba(255,255,255,0.10);
  color: #ffffff;
}
.ytm-tp-pill.active {
  background: color-mix(in srgb, var(--ytm-accent, #ff0033) 20%, transparent);
  border-color: var(--ytm-accent, #ff0033);
  color: #ffffff;
}
.ytm-tp-tabs {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 3px;
  margin-bottom: 12px;
  background: rgba(0,0,0,0.28);
  border: 1px solid rgba(255,255,255,0.07);
  padding: 3px;
  border-radius: 11px;
}
.ytm-tp-tab {
  border: none;
  background: transparent;
  color: #9ca3af;
  padding: 7px 2px;
  border-radius: 8px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
  white-space: nowrap;
}
.ytm-hider-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 10px;
}
.ytm-hider-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 9px;
  border-radius: 8px;
  background: rgba(255,255,255,0.04);
  border: 1px solid rgba(255,255,255,0.08);
  font-size: 12px;
}
.ytm-hider-item-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #e4e4e7;
}
.ytm-tp-btn-danger {
  border-color: rgba(239,68,68,0.45);
  background: rgba(239,68,68,0.16);
  color: #fecaca;
}
.ytm-tp-btn-danger:hover {
  background: rgba(239,68,68,0.32);
}
.ytm-tp-btn-primary {
  width: 100%;
  border-color: var(--ytm-accent, #ff0033);
  background: color-mix(in srgb, var(--ytm-accent, #ff0033) 20%, transparent);
  color: #ffffff;
  font-weight: 600;
  padding: 9px 12px;
}
.ytm-tp-btn-primary:hover {
  background: color-mix(in srgb, var(--ytm-accent, #ff0033) 34%, transparent);
}
#ytm-picker-banner {
  position: fixed;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2147483647;
  background: #18181b;
  color: #ffffff;
  border: 1px solid #ef4444;
  border-radius: 999px;
  padding: 8px 18px;
  font-family: 'Segoe UI', Roboto, sans-serif;
  font-size: 13px;
  font-weight: 600;
  box-shadow: 0 10px 30px rgba(0,0,0,0.7);
  display: flex;
  align-items: center;
  gap: 12px;
}
#ytm-picker-highlight {
  position: fixed;
  z-index: 2147483646;
  pointer-events: none;
  border: 2px solid #ef4444;
  background: rgba(239,68,68,0.16);
  border-radius: 8px;
  transition: transform 0.06s ease;
}
#ytm-picker-label {
  position: absolute;
  top: -24px;
  left: 0;
  background: #ef4444;
  color: #ffffff;
  font-family: 'Segoe UI', Roboto, sans-serif;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 6px;
  white-space: nowrap;
  max-width: 340px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ytm-tp-tab:hover {
  color: #ffffff;
  background: rgba(255,255,255,0.05);
}
.ytm-tp-tab.active {
  background: color-mix(in srgb, var(--ytm-accent, #ff0033) 24%, rgba(255,255,255,0.08));
  color: #ffffff;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ytm-accent, #ff0033) 55%, transparent);
}
.ytm-tp-section-label {
  font-size: 10.5px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: #8e8e98;
  margin: 14px 0 7px;
  font-weight: 700;
}
.ytm-tp-presets {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 6px;
}
.ytm-tp-preset-wrap {
  position: relative;
  display: flex;
  align-items: stretch;
}
.ytm-tp-preset-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid rgba(255,255,255,0.12);
  background: rgba(255,255,255,0.04);
  color: #f4f4f5;
  cursor: pointer;
  font-size: 12px;
  text-align: left;
  transition: border-color 0.15s, background 0.15s;
}
.ytm-tp-preset-btn:hover {
  background: rgba(255,255,255,0.1);
}
.ytm-tp-preset-btn.active {
  border-color: var(--ytm-accent, #ff0033);
  background: color-mix(in srgb, var(--ytm-accent, #ff0033) 18%, rgba(255,255,255,0.06));
}
.ytm-tp-preset-del {
  position: absolute;
  right: 4px;
  top: 50%;
  transform: translateY(-50%);
  border: none;
  background: rgba(255,255,255,0.12);
  color: #f4f4f5;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  font-size: 11px;
  cursor: pointer;
  line-height: 1;
}
.ytm-tp-preset-del:hover {
  background: #ef4444;
}
.ytm-tp-swatch {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1px solid rgba(255,255,255,0.3);
  flex-shrink: 0;
}
.ytm-tp-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 5px;
  padding: 7px 10px;
  border-radius: 10px;
  background: rgba(255,255,255,0.032);
  border: 1px solid rgba(255,255,255,0.055);
  gap: 10px;
  transition: background 0.14s ease, border-color 0.14s ease;
}
.ytm-tp-row:hover {
  background: rgba(255,255,255,0.058);
  border-color: rgba(255,255,255,0.10);
}
.ytm-tp-row label {
  color: #e4e4e7;
  font-size: 12.5px;
  line-height: 1.3;
}
.ytm-tp-color-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ytm-tp-val {
  font-family: Consolas, monospace;
  font-size: 11px;
  color: #a1a1aa;
  min-width: 48px;
  text-align: right;
}
.ytm-tp-color-input {
  width: 34px;
  height: 26px;
  border: 1px solid rgba(255,255,255,0.2);
  border-radius: 6px;
  background: transparent;
  padding: 0;
  cursor: pointer;
}
.ytm-tp-range {
  width: 125px;
  accent-color: var(--ytm-accent, #ff0033);
  cursor: pointer;
}
.ytm-tp-select, .ytm-tp-input {
  background: rgba(10, 10, 14, 0.9);
  color: #f4f4f5;
  border: 1px solid rgba(255,255,255,0.14);
  border-radius: 8px;
  padding: 6px 10px;
  font-size: 12px;
  outline: none;
  transition: border-color 0.15s ease;
}
.ytm-tp-select:focus, .ytm-tp-input:focus, .ytm-tp-textarea:focus {
  border-color: var(--ytm-accent, #ff0033);
}
.ytm-tp-input {
  width: 100%;
}
.ytm-tp-save-row {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}
.ytm-tp-textarea {
  width: 100%;
  min-height: 90px;
  resize: vertical;
  border-radius: 10px;
  border: 1px solid rgba(255,255,255,0.12);
  background: rgba(10, 10, 14, 0.9);
  color: #e4e4e7;
  padding: 8px;
  font-family: Consolas, monospace;
  font-size: 11px;
  outline: none;
}
.ytm-tp-btn-row {
  display: flex;
  gap: 8px;
  margin-top: 8px;
  overflow-x: auto;
  max-width: 100%;
  padding-bottom: 5px;
  scrollbar-width: thin;
  scrollbar-color: rgba(255,255,255,0.28) transparent;
}
.ytm-tp-btn-row::-webkit-scrollbar {
  height: 5px;
}
.ytm-tp-btn-row::-webkit-scrollbar-track {
  background: transparent;
}
.ytm-tp-btn-row::-webkit-scrollbar-thumb {
  background: rgba(255,255,255,0.26);
  border-radius: 999px;
}
.ytm-tp-btn-row::-webkit-scrollbar-thumb:hover {
  background: rgba(255,255,255,0.42);
}
.ytm-tp-btn-row .ytm-tp-btn {
  flex: 0 0 auto;
}
.ytm-tp-btn {
  padding: 7px 12px;
  border-radius: 9px;
  border: 1px solid rgba(255,255,255,0.13);
  background: rgba(255,255,255,0.06);
  color: #f4f4f5;
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  transition: background 0.15s ease, border-color 0.15s ease, transform 0.1s ease;
}
.ytm-tp-btn:hover {
  background: rgba(255,255,255,0.13);
  border-color: rgba(255,255,255,0.22);
}
.ytm-tp-btn:active {
  transform: scale(0.98);
}
.ytm-tp-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid rgba(255,255,255,0.1);
}
.ytm-tp-hint {
  font-size: 11px;
  color: #71717a;
}
#ytm-menu-ui-entry {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  padding: 10px 16px;
  background: transparent;
  border: none;
  border-top: 1px solid rgba(255,255,255,0.08);
  color: var(--yt-spec-text-primary, #ffffff);
  font-family: inherit;
  font-size: 14px;
  cursor: pointer;
  text-align: left;
}
#ytm-menu-ui-entry:hover {
  background: rgba(255,255,255,0.1);
}
#ytm-settings-nav-entry {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 12px 16px;
  border: none;
  background: transparent;
  color: var(--yt-spec-text-primary, #ffffff);
  font-family: inherit;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  text-align: left;
  border-radius: 8px;
}
#ytm-settings-nav-entry:hover,
#ytm-settings-nav-entry.active {
  background: rgba(255,255,255,0.12);
}
.ytm-nav-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: 1px solid rgba(255,255,255,0.14);
  background: rgba(255,255,255,0.06);
  color: #e4e4e7;
  cursor: pointer;
  margin-right: 6px;
  font-size: 13px;
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
  flex-shrink: 0;
}
.ytm-nav-icon-btn:hover {
  background: rgba(255,255,255,0.16);
  color: #ffffff;
}
.ytm-nav-icon-btn.active {
  background: rgba(255, 0, 51, 0.25);
  border-color: var(--ytm-accent, #ff0033);
  color: #ffffff;
}
#ytm-toast {
  position: fixed;
  left: 50%;
  top: 76px;
  transform: translateX(-50%) translateY(-6px);
  z-index: 100001;
  padding: 7px 14px;
  border-radius: 999px;
  background: rgba(15, 15, 20, 0.92);
  border: 1px solid rgba(255,255,255,0.16);
  color: #ffffff;
  font-family: 'Segoe UI', system-ui, sans-serif;
  font-size: 12px;
  font-weight: 500;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.18s ease, transform 0.18s ease;
  box-shadow: 0 8px 24px rgba(0,0,0,0.45);
}
#ytm-toast.visible {
  opacity: 1;
  transform: translateX(-50%) translateY(0);
}
#ytm-lyrics-drawer {
  position: fixed;
  right: 18px;
  top: 76px;
  bottom: 92px;
  width: 340px;
  max-width: calc(100vw - 36px);
  z-index: 99997;
  display: none;
  flex-direction: column;
  border-radius: 14px;
  border: 1px solid rgba(255,255,255,0.14);
  background: rgba(14, 14, 18, 0.90);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  color: #f4f4f5;
  font-family: 'Segoe UI', system-ui, sans-serif;
  box-shadow: 0 20px 50px rgba(0,0,0,0.65);
  overflow: hidden;
}
#ytm-lyrics-drawer.open {
  display: flex;
}
.ytm-lyrics-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 14px;
  border-bottom: 1px solid rgba(255,255,255,0.09);
}
.ytm-lyrics-title-wrap {
  min-width: 0;
  flex: 1;
}
.ytm-lyrics-song {
  font-size: 13px;
  font-weight: 600;
  color: #ffffff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ytm-lyrics-artist {
  font-size: 11px;
  color: #a1a1aa;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ytm-lyrics-body {
  flex: 1;
  overflow-y: auto;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ytm-lyric-line {
  font-size: 14px;
  line-height: 1.45;
  color: rgba(255,255,255,0.48);
  padding: 4px 6px;
  border-radius: 6px;
  transition: color 0.15s ease, background 0.15s ease, transform 0.15s ease;
}
.ytm-lyric-line.synced {
  cursor: pointer;
}
.ytm-lyric-line.synced:hover {
  color: rgba(255,255,255,0.82);
  background: rgba(255,255,255,0.06);
}
.ytm-lyric-line.active {
  color: #ffffff;
  font-weight: 600;
  background: rgba(255,255,255,0.10);
}
#ytm-inline-lyrics {
  padding: 0 4px 36px 4px;
  font-family: inherit;
}
.ytm-inline-lyrics-bar {
  position: sticky;
  top: 0;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
  padding: 8px 4px;
  background: rgba(12, 12, 18, 0.90);
  border-bottom: 1px solid rgba(255,255,255,0.08);
}
.ytm-inline-lyrics-badge {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--ytm-muted, #a1a1aa);
}
.ytm-inline-lyrics-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ytm-inline-lyric-line {
  font-size: 16px;
  line-height: 1.6;
  color: rgba(255,255,255,0.45);
  padding: 6px 10px;
  border-radius: 8px;
  border-left: 3px solid transparent;
  transition: color 0.16s ease, background 0.16s ease, border-color 0.16s ease;
}
.ytm-inline-lyric-line.synced {
  cursor: pointer;
}
.ytm-inline-lyric-line.synced:hover {
  color: rgba(255,255,255,0.85);
  background: rgba(255,255,255,0.06);
}
.ytm-inline-lyric-line.active {
  color: var(--ytm-text, #ffffff);
  font-size: 17px;
  font-weight: 600;
  background: rgba(255,255,255,0.10);
  border-left-color: var(--ytm-accent, #ff0033);
}
.ytm-inline-lyrics-active > *:not(#ytm-inline-lyrics),
.ytm-inline-lyrics-active ytmusic-section-list-renderer,
.ytm-inline-lyrics-active ytmusic-description-shelf-renderer,
.ytm-inline-lyrics-active ytmusic-message-renderer {
  display: none !important;
}
.ytm-eq-grid {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 6px;
  padding: 12px 10px;
  border-radius: 12px;
  background: rgba(255,255,255,0.032);
  border: 1px solid rgba(255,255,255,0.07);
  margin: 6px 0 10px;
}
.ytm-eq-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}
.ytm-eq-db {
  font-size: 10.5px;
  font-weight: 600;
  color: #f4f4f5;
  font-family: Consolas, monospace;
}
.ytm-eq-freq {
  font-size: 10.5px;
  color: #8e8e98;
}
.ytm-eq-slider {
  -webkit-appearance: slider-vertical;
  appearance: slider-vertical;
  width: 24px;
  height: 86px;
  accent-color: var(--ytm-accent, #ff0033);
  cursor: pointer;
}
.ytm-timer-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  margin: 6px 0 8px;
}
.ytm-timer-grid .ytm-tp-btn {
  text-align: center;
  padding: 7px 6px;
}
#ytm-visualizer-canvas {
  position: fixed;
  width: 360px;
  height: 58px;
  border-radius: 14px;
  background: rgba(12, 12, 18, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 8px 26px rgba(0, 0, 0, 0.42);
  pointer-events: none;
  z-index: 18;
  display: none;
}
.ytm-stats-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px;
  margin-bottom: 10px;
}
.ytm-stat-card {
  padding: 10px 12px;
  border-radius: 11px;
  background: rgba(255,255,255,0.04);
  border: 1px solid rgba(255,255,255,0.08);
}
.ytm-stat-val {
  font-size: 18px;
  font-weight: 700;
  color: #ffffff;
}
.ytm-stat-lbl {
  font-size: 11px;
  color: #8e8e98;
  margin-top: 2px;
}
.ytm-stat-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-bottom: 10px;
}
.ytm-stat-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 9px;
  background: rgba(255,255,255,0.032);
  border: 1px solid rgba(255,255,255,0.055);
  font-size: 12px;
}
.ytm-stat-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #e4e4e7;
}
.ytm-stat-meta {
  font-size: 11px;
  color: #a1a1aa;
  white-space: nowrap;
  font-family: Consolas, monospace;
}
.ytm-stat-item.clickable {
  cursor: pointer;
}
.ytm-stat-item.clickable:hover {
  background: rgba(255, 255, 255, 0.09);
  border-color: rgba(255, 255, 255, 0.16);
}
.ytm-codec-pill {
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 9px;
  padding: 8px 11px;
  font-size: 12px;
  color: #d4d4d8;
  margin-bottom: 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ytm-codec-val {
  color: #fff;
  font-weight: 600;
  font-family: Consolas, monospace;
  font-size: 11.5px;
}
#ytm-queue-tools,
#ytm-playlist-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 6px 0 10px;
  padding: 6px 8px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.09);
}
.ytm-inline-filter-input {
  flex: 1 1 auto;
  min-width: 0;
  border: none;
  background: transparent;
  color: #f4f4f5;
  font-size: 12.5px;
  outline: none;
  padding: 3px 4px;
}
.ytm-inline-filter-input::placeholder {
  color: #a1a1aa;
}
.ytm-tool-mini-btn {
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.08);
  color: #f4f4f5;
  border-radius: 7px;
  padding: 4px 9px;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}
.ytm-tool-mini-btn:hover {
  background: rgba(255, 255, 255, 0.15);
}
.ytm-tool-mini-btn.active {
  background: rgba(255, 0, 51, 0.24);
  border-color: var(--ytm-ui-accent, #ff0033);
  color: #fff;
}
.prism-shortcut-box,
.prism-lfm-box {
  background: rgba(255, 255, 255, 0.035);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 10px;
  padding: 8px 10px;
  margin: 6px 0 10px;
}
.prism-shortcut-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 0;
  font-size: 12px;
  color: #e4e4e7;
}
.prism-shortcut-key {
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.07);
  color: #f4f4f5;
  border-radius: 7px;
  padding: 3px 9px;
  font-size: 11px;
  font-family: Consolas, monospace;
  cursor: pointer;
  min-width: 112px;
  text-align: center;
}
.prism-shortcut-key:hover {
  background: rgba(255, 255, 255, 0.14);
}
.prism-shortcut-key.recording {
  border-color: var(--ytm-ui-accent, #ff375f);
  background: rgba(255, 55, 95, 0.22);
  color: #fff;
}
.prism-shortcut-key.conflict {
  border-color: #f59e0b;
  color: #fde68a;
}
.prism-lfm-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: #d4d4d8;
  margin-bottom: 6px;
}
#prism-cmd-palette-backdrop {
  position: fixed;
  inset: 0;
  z-index: 999998;
  background: rgba(5, 5, 10, 0.64);
  display: none;
  align-items: flex-start;
  justify-content: center;
  padding-top: 13vh;
}
#prism-cmd-palette-backdrop.open {
  display: flex;
}
#prism-onboarding-backdrop {
  position: fixed;
  inset: 0;
  z-index: 999997;
  background: rgba(5, 5, 10, 0.72);
  display: none;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
#prism-onboarding-backdrop.open {
  display: flex;
}
#prism-onboarding-modal {
  width: min(520px, 94vw);
  background: linear-gradient(155deg, rgba(22, 22, 34, 0.96) 0%, rgba(12, 12, 18, 0.97) 100%);
  backdrop-filter: blur(12px) saturate(135%);
  -webkit-backdrop-filter: blur(12px) saturate(135%);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 20px;
  box-shadow: 0 26px 70px rgba(0, 0, 0, 0.78), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  padding: 22px 24px;
  color: #f4f4f5;
  font-family: 'Segoe UI', system-ui, sans-serif;
}
.prism-ob-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.prism-ob-title {
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.prism-ob-lang {
  display: inline-flex;
  gap: 4px;
  background: rgba(255, 255, 255, 0.06);
  padding: 3px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.08);
}
.prism-ob-lang button {
  border: 0;
  background: transparent;
  color: rgba(255, 255, 255, 0.65);
  font-size: 11px;
  font-weight: 700;
  padding: 4px 10px;
  border-radius: 7px;
  cursor: pointer;
}
.prism-ob-lang button.active {
  background: var(--ytm-accent, #ff0033);
  color: #fff;
}
.prism-ob-desc {
  font-size: 13px;
  line-height: 1.5;
  color: rgba(244, 244, 245, 0.8);
  margin-bottom: 14px;
}
.prism-ob-steps {
  margin: 0 0 16px 0;
  padding: 12px 14px 12px 28px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.045);
  border: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 12.5px;
  line-height: 1.55;
  color: rgba(244, 244, 245, 0.9);
}
.prism-ob-steps li + li {
  margin-top: 6px;
}
.prism-ob-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
#prism-eq-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.08);
  color: #f4f4f5;
  cursor: pointer;
  font-size: 13px;
  margin-left: 6px;
  flex-shrink: 0;
  transition: background 0.15s ease, border-color 0.15s ease, transform 0.12s ease;
}
#prism-eq-btn:hover {
  background: rgba(255, 255, 255, 0.16);
  transform: scale(1.06);
}
#prism-eq-btn.active {
  background: var(--ytm-accent, #ff0033);
  border-color: transparent;
  color: #fff;
}
#prism-eq-popover {
  position: fixed;
  z-index: 999995;
  width: 300px;
  background: linear-gradient(155deg, rgba(20, 20, 30, 0.96) 0%, rgba(12, 12, 18, 0.97) 100%);
  backdrop-filter: blur(10px) saturate(135%);
  -webkit-backdrop-filter: blur(10px) saturate(135%);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 16px;
  box-shadow: 0 20px 54px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(255, 255, 255, 0.07);
  padding: 14px;
  color: #f4f4f5;
  font-family: 'Segoe UI', system-ui, sans-serif;
  display: none;
}
#prism-eq-popover.open {
  display: block;
}
.prism-eq-pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 700;
  margin-bottom: 10px;
}
#prism-cmd-palette {
  width: min(560px, 92vw);
  max-height: 68vh;
  display: flex;
  flex-direction: column;
  background: rgba(16, 16, 24, 0.96);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, 0.15);
  border-radius: 16px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.72);
  overflow: hidden;
  color: #f4f4f5;
  font-family: 'Segoe UI', system-ui, sans-serif;
}
#prism-cmd-input {
  width: 100%;
  box-sizing: border-box;
  border: none;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  background: transparent;
  color: #fff;
  padding: 14px 16px;
  font-size: 14.5px;
  outline: none;
}
#prism-cmd-input::placeholder {
  color: #9ca3af;
}
#prism-cmd-list {
  overflow-y: auto;
  padding: 6px;
  max-height: 52vh;
}
.prism-cmd-item {
  width: 100%;
  border: none;
  background: transparent;
  color: #e4e4e7;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 10px;
  cursor: pointer;
  text-align: left;
  font-size: 13px;
}
.prism-cmd-item:hover,
.prism-cmd-item.selected {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}
.prism-cmd-item.selected {
  outline: 1px solid var(--ytm-ui-accent, #ff375f);
}
.prism-cmd-sub {
  font-size: 11px;
  color: #9ca3af;
  margin-left: 8px;
}
.prism-cmd-kbd {
  font-size: 11px;
  font-family: Consolas, monospace;
  color: #a1a1aa;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 6px;
  padding: 2px 7px;
  white-space: nowrap;
}
@keyframes ytm-marquee-slide {
  0%, 14% {
    transform: translateX(0);
  }
  86%, 100% {
    transform: translateX(var(--ytm-marquee-offset, 0px));
  }
}
ytmusic-player-bar .content-info-wrapper.ytmusic-player-bar {
  display: flex !important;
  flex-direction: column !important;
  justify-content: center !important;
  overflow: hidden !important;
  min-width: 0 !important;
}
ytmusic-player-bar .content-info-wrapper .subtitle.ytmusic-player-bar {
  display: flex !important;
  flex-direction: row !important;
  flex-wrap: nowrap !important;
  align-items: center !important;
  width: 100% !important;
  max-width: 100% !important;
  overflow: hidden !important;
  white-space: nowrap !important;
}
ytmusic-player-bar .content-info-wrapper .subtitle.ytmusic-player-bar > :not(.ytm-byline-clip):not(.byline) {
  flex: 0 0 auto !important;
  position: relative;
  z-index: 2;
}
.ytm-title-clip {
  display: block !important;
  flex: 0 0 auto !important;
  width: 100% !important;
  overflow: hidden !important;
  contain: layout paint;
}
.ytm-byline-clip {
  display: block !important;
  flex: 1 1 auto !important;
  min-width: 0 !important;
  overflow: hidden !important;
  contain: layout paint;
}
.ytm-title-clip.ytm-has-marquee,
.ytm-byline-clip.ytm-has-marquee {
  -webkit-mask-image: linear-gradient(90deg, transparent 0px, #000 6px, #000 calc(100% - 14px), transparent 100%);
  mask-image: linear-gradient(90deg, transparent 0px, #000 6px, #000 calc(100% - 14px), transparent 100%);
}
ytmusic-player-bar .content-info-wrapper .title.ytmusic-player-bar {
  display: inline-block !important;
  overflow: visible !important;
  text-overflow: clip !important;
  white-space: nowrap !important;
  width: max-content !important;
  max-width: none !important;
  padding-left: 3px !important;
  line-height: 1.3 !important;
}
ytmusic-player-bar .content-info-wrapper .byline.ytmusic-player-bar {
  display: block !important;
  overflow: visible !important;
  text-overflow: clip !important;
  white-space: nowrap !important;
  width: max-content !important;
  max-width: none !important;
  padding-left: 3px !important;
  line-height: 1.3 !important;
}
ytmusic-player-bar .content-info-wrapper .byline.ytmusic-player-bar > * {
  display: inline !important;
  white-space: nowrap !important;
}
ytmusic-player-bar .content-info-wrapper .title.ytm-marquee-active,
ytmusic-player-bar .content-info-wrapper .byline.ytm-marquee-active {
  animation: ytm-marquee-slide var(--ytm-marquee-dur, 10s) ease-in-out infinite alternate !important;
}
html:not(.ytm-is-playing) ytmusic-player-bar .content-info-wrapper .ytm-marquee-active,
html.ytm-doc-hidden ytmusic-player-bar .content-info-wrapper .ytm-marquee-active,
ytmusic-player-bar .content-info-wrapper .ytm-marquee-active:hover {
  animation-play-state: paused !important;
}
`;
    }

    function ensureClipWrapper(el, cls) {
        if (!el || !el.parentElement) return null;
        if (el.parentElement.classList.contains(cls)) {
            return el.parentElement;
        }
        const clip = document.createElement('span');
        clip.className = cls;
        el.parentElement.insertBefore(clip, el);
        clip.appendChild(el);
        return clip;
    }

    function applyMarqueeToPair(el, clip) {
        if (!el || !clip) return;
        const availWidth = clip.clientWidth;
        if (!availWidth || availWidth < 20) return;

        const overflow = Math.ceil(el.scrollWidth - availWidth);
        if (overflow > 4) {
            const distStr = `-${overflow + 8}px`;
            const durStr = `${Math.max(6, Math.min(24, overflow / 24)).toFixed(1)}s`;
            if (el.dataset.ytmMarqueeDist !== distStr || el.dataset.ytmMarqueeDur !== durStr || !el.classList.contains('ytm-marquee-active')) {
                const wasActive = el.classList.contains('ytm-marquee-active');
                el.dataset.ytmMarqueeDist = distStr;
                el.dataset.ytmMarqueeDur = durStr;
                el.style.setProperty('--ytm-marquee-offset', distStr);
                el.style.setProperty('--ytm-marquee-dur', durStr);
                if (wasActive) {
                    el.classList.remove('ytm-marquee-active');
                    requestAnimationFrame(() => {
                        if (el.isConnected && el.dataset.ytmMarqueeDist === distStr) {
                            el.classList.add('ytm-marquee-active');
                        }
                    });
                } else {
                    el.classList.add('ytm-marquee-active');
                }
            }
            clip.classList.add('ytm-has-marquee');
        } else {
            if (el.classList.contains('ytm-marquee-active') || el.dataset.ytmMarqueeDist) {
                delete el.dataset.ytmMarqueeDist;
                delete el.dataset.ytmMarqueeDur;
                el.classList.remove('ytm-marquee-active');
                el.style.removeProperty('--ytm-marquee-offset');
                el.style.removeProperty('--ytm-marquee-dur');
            }
            clip.classList.remove('ytm-has-marquee');
        }
    }

    let lastMarqueeKey = '';
    let marqueeTimer = null;
    let cachedMarqueeWrapper = null;
    function scheduleMarqueeUpdate(force = false, delay = 140) {
        if (marqueeTimer) {
            clearTimeout(marqueeTimer);
        }
        marqueeTimer = setTimeout(() => {
            marqueeTimer = null;
            updatePlayerMarquee(force);
        }, delay);
    }

    function updatePlayerMarquee(force = false) {
        if (!cachedMarqueeWrapper || !cachedMarqueeWrapper.isConnected) {
            cachedMarqueeWrapper = document.querySelector('ytmusic-player-bar .content-info-wrapper');
        }
        const wrapper = cachedMarqueeWrapper;
        if (!wrapper) return;

        const titleEl = wrapper.querySelector('.title');
        const bylineEl = wrapper.querySelector('.byline');
        const titleText = titleEl && titleEl.textContent ? titleEl.textContent : '';
        const bylineText = bylineEl && bylineEl.textContent ? bylineEl.textContent : '';
        const hasTitleClip = !titleEl || (titleEl.parentElement && titleEl.parentElement.classList.contains('ytm-title-clip'));
        const hasBylineClip = !bylineEl || (bylineEl.parentElement && bylineEl.parentElement.classList.contains('ytm-byline-clip'));
        const key = `${titleText}\n${bylineText}\n${window.innerWidth}`;
        if (!force && hasTitleClip && hasBylineClip && key === lastMarqueeKey) {
            return;
        }
        lastMarqueeKey = key;

        if (titleEl) {
            const titleClip = ensureClipWrapper(titleEl, 'ytm-title-clip');
            applyMarqueeToPair(titleEl, titleClip);
        }
        if (bylineEl) {
            const bylineClip = ensureClipWrapper(bylineEl, 'ytm-byline-clip');
            applyMarqueeToPair(bylineEl, bylineClip);
        }
    }

    function createPaletteSvg() {
        const svgNS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '18');
        svg.setAttribute('height', '18');
        svg.setAttribute('fill', 'currentColor');
        const path = document.createElementNS(svgNS, 'path');
        path.setAttribute('d', 'M12 3a9 9 0 0 0 0 18c.83 0 1.5-.67 1.5-1.5 0-.39-.15-.74-.39-1.01-.23-.26-.38-.61-.38-.99 0-.83.67-1.5 1.5-1.5H16c2.76 0 5-2.24 5-5 0-4.42-4.03-8-9-8zm-5.5 9c-.83 0-1.5-.67-1.5-1.5S5.67 9 6.5 9 8 9.67 8 10.5 7.33 12 6.5 12zm3-4C8.67 8 8 7.33 8 6.5S8.67 5 9.5 5s1.5.67 1.5 1.5S10.33 8 9.5 8zm5 0c-.83 0-1.5-.67-1.5-1.5S13.67 5 14.5 5s1.5.67 1.5 1.5S15.33 8 14.5 8zm3 4c-.83 0-1.5-.67-1.5-1.5S16.67 9 17.5 9s1.5.67 1.5 1.5-.67 1.5-1.5 1.5z');
        svg.appendChild(path);
        return svg;
    }

    function createRow(labelText, controlEl) {
        const row = document.createElement('div');
        row.className = 'ytm-tp-row';
        const label = document.createElement('label');
        label.textContent = labelText;
        row.appendChild(label);
        row.appendChild(controlEl);
        return row;
    }

    function createCheckbox(onChange) {
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.addEventListener('change', () => onChange(input.checked));
        return input;
    }

    function createRange(min, max, suffix, onInput) {
        const wrap = document.createElement('div');
        wrap.className = 'ytm-tp-color-wrap';
        const valSpan = document.createElement('span');
        valSpan.className = 'ytm-tp-val';
        const input = document.createElement('input');
        input.type = 'range';
        input.min = String(min);
        input.max = String(max);
        input.className = 'ytm-tp-range';
        input.addEventListener('input', () => onInput(Number(input.value)));
        wrap.appendChild(valSpan);
        wrap.appendChild(input);
        return { wrap, input, valSpan, suffix };
    }

    const EN_UI_MAP = {
        'PrismPlay — Wygląd i funkcje': 'PrismPlay — Appearance & Features',
        'Własne UI': 'Custom UI',
        'Akcent z okładki': 'Cover Accent',
        'Tło z okładki': 'Cover Background',
        'Motywy': 'Themes',
        'Szkło': 'Glass',
        'Układ': 'Layout',
        'Audio': 'Audio',
        'Staty': 'Stats',
        'Ukryj': 'Hide',
        'CSS': 'CSS',
        'Gotowe presety kolorystyczne': 'Color Presets',
        'Kolory własne': 'Custom Colors',
        'Kolor tła': 'Background color',
        'Kolor akcentu': 'Accent color',
        'Kolor tekstu': 'Text color',
        'Przezroczystość i rozmycie': 'Transparency & Blur',
        'Styl Dynamic Glass (nowoczesny wygląd)': 'Dynamic Glass style (modern UI)',
        'Rozmycie szkła (Blur)': 'Glass blur',
        'Intensywność tła z okładki': 'Cover background intensity',
        'Pokaż animowane tło z okładki': 'Show animated cover background',
        'Układ odtwarzacza': 'Player Layout',
        'Gotowe motywy': 'Presets',
        'Twoje zapisane motywy': 'Your Saved Themes',
        'Nazwa własnego motywu...': 'Custom theme name...',
        'Auto-akcent z okładki utworu': 'Auto-accent from album cover',
        'Tło główne': 'Main background',
        'Panele i pasek dolny': 'Panels & bottom bar',
        'Kolor akcentu': 'Accent color',
        'Tekst główny': 'Primary text',
        'Tekst pomocniczy': 'Secondary text',
        'Dynamiczne tło z okładki': 'Dynamic cover background',
        'Przyciemnienie tła': 'Background dim',
        'Rozmycie tła': 'Background blur',
        'Własne tło (URL obrazka)': 'Custom background (image URL)',
        'Wyczyść': 'Clear',
        'Efekt szkła (blur pasków)': 'Glass effect (bar blur)',
        'Styl Apple Music (Dynamic Glass UI)': 'Apple Music style (Dynamic Glass UI)',
        'Usuń poziomą kreskę tła na ekranie głównym': 'Remove horizontal line on Home',
        'Przezroczystość paneli': 'Panel opacity',
        'Zaokrąglenie okładek': 'Cover corner radius',
        'Na dole': 'Bottom',
        'Na górze': 'Top',
        'Pozycja paska odtwarzacza': 'Player bar position',
        'Pływający pasek odtwarzacza': 'Floating player bar',
        'Wyśrodkowane przyciski (Spotify)': 'Centered controls (Spotify)',
        'Obracająca się okładka (winyl)': 'Spinning cover art (vinyl)',
        'Kompaktowe listy utworów': 'Compact track lists',
        'Domyślny': 'Default',
        'Szklane karty': 'Glass cards',
        'Karty z ramką': 'Bordered cards',
        'Styl kart albumów': 'Album card style',
        'Kompaktowy (ikony)': 'Compact (icons)',
        'Ukryty': 'Hidden',
        'Domyślna (YouTube)': 'Default (YouTube)',
        'Pasek boczny': 'Sidebar',
        'Obramowania pasków': 'Bar borders',
        'Ukryj reklamy / „Ulepsz”': 'Hide ads / "Upgrade"',
        'Ukryj paski przewijania': 'Hide scrollbars',
        'Czcionka UI': 'UI font',
        'Skala interfejsu': 'UI scale',
        'Integracja z Windows i oknem': 'Windows & Window Integration',
        '🎤 Teksty (Alt+L)': '🎤 Lyrics (Alt+L)',
        '🔉 Wycisz lekko (Alt+D)': '🔉 Duck audio (Alt+D)',
        'Logowanie Google (Cookies)': 'Google Sign-In (Cookies)',
        '🔑 Importuj cookies (.txt / .json)': '🔑 Import cookies (.txt / .json)',
        '🌐 YT Music w przeglądarce': '🌐 YT Music in browser',
        '📄 Poradnik (PL/EN)': '📄 Guide (PL/EN)',
        'Status Discord RPC': 'Discord Rich Presence',
        'Minimalizuj do traya zamiast zamykać': 'Minimize to tray instead of closing',
        'Skróty globalne (również w grach)': 'Global Hotkeys (works in games)',
        'Konfiguracja skrótów (kliknij i naciśnij klawisze)': 'Hotkeys configuration (click & press keys)',
        'Domyślne': 'Defaults',
        'Wyłączony': 'Disabled',
        'Odtwórz / Pauza': 'Play / Pause',
        'Następny utwór': 'Next track',
        'Poprzedni utwór': 'Previous track',
        'Polub / Usuń polubienie': 'Like / Unlike',
        'Wycisz / Odcisz': 'Mute / Unmute',
        'Odtwarzanie i automatyzacja': 'Playback & Automation',
        'SponsorBlock (pomijaj nie-muzyczne fragmenty)': 'SponsorBlock (skip non-music segments)',
        'Zmiana głośności kółkiem myszy na pasku': 'Scroll wheel volume on player bar',
        'Logarytmiczna skala głośności': 'Logarithmic volume curve',
        'Auto-pomijanie nielubianych (Dislike)': 'Auto-skip disliked tracks',
        'Preferuj wersję Audio (zamiast teledysku)': 'Prefer Audio version (instead of video)',
        'Płynny Fade-In / Fade-Out (pauza/start)': 'Smooth Fade-In / Fade-Out (play/pause)',
        'Płynne przejście utworów (Crossfade)': 'Smooth track transition (Crossfade)',
        'Czas Crossfade': 'Crossfade duration',
        'Wznów ostatni utwór po uruchomieniu': 'Resume last track on launch',
        'Anti-Repeat (pomijaj powtórki w miksie)': 'Anti-Repeat (skip repeats in mix)',
        'Auto-pauza po wyciszeniu (Mute / 0%)': 'Auto-pause when muted (Mute / 0%)',
        'Czarna lista (auto-pomijaj frazy/wykonawców po przecinku):': 'Blacklist (auto-skip phrases/artists, comma-separated):',
        'np. slowed, remix, live, sped up': 'e.g. slowed, remix, live, sped up',
        'Korektor dźwięku (Equalizer), Balans i Tryb Nocny': 'Equalizer (EQ), Balance & Night Mode',
        'Normalizacja głośności (Compressor)': 'Volume normalization (Compressor)',
        'Tryb nocny (łagodniejsze basy i skoki)': 'Night mode (softer bass & peaks)',
        'Widmo audio (Visualizer nad paskiem)': 'Audio Spectrum (Visualizer above bar)',
        'Wzmocnienie basu (Sub-Bass)': 'Bass Boost (Sub-Bass)',
        'Balans kanałów (L / P)': 'Channel balance (L / R)',
        'Urządzenie wyjściowe audio': 'Audio output device',
        'Domyślne urządzenie systemu': 'System default device',
        'Włącz Equalizer 5-pasmowy': 'Enable 5-band Equalizer',
        'Własny': 'Custom',
        'Preset EQ': 'EQ Preset',
        'Wyłącznik czasowy (Sleep Timer)': 'Sleep Timer',
        'Wstrzymaj muzykę': 'Pause music',
        'Zamknij aplikację': 'Close app',
        'Akcja po zakończeniu': 'Action on finish',
        'Po utworze': 'After track',
        'Czas słuchania': 'Listening time',
        'Odtworzone utwory': 'Tracks played',
        'Top 5 wykonawców': 'Top 5 artists',
        'Top 5 utworów': 'Top 5 tracks',
        'Ostatnio odtwarzane (kliknij, aby włączyć)': 'Recently played (click to play)',
        'Eksportuj .json': 'Export .json',
        'Importuj .json': 'Import .json',
        'Wyczyść statystyki': 'Clear stats',
        'Statystyki wyczyszczone': 'Statistics cleared',
        'Brak zebranych danych — słuchaj muzyki, a statystyki zaktualizują się same.': 'No data yet — listen to music and stats will update automatically.',
        'Brak utworów w historii.': 'No tracks in history.',
        'Brak niedawno odtwarzanych utworów.': 'No recently played tracks.',
        '🎯 Wskaż myszką element do usunięcia': '🎯 Pick element to hide with mouse',
        'Tryb czystej strony głównej (anty-losowe sekcje)': 'Clean Home mode (hide random sections)',
        'Pokazuj na Głównej TYLKO dozwolone': 'Show ONLY allowed sections on Home',
        'Ukrywaj sekcje zawierające słowa (po przecinku):': 'Hide sections containing words (comma-separated):',
        'np. hity, dance, społeczności, na żywo, nowości': 'e.g. hits, dance, community, live, new',
        'Szybkie ukrywanie': 'Quick Hide',
        'Ukryj „Od społeczności”': 'Hide "From the community"',
        'Ukryj Podcasty / Programy': 'Hide Podcasts / Shows',
        'Ukryj „Teledyski”': 'Hide "Music videos"',
        'Ukryj „Samples” / klipy': 'Hide "Samples" / clips',
        'Ukryj „Listy przebojów”': 'Hide "Charts"',
        'Ukryj paski nastrojów u góry': 'Hide mood pills at top',
        'Ukryj przycisk Cast': 'Hide Cast button',
        'Sekcje na aktualnej stronie': 'Sections on current page',
        'Odśwież': 'Refresh',
        'Ukryte ręcznie i wybrane myszką': 'Manually hidden & picked elements',
        'Przywróć wszystkie ukryte': 'Restore all hidden',
        'Własny kod CSS': 'Custom CSS',
        'Eksport / Import konfiguracji i statystyk (JSON)': 'Export / Import config & stats (JSON)',
        'Tu możesz wkleić wyeksportowany JSON motywu lub pełnego backupu...': 'Paste exported theme or full backup JSON here...',
        'Kopiuj JSON': 'Copy JSON',
        'Wczytaj JSON': 'Load JSON',
        'Pobierz backup .json': 'Download backup .json',
        'Wczytaj z pliku .json': 'Load from .json file',
        'Resetuj wszystko': 'Reset all',
        'Ctrl+K: Paleta • Ctrl+Shift+T: Panel': 'Ctrl+K: Palette • Ctrl+Shift+T: Panel',
        'Brak zapisanych własnych motywów.': 'No saved custom themes.',
        'Brak sekcji z nagłówkami na tym ekranie (przewiń stronę główną i kliknij Odśwież).': 'No titled sections on this screen (scroll Home and click Refresh).',
        'Pokaż': 'Show',
        'Brak ręcznie ukrytych sekcji ani elementów.': 'No manually hidden sections or elements.',
        'Przywróć': 'Restore',
        'Zapisz motyw': 'Save theme',
        'Sprawdź aktualizacje': 'Check for updates',
        'Sprawdzanie...': 'Checking...',
        'Szybki EQ i wyjście audio': 'Quick EQ & Audio Output',
        'Equalizer': 'Equalizer',
        'Tryb nocny': 'Night mode',
        'Normalizacja': 'Normalization',
        'Wyjście audio': 'Audio output',
        'Zsynchronizowane teksty (LRCLIB)': 'Synced Lyrics (LRCLIB)',
        'Przesunięcie tekstu:': 'Lyrics offset:',
        'Szybki korektor EQ i wyjście audio': 'Quick EQ & Audio Output'
    };

    function tr(plText) {
        if (!plText || currentTheme.language !== 'en') return plText;
        return EN_UI_MAP[plText] || plText;
    }

    function applyLanguageToDom(rootEl) {
        if (!rootEl) return;
        const nodes = rootEl.querySelectorAll('.ytm-tp-title, .ytm-tp-pill, .ytm-tp-tab, .ytm-tp-section-label, .ytm-tp-row > span, .ytm-tp-row > label, .ytm-tp-select option, .ytm-tp-btn, .ytm-tp-hint, .ytm-tp-footer span, .ytm-stat-label, .ytm-tp-empty, .prism-eq-title, .prism-eq-row > span, .prism-eq-pill');
        nodes.forEach((el) => {
            if (!el || el.children.length > 0) return;
            if (!el.dataset.plText) {
                const raw = (el.textContent || '').trim();
                if (!raw) return;
                el.dataset.plText = raw;
            }
            const nextTxt = tr(el.dataset.plText);
            if (el.textContent !== nextTxt) el.textContent = nextTxt;
        });
        const phNodes = rootEl.querySelectorAll('input[placeholder], textarea[placeholder]');
        phNodes.forEach((el) => {
            if (!el.dataset.plPlaceholder) {
                const rawPh = (el.placeholder || '').trim();
                if (!rawPh) return;
                el.dataset.plPlaceholder = rawPh;
            }
            const nextPh = tr(el.dataset.plPlaceholder);
            if (el.placeholder !== nextPh) el.placeholder = nextPh;
        });
    }

    let updateCornerNoticeTimer = null;
    function showUpdateCornerNotice(message) {
        if (!document.body || !message) return;
        let el = document.getElementById('prism-update-toast');
        if (!el) {
            el = document.createElement('div');
            el.id = 'prism-update-toast';
            el.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483644;max-width:340px;padding:12px 16px;border-radius:14px;background:rgba(16,16,24,0.92);border:1px solid rgba(255,255,255,0.16);box-shadow:0 12px 32px rgba(0,0,0,0.55);color:#fff;font-size:13px;font-weight:500;cursor:pointer;opacity:0;transform:translateY(8px);transition:opacity 0.2s ease, transform 0.2s ease;';
            el.addEventListener('click', () => el.remove());
            document.body.appendChild(el);
        }
        el.textContent = message;
        requestAnimationFrame(() => {
            el.style.opacity = '1';
            el.style.transform = 'translateY(0)';
        });
        if (updateCornerNoticeTimer) clearTimeout(updateCornerNoticeTimer);
        updateCornerNoticeTimer = setTimeout(() => {
            updateCornerNoticeTimer = null;
            if (el.parentNode) {
                el.style.opacity = '0';
                el.style.transform = 'translateY(8px)';
                setTimeout(() => { if (el.parentNode) el.remove(); }, 220);
            }
        }, 4200);
    }

    // === Funkcje dodatkowe: Toast, WebAudio EQ/Normalizacja, Kółko głośności, SponsorBlock, Auto-Skip, Sleep Timer, Teksty LRCLIB ===
    let toastTimer = null;
    function showToast(msg) {
        if (!document.body || !msg) return;
        let el = document.getElementById('ytm-toast');
        if (!el) {
            el = document.createElement('div');
            el.id = 'ytm-toast';
            document.body.appendChild(el);
        }
        el.textContent = tr(msg);
        el.classList.add('visible');
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            toastTimer = null;
            el.classList.remove('visible');
        }, 2000);
    }

    function getMainVideo() {
        return document.querySelector('#movie_player video, ytmusic-player video, video');
    }

    // Web Audio API EQ + Normalizacja + Tryb Nocny + Balans L/P + Visualizer (leniwie)
    let audioCtx = null;
    let audioCompressor = null;
    let audioFilters = [];
    let audioPanner = null;
    let audioAnalyser = null;
    let audioGain = null;
    const hookedAudioVideos = new WeakSet();
    let vizCanvas = null;
    let vizCtx = null;
    let vizDataArr = null;
    let vizRafId = null;
    let lastVizDrawTs = 0;
    let lastVizDecayTs = 0;
    let vizBeatEnv = 0;
    const vizBarLevels = new Float32Array(20);

    function stopVisualizerLoop(clearCanvas = false) {
        if (vizRafId) {
            cancelAnimationFrame(vizRafId);
            vizRafId = null;
        }
        vizBeatEnv = 0;
        if (clearCanvas) {
            vizBarLevels.fill(0);
        }
        if (vizCanvas) {
            if (clearCanvas && vizCtx) {
                vizCtx.clearRect(0, 0, vizCanvas.width, vizCanvas.height);
            }
            if (!currentTheme.visualizerEnabled || document.hidden) {
                vizCanvas.style.display = 'none';
                vizCanvas.width = 0;
                vizCanvas.height = 0;
            }
        }
    }

    let lastVizBoxKey = '';
    function positionVisualizerBox() {
        if (!vizCanvas) return { w: 360, h: 58 };
        const playerBar = document.querySelector('ytmusic-player-bar');
        const rect = playerBar ? playerBar.getBoundingClientRect() : null;
        let boxW = 360;
        let boxH = 58;
        let left = Math.round((window.innerWidth - boxW) / 2);
        let top = Math.round(window.innerHeight - boxH - 102);
        if (rect && rect.width > 120) {
            boxW = Math.max(220, Math.min(380, Math.round(rect.width * 0.48)));
            left = Math.round(rect.left + (rect.width - boxW) / 2);
            top = Math.max(12, Math.round(rect.top - boxH - 10));
        }
        const key = `${left}|${top}|${boxW}|${boxH}`;
        if (key !== lastVizBoxKey) {
            lastVizBoxKey = key;
            vizCanvas.style.left = `${left}px`;
            vizCanvas.style.top = `${top}px`;
            vizCanvas.style.width = `${boxW}px`;
            vizCanvas.style.height = `${boxH}px`;
        }
        return { w: boxW, h: boxH };
    }

    function drawVisualizerBars(w, h) {
        if (!vizCtx) return;
        vizCtx.clearRect(0, 0, w, h);
        const padX = 10;
        const padY = 7;
        const innerW = Math.max(40, w - padX * 2);
        const innerH = Math.max(16, h - padY * 2);
        const bins = vizBarLevels.length;
        const totalBars = bins * 2;
        const barSlot = innerW / totalBars;
        const barW = Math.max(3, barSlot * 0.6);
        const accent = getEffectiveAccent(currentTheme);
        vizCtx.fillStyle = rgba(accent, 0.9);
        const cx = w / 2;
        const baseY = h - padY;
        for (let i = 0; i < bins; i++) {
            const bh = Math.max(2, Math.round(vizBarLevels[i] * innerH));
            const offset = i * barSlot + (barSlot - barW) * 0.5;
            vizCtx.fillRect(cx + offset, baseY - bh, barW, bh);
            vizCtx.fillRect(cx - offset - barW, baseY - bh, barW, bh);
        }
    }

    function ensureVisualizerLoop() {
        if (!currentTheme.visualizerEnabled || document.hidden) {
            stopVisualizerLoop(true);
            return;
        }
        if (!vizCanvas && document.body) {
            vizCanvas = document.createElement('canvas');
            vizCanvas.id = 'ytm-visualizer-canvas';
            vizCanvas.height = 58;
            document.body.appendChild(vizCanvas);
            vizCtx = vizCanvas.getContext('2d');
        }
        if (!vizCanvas || !vizCtx) return;
        const dims = positionVisualizerBox();
        if (vizCanvas.width !== dims.w) vizCanvas.width = dims.w;
        if (vizCanvas.height !== dims.h) vizCanvas.height = dims.h;
        vizCanvas.style.display = 'block';

        const initV = getMainVideo();
        const isPlayingNow = Boolean(isCurrentlyPlaying && initV && !initV.paused && !initV.ended && audioAnalyser);
        let hasActiveBars = false;
        for (let i = 0; i < vizBarLevels.length; i++) {
            if (vizBarLevels[i] > 0.002) {
                hasActiveBars = true;
                break;
            }
        }
        if (!isPlayingNow && !hasActiveBars) {
            drawVisualizerBars(dims.w, dims.h);
            stopVisualizerLoop(false);
            return;
        }
        if (vizRafId) return;

        lastVizDecayTs = performance.now();
        const drawFrame = (now) => {
            vizRafId = null;
            if (!currentTheme.visualizerEnabled || document.hidden) {
                stopVisualizerLoop(true);
                return;
            }
            if (now - lastVizDrawTs < 24) {
                vizRafId = requestAnimationFrame(drawFrame);
                return;
            }
            const dt = Math.min(0.1, Math.max(0.008, (now - lastVizDecayTs) / 1000));
            lastVizDrawTs = now;
            lastVizDecayTs = now;

            const box = positionVisualizerBox();
            const w = box.w;
            const h = box.h;
            if (vizCanvas.width !== w) vizCanvas.width = w;
            if (vizCanvas.height !== h) vizCanvas.height = h;

            const liveV = getMainVideo();
            const playing = Boolean(isCurrentlyPlaying && liveV && !liveV.paused && !liveV.ended && audioAnalyser);

            if (playing) {
                audioAnalyser.getByteFrequencyData(vizDataArr);
                const len = vizDataArr.length;
                const bassCount = Math.min(5, len);
                let bassSum = 0;
                for (let b = 0; b < bassCount; b++) bassSum += vizDataArr[b];
                const bassNorm = bassCount > 0 ? (bassSum / (bassCount * 255)) : 0;
                const bassPunch = Math.pow(bassNorm, 1.45);
                vizBeatEnv = bassPunch > vizBeatEnv
                    ? vizBeatEnv + (bassPunch - vizBeatEnv) * 0.65
                    : vizBeatEnv * 0.82;

                const bins = vizBarLevels.length;
                const maxBin = Math.max(1, Math.min(len - 1, 46));
                for (let i = 0; i < bins; i++) {
                    const t = i / (bins - 1);
                    const idx = Math.min(maxBin, Math.floor(Math.pow(t, 1.35) * maxBin));
                    const rawNorm = vizDataArr[idx] / 255;
                    const boost = 1 + t * 0.45;
                    const shaped = Math.min(1, Math.pow(Math.min(1, rawNorm * boost), 1.28) * (0.76 + vizBeatEnv * 0.48));
                    const prev = vizBarLevels[i];
                    vizBarLevels[i] = shaped > prev ? prev + (shaped - prev) * 0.7 : prev * 0.74;
                }
                drawVisualizerBars(w, h);
                vizRafId = requestAnimationFrame(drawFrame);
            } else {
                // Smoothly fall over ~1.5-2s when paused, keeping the box visible
                vizBeatEnv = Math.max(0, vizBeatEnv * Math.exp(-dt * 2.2) - dt * 0.15);
                const decayFactor = Math.exp(-dt * 1.4);
                const linearDrop = dt * 0.16;
                let maxLevel = 0;
                for (let i = 0; i < vizBarLevels.length; i++) {
                    const nextVal = Math.max(0, vizBarLevels[i] * decayFactor - linearDrop);
                    vizBarLevels[i] = nextVal;
                    if (nextVal > maxLevel) maxLevel = nextVal;
                }
                drawVisualizerBars(w, h);
                if (maxLevel > 0.002) {
                    vizRafId = requestAnimationFrame(drawFrame);
                } else {
                    vizBarLevels.fill(0);
                    drawVisualizerBars(w, h);
                }
            }
        };
        vizRafId = requestAnimationFrame(drawFrame);
    }

    document.addEventListener('visibilitychange', () => {
        document.documentElement.classList.toggle('ytm-doc-hidden', document.hidden);
        if (document.hidden) {
            stopVisualizerLoop(false);
            syncLyricPreciseTimer();
            updateAmbientLayer();
        } else {
            updateAmbientLayer();
            ensureVisualizerLoop();
            syncLyricPreciseTimer();
            applyHiddenElements();
            ensureToggleButton();
        }
    });

    let lastAppliedSinkId = '';
    let lastAudioCtxSinkId = '';
    async function listAudioOutputDevices() {
        const list = [{ deviceId: 'default', label: tr('Domyślne urządzenie systemu') }];
        if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') {
            return list;
        }
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const seen = new Set(['default']);
            let unnamedCount = 1;
            devices.forEach((d) => {
                if (!d || d.kind !== 'audiooutput' || !d.deviceId || seen.has(d.deviceId)) return;
                seen.add(d.deviceId);
                const fallbackLbl = d.deviceId === 'communications'
                    ? 'Urządzenie komunikacyjne systemu'
                    : `Wyjście audio #${unnamedCount++}`;
                const lbl = (d.label || '').trim() || fallbackLbl;
                list.push({ deviceId: d.deviceId, label: lbl });
            });
        }
        catch (_err) {}
        return list;
    }

    async function applyAudioOutputDevice(targetVideo) {
        let desired = currentTheme.audioOutputId || 'default';
        if (desired !== 'default' && navigator.mediaDevices && typeof navigator.mediaDevices.enumerateDevices === 'function') {
            try {
                const devs = await navigator.mediaDevices.enumerateDevices();
                const exists = devs.some((d) => d && d.kind === 'audiooutput' && d.deviceId === desired);
                if (!exists) desired = 'default';
            }
            catch (_err) {}
        }

        // 1. Route WebAudio AudioContext destination (used when EQ / Bass / Normalize / NightMode / Visualizer / Balance is active)
        if (audioCtx && typeof audioCtx.setSinkId === 'function') {
            const ctxDesired = desired === 'default' ? '' : desired;
            const currentCtxSink = typeof audioCtx.sinkId === 'string' ? audioCtx.sinkId : '';
            if (lastAudioCtxSinkId !== desired || currentCtxSink !== ctxDesired) {
                try {
                    await audioCtx.setSinkId(ctxDesired);
                    lastAudioCtxSinkId = desired;
                }
                catch (_err) {
                    if (desired !== 'default') {
                        try {
                            await audioCtx.setSinkId('');
                            lastAudioCtxSinkId = 'default';
                        }
                        catch (_e2) {}
                    }
                }
            }
        }

        // 2. Route direct HTMLMediaElement (<video> / <audio>)
        const mediaEls = new Set();
        const mainV = targetVideo || getMainVideo();
        if (mainV) mediaEls.add(mainV);
        document.querySelectorAll('video, audio').forEach((el) => mediaEls.add(el));

        for (const el of mediaEls) {
            if (!el || typeof el.setSinkId !== 'function') continue;
            const normCurrent = el.sinkId || 'default';
            if (lastAppliedSinkId === desired && normCurrent === desired) continue;
            try {
                await el.setSinkId(desired);
                lastAppliedSinkId = desired;
            }
            catch (_err) {
                if (desired !== 'default') {
                    try {
                        await el.setSinkId('default');
                        lastAppliedSinkId = 'default';
                    }
                    catch (_e2) {}
                }
            }
        }
    }

    const audioOutputRefreshCallbacks = new Set();
    async function refreshAllAudioOutputSelects() {
        const devices = await listAudioOutputDevices();
        audioOutputRefreshCallbacks.forEach((fn) => {
            try { fn(devices); } catch (_err) {}
        });
    }
    if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
        navigator.mediaDevices.addEventListener('devicechange', () => {
            refreshAllAudioOutputSelects();
            applyAudioOutputDevice();
        });
    }

    function syncAudioEngine(targetVideo) {
        applyAudioOutputDevice(targetVideo);
        const needsAudioGraph = currentTheme.eqEnabled
            || currentTheme.normalizeAudio
            || currentTheme.nightMode
            || currentTheme.visualizerEnabled
            || Math.abs(currentTheme.bassBoost || 0) > 0
            || Math.abs(currentTheme.audioBalance || 0) > 0;

        if (!needsAudioGraph && !audioCtx) {
            stopVisualizerLoop(true);
            return;
        }
        const videoEl = targetVideo || getMainVideo();
        if (videoEl && needsAudioGraph && !hookedAudioVideos.has(videoEl)) {
            try {
                if (!audioCtx) {
                    const Ctx = window.AudioContext || window.webkitAudioContext;
                    audioCtx = new Ctx();
                    if (typeof audioCtx.setSinkId === 'function' && currentTheme.audioOutputId && currentTheme.audioOutputId !== 'default') {
                        audioCtx.setSinkId(currentTheme.audioOutputId).then(() => {
                            lastAudioCtxSinkId = currentTheme.audioOutputId;
                        }).catch(() => {});
                    }
                    audioCompressor = audioCtx.createDynamicsCompressor();
                    audioFilters = EQ_FREQUENCIES.map((freq, idx) => {
                        const filter = audioCtx.createBiquadFilter();
                        filter.type = idx === 0 ? 'lowshelf' : (idx === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking');
                        filter.frequency.value = freq;
                        filter.Q.value = 1.1;
                        filter.gain.value = 0;
                        return filter;
                    });
                    audioPanner = typeof audioCtx.createStereoPanner === 'function' ? audioCtx.createStereoPanner() : null;
                    audioAnalyser = audioCtx.createAnalyser();
                    audioAnalyser.fftSize = 128;
                    audioAnalyser.smoothingTimeConstant = 0.52;
                    vizDataArr = new Uint8Array(audioAnalyser.frequencyBinCount);
                    audioGain = audioCtx.createGain();

                    audioCompressor.connect(audioFilters[0]);
                    for (let i = 0; i < audioFilters.length - 1; i++) {
                        audioFilters[i].connect(audioFilters[i + 1]);
                    }
                    const lastFilter = audioFilters[audioFilters.length - 1];
                    if (audioPanner) {
                        lastFilter.connect(audioPanner);
                        audioPanner.connect(audioAnalyser);
                    } else {
                        lastFilter.connect(audioAnalyser);
                    }
                    audioAnalyser.connect(audioGain);
                    audioGain.connect(audioCtx.destination);
                }
                const source = audioCtx.createMediaElementSource(videoEl);
                source.connect(audioCompressor);
                hookedAudioVideos.add(videoEl);
            }
            catch (_err) {}
        }

        if (!audioCtx || !audioCompressor || !audioGain) return;
        if (audioCtx.state === 'suspended' && needsAudioGraph) {
            audioCtx.resume().catch(() => {});
        }
        const t = audioCtx.currentTime;
        if (currentTheme.nightMode) {
            audioCompressor.threshold.setTargetAtTime(-26, t, 0.05);
            audioCompressor.knee.setTargetAtTime(24, t, 0.05);
            audioCompressor.ratio.setTargetAtTime(8, t, 0.05);
            audioCompressor.attack.setTargetAtTime(0.003, t, 0.05);
            audioCompressor.release.setTargetAtTime(0.35, t, 0.05);
            audioGain.gain.setTargetAtTime(1.25, t, 0.05);
        } else if (currentTheme.normalizeAudio) {
            audioCompressor.threshold.setTargetAtTime(-20, t, 0.05);
            audioCompressor.knee.setTargetAtTime(18, t, 0.05);
            audioCompressor.ratio.setTargetAtTime(4, t, 0.05);
            audioCompressor.attack.setTargetAtTime(0.005, t, 0.05);
            audioCompressor.release.setTargetAtTime(0.25, t, 0.05);
            audioGain.gain.setTargetAtTime(1.22, t, 0.05);
        } else {
            audioCompressor.threshold.setTargetAtTime(0, t, 0.05);
            audioCompressor.ratio.setTargetAtTime(1, t, 0.05);
            audioGain.gain.setTargetAtTime(1.0, t, 0.05);
        }

        if (audioPanner) {
            const panVal = Math.max(-1, Math.min(1, (Number(currentTheme.audioBalance) || 0) / 100));
            audioPanner.pan.setTargetAtTime(panVal, t, 0.04);
        }

        const nightOffsets = currentTheme.nightMode ? [-4, -1, 1.5, 1, -1] : [0, 0, 0, 0, 0];
        audioFilters.forEach((filter, idx) => {
            const eqDb = currentTheme.eqEnabled ? (Number(currentTheme.eqBands[idx]) || 0) : 0;
            const subBass = idx === 0 ? (Number(currentTheme.bassBoost) || 0) : 0;
            filter.gain.setTargetAtTime(Math.max(-15, Math.min(15, eqDb + subBass + nightOffsets[idx])), t, 0.05);
        });

        ensureVisualizerLoop();
    }

    // Szybkie wyciszenie (Audio Ducking, Alt+D) — tymczasowe zejście głośności do 20% i powrót
    let audioDuckActive = false;
    let preDuckSliderPct = null;
    let duckRafId = null;

    function getSliderPct(videoEl) {
        const slider = document.querySelector('ytmusic-player-bar #volume-slider');
        if (slider && slider.value !== undefined && Number.isFinite(Number(slider.value))) {
            return Math.max(0, Math.min(100, Number(slider.value)));
        }
        return videoEl ? Math.round(videoEl.volume * 100) : 50;
    }

    function applyVolumePctDirect(pct) {
        const clamped = Math.max(0, Math.min(100, Math.round(pct)));
        const slider = document.querySelector('ytmusic-player-bar #volume-slider');
        const videoEl = getMainVideo();
        if (slider) {
            slider.value = clamped;
            slider.setAttribute('value', String(clamped));
            slider.dispatchEvent(new Event('input', { bubbles: true }));
            slider.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (videoEl) {
            const frac = currentTheme.logVolume
                ? Math.pow(clamped / 100, 1.65)
                : clamped / 100;
            const safeFrac = Math.max(0, Math.min(1, frac));
            savedPreFadeVolume = safeFrac;
            videoEl.volume = safeFrac;
            if (clamped > 0 && videoEl.muted) {
                videoEl.muted = false;
            }
        }
    }

    function animateDuckVolumeTo(targetPct) {
        if (duckRafId) {
            cancelAnimationFrame(duckRafId);
            duckRafId = null;
        }
        cancelActiveFade(false);
        const startPct = getSliderPct(getMainVideo());
        const startTs = performance.now();
        const dur = 220;
        const step = (now) => {
            const p = Math.min(1, (now - startTs) / dur);
            const cur = startPct + (targetPct - startPct) * p;
            applyVolumePctDirect(cur);
            if (p < 1) {
                duckRafId = requestAnimationFrame(step);
            } else {
                duckRafId = null;
            }
        };
        duckRafId = requestAnimationFrame(step);
    }

    function toggleAudioDuck() {
        const v = getMainVideo();
        if (!v) return;
        const curPct = getSliderPct(v);
        if (!audioDuckActive) {
            preDuckSliderPct = curPct > 10 ? curPct : 60;
            const duckPct = curPct > 25 ? 20 : Math.max(5, Math.round(curPct * 0.35));
            audioDuckActive = true;
            animateDuckVolumeTo(duckPct);
            showToast(`Wyciszono (Ducking: ${duckPct}%)`);
        } else {
            const restorePct = preDuckSliderPct !== null ? preDuckSliderPct : 60;
            audioDuckActive = false;
            preDuckSliderPct = null;
            animateDuckVolumeTo(restorePct);
            showToast(`Przywrócono głośność (${restorePct}%)`);
        }
        syncAllPanels();
    }

    // Płynny Fade-In / Fade-Out przy pauzie i starcie
    let fadeRafId = null;
    let isFadingOut = false;
    let isCrossfadingOut = false;
    let crossfadeBaseVol = null;
    let ytmBypassFadePause = false;
    let savedPreFadeVolume = null;

    function cancelActiveFade(restoreVol = false) {
        if (fadeRafId) {
            cancelAnimationFrame(fadeRafId);
            fadeRafId = null;
        }
        isFadingOut = false;
        isCrossfadingOut = false;
        if (restoreVol && savedPreFadeVolume !== null) {
            const v = getMainVideo();
            if (v) v.volume = savedPreFadeVolume;
        }
    }

    function fadeInVideo(videoEl, forcedTargetVol = null, forcedDurMs = 340) {
        const useSmooth = forcedTargetVol !== null || currentTheme.smoothFade;
        if (!useSmooth || !videoEl || videoEl.muted) return;
        cancelActiveFade(false);
        const targetVol = forcedTargetVol !== null
            ? forcedTargetVol
            : (videoEl.volume > 0.02 ? videoEl.volume : (savedPreFadeVolume !== null ? savedPreFadeVolume : 0.5));
        savedPreFadeVolume = targetVol;
        videoEl.volume = 0.01;
        const startTs = performance.now();
        const dur = forcedDurMs;
        const step = (now) => {
            const p = Math.min(1, (now - startTs) / dur);
            videoEl.volume = Math.max(0.01, Math.min(1, 0.01 + (targetVol - 0.01) * p));
            if (p < 1 && !videoEl.paused) {
                fadeRafId = requestAnimationFrame(step);
            } else {
                fadeRafId = null;
                videoEl.volume = targetVol;
            }
        };
        fadeRafId = requestAnimationFrame(step);
    }

    function fadeOutAndPause(videoEl, triggerPauseFn) {
        if (!currentTheme.smoothFade || !videoEl || videoEl.paused || videoEl.muted || videoEl.volume <= 0.02) {
            triggerPauseFn();
            return;
        }
        if (isFadingOut) {
            cancelActiveFade(true);
            return;
        }
        cancelActiveFade(false);
        isFadingOut = true;
        const startVol = videoEl.volume;
        savedPreFadeVolume = startVol;
        const startTs = performance.now();
        const dur = 320;
        const step = (now) => {
            if (!isFadingOut) return;
            const p = Math.min(1, (now - startTs) / dur);
            videoEl.volume = Math.max(0.001, startVol * (1 - p));
            if (p < 1 && !videoEl.paused) {
                fadeRafId = requestAnimationFrame(step);
            } else {
                fadeRafId = null;
                isFadingOut = false;
                ytmBypassFadePause = true;
                try { triggerPauseFn(); } finally { ytmBypassFadePause = false; }
                videoEl.volume = startVol;
            }
        };
        fadeRafId = requestAnimationFrame(step);
    }

    document.addEventListener('click', (e) => {
        if (!currentTheme.smoothFade || ytmBypassFadePause) return;
        const btn = e.target && e.target.closest ? e.target.closest('ytmusic-player-bar .play-pause-button, ytmusic-player-bar #play-pause-button') : null;
        if (!btn) return;
        const v = getMainVideo();
        if (v && !v.paused && !v.ended) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            fadeOutAndPause(v, () => btn.click());
        }
    }, true);

    // Kopiowanie czystego linku lub nazwy utworu
    function copyCurrentTrackInfo(asTextOnly = false) {
        const title = (currentTrackMeta.title || '').trim();
        const artist = (currentTrackMeta.artist || '').replace(/Nieznany wykonawca/i, '').trim();
        const vid = currentTrackMeta.videoId;
        const cleanUrl = vid ? `https://www.youtube.com/watch?v=${vid}` : '';
        const textPair = artist && title ? `${artist} - ${title}` : (title || cleanUrl);
        const payload = (asTextOnly || !cleanUrl) ? textPair : cleanUrl;
        if (!payload) {
            showToast('Brak aktywnego utworu');
            return;
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(payload).catch(() => {});
        }
        showToast(payload === cleanUrl ? 'Skopiowano link do utworu' : `Skopiowano: ${payload}`);
    }

    // Lokalne statystyki słuchania (userData/listening-stats.json)
    let listeningStats = { totalSeconds: 0, totalTracks: 0, artists: {}, tracks: {}, lastTrack: null, recentHistory: [] };
    let currentAudioCodecInfo = 'Sprawdzanie...';
    let codecDetectTimer = null;

    const ITAG_QUALITY_MAP = {
        774: 'Opus ~256 kbps',
        251: 'Opus ~160 kbps',
        250: 'Opus ~70 kbps',
        249: 'Opus ~50 kbps',
        141: 'AAC ~256 kbps',
        140: 'AAC ~128 kbps',
        139: 'AAC ~48 kbps'
    };

    function detectAudioStreamQuality() {
        const v = getMainVideo();
        let codecLabel = '';
        let itagStr = '';
        try {
            if (window.performance && typeof window.performance.setResourceTimingBufferSize === 'function') {
                window.performance.setResourceTimingBufferSize(120);
            }
            if (window.performance && typeof window.performance.getEntriesByType === 'function') {
                const entries = window.performance.getEntriesByType('resource');
                for (let i = entries.length - 1; i >= 0; i--) {
                    const url = entries[i] && entries[i].name;
                    if (!url || !url.includes('videoplayback')) continue;
                    const decoded = decodeURIComponent(url);
                    const isAudio = decoded.includes('mime=audio/');
                    if (!isAudio && codecLabel) continue;
                    const itagMatch = decoded.match(/[?&]itag=(\d+)/);
                    const itagNum = itagMatch ? Number(itagMatch[1]) : 0;
                    if (itagNum && ITAG_QUALITY_MAP[itagNum]) {
                        codecLabel = ITAG_QUALITY_MAP[itagNum];
                        itagStr = `itag ${itagNum}`;
                        if (isAudio) break;
                    } else if (isAudio) {
                        const mimeMatch = decoded.match(/mime=audio\/([a-z0-9]+)/i);
                        codecLabel = mimeMatch ? mimeMatch[1].toUpperCase() : 'Audio';
                        if (itagNum) itagStr = `itag ${itagNum}`;
                        break;
                    }
                }
                if (entries.length >= 115 && typeof window.performance.clearResourceTimings === 'function') {
                    window.performance.clearResourceTimings();
                }
            }
        }
        catch (_err) {}

        const modeLabel = v && v.videoHeight > 0 ? `Wideo ${v.videoHeight}p` : 'Tryb Audio';
        if (codecLabel) {
            currentAudioCodecInfo = `${codecLabel}${itagStr ? ` (${itagStr})` : ''} • ${modeLabel}`;
        } else if (currentTrackMeta && currentTrackMeta.title) {
            currentAudioCodecInfo = modeLabel;
        } else {
            currentAudioCodecInfo = 'Brak aktywnego streamu';
        }

        const timeInfo = document.querySelector('ytmusic-player-bar .time-info');
        if (timeInfo) {
            timeInfo.title = `Format streamu: ${currentAudioCodecInfo}`;
        }
        syncAllPanels();
    }

    function recordRecentHistoryTrack(videoId, title, artist) {
        if (!videoId || !title) return;
        const list = Array.isArray(listeningStats.recentHistory) ? [...listeningStats.recentHistory] : [];
        const filtered = list.filter((it) => it && it.videoId !== videoId);
        filtered.unshift({
            videoId,
            title,
            artist: artist || '',
            playedAt: Date.now()
        });
        listeningStats.recentHistory = filtered.slice(0, 20);
    }
    let activeListenStartTs = 0;
    let activeStatTrackKey = '';
    let activeStatArtist = '';
    let activeStatTitle = '';
    let activeStatCounted = false;
    let statsSaveTimer = null;
    let pendingResumeSeek = null;
    let resumeLaunchChecked = false;
    const recentSessionTracks = [];
    let lastManualNavTs = 0;
    let consecutiveAntiRepeatSkips = 0;
    let pausedByMute = false;

    document.addEventListener('click', (e) => {
        const el = e.target && e.target.closest
            ? e.target.closest('ytmusic-responsive-list-item-renderer, ytmusic-player-queue-item, ytmusic-two-row-item-renderer, ytmusic-player-bar .previous-button, a.yt-simple-endpoint')
            : null;
        if (el) {
            lastManualNavTs = Date.now();
            consecutiveAntiRepeatSkips = 0;
        }
    }, true);

    function captureLastTrackSnapshot() {
        if (!currentTrackMeta || !currentTrackMeta.videoId) return;
        const v = getMainVideo();
        const curTime = v && Number.isFinite(v.currentTime) ? Math.floor(v.currentTime) : 0;
        listeningStats.lastTrack = {
            videoId: currentTrackMeta.videoId,
            title: currentTrackMeta.title || '',
            artist: currentTrackMeta.artist || '',
            time: curTime,
            updatedAt: Date.now()
        };
    }

    function pruneStatsBucket(obj, limit = 250) {
        const entries = Object.entries(obj || {});
        if (entries.length <= limit) return obj || {};
        entries.sort((a, b) => (b[1].seconds || 0) - (a[1].seconds || 0));
        return Object.fromEntries(entries.slice(0, limit));
    }

    function scheduleStatsSave(immediate = false) {
        captureLastTrackSnapshot();
        if (statsSaveTimer) clearTimeout(statsSaveTimer);
        if (immediate) {
            statsSaveTimer = null;
            listeningStats.artists = pruneStatsBucket(listeningStats.artists);
            listeningStats.tracks = pruneStatsBucket(listeningStats.tracks);
            ipcRenderer.invoke('ytm-stats-save', listeningStats).catch(() => {});
            return;
        }
        statsSaveTimer = setTimeout(() => {
            statsSaveTimer = null;
            listeningStats.artists = pruneStatsBucket(listeningStats.artists);
            listeningStats.tracks = pruneStatsBucket(listeningStats.tracks);
            ipcRenderer.invoke('ytm-stats-save', listeningStats).catch(() => {});
        }, 4000);
    }

    function flushListeningTime(immediateSave = false) {
        captureLastTrackSnapshot();
        if (!activeListenStartTs || !activeStatTrackKey) {
            if (immediateSave && listeningStats.lastTrack) {
                scheduleStatsSave(true);
            }
            return;
        }
        const now = Date.now();
        const deltaSec = Math.floor((now - activeListenStartTs) / 1000);
        if (deltaSec <= 0) {
            if (immediateSave) scheduleStatsSave(true);
            return;
        }
        activeListenStartTs += deltaSec * 1000;

        listeningStats.totalSeconds = (listeningStats.totalSeconds || 0) + deltaSec;
        if (activeStatArtist) {
            const curA = listeningStats.artists[activeStatArtist] || { plays: 0, seconds: 0 };
            curA.seconds += deltaSec;
            listeningStats.artists[activeStatArtist] = curA;
        }
        const curT = listeningStats.tracks[activeStatTrackKey] || { title: activeStatTitle, artist: activeStatArtist, plays: 0, seconds: 0 };
        curT.seconds += deltaSec;

        if (!activeStatCounted && deltaSec >= 8) {
            activeStatCounted = true;
            listeningStats.totalTracks = (listeningStats.totalTracks || 0) + 1;
            curT.plays += 1;
            if (activeStatArtist && listeningStats.artists[activeStatArtist]) {
                listeningStats.artists[activeStatArtist].plays += 1;
            }
        }
        listeningStats.tracks[activeStatTrackKey] = curT;
        scheduleStatsSave(immediateSave);
    }

    ipcRenderer.invoke('ytm-stats-get').then((loaded) => {
        if (loaded && typeof loaded === 'object') {
            listeningStats = {
                totalSeconds: Number(loaded.totalSeconds) || 0,
                totalTracks: Number(loaded.totalTracks) || 0,
                artists: loaded.artists && typeof loaded.artists === 'object' ? loaded.artists : {},
                tracks: loaded.tracks && typeof loaded.tracks === 'object' ? loaded.tracks : {},
                lastTrack: loaded.lastTrack && typeof loaded.lastTrack === 'object' ? loaded.lastTrack : null,
                recentHistory: Array.isArray(loaded.recentHistory) ? loaded.recentHistory.slice(0, 20) : []
            };
            syncAllPanels();
            if (!resumeLaunchChecked && listeningStats.lastTrack && listeningStats.lastTrack.videoId) {
                resumeLaunchChecked = true;
                const lt = listeningStats.lastTrack;
                setTimeout(() => {
                    if (!currentTheme.resumeOnLaunch) return;
                    const v = getMainVideo();
                    const isAtHome = window.location.pathname === '/' || window.location.pathname === '';
                    const alreadyPlaying = v && (!v.paused || v.currentTime > 1);
                    if (isAtHome && !alreadyPlaying) {
                        const tSec = Math.max(0, Number(lt.time) || 0);
                        pendingResumeSeek = tSec > 4 ? { videoId: lt.videoId, time: tSec } : null;
                        window.location.href = `https://music.youtube.com/watch?v=${encodeURIComponent(lt.videoId)}${tSec > 4 ? `&t=${Math.floor(tSec)}` : ''}`;
                    }
                }, 1100);
            }
        }
    }).catch(() => {});

    setInterval(() => {
        if (isCurrentlyPlaying && activeListenStartTs) {
            flushListeningTime(false);
        }
    }, 30000);

    // Kółko myszy na pasku odtwarzacza -> płynna regulacja głośności
    function adjustVolumeByStep(deltaPercent) {
        const slider = document.querySelector('ytmusic-player-bar #volume-slider');
        const videoEl = getMainVideo();
        let curVol = slider && slider.value !== undefined ? Number(slider.value) : (videoEl ? Math.round(videoEl.volume * 100) : 50);
        if (!Number.isFinite(curVol)) curVol = 50;

        let step = deltaPercent;
        if (currentTheme.logVolume) {
            step = curVol < 25 ? (deltaPercent > 0 ? 2 : -2) : (deltaPercent > 0 ? 5 : -5);
        }
        const nextVol = Math.max(0, Math.min(100, Math.round(curVol + step)));

        if (slider) {
            slider.value = nextVol;
            slider.setAttribute('value', String(nextVol));
            slider.dispatchEvent(new Event('input', { bubbles: true }));
            slider.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (videoEl) {
            cancelActiveFade(false);
            const frac = currentTheme.logVolume
                ? Math.pow(nextVol / 100, 1.65)
                : nextVol / 100;
            const target = Math.max(0, Math.min(1, frac));
            savedPreFadeVolume = target;
            videoEl.volume = target;
            if (nextVol > 0 && videoEl.muted) {
                videoEl.muted = false;
            }
        }
        showToast(`Głośność: ${nextVol}%`);
    }

    document.addEventListener('wheel', (e) => {
        if (!currentTheme.wheelVolume) return;
        const bar = e.target && e.target.closest ? e.target.closest('ytmusic-player-bar') : null;
        if (!bar) return;
        e.preventDefault();
        const dir = e.deltaY < 0 ? 5 : -5;
        adjustVolumeByStep(dir);
    }, { passive: false });

    // SponsorBlock (pomijanie nie-muzycznych wstawek i długich intro/outro)
    const sponsorCache = new Map();
    let activeSponsorVideoId = '';
    let activeSponsorSegments = [];
    let lastSponsorSkipTs = 0;

    async function fetchSponsorSegments(videoId) {
        if (!currentTheme.sponsorBlockEnabled || !videoId) {
            activeSponsorSegments = [];
            return;
        }
        activeSponsorVideoId = videoId;
        if (sponsorCache.has(videoId)) {
            activeSponsorSegments = sponsorCache.get(videoId);
            return;
        }
        try {
            const url = `https://sponsor.ajay.app/api/skipSegments?videoID=${encodeURIComponent(videoId)}&categories=${encodeURIComponent('["music_offtopic","intro","outro"]')}`;
            const res = await ipcRenderer.invoke('ytm-fetch-json', url);
            const segs = (res && res.ok && Array.isArray(res.data))
                ? res.data.map((s) => ({
                    start: Array.isArray(s.segment) ? Number(s.segment[0]) : NaN,
                    end: Array.isArray(s.segment) ? Number(s.segment[1]) : NaN,
                    cat: s.category || 'music_offtopic'
                })).filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start + 0.5)
                : [];
            if (sponsorCache.size >= 25) {
                sponsorCache.delete(sponsorCache.keys().next().value);
            }
            sponsorCache.set(videoId, segs);
            if (activeSponsorVideoId === videoId) {
                activeSponsorSegments = segs;
            }
        }
        catch (_err) {
            if (activeSponsorVideoId === videoId) {
                activeSponsorSegments = [];
            }
        }
    }

    // Auto-pomijanie nielubianych utworów i preferencja trybu Audio
    let trackPrefsTimer = null;
    function scheduleTrackPreferenceChecks() {
        if (trackPrefsTimer) clearTimeout(trackPrefsTimer);
        trackPrefsTimer = setTimeout(() => {
            trackPrefsTimer = null;
            if (currentTheme.blockedTerms && currentTrackMeta.title) {
                const terms = currentTheme.blockedTerms.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
                if (terms.length > 0) {
                    const hay = `${currentTrackMeta.title} ${currentTrackMeta.artist}`.toLowerCase();
                    if (terms.some((term) => hay.includes(term))) {
                        const nextBtn = document.querySelector('ytmusic-player-bar .next-button');
                        if (nextBtn) {
                            showToast('Pominięto (czarna lista)');
                            nextBtn.click();
                            return;
                        }
                    }
                }
            }
            if (currentTheme.antiRepeat && activeStatTrackKey && (Date.now() - lastManualNavTs) > 2500) {
                const priorHistory = recentSessionTracks.slice(0, -1);
                if (priorHistory.includes(activeStatTrackKey) && consecutiveAntiRepeatSkips < 3) {
                    const nextBtn = document.querySelector('ytmusic-player-bar .next-button');
                    if (nextBtn) {
                        consecutiveAntiRepeatSkips += 1;
                        showToast('Anti-Repeat: pominięto powtórkę');
                        nextBtn.click();
                        return;
                    }
                }
            }
            consecutiveAntiRepeatSkips = 0;
            if (currentTheme.skipDisliked) {
                const likeRenderer = document.querySelector('ytmusic-player-bar ytmusic-like-button-renderer');
                const status = likeRenderer ? likeRenderer.getAttribute('like-status') : '';
                const dislikeBtn = document.querySelector('ytmusic-player-bar ytmusic-like-button-renderer #button-shape-dislike button[aria-pressed="true"], ytmusic-player-bar .dislike[aria-pressed="true"]');
                if (status === 'DISLIKE' || dislikeBtn) {
                    const nextBtn = document.querySelector('ytmusic-player-bar .next-button');
                    if (nextBtn) {
                        showToast('Pominięto nielubiany utwór');
                        nextBtn.click();
                        return;
                    }
                }
            }
            if (currentTheme.preferAudioVersion) {
                const avToggle = document.querySelector('ytmusic-player-page ytmusic-av-toggle, ytmusic-av-toggle');
                if (avToggle && avToggle.getAttribute('mode') === 'VIDEO') {
                    const songBtn = avToggle.querySelector('.song-button, [aria-label*="Utwór"], [aria-label*="Song"]');
                    if (songBtn) {
                        songBtn.click();
                    }
                }
            }
        }, 850);
    }

    // Wyłącznik czasowy (Sleep Timer)
    const sleepState = {
        active: false,
        mode: 'minutes', // 'minutes' | 'track_end'
        action: 'pause', // 'pause' | 'quit'
        endsAt: 0,
        intervalId: null,
        originalVol: null
    };

    function cancelSleepTimer(silent = false) {
        if (sleepState.intervalId) {
            clearInterval(sleepState.intervalId);
            sleepState.intervalId = null;
        }
        if (sleepState.originalVol !== null) {
            const v = getMainVideo();
            if (v) v.volume = sleepState.originalVol;
            sleepState.originalVol = null;
        }
        const wasActive = sleepState.active;
        sleepState.active = false;
        sleepState.endsAt = 0;
        if (wasActive && !silent) {
            showToast('Wyłącznik czasowy anulowany');
        }
        syncAllPanels();
    }

    function executeSleepTimerAction() {
        const action = sleepState.action;
        const savedVol = sleepState.originalVol;
        cancelSleepTimer(true);
        const videoEl = getMainVideo();
        if (action === 'quit') {
            ipcRenderer.invoke('ytm-window-control', 'quit-app').catch(() => {});
            return;
        }
        if (videoEl && !videoEl.paused) {
            const pauseBtn = document.querySelector('ytmusic-player-bar .play-pause-button, ytmusic-player-bar #play-pause-button');
            if (pauseBtn) pauseBtn.click();
            else videoEl.pause();
        }
        if (videoEl && savedVol !== null) {
            videoEl.volume = savedVol;
        }
        showToast('Wyłącznik czasowy: wstrzymano odtwarzanie');
    }

    function startSleepTimer(minutesOrTrackEnd, action = 'pause') {
        cancelSleepTimer(true);
        sleepState.active = true;
        sleepState.action = action === 'quit' ? 'quit' : 'pause';

        if (minutesOrTrackEnd === 'track_end') {
            sleepState.mode = 'track_end';
            sleepState.endsAt = 0;
            showToast('Sleep Timer: po zakończeniu utworu');
            syncAllPanels();
            return;
        }

        const mins = Math.max(1, Number(minutesOrTrackEnd) || 15);
        sleepState.mode = 'minutes';
        sleepState.endsAt = Date.now() + mins * 60 * 1000;
        const videoEl = getMainVideo();
        sleepState.originalVol = videoEl ? videoEl.volume : null;

        sleepState.intervalId = setInterval(() => {
            if (!sleepState.active || sleepState.mode !== 'minutes') return;
            const remMs = sleepState.endsAt - Date.now();
            if (remMs <= 0) {
                executeSleepTimerAction();
                return;
            }
            if (remMs <= 5000 && sleepState.originalVol !== null) {
                const v = getMainVideo();
                if (v) v.volume = Math.max(0.01, sleepState.originalVol * (remMs / 5000));
            }
            syncAllPanels();
        }, 1000);

        showToast(`Sleep Timer ustawiony na ${mins} min`);
        syncAllPanels();
    }

    function getSleepTimerStatusText() {
        if (!sleepState.active) return 'Nieaktywny';
        const actText = sleepState.action === 'quit' ? 'zamknięcie aplikacji' : 'pauza';
        if (sleepState.mode === 'track_end') {
            return `Aktywny: po tym utworze (${actText})`;
        }
        const remSec = Math.max(0, Math.ceil((sleepState.endsAt - Date.now()) / 1000));
        const mm = Math.floor(remSec / 60);
        const ss = String(remSec % 60).padStart(2, '0');
        return `Pozostało ${mm}:${ss} (${actText})`;
    }

    // Zsynchronizowane teksty piosenek (LRCLIB — w zakładce TEKST oraz w pływającym oknie)
    const lyricsCache = new Map();
    let lyricsState = {
        open: false,
        trackKey: '',
        lines: [],
        isSynced: false,
        activeIndex: -1,
        drawerLineEls: [],
        inlineLineEls: [],
        inlineShowNative: false,
        statusMessage: '',
        sourceLabel: 'LRCLIB',
        variants: [],
        variantIndex: 0
    };
    const LYRICS_OFFSET_STORAGE_KEY = 'ytm_lyrics_offsets_v1';
    const LYRICS_VARIANT_STORAGE_KEY = 'ytm_lyrics_variants_v1';
    let lyricsOffsetMap = {};
    let lyricsVariantMap = {};
    try {
        const rawOff = localStorage.getItem(LYRICS_OFFSET_STORAGE_KEY);
        if (rawOff) lyricsOffsetMap = JSON.parse(rawOff) || {};
    } catch (_err) { lyricsOffsetMap = {}; }
    try {
        const rawVar = localStorage.getItem(LYRICS_VARIANT_STORAGE_KEY);
        if (rawVar) lyricsVariantMap = JSON.parse(rawVar) || {};
    } catch (_err) { lyricsVariantMap = {}; }

    function pruneSmallMapObj(obj, maxKeys = 120) {
        const keys = Object.keys(obj);
        if (keys.length <= maxKeys) return obj;
        const out = {};
        keys.slice(keys.length - maxKeys).forEach((k) => { out[k] = obj[k]; });
        return out;
    }

    function getCurrentLyricOffsetSec() {
        const v = Number(lyricsOffsetMap[lyricsState.trackKey]);
        return Number.isFinite(v) ? Math.max(-15, Math.min(15, v)) : 0;
    }

    function formatLyricOffsetLabel(sec) {
        const rounded = Math.round(sec * 10) / 10;
        if (Math.abs(rounded) < 0.05) return '0.0s';
        return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}s`;
    }

    function nudgeCurrentLyricOffset(deltaSec) {
        if (!lyricsState.trackKey) return;
        const next = Math.max(-15, Math.min(15, Math.round((getCurrentLyricOffsetSec() + deltaSec) * 10) / 10));
        if (Math.abs(next) < 0.05) {
            delete lyricsOffsetMap[lyricsState.trackKey];
        } else {
            lyricsOffsetMap[lyricsState.trackKey] = next;
        }
        lyricsOffsetMap = pruneSmallMapObj(lyricsOffsetMap, 120);
        try { localStorage.setItem(LYRICS_OFFSET_STORAGE_KEY, JSON.stringify(lyricsOffsetMap)); } catch (_err) {}
        lyricsState.activeIndex = -1;
        const videoEl = getMainVideo();
        if (videoEl && lyricsState.isSynced) {
            syncActiveLyricLine(videoEl.currentTime);
        }
        renderInlineLyricsIntoTab();
    }

    function cycleLyricsVariant() {
        if (!Array.isArray(lyricsState.variants) || lyricsState.variants.length < 2) return;
        const nextIdx = (lyricsState.variantIndex + 1) % lyricsState.variants.length;
        const chosen = lyricsState.variants[nextIdx];
        if (!chosen) return;
        lyricsState.variantIndex = nextIdx;
        lyricsState.lines = chosen.lines;
        lyricsState.isSynced = chosen.isSynced;
        lyricsState.sourceLabel = chosen.source || 'LRCLIB';
        lyricsState.activeIndex = -1;
        lyricsVariantMap[lyricsState.trackKey] = chosen.sig;
        lyricsVariantMap = pruneSmallMapObj(lyricsVariantMap, 120);
        try { localStorage.setItem(LYRICS_VARIANT_STORAGE_KEY, JSON.stringify(lyricsVariantMap)); } catch (_err) {}
        renderLyricsContent();
    }

    let lyricPreciseTimer = null;
    function syncLyricPreciseTimer() {
        const needTimer = isCurrentlyPlaying
            && !document.hidden
            && lyricsState.isSynced
            && lyricsState.lines.length > 0
            && (lyricsState.open || isInlineLyricsVisible());
        if (!needTimer) {
            if (lyricPreciseTimer) {
                clearInterval(lyricPreciseTimer);
                lyricPreciseTimer = null;
            }
            return;
        }
        if (lyricPreciseTimer) return;
        lyricPreciseTimer = setInterval(() => {
            if (!isCurrentlyPlaying || document.hidden || !lyricsState.isSynced || !lyricsState.lines.length || (!lyricsState.open && !isInlineLyricsVisible())) {
                clearInterval(lyricPreciseTimer);
                lyricPreciseTimer = null;
                return;
            }
            const v = getMainVideo();
            if (v && !v.paused) {
                syncActiveLyricLine(v.currentTime);
            }
        }, 85);
    }

    let inlineLyricsSyncTimer = null;
    let inlineLyricsFollowupTimer = null;

    function isTabRendererQueueActive(renderer) {
        if (!renderer) return false;
        const q = renderer.querySelector('ytmusic-player-queue');
        if (!q || q.hasAttribute('hidden') || q.offsetParent === null) return false;
        const wrap = q.parentElement;
        if (wrap && wrap !== renderer && (wrap.hasAttribute('hidden') || wrap.offsetParent === null)) return false;
        return true;
    }

    function clearInlineLyricsActiveState(playerPage) {
        if (!playerPage) return;
        playerPage.querySelectorAll('#side-panel .ytm-inline-lyrics-active').forEach((el) => {
            el.classList.remove('ytm-inline-lyrics-active');
        });
        playerPage.querySelectorAll('#side-panel #ytm-inline-lyrics').forEach((el) => {
            el.style.display = 'none';
        });
    }

    function getInlineLyricsContext() {
        const playerPage = document.querySelector('ytmusic-player-page');
        if (!playerPage) return null;

        const tabsBar = playerPage.querySelector('#side-panel tp-yt-paper-tabs, tp-yt-paper-tabs');
        const tabs = tabsBar ? Array.from(tabsBar.querySelectorAll('tp-yt-paper-tab')) : [];
        let lyricsTabIdx = tabs.findIndex((t) => /^(tekst|lyrics)$/i.test((t.textContent || '').trim()));
        if (lyricsTabIdx < 0 && tabs.length > 1) {
            lyricsTabIdx = 1;
        }
        const lyricsTab = lyricsTabIdx >= 0 ? tabs[lyricsTabIdx] : null;
        const isSelected = Boolean(
            lyricsTab
            && (lyricsTab.getAttribute('aria-selected') === 'true' || lyricsTab.classList.contains('iron-selected'))
        );

        if (tabsBar && !tabsBar.dataset.ytmLyricsHooked) {
            tabsBar.dataset.ytmLyricsHooked = '1';
            const onTabSwitch = () => {
                scheduleInlineLyricsSync(40);
                if (inlineLyricsFollowupTimer) clearTimeout(inlineLyricsFollowupTimer);
                inlineLyricsFollowupTimer = setTimeout(() => {
                    inlineLyricsFollowupTimer = null;
                    if (!document.hidden) syncInlineLyricsHost();
                }, 260);
            };
            tabsBar.addEventListener('click', onTabSwitch);
            tabsBar.addEventListener('iron-select', onTabSwitch);
            tabsBar.addEventListener('selected-changed', onTabSwitch);
        }

        const tabRenderers = Array.from(playerPage.querySelectorAll('#side-panel ytmusic-tab-renderer'));
        let tabPane = tabRenderers.find((r) => Boolean(r.querySelector('ytmusic-description-shelf-renderer, #ytm-inline-lyrics')));
        if (!tabPane && lyricsTabIdx >= 0 && tabRenderers[lyricsTabIdx] && !isTabRendererQueueActive(tabRenderers[lyricsTabIdx])) {
            tabPane = tabRenderers[lyricsTabIdx];
        }
        if (!tabPane && isSelected) {
            tabPane = tabRenderers.find((r) => !r.hasAttribute('hidden') && r.offsetParent !== null && !isTabRendererQueueActive(r))
                || tabRenderers.find((r) => !r.hasAttribute('hidden') && r.offsetParent !== null)
                || tabRenderers[0]
                || null;
        }

        return { playerPage, isSelected, tabPane };
    }

    function isInlineLyricsVisible() {
        const ctx = getInlineLyricsContext();
        return Boolean(ctx && ctx.isSelected && ctx.tabPane);
    }

    function scheduleInlineLyricsSync(delay = 80) {
        if (inlineLyricsSyncTimer) clearTimeout(inlineLyricsSyncTimer);
        inlineLyricsSyncTimer = setTimeout(() => {
            inlineLyricsSyncTimer = null;
            syncInlineLyricsHost();
        }, delay);
    }

    function parseLrcText(lrc) {
        if (typeof lrc !== 'string' || !lrc.trim()) return [];
        const out = [];
        let offsetSec = 0;
        const lines = lrc.split(/\r?\n/);
        const offsetRe = /^\[offset:\s*([+-]?\d+)\s*\]$/i;
        const tagRe = /\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;
        for (const rawLine of lines) {
            const trimmed = rawLine.trim();
            const offMatch = offsetRe.exec(trimmed);
            if (offMatch) {
                offsetSec = Math.max(-10, Math.min(10, Number(offMatch[1]) / 1000));
                continue;
            }
            let match;
            const timestamps = [];
            tagRe.lastIndex = 0;
            while ((match = tagRe.exec(rawLine)) !== null) {
                const m = Number(match[1]);
                const s = Number(match[2]);
                const msRaw = match[3] || '0';
                const ms = Number(msRaw.padEnd(3, '0').slice(0, 3));
                timestamps.push(m * 60 + s + ms / 1000);
            }
            const text = rawLine.replace(/\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g, '').trim();
            if (timestamps.length > 0 && text) {
                timestamps.forEach((t) => out.push({ time: Math.max(0, t - offsetSec), text }));
            }
        }
        out.sort((a, b) => a.time - b.time);
        return out;
    }

    function scrollLyricLineIntoView(lineEl) {
        if (!lineEl || !lineEl.isConnected) return;
        let container = lineEl.closest('.ytm-lyrics-body, ytmusic-tab-renderer, #side-panel #contents');
        while (container && container !== document.body && container !== document.documentElement) {
            const st = window.getComputedStyle(container);
            const canScroll = (st.overflowY === 'auto' || st.overflowY === 'scroll') && container.scrollHeight > container.clientHeight + 8;
            if (canScroll) break;
            container = container.parentElement;
        }
        if (container && container !== document.body && container !== document.documentElement) {
            const cRect = container.getBoundingClientRect();
            const lRect = lineEl.getBoundingClientRect();
            const offsetInside = lRect.top - cRect.top;
            const targetTop = container.scrollTop + offsetInside - (cRect.height * 0.42) + (lRect.height / 2);
            container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
        } else {
            lineEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
    }

    function buildLyricLineNodes(container, lineClass) {
        const els = [];
        lyricsState.lines.forEach((lineObj) => {
            const row = document.createElement('div');
            row.className = lyricsState.isSynced ? `${lineClass} synced` : lineClass;
            row.textContent = lineObj.text;
            if (lyricsState.isSynced) {
                row.addEventListener('click', () => {
                    const videoEl = getMainVideo();
                    const targetTime = Math.max(0, lineObj.time);
                    if (videoEl) {
                        videoEl.currentTime = targetTime;
                    }
                    syncActiveLyricLine(targetTime);
                });
            }
            container.appendChild(row);
            els.push(row);
        });
        return els;
    }

    function ensureLyricsDrawer() {
        let drawer = document.getElementById('ytm-lyrics-drawer');
        if (drawer) return drawer;
        drawer = document.createElement('div');
        drawer.id = 'ytm-lyrics-drawer';

        const header = document.createElement('div');
        header.className = 'ytm-lyrics-header';

        const titleWrap = document.createElement('div');
        titleWrap.className = 'ytm-lyrics-title-wrap';
        const songEl = document.createElement('div');
        songEl.className = 'ytm-lyrics-song';
        songEl.textContent = 'Tekst piosenki';
        const artistEl = document.createElement('div');
        artistEl.className = 'ytm-lyrics-artist';
        titleWrap.appendChild(songEl);
        titleWrap.appendChild(artistEl);

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'ytm-tp-close';
        closeBtn.textContent = '✕';
        closeBtn.addEventListener('click', () => toggleLyricsDrawer(false));

        header.appendChild(titleWrap);
        header.appendChild(closeBtn);

        const body = document.createElement('div');
        body.className = 'ytm-lyrics-body';

        drawer.appendChild(header);
        drawer.appendChild(body);
        document.body.appendChild(drawer);
        return drawer;
    }

    function renderInlineLyricsIntoTab() {
        const ctx = getInlineLyricsContext();
        if (!ctx || !ctx.tabPane) return;
        const { playerPage, tabPane, isSelected } = ctx;

        if (!isSelected) {
            clearInlineLyricsActiveState(playerPage);
            return;
        }

        let host = tabPane.querySelector('#ytm-inline-lyrics');
        if (!host) {
            host = document.createElement('div');
            host.id = 'ytm-inline-lyrics';

            const bar = document.createElement('div');
            bar.className = 'ytm-inline-lyrics-bar';
            const badge = document.createElement('span');
            badge.className = 'ytm-inline-lyrics-badge';

            const controls = document.createElement('div');
            controls.className = 'ytm-inline-lyrics-controls';
            controls.style.display = 'flex';
            controls.style.alignItems = 'center';
            controls.style.gap = '4px';
            controls.style.flexShrink = '0';

            const offMinusBtn = document.createElement('button');
            offMinusBtn.type = 'button';
            offMinusBtn.className = 'ytm-tp-btn ytm-lyric-off-minus';
            offMinusBtn.style.padding = '2px 7px';
            offMinusBtn.style.fontSize = '11px';
            offMinusBtn.textContent = '−';
            offMinusBtn.title = 'Opóźnij tekst o 0.5s (gdy tekst wyprzedza piosenkę)';
            offMinusBtn.addEventListener('click', () => nudgeCurrentLyricOffset(-0.5));

            const offLabel = document.createElement('span');
            offLabel.className = 'ytm-lyric-off-val';
            offLabel.style.fontSize = '11px';
            offLabel.style.minWidth = '34px';
            offLabel.style.textAlign = 'center';
            offLabel.style.opacity = '0.82';
            offLabel.style.cursor = 'pointer';
            offLabel.title = 'Kliknij, aby zresetować przesunięcie do 0.0s';
            offLabel.addEventListener('click', () => {
                const cur = getCurrentLyricOffsetSec();
                if (Math.abs(cur) >= 0.05) nudgeCurrentLyricOffset(-cur);
            });

            const offPlusBtn = document.createElement('button');
            offPlusBtn.type = 'button';
            offPlusBtn.className = 'ytm-tp-btn ytm-lyric-off-plus';
            offPlusBtn.style.padding = '2px 7px';
            offPlusBtn.style.fontSize = '11px';
            offPlusBtn.textContent = '+';
            offPlusBtn.title = 'Przyspiesz tekst o 0.5s (gdy tekst się spóźnia)';
            offPlusBtn.addEventListener('click', () => nudgeCurrentLyricOffset(0.5));

            const varBtn = document.createElement('button');
            varBtn.type = 'button';
            varBtn.className = 'ytm-tp-btn ytm-lyric-var-btn';
            varBtn.style.padding = '2px 7px';
            varBtn.style.fontSize = '11px';
            varBtn.title = 'Przełącz inną zsynchronizowaną wersję tekstu z LRCLIB';
            varBtn.addEventListener('click', () => cycleLyricsVariant());

            const toggleOrigBtn = document.createElement('button');
            toggleOrigBtn.type = 'button';
            toggleOrigBtn.className = 'ytm-tp-btn ytm-lyric-orig-btn';
            toggleOrigBtn.style.padding = '3px 9px';
            toggleOrigBtn.style.fontSize = '11px';
            toggleOrigBtn.addEventListener('click', () => {
                lyricsState.inlineShowNative = !lyricsState.inlineShowNative;
                renderInlineLyricsIntoTab();
            });
            controls.appendChild(offMinusBtn);
            controls.appendChild(offLabel);
            controls.appendChild(offPlusBtn);
            controls.appendChild(varBtn);
            controls.appendChild(toggleOrigBtn);
            bar.appendChild(badge);
            bar.appendChild(controls);

            const body = document.createElement('div');
            body.className = 'ytm-inline-lyrics-body';

            host.appendChild(bar);
            host.appendChild(body);
            tabPane.insertBefore(host, tabPane.firstChild);
        }

        const badge = host.querySelector('.ytm-inline-lyrics-badge');
        const toggleOrigBtn = host.querySelector('.ytm-lyric-orig-btn');
        const offMinusBtn = host.querySelector('.ytm-lyric-off-minus');
        const offLabel = host.querySelector('.ytm-lyric-off-val');
        const offPlusBtn = host.querySelector('.ytm-lyric-off-plus');
        const varBtn = host.querySelector('.ytm-lyric-var-btn');
        const body = host.querySelector('.ytm-inline-lyrics-body');

        const setSyncControlsVisible = (showSync, showVar) => {
            if (offMinusBtn) offMinusBtn.style.display = showSync ? 'inline-block' : 'none';
            if (offLabel) {
                offLabel.style.display = showSync ? 'inline-block' : 'none';
                offLabel.textContent = formatLyricOffsetLabel(getCurrentLyricOffsetSec());
            }
            if (offPlusBtn) offPlusBtn.style.display = showSync ? 'inline-block' : 'none';
            if (varBtn) {
                varBtn.style.display = showVar ? 'inline-block' : 'none';
                varBtn.textContent = showVar ? `Wersja ${lyricsState.variantIndex + 1}/${lyricsState.variants.length}` : '';
            }
        };

        const hasLines = lyricsState.lines.length > 0;
        const hasNativeStatic = Boolean(tabPane.querySelector('ytmusic-description-shelf-renderer'));
        const hasNativeMsg = Boolean(tabPane.querySelector('ytmusic-message-renderer'));
        const hasStaleOtherTab = Boolean(tabPane.querySelector('ytmusic-carousel-shelf-renderer'))
            || isTabRendererQueueActive(tabPane)
            || (!hasNativeStatic && !hasNativeMsg && Boolean(tabPane.querySelector('ytmusic-section-list-renderer')));

        if (lyricsState.statusMessage && !hasLines) {
            if (hasNativeStatic && !hasStaleOtherTab) {
                tabPane.classList.remove('ytm-inline-lyrics-active');
                host.style.display = 'none';
            } else {
                tabPane.classList.add('ytm-inline-lyrics-active');
                host.style.display = 'block';
                badge.textContent = 'Tekst';
                toggleOrigBtn.style.display = 'none';
                setSyncControlsVisible(false, false);
                body.style.display = 'flex';
                body.textContent = '';
                const msg = document.createElement('div');
                msg.className = 'ytm-tp-hint';
                msg.textContent = lyricsState.statusMessage;
                body.appendChild(msg);
            }
            host.dataset.renderSig = '';
            lyricsState.inlineLineEls = [];
            return;
        }

        if (!hasLines) {
            if (!hasNativeStatic && (hasStaleOtherTab || !hasNativeMsg)) {
                tabPane.classList.add('ytm-inline-lyrics-active');
                host.style.display = 'block';
                badge.textContent = 'Tekst';
                toggleOrigBtn.style.display = 'none';
                setSyncControlsVisible(false, false);
                body.style.display = 'flex';
                body.textContent = '';
                const emptyMsg = document.createElement('div');
                emptyMsg.className = 'ytm-tp-hint';
                emptyMsg.textContent = 'Nie znaleziono tekstu (LRCLIB / NetEase / Lyrics.ovh).';
                body.appendChild(emptyMsg);
            } else {
                tabPane.classList.remove('ytm-inline-lyrics-active');
                host.style.display = 'none';
            }
            host.dataset.renderSig = '';
            lyricsState.inlineLineEls = [];
            return;
        }

        host.style.display = 'block';
        toggleOrigBtn.style.display = hasNativeStatic ? 'inline-block' : 'none';

        if (lyricsState.inlineShowNative && hasNativeStatic) {
            tabPane.classList.remove('ytm-inline-lyrics-active');
            badge.textContent = 'Oryginalny tekst YouTube';
            toggleOrigBtn.textContent = 'Włącz karaoke (LRCLIB)';
            setSyncControlsVisible(false, false);
            body.style.display = 'none';
            host.dataset.renderSig = `native|${lyricsState.trackKey}`;
            lyricsState.inlineLineEls = [];
            syncLyricPreciseTimer();
            return;
        }

        tabPane.classList.add('ytm-inline-lyrics-active');
        const srcTag = lyricsState.sourceLabel || 'LRCLIB';
        badge.textContent = lyricsState.isSynced ? `Zsynchronizowany tekst (${srcTag})` : `Tekst (${srcTag})`;
        toggleOrigBtn.textContent = 'Oryginał YT';
        setSyncControlsVisible(lyricsState.isSynced, lyricsState.isSynced && lyricsState.variants.length > 1);
        body.style.display = 'flex';

        const nextSig = `karaoke|${lyricsState.trackKey}|${lyricsState.variantIndex}|${lyricsState.lines.length}|${lyricsState.isSynced}`;
        if (host.dataset.renderSig !== nextSig || lyricsState.inlineLineEls.length !== lyricsState.lines.length) {
            body.textContent = '';
            lyricsState.inlineLineEls = buildLyricLineNodes(body, 'ytm-inline-lyric-line');
            host.dataset.renderSig = nextSig;
            const videoEl = getMainVideo();
            if (videoEl && lyricsState.isSynced) {
                lyricsState.activeIndex = -1;
                syncActiveLyricLine(videoEl.currentTime);
            }
        }
        syncLyricPreciseTimer();
    }

    function syncInlineLyricsHost() {
        const ctx = getInlineLyricsContext();
        if (!ctx || !ctx.isSelected || !ctx.tabPane) {
            clearInlineLyricsActiveState(ctx ? ctx.playerPage : document.querySelector('ytmusic-player-page'));
            syncLyricPreciseTimer();
            return;
        }
        loadLyricsForCurrentTrack();
    }

    function renderLyricsContent(statusMessage) {
        lyricsState.statusMessage = statusMessage || '';
        lyricsState.activeIndex = -1;

        if (lyricsState.open) {
            const drawer = ensureLyricsDrawer();
            const songEl = drawer.querySelector('.ytm-lyrics-song');
            const artistEl = drawer.querySelector('.ytm-lyrics-artist');
            const body = drawer.querySelector('.ytm-lyrics-body');
            if (songEl) songEl.textContent = currentTrackMeta.title || 'Brak utworu';
            if (artistEl) artistEl.textContent = currentTrackMeta.artist || '';

            body.textContent = '';
            lyricsState.drawerLineEls = [];

            if (statusMessage) {
                const msg = document.createElement('div');
                msg.className = 'ytm-tp-hint';
                msg.textContent = statusMessage;
                body.appendChild(msg);
            } else if (!lyricsState.lines.length) {
                const empty = document.createElement('div');
                empty.className = 'ytm-tp-hint';
                empty.textContent = 'Nie znaleziono tekstu (LRCLIB / NetEase / Lyrics.ovh).';
                body.appendChild(empty);
            } else {
                lyricsState.drawerLineEls = buildLyricLineNodes(body, 'ytm-lyric-line');
            }
        } else {
            lyricsState.drawerLineEls = [];
        }

        renderInlineLyricsIntoTab();

        if (lyricsState.isSynced && lyricsState.lines.length > 0) {
            const videoEl = getMainVideo();
            if (videoEl) {
                syncActiveLyricLine(videoEl.currentTime);
            }
        }
    }

    function syncActiveLyricLine(currentSec) {
        if ((!lyricsState.open && !isInlineLyricsVisible()) || !lyricsState.isSynced || !lyricsState.lines.length) return;
        const adjustedSec = currentSec + getCurrentLyricOffsetSec();
        let idx = -1;
        for (let i = 0; i < lyricsState.lines.length; i++) {
            if (adjustedSec >= lyricsState.lines[i].time) {
                idx = i;
            } else {
                break;
            }
        }
        if (idx === lyricsState.activeIndex) return;

        const prevIdx = lyricsState.activeIndex;
        lyricsState.activeIndex = idx;

        if (prevIdx >= 0) {
            if (lyricsState.drawerLineEls[prevIdx]) lyricsState.drawerLineEls[prevIdx].classList.remove('active');
            if (lyricsState.inlineLineEls[prevIdx]) lyricsState.inlineLineEls[prevIdx].classList.remove('active');
        }
        if (idx >= 0) {
            if (lyricsState.open && lyricsState.drawerLineEls[idx]) {
                const el = lyricsState.drawerLineEls[idx];
                el.classList.add('active');
                scrollLyricLineIntoView(el);
            }
            if (lyricsState.inlineLineEls[idx] && lyricsState.inlineLineEls[idx].isConnected) {
                const inlineEl = lyricsState.inlineLineEls[idx];
                inlineEl.classList.add('active');
                scrollLyricLineIntoView(inlineEl);
            }
        }
    }

    function getPlaybackDurationSeconds(videoEl) {
        if (videoEl && Number.isFinite(videoEl.duration) && videoEl.duration > 10) {
            return Math.round(videoEl.duration);
        }
        const timeInfo = document.querySelector('ytmusic-player-bar .time-info');
        if (timeInfo && timeInfo.textContent && timeInfo.textContent.includes('/')) {
            const parts = timeInfo.textContent.split('/');
            const durParts = (parts[1] || '').trim().split(':').map(Number);
            if (durParts.length >= 2 && durParts.every((n) => Number.isFinite(n))) {
                const total = durParts.length === 3
                    ? durParts[0] * 3600 + durParts[1] * 60 + durParts[2]
                    : durParts[0] * 60 + durParts[1];
                if (total > 10) return Math.round(total);
            }
        }
        return 0;
    }

    function normalizeLyricMatchText(str) {
        return String(str || '')
            .toLowerCase()
            .replace(/[\(\[\{].*?[\)\]\}]/g, ' ')
            .replace(/[^\p{L}\p{N}]+/gu, ' ')
            .trim();
    }

    function computeLyricsTimingSig(parsed) {
        if (!Array.isArray(parsed) || parsed.length === 0) return '';
        const step = Math.max(1, Math.floor(parsed.length / 6));
        const sample = [];
        for (let i = 0; i < parsed.length && sample.length < 6; i += step) {
            sample.push(Math.round(parsed[i].time));
        }
        return sample.join(',');
    }

    function collectLrclibCandidates(candidates, cleanArtist, cleanTitle, albumName, targetDur) {
        if (!Array.isArray(candidates) || candidates.length === 0) return { syncedList: [], bestPlain: null };
        const normTitle = normalizeLyricMatchText(cleanTitle);
        const normArtist = normalizeLyricMatchText(cleanArtist);
        const normAlbum = normalizeLyricMatchText(albumName);

        const scoredSynced = [];
        let bestPlain = null;
        let bestPlainScore = -999999;

        for (const c of candidates) {
            if (!c || (!c.syncedLyrics && !c.plainLyrics)) continue;
            const cTitle = normalizeLyricMatchText(c.trackName);
            const cArtist = normalizeLyricMatchText(c.artistName);
            const cAlbum = normalizeLyricMatchText(c.albumName);
            let score = 0;

            if (normTitle && cTitle === normTitle) score += 260;
            else if (normTitle && cTitle && (cTitle.includes(normTitle) || normTitle.includes(cTitle))) score += 90;

            if (normArtist && cArtist === normArtist) score += 160;
            else if (normArtist && cArtist && (cArtist.includes(normArtist) || normArtist.includes(cArtist))) score += 70;

            if (normAlbum && cAlbum) {
                if (cAlbum === normAlbum) score += 120;
                else if (cAlbum.includes(normAlbum) || normAlbum.includes(cAlbum)) score += 60;
            }

            const cDur = Number(c.duration);
            const hasDur = targetDur > 0 && Number.isFinite(cDur) && cDur > 0;
            const diff = hasDur ? Math.abs(cDur - targetDur) : Infinity;
            if (hasDur) {
                if (diff <= 2) score += 360;
                else if (diff <= 5) score += 240;
                else if (diff <= 10) score += 120;
                else if (diff <= 20) score -= Math.round(diff * 4);
                else score -= Math.min(900, Math.round(diff * 12));
            }

            if (c.syncedLyrics && c.syncedLyrics.trim()) {
                if (!hasDur || diff <= 35) {
                    const parsed = parseLrcText(c.syncedLyrics);
                    if (parsed.length > 0) {
                        scoredSynced.push({
                            score,
                            diff,
                            id: c.id || 0,
                            sig: computeLyricsTimingSig(parsed),
                            lines: parsed,
                            isSynced: true
                        });
                    }
                }
            }
            if (c.plainLyrics && c.plainLyrics.trim() && score > bestPlainScore) {
                bestPlainScore = score;
                bestPlain = c;
            }
        }

        scoredSynced.sort((a, b) => (b.score - a.score) || (a.diff - b.diff));
        const deduped = [];
        const seenSigs = new Set();
        for (const item of scoredSynced) {
            if (seenSigs.has(item.sig)) continue;
            seenSigs.add(item.sig);
            deduped.push({ sig: item.sig, lines: item.lines, isSynced: true, id: item.id, source: 'LRCLIB' });
            if (deduped.length >= 6) break;
        }
        return { syncedList: deduped, bestPlain };
    }

    function cleanNetEaseLrcLines(rawLrc) {
        if (typeof rawLrc !== 'string' || !rawLrc.trim()) return [];
        const normalized = rawLrc.replace(/\[(\d{1,3}:\d{2}(?:\.\d{1,3})?)(?:-\d+)?\]/g, '[$1]');
        const parsed = parseLrcText(normalized);
        const creditRe = /^(?:作词|作曲|编曲|制作人|混音|母带|录音|监制|发行|和声|吉他|贝斯|鼓|弦乐|统筹|企划|出品|词|曲)\s*[:：]|^by\s+/i;
        return parsed.filter((line) => line.text && !creditRe.test(line.text.trim()));
    }

    async function fetchNetEaseLyricsVariants(cleanArtist, cleanTitle, targetDur) {
        const q = cleanArtist ? `${cleanArtist} ${cleanTitle}` : cleanTitle;
        const searchUrl = `https://music.163.com/api/search/get?s=${encodeURIComponent(q)}&type=1&limit=6`;
        const sr = await ipcRenderer.invoke('ytm-fetch-json', searchUrl).catch(() => null);
        const songs = sr && sr.ok && sr.data && sr.data.result && Array.isArray(sr.data.result.songs)
            ? sr.data.result.songs
            : [];
        if (!songs.length) return [];

        const normTitle = normalizeLyricMatchText(cleanTitle);
        const normArtist = normalizeLyricMatchText(cleanArtist);
        const scoredSongs = [];

        for (const song of songs) {
            if (!song || !song.id) continue;
            const sTitle = normalizeLyricMatchText(song.name);
            const sArtists = Array.isArray(song.artists) ? song.artists.map((a) => normalizeLyricMatchText(a && a.name)).filter(Boolean) : [];
            const titleExact = Boolean(normTitle && sTitle === normTitle);
            const titlePartial = Boolean(normTitle && sTitle && (sTitle.includes(normTitle) || normTitle.includes(sTitle)));
            if (!titleExact && !titlePartial) continue;

            const artistExact = Boolean(normArtist && sArtists.some((a) => a === normArtist));
            const artistPartial = Boolean(normArtist && sArtists.some((a) => a && (a.includes(normArtist) || normArtist.includes(a))));
            if (normArtist && !artistExact && !artistPartial) continue;

            const sDur = Number(song.duration) > 0 ? Number(song.duration) / 1000 : 0;
            const diff = targetDur > 0 && sDur > 0 ? Math.abs(sDur - targetDur) : Infinity;
            if (targetDur > 0 && sDur > 0 && diff > 30) continue;

            let score = (titleExact ? 260 : 90) + (artistExact ? 160 : (artistPartial ? 70 : 0));
            if (targetDur > 0 && sDur > 0) {
                if (diff <= 3) score += 320;
                else if (diff <= 8) score += 180;
                else score -= Math.round(diff * 5);
            }
            scoredSongs.push({ id: song.id, score, diff });
        }

        scoredSongs.sort((a, b) => (b.score - a.score) || (a.diff - b.diff));
        const out = [];
        const seenSigs = new Set();
        for (const cand of scoredSongs.slice(0, 2)) {
            const lyrUrl = `https://music.163.com/api/song/lyric?os=pc&id=${cand.id}&lv=1`;
            const lr = await ipcRenderer.invoke('ytm-fetch-json', lyrUrl).catch(() => null);
            const rawLrc = lr && lr.ok && lr.data && lr.data.lrc && typeof lr.data.lrc.lyric === 'string'
                ? lr.data.lrc.lyric
                : '';
            if (!rawLrc) continue;
            const lines = cleanNetEaseLrcLines(rawLrc);
            if (lines.length < 4) continue;
            const sig = computeLyricsTimingSig(lines);
            if (!sig || seenSigs.has(sig)) continue;
            seenSigs.add(sig);
            out.push({ sig, lines, isSynced: true, id: cand.id, source: 'NetEase' });
        }
        return out;
    }

    async function fetchLyricsOvhPlain(cleanArtist, cleanTitle) {
        if (!cleanArtist || !cleanTitle) return [];
        const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(cleanArtist)}/${encodeURIComponent(cleanTitle)}`;
        const r = await ipcRenderer.invoke('ytm-fetch-json', url).catch(() => null);
        const raw = r && r.ok && r.data && typeof r.data.lyrics === 'string' ? r.data.lyrics : '';
        if (!raw.trim()) return [];
        const cleaned = raw
            .replace(/\r\n/g, '\n')
            .split('\n')
            .map((l) => l.trim())
            .filter((l, idx) => Boolean(l) && !(idx === 0 && /^paroles de la chanson/i.test(l)));
        return cleaned.length >= 3 ? cleaned.map((text) => ({ time: 0, text })) : [];
    }

    async function loadLyricsForCurrentTrack() {
        if (!lyricsState.open && !isInlineLyricsVisible()) return;
        const rawTitle = (currentTrackMeta.title || '').trim();
        const rawArtist = (currentTrackMeta.artist || '').replace(/Nieznany wykonawca/i, '').trim();
        const rawAlbum = (currentTrackMeta.album || '').trim();
        if (!rawTitle) {
            renderLyricsContent('Odtwórz utwór, aby pobrać tekst.');
            return;
        }
        const cleanTitle = rawTitle
            .replace(/\s*[\(\[](?:official|lyric|audio|video|hd|4k|hq|visualizer|remaster(?:ed)?).*?[\)\]]/gi, '')
            .replace(/\s*[\(\[](?:feat\.?|ft\.?)\s+[^\)\]]+[\)\]]/gi, '')
            .trim() || rawTitle;
        const cleanArtist = rawArtist
            .split(',')[0]
            .replace(/\s*-\s*topic$/i, '')
            .replace(/\s*vevo$/i, '')
            .trim();
        const videoEl = getMainVideo();
        const targetDur = getPlaybackDurationSeconds(videoEl);
        const durBucket = targetDur > 0 ? Math.round(targetDur / 10) : 0;
        const key = `${cleanArtist}|${cleanTitle}|${durBucket}`;
        if (key === lyricsState.trackKey && !lyricsState.statusMessage) {
            if (lyricsState.open && lyricsState.drawerLineEls.length !== lyricsState.lines.length) {
                renderLyricsContent();
            } else {
                renderInlineLyricsIntoTab();
            }
            return;
        }
        lyricsState.trackKey = key;

        if (lyricsCache.has(key)) {
            const cached = lyricsCache.get(key);
            const variants = Array.isArray(cached.variants) ? cached.variants : [];
            const savedSig = lyricsVariantMap[key] || '';
            const prefIdx = savedSig ? variants.findIndex((v) => v.sig === savedSig) : 0;
            const chosenIdx = prefIdx >= 0 ? prefIdx : 0;
            lyricsState.variants = variants;
            lyricsState.variantIndex = chosenIdx;
            if (variants[chosenIdx]) {
                lyricsState.lines = variants[chosenIdx].lines;
                lyricsState.isSynced = variants[chosenIdx].isSynced;
                lyricsState.sourceLabel = variants[chosenIdx].source || cached.sourceLabel || 'LRCLIB';
            } else {
                lyricsState.lines = cached.lines || [];
                lyricsState.isSynced = Boolean(cached.isSynced);
                lyricsState.sourceLabel = cached.sourceLabel || 'LRCLIB';
            }
            renderLyricsContent();
            syncLyricPreciseTimer();
            return;
        }

        lyricsState.variants = [];
        lyricsState.variantIndex = 0;
        renderLyricsContent('Pobieranie zsynchronizowanego tekstu...');
        try {
            const rawCandidates = [];
            if (cleanArtist) {
                const durParam = targetDur > 0 ? `&duration=${targetDur}` : '';
                const urlGet = `https://lrclib.net/api/get?artist_name=${encodeURIComponent(cleanArtist)}&track_name=${encodeURIComponent(cleanTitle)}${durParam}`;
                const urlFieldSearch = `https://lrclib.net/api/search?artist_name=${encodeURIComponent(cleanArtist)}&track_name=${encodeURIComponent(cleanTitle)}`;
                const [r1, rField] = await Promise.all([
                    ipcRenderer.invoke('ytm-fetch-json', urlGet).catch(() => null),
                    ipcRenderer.invoke('ytm-fetch-json', urlFieldSearch).catch(() => null)
                ]);
                if (r1 && r1.ok && r1.data) rawCandidates.push(r1.data);
                if (rField && rField.ok && Array.isArray(rField.data)) rawCandidates.push(...rField.data);
            }

            let { syncedList, bestPlain } = collectLrclibCandidates(rawCandidates, cleanArtist, cleanTitle, rawAlbum, targetDur);

            if (syncedList.length === 0) {
                const q = cleanArtist ? `${cleanArtist} ${cleanTitle}` : cleanTitle;
                const urlSearch = `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`;
                const r2 = await ipcRenderer.invoke('ytm-fetch-json', urlSearch);
                if (r2 && r2.ok && Array.isArray(r2.data) && r2.data.length > 0) {
                    const broad = collectLrclibCandidates(r2.data, cleanArtist, cleanTitle, rawAlbum, targetDur);
                    syncedList = broad.syncedList;
                    if (!bestPlain) bestPlain = broad.bestPlain;
                }
            }

            let parsed = [];
            let isSynced = false;
            let chosenIdx = 0;
            let sourceLabel = 'LRCLIB';

            if (syncedList.length === 0) {
                const neVariants = await fetchNetEaseLyricsVariants(cleanArtist, cleanTitle, targetDur);
                if (neVariants.length > 0) {
                    syncedList = neVariants;
                }
            }

            if (syncedList.length > 0) {
                const savedSig = lyricsVariantMap[key] || '';
                const prefIdx = savedSig ? syncedList.findIndex((v) => v.sig === savedSig) : 0;
                chosenIdx = prefIdx >= 0 ? prefIdx : 0;
                parsed = syncedList[chosenIdx].lines;
                isSynced = true;
                sourceLabel = syncedList[chosenIdx].source || 'LRCLIB';
            } else if (bestPlain && bestPlain.plainLyrics) {
                parsed = bestPlain.plainLyrics.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((text) => ({ time: 0, text }));
                sourceLabel = 'LRCLIB';
            } else if (cleanArtist) {
                const ovhLines = await fetchLyricsOvhPlain(cleanArtist, cleanTitle);
                if (ovhLines.length > 0) {
                    parsed = ovhLines;
                    sourceLabel = 'Lyrics.ovh';
                }
            }

            if (lyricsCache.size >= 12) {
                lyricsCache.delete(lyricsCache.keys().next().value);
            }
            lyricsCache.set(key, { lines: parsed, isSynced, variants: syncedList, sourceLabel });

            if (lyricsState.trackKey === key) {
                lyricsState.variants = syncedList;
                lyricsState.variantIndex = chosenIdx;
                lyricsState.lines = parsed;
                lyricsState.isSynced = isSynced;
                lyricsState.sourceLabel = sourceLabel;
                renderLyricsContent();
                syncLyricPreciseTimer();
            }
        }
        catch (_err) {
            if (lyricsState.trackKey === key) {
                lyricsState.variants = [];
                lyricsState.variantIndex = 0;
                lyricsState.lines = [];
                lyricsState.isSynced = false;
                renderLyricsContent('Błąd pobierania tekstu.');
                syncLyricPreciseTimer();
            }
        }
    }

    function toggleLyricsDrawer(forceOpen) {
        const drawer = ensureLyricsDrawer();
        const next = typeof forceOpen === 'boolean' ? forceOpen : !lyricsState.open;
        lyricsState.open = next;
        drawer.classList.toggle('open', next);
        const btn = document.getElementById('ytm-lyrics-btn');
        if (btn) btn.classList.toggle('active', next);
        if (next) {
            loadLyricsForCurrentTrack();
        }
        syncLyricPreciseTimer();
    }

    // Szybki filtr kolejki, True Shuffle (kolejność CSS bez psucia Polymer) oraz filtr playlist
    let lastTrueShuffleAdvanceTs = 0;

    function clearTrueShuffle(contents) {
        if (!contents) return;
        delete contents.dataset.ytmTrueShuffle;
        Array.from(contents.children).forEach((el) => {
            if (el && el.style) el.style.order = '';
        });
        const shuffleBtn = document.getElementById('ytm-true-shuffle-btn');
        const resetBtn = document.getElementById('ytm-true-shuffle-reset');
        if (shuffleBtn) shuffleBtn.classList.remove('active');
        if (resetBtn) resetBtn.style.display = 'none';
    }

    function applyTrueShuffleQueue(contents) {
        if (!contents) return;
        const items = Array.from(contents.children).filter((el) => el.tagName === 'YTMUSIC-PLAYER-QUEUE-ITEM');
        if (items.length < 2) {
            showToast('Za mało utworów w kolejce');
            return;
        }
        contents.style.display = 'flex';
        contents.style.flexDirection = 'column';
        const selected = items.find((el) => el.hasAttribute('selected')) || null;
        const pool = items.filter((el) => el !== selected);
        for (let i = pool.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            const tmp = pool[i];
            pool[i] = pool[j];
            pool[j] = tmp;
        }
        if (selected) selected.style.order = '0';
        pool.forEach((el, idx) => {
            el.style.order = String(idx + 1);
        });
        contents.dataset.ytmTrueShuffle = '1';
        const shuffleBtn = document.getElementById('ytm-true-shuffle-btn');
        const resetBtn = document.getElementById('ytm-true-shuffle-reset');
        if (shuffleBtn) shuffleBtn.classList.add('active');
        if (resetBtn) resetBtn.style.display = 'inline-block';
        showToast('Przetasowano kolejkę (True Shuffle)');
    }

    function advanceTrueShuffledTrack() {
        const contents = document.querySelector('ytmusic-player-page #side-panel ytmusic-player-queue #contents, ytmusic-player-queue #contents');
        if (!contents || contents.dataset.ytmTrueShuffle !== '1') return false;
        const now = Date.now();
        if (now - lastTrueShuffleAdvanceTs < 900) return false;

        const items = Array.from(contents.children).filter((el) => el.tagName === 'YTMUSIC-PLAYER-QUEUE-ITEM' && el.style.display !== 'none');
        if (items.length < 2 || !items.some((el) => el.style.order !== '')) return false;
        items.sort((a, b) => (Number(a.style.order) || 0) - (Number(b.style.order) || 0));
        const curIdx = items.findIndex((el) => el.hasAttribute('selected'));
        const nextIdx = curIdx >= 0 ? (curIdx + 1) % items.length : 0;
        const targetItem = items[nextIdx];
        if (!targetItem) return false;
        const playTarget = targetItem.querySelector('ytmusic-play-button-renderer, #thumbnail, .song-title');
        if (!playTarget) return false;
        lastTrueShuffleAdvanceTs = now;
        playTarget.click();
        return true;
    }

    document.addEventListener('click', (e) => {
        const nextBtn = e.target && e.target.closest ? e.target.closest('ytmusic-player-bar .next-button') : null;
        if (!nextBtn) return;
        const contents = document.querySelector('ytmusic-player-page #side-panel ytmusic-player-queue #contents, ytmusic-player-queue #contents');
        if (contents && contents.dataset.ytmTrueShuffle === '1') {
            if (advanceTrueShuffledTrack()) {
                e.preventDefault();
                e.stopPropagation();
                e.stopImmediatePropagation();
            }
        }
    }, true);

    function filterContainerChildren(contents, tagName, query, countBadge) {
        if (!contents) return;
        const q = String(query || '').trim().toLowerCase();
        let shown = 0;
        let total = 0;
        Array.from(contents.children).forEach((el) => {
            if (!el || el.tagName !== tagName) return;
            total += 1;
            const match = !q || (el.textContent || '').toLowerCase().includes(q);
            el.style.display = match ? '' : 'none';
            if (match) shown += 1;
        });
        if (countBadge) {
            countBadge.textContent = q ? `${shown}/${total}` : '';
        }
    }

    function ensureQueueAndPlaylistTools() {
        const queue = document.querySelector('ytmusic-player-page #side-panel ytmusic-player-queue, ytmusic-player-queue');
        if (queue) {
            const contents = queue.querySelector('#contents');
            if (contents && !queue.querySelector('#ytm-queue-tools')) {
                const bar = document.createElement('div');
                bar.id = 'ytm-queue-tools';

                const input = document.createElement('input');
                input.id = 'ytm-queue-filter-input';
                input.type = 'text';
                input.className = 'ytm-inline-filter-input';
                input.placeholder = 'Filtruj kolejkę...';
                input.addEventListener('input', () => {
                    filterContainerChildren(contents, 'YTMUSIC-PLAYER-QUEUE-ITEM', input.value, null);
                });

                const shuffleBtn = document.createElement('button');
                shuffleBtn.id = 'ytm-true-shuffle-btn';
                shuffleBtn.type = 'button';
                shuffleBtn.className = 'ytm-tool-mini-btn';
                shuffleBtn.title = 'Prawdziwe losowanie kolejki (CSS order)';
                shuffleBtn.textContent = '🔀 Tasuj';
                shuffleBtn.addEventListener('click', () => applyTrueShuffleQueue(contents));

                const resetBtn = document.createElement('button');
                resetBtn.id = 'ytm-true-shuffle-reset';
                resetBtn.type = 'button';
                resetBtn.className = 'ytm-tool-mini-btn';
                resetBtn.title = 'Przywróć pierwotną kolejność';
                resetBtn.textContent = '✕';
                resetBtn.style.display = contents.dataset.ytmTrueShuffle === '1' ? 'inline-block' : 'none';
                resetBtn.addEventListener('click', () => {
                    clearTrueShuffle(contents);
                    showToast('Przywrócono kolejność kolejki');
                });

                bar.appendChild(input);
                bar.appendChild(shuffleBtn);
                bar.appendChild(resetBtn);
                bar.style.order = '-10';
                contents.insertBefore(bar, contents.firstChild);
            } else if (contents) {
                const input = queue.querySelector('#ytm-queue-filter-input');
                if (input && input.value.trim()) {
                    filterContainerChildren(contents, 'YTMUSIC-PLAYER-QUEUE-ITEM', input.value, null);
                }
            }
        }

        const playlistShelf = document.querySelector('ytmusic-browse-response ytmusic-playlist-shelf-renderer');
        if (playlistShelf) {
            const pContents = playlistShelf.querySelector('#contents');
            let pTools = playlistShelf.querySelector('#ytm-playlist-tools');
            if (pContents && !pTools) {
                pTools = document.createElement('div');
                pTools.id = 'ytm-playlist-tools';
                pTools.dataset.route = window.location.href;

                const pInput = document.createElement('input');
                pInput.id = 'ytm-playlist-filter-input';
                pInput.type = 'text';
                pInput.className = 'ytm-inline-filter-input';
                pInput.placeholder = 'Filtruj utwory na playliście...';

                const countSpan = document.createElement('span');
                countSpan.className = 'ytm-stat-meta';

                pInput.addEventListener('input', () => {
                    filterContainerChildren(pContents, 'YTMUSIC-RESPONSIVE-LIST-ITEM-RENDERER', pInput.value, countSpan);
                });

                pTools.appendChild(pInput);
                pTools.appendChild(countSpan);
                pContents.insertBefore(pTools, pContents.firstChild);
            } else if (pContents && pTools) {
                const pInput = pTools.querySelector('#ytm-playlist-filter-input');
                const countSpan = pTools.querySelector('.ytm-stat-meta');
                if (pTools.dataset.route !== window.location.href) {
                    pTools.dataset.route = window.location.href;
                    if (pInput) pInput.value = '';
                    filterContainerChildren(pContents, 'YTMUSIC-RESPONSIVE-LIST-ITEM-RENDERER', '', countSpan);
                } else if (pInput && pInput.value.trim()) {
                    filterContainerChildren(pContents, 'YTMUSIC-RESPONSIVE-LIST-ITEM-RENDERER', pInput.value, countSpan);
                }
            }
        }
    }

    // Podpięcie pojedynczego timeupdate na <video> (SponsorBlock + Karaoke)
    let boundFeatureVideo = null;
    function onFeatureTimeUpdate() {
        const v = boundFeatureVideo;
        if (!v) return;
        const cur = v.currentTime;
        if (pendingResumeSeek && currentTrackMeta && currentTrackMeta.videoId === pendingResumeSeek.videoId) {
            const targetTime = pendingResumeSeek.time;
            pendingResumeSeek = null;
            if (Number.isFinite(v.duration) && v.duration > targetTime + 3 && cur < 3) {
                v.currentTime = targetTime;
                showToast('Wznowiono ostatni utwór');
                return;
            }
        }
        if (currentTheme.sponsorBlockEnabled && activeSponsorSegments.length > 0) {
            const now = Date.now();
            if (now - lastSponsorSkipTs > 1500) {
                for (const seg of activeSponsorSegments) {
                    if (cur >= seg.start && cur < seg.end - 0.35) {
                        lastSponsorSkipTs = now;
                        v.currentTime = seg.end;
                        showToast(`Pominięto fragment (${seg.cat})`);
                        break;
                    }
                }
            }
        }
        if (lyricsState.open || isInlineLyricsVisible()) {
            syncActiveLyricLine(cur);
        }
        if (currentTheme.crossfadeEnabled && Number.isFinite(v.duration) && v.duration > 15 && !isFadingOut && !v.paused && !v.muted) {
            const cfSec = Math.max(1, Math.min(4, Number(currentTheme.crossfadeSec) || 2));
            const rem = v.duration - cur;
            if (rem <= cfSec && rem > 0.04) {
                if (!isCrossfadingOut) {
                    crossfadeBaseVol = v.volume > 0.02 ? v.volume : (savedPreFadeVolume !== null ? savedPreFadeVolume : 0.5);
                    isCrossfadingOut = true;
                }
                const ratio = Math.max(0.01, rem / cfSec);
                v.volume = Math.max(0.01, Math.min(1, crossfadeBaseVol * ratio));
            } else if (isCrossfadingOut && rem > cfSec + 0.5) {
                const restoreVol = crossfadeBaseVol !== null ? crossfadeBaseVol : (savedPreFadeVolume !== null ? savedPreFadeVolume : 0.5);
                isCrossfadingOut = false;
                crossfadeBaseVol = null;
                v.volume = restoreVol;
            }
        } else if (isCrossfadingOut && !currentTheme.crossfadeEnabled) {
            const restoreVol = crossfadeBaseVol !== null ? crossfadeBaseVol : (savedPreFadeVolume !== null ? savedPreFadeVolume : 0.5);
            isCrossfadingOut = false;
            crossfadeBaseVol = null;
            v.volume = restoreVol;
        }
        if (Number.isFinite(v.duration) && v.duration > 6 && cur >= v.duration - 0.38) {
            advanceTrueShuffledTrack();
        }
    }
    function onFeaturePlay() {
        const v = boundFeatureVideo;
        if (!v) return;
        if (!v.muted && v.volume > 0.001) {
            pausedByMute = false;
        }
        if (isCrossfadingOut && crossfadeBaseVol !== null) {
            const targetVol = crossfadeBaseVol;
            const cfMs = Math.round(Math.max(400, Math.min(2000, (Number(currentTheme.crossfadeSec) || 2) * 550)));
            isCrossfadingOut = false;
            crossfadeBaseVol = null;
            fadeInVideo(v, targetVol, cfMs);
            return;
        }
        fadeInVideo(v);
    }
    function onFeatureVolumeChange() {
        const v = boundFeatureVideo;
        if (!v || isFadingOut || isCrossfadingOut || fadeRafId) return;
        if (v.volume > 0.02) {
            savedPreFadeVolume = v.volume;
        }
        if (currentTheme.autoPauseOnMute) {
            const isMutedNow = v.muted || v.volume <= 0.001;
            if (isMutedNow && !v.paused && !v.ended) {
                pausedByMute = true;
                v.pause();
                showToast('Auto-pauza (wyciszono)');
            } else if (!isMutedNow && v.paused && pausedByMute) {
                pausedByMute = false;
                v.play().catch(() => {});
            }
        }
    }
    function onFeatureEnded() {
        if (sleepState.active && sleepState.mode === 'track_end') {
            executeSleepTimerAction();
        }
    }
    function onFeatureLoadedMetadata() {
        const v = boundFeatureVideo;
        if (v && isCrossfadingOut && crossfadeBaseVol !== null && Number.isFinite(v.duration) && v.duration > 15 && v.currentTime < 2) {
            const targetVol = crossfadeBaseVol;
            const cfMs = Math.round(Math.max(400, Math.min(2000, (Number(currentTheme.crossfadeSec) || 2) * 550)));
            isCrossfadingOut = false;
            crossfadeBaseVol = null;
            fadeInVideo(v, targetVol, cfMs);
        }
        if (lyricsState.open || isInlineLyricsVisible()) {
            loadLyricsForCurrentTrack();
        }
    }
    function ensureVideoFeatureBinding(videoEl) {
        const v = videoEl || getMainVideo();
        if (!v) return;
        syncAudioEngine(v);
        if (pendingResumeSeek && currentTrackMeta && currentTrackMeta.videoId === pendingResumeSeek.videoId) {
            const targetTime = pendingResumeSeek.time;
            if (Number.isFinite(v.duration) && v.duration > targetTime + 3 && v.currentTime < 3) {
                pendingResumeSeek = null;
                v.currentTime = targetTime;
                showToast('Wznowiono ostatni utwór');
            }
        }
        if (v === boundFeatureVideo) return;
        if (boundFeatureVideo) {
            boundFeatureVideo.removeEventListener('timeupdate', onFeatureTimeUpdate);
            boundFeatureVideo.removeEventListener('play', onFeaturePlay);
            boundFeatureVideo.removeEventListener('volumechange', onFeatureVolumeChange);
            boundFeatureVideo.removeEventListener('ended', onFeatureEnded);
            boundFeatureVideo.removeEventListener('loadedmetadata', onFeatureLoadedMetadata);
        }
        boundFeatureVideo = v;
        v.addEventListener('timeupdate', onFeatureTimeUpdate);
        v.addEventListener('play', onFeaturePlay);
        v.addEventListener('volumechange', onFeatureVolumeChange);
        v.addEventListener('ended', onFeatureEnded);
        v.addEventListener('loadedmetadata', onFeatureLoadedMetadata);
    }

    function performMemoryTrim(level = 'soft') {
        const isHard = level === 'hard';
        try {
            if (isHard) {
                lyricsCache.clear();
                sponsorCache.clear();
            } else {
                const keepLyricKey = lyricsState && lyricsState.trackKey ? lyricsState.trackKey : '';
                for (const k of Array.from(lyricsCache.keys())) {
                    if (k !== keepLyricKey) lyricsCache.delete(k);
                }
                for (const k of Array.from(sponsorCache.keys())) {
                    if (k !== activeSponsorVideoId) sponsorCache.delete(k);
                }
            }
        }
        catch (_err) {}

        if (ytmCachedPlayerEl && !ytmCachedPlayerEl.isConnected) {
            ytmCachedPlayerEl = null;
        }
        if (cachedMarqueeWrapper && !cachedMarqueeWrapper.isConnected) {
            cachedMarqueeWrapper = null;
        }
        if (boundFeatureVideo && !boundFeatureVideo.isConnected) {
            try {
                boundFeatureVideo.removeEventListener('timeupdate', onFeatureTimeUpdate);
                boundFeatureVideo.removeEventListener('play', onFeaturePlay);
                boundFeatureVideo.removeEventListener('volumechange', onFeatureVolumeChange);
                boundFeatureVideo.removeEventListener('ended', onFeatureEnded);
                boundFeatureVideo.removeEventListener('loadedmetadata', onFeatureLoadedMetadata);
            }
            catch (_err) {}
            boundFeatureVideo = null;
        }

        if (isHard || document.hidden || !currentTheme.ambientBg) {
            ambientLoadToken += 1;
            if (pendingAmbientImg) {
                pendingAmbientImg.onload = null;
                pendingAmbientImg.onerror = null;
                pendingAmbientImg.src = '';
                pendingAmbientImg = null;
            }
            if (isHard || document.hidden) {
                ambientImgObj = null;
                lastAmbientKey = '';
            }
        }

        if (document.hidden || !currentTheme.visualizerEnabled) {
            stopVisualizerLoop(true);
        }

        if (Array.isArray(recentSessionTracks) && recentSessionTracks.length > 10) {
            recentSessionTracks.splice(0, recentSessionTracks.length - 10);
        }

        listeningStats.artists = pruneStatsBucket(listeningStats.artists, isHard ? 180 : 200);
        listeningStats.tracks = pruneStatsBucket(listeningStats.tracks, isHard ? 180 : 200);
        if (Array.isArray(listeningStats.recentHistory) && listeningStats.recentHistory.length > 20) {
            listeningStats.recentHistory = listeningStats.recentHistory.slice(0, 20);
        }

        if (isHard) {
            flushListeningTime(true);
        }
    }

    ipcRenderer.on('ytm-memory-trim', (_event, payload) => {
        const level = payload && payload.level === 'hard' ? 'hard' : 'soft';
        performMemoryTrim(level);
    });

    // Odbieranie akcji z paska zadań Windows / Tray / Globalnych skrótów
    ipcRenderer.on('ytm-media-action', (_event, action) => {
        if (action === 'toggle') {
            const btn = document.querySelector('ytmusic-player-bar .play-pause-button, ytmusic-player-bar #play-pause-button');
            const v = getMainVideo();
            if (v && !v.paused && currentTheme.smoothFade) {
                fadeOutAndPause(v, () => {
                    if (btn) btn.click();
                    else v.pause();
                });
            } else if (btn) {
                btn.click();
            } else if (v) {
                v.paused ? v.play().catch(() => {}) : v.pause();
            }
        } else if (action === 'next') {
            const btn = document.querySelector('ytmusic-player-bar .next-button');
            if (btn) btn.click();
        } else if (action === 'prev') {
            const btn = document.querySelector('ytmusic-player-bar .previous-button');
            if (btn) btn.click();
        } else if (action === 'like') {
            const btn = document.querySelector('ytmusic-player-bar ytmusic-like-button-renderer #button-shape-like button, ytmusic-player-bar .like');
            if (btn) {
                btn.click();
                showToast('Przełączono polubienie utworu');
            }
        } else if (action === 'mute') {
            const btn = document.querySelector('ytmusic-player-bar .volume');
            if (btn) btn.click();
            else {
                const v = getMainVideo();
                if (v) v.muted = !v.muted;
            }
        }
    });

    function makeDraggable(panel, handle) {
        let dragging = false;
        let startX = 0;
        let startY = 0;
        let origLeft = 0;
        let origTop = 0;

        function onMouseMove(e) {
            if (!dragging) return;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
            const maxX = Math.max(10, window.innerWidth - panel.offsetWidth - 10);
            const maxY = Math.max(10, window.innerHeight - 60);
            const nx = Math.max(10, Math.min(maxX, origLeft + dx));
            const ny = Math.max(10, Math.min(maxY, origTop + dy));
            panel.style.left = `${nx}px`;
            panel.style.top = `${ny}px`;
        }

        function onMouseUp() {
            dragging = false;
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
        }

        handle.classList.add('draggable');
        handle.addEventListener('mousedown', (e) => {
            if (e.target && e.target.closest('button')) return;
            dragging = true;
            const rect = panel.getBoundingClientRect();
            startX = e.clientX;
            startY = e.clientY;
            origLeft = rect.left;
            origTop = rect.top;
            panel.style.right = 'auto';
            panel.style.left = `${origLeft}px`;
            panel.style.top = `${origTop}px`;
            window.addEventListener('mousemove', onMouseMove);
            window.addEventListener('mouseup', onMouseUp);
            e.preventDefault();
        });
    }

    function renderCustomizerBody(root, options = {}) {
        root.textContent = '';

        const header = document.createElement('div');
        header.className = 'ytm-tp-header';
        const title = document.createElement('div');
        title.className = 'ytm-tp-title';
        title.textContent = 'PrismPlay — Wygląd i funkcje';
        header.appendChild(title);

        const headerRight = document.createElement('div');
        headerRight.style.display = 'inline-flex';
        headerRight.style.alignItems = 'center';
        headerRight.style.gap = '6px';

        const updateCheckBtn = document.createElement('button');
        updateCheckBtn.type = 'button';
        updateCheckBtn.id = 'prism-check-update-btn';
        updateCheckBtn.className = 'ytm-tp-pill';
        updateCheckBtn.style.padding = '4px 10px';
        updateCheckBtn.style.fontSize = '11px';
        updateCheckBtn.style.whiteSpace = 'nowrap';
        updateCheckBtn.textContent = 'Sprawdź aktualizacje';
        let isCheckingUpdate = false;
        updateCheckBtn.addEventListener('click', () => {
            if (isCheckingUpdate) return;
            if (!ipcRenderer) {
                window.open('https://github.com/polsacik67/PrismPlay/releases', '_blank', 'noopener');
                return;
            }
            isCheckingUpdate = true;
            updateCheckBtn.disabled = true;
            updateCheckBtn.textContent = tr('Sprawdzanie...');
            ipcRenderer.invoke('ytm-check-update').then((res) => {
                isCheckingUpdate = false;
                updateCheckBtn.disabled = false;
                updateCheckBtn.textContent = tr('Sprawdź aktualizacje');
                if (!res || !res.ok) {
                    showToast(currentTheme.language === 'en' ? 'Failed to check for updates' : 'Nie udało się sprawdzić aktualizacji');
                    return;
                }
                if (!res.hasUpdate) {
                    showUpdateCornerNotice(currentTheme.language === 'en'
                        ? 'You are using the latest version of PrismPlay.'
                        : 'Używasz najnowszej wersji PrismPlay.');
                    return;
                }
                showUpdateModal(res);
            }).catch(() => {
                isCheckingUpdate = false;
                updateCheckBtn.disabled = false;
                updateCheckBtn.textContent = tr('Sprawdź aktualizacje');
                showToast(currentTheme.language === 'en' ? 'Failed to check for updates' : 'Nie udało się sprawdzić aktualizacji');
            });
        });
        headerRight.appendChild(updateCheckBtn);

        const langBtn = document.createElement('button');
        langBtn.type = 'button';
        langBtn.className = 'ytm-tp-close';
        langBtn.style.width = 'auto';
        langBtn.style.padding = '0 8px';
        langBtn.style.fontSize = '11px';
        langBtn.style.fontWeight = '700';
        langBtn.title = 'Zmień język / Switch language (PL / EN)';
        langBtn.textContent = currentTheme.language === 'en' ? 'EN' : 'PL';
        langBtn.addEventListener('click', () => {
            const nextLang = currentTheme.language === 'en' ? 'pl' : 'en';
            updateAndSave({ language: nextLang }, true);
            refreshAllAudioOutputSelects();
        });
        headerRight.appendChild(langBtn);

        if (options.onClose) {
            const closeBtn = document.createElement('button');
            closeBtn.className = 'ytm-tp-close';
            closeBtn.type = 'button';
            closeBtn.textContent = '✕';
            closeBtn.addEventListener('click', options.onClose);
            headerRight.appendChild(closeBtn);
        }
        header.appendChild(headerRight);
        root.appendChild(header);
        if (options.draggablePanel) {
            makeDraggable(options.draggablePanel, header);
        }

        // Szybkie przełączniki na górze
        const quickBar = document.createElement('div');
        quickBar.className = 'ytm-tp-quickbar';

        const pillEnable = document.createElement('button');
        pillEnable.type = 'button';
        pillEnable.className = 'ytm-tp-pill';
        pillEnable.textContent = 'Własne UI';
        pillEnable.addEventListener('click', () => {
            const nextEnabled = !currentTheme.enabled;
            updateAndSave({
                enabled: nextEnabled,
                preset: nextEnabled ? (currentTheme.preset === 'default' ? 'custom' : currentTheme.preset) : 'default'
            });
        });

        const pillAdaptive = document.createElement('button');
        pillAdaptive.type = 'button';
        pillAdaptive.className = 'ytm-tp-pill';
        pillAdaptive.textContent = 'Akcent z okładki';
        pillAdaptive.addEventListener('click', () => {
            updateAndSave({ enabled: true, adaptiveAccent: !currentTheme.adaptiveAccent });
        });

        const pillAmbient = document.createElement('button');
        pillAmbient.type = 'button';
        pillAmbient.className = 'ytm-tp-pill';
        pillAmbient.textContent = 'Tło z okładki';
        pillAmbient.addEventListener('click', () => {
            updateAndSave({ enabled: true, ambientBg: !currentTheme.ambientBg });
        });

        quickBar.appendChild(pillEnable);
        quickBar.appendChild(pillAdaptive);
        quickBar.appendChild(pillAmbient);
        root.appendChild(quickBar);

        const tabsBar = document.createElement('div');
        tabsBar.className = 'ytm-tp-tabs';
        const tabDefs = [
            ['colors', 'Motywy'],
            ['effects', 'Szkło'],
            ['layout', 'Układ'],
            ['features', 'Audio'],
            ['stats', 'Staty'],
            ['hider', 'Ukryj'],
            ['advanced', 'CSS']
        ];
        const tabButtons = {};
        const tabContainers = {};

        tabDefs.forEach(([id, labelText]) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ytm-tp-tab';
            btn.textContent = labelText;
            btn.addEventListener('click', () => {
                activeTab = id;
                syncAllPanels();
            });
            tabsBar.appendChild(btn);
            tabButtons[id] = btn;

            const pane = document.createElement('div');
            tabContainers[id] = pane;
        });
        root.appendChild(tabsBar);
        Object.values(tabContainers).forEach((pane) => root.appendChild(pane));

        // === TAB 1: Motywy i kolory ===
        const colorsPane = tabContainers.colors;
        const presetLabel = document.createElement('div');
        presetLabel.className = 'ytm-tp-section-label';
        presetLabel.textContent = 'Gotowe motywy';
        colorsPane.appendChild(presetLabel);

        const presetsGrid = document.createElement('div');
        presetsGrid.className = 'ytm-tp-presets';
        const builtInPresetBtns = [];
        PRESETS.forEach((p) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ytm-tp-preset-btn';
            const swatch = document.createElement('span');
            swatch.className = 'ytm-tp-swatch';
            swatch.style.background = `linear-gradient(135deg, ${p.bgColor} 45%, ${p.accentColor} 55%)`;
            const nameSpan = document.createElement('span');
            nameSpan.textContent = p.name;
            btn.appendChild(swatch);
            btn.appendChild(nameSpan);
            btn.addEventListener('click', () => {
                const { id: _id, name: _name, ...presetValues } = p;
                updateAndSave({
                    ...presetValues,
                    preset: p.id
                }, true);
            });
            presetsGrid.appendChild(btn);
            builtInPresetBtns.push({ id: p.id, btn });
        });
        colorsPane.appendChild(presetsGrid);

        // Własne zapisane presety użytkownika
        const savedSectionLabel = document.createElement('div');
        savedSectionLabel.className = 'ytm-tp-section-label';
        savedSectionLabel.textContent = 'Twoje zapisane motywy';
        colorsPane.appendChild(savedSectionLabel);

        const savedGrid = document.createElement('div');
        savedGrid.className = 'ytm-tp-presets';
        colorsPane.appendChild(savedGrid);

        const saveRow = document.createElement('div');
        saveRow.className = 'ytm-tp-save-row';
        const presetNameInput = document.createElement('input');
        presetNameInput.type = 'text';
        presetNameInput.className = 'ytm-tp-input';
        presetNameInput.placeholder = 'Nazwa własnego motywu...';
        const savePresetBtn = document.createElement('button');
        savePresetBtn.type = 'button';
        savePresetBtn.className = 'ytm-tp-btn';
        savePresetBtn.textContent = 'Zapisz';
        savePresetBtn.addEventListener('click', () => {
            const name = presetNameInput.value.trim() || `Mój motyw ${currentTheme.savedPresets.length + 1}`;
            const id = `user-${Date.now()}`;
            const snapshot = {
                enabled: true,
                appleGlassUi: currentTheme.appleGlassUi,
                bgColor: currentTheme.bgColor,
                surfaceColor: currentTheme.surfaceColor,
                accentColor: currentTheme.accentColor,
                adaptiveAccent: currentTheme.adaptiveAccent,
                textColor: currentTheme.textColor,
                mutedTextColor: currentTheme.mutedTextColor,
                radius: currentTheme.radius,
                glassBlur: currentTheme.glassBlur,
                surfaceOpacity: currentTheme.surfaceOpacity,
                ambientBg: currentTheme.ambientBg,
                ambientDarkness: currentTheme.ambientDarkness,
                ambientBlur: currentTheme.ambientBlur,
                customBgUrl: currentTheme.customBgUrl,
                playerBarPosition: currentTheme.playerBarPosition,
                floatingPlayerBar: currentTheme.floatingPlayerBar,
                centeredControls: currentTheme.centeredControls,
                sidebarMode: currentTheme.sidebarMode,
                cardStyle: currentTheme.cardStyle,
                spinCover: currentTheme.spinCover,
                compactDensity: currentTheme.compactDensity,
                showBorders: currentTheme.showBorders,
                fontFamily: currentTheme.fontFamily,
                uiScale: currentTheme.uiScale,
                customCss: currentTheme.customCss,
                id,
                name
            };
            presetNameInput.value = '';
            updateAndSave({
                enabled: true,
                preset: id,
                savedPresets: [...currentTheme.savedPresets, snapshot]
            }, true);
        });
        saveRow.appendChild(presetNameInput);
        saveRow.appendChild(savePresetBtn);
        colorsPane.appendChild(saveRow);

        const colLabel = document.createElement('div');
        colLabel.className = 'ytm-tp-section-label';
        colLabel.textContent = 'Kolory';
        colorsPane.appendChild(colLabel);

        const adaptiveCheck = createCheckbox((v) => updateAndSave({ enabled: true, adaptiveAccent: v }));
        colorsPane.appendChild(createRow('Auto-akcent z okładki utworu', adaptiveCheck));

        const colorInputs = {};
        [
            ['bgColor', 'Tło główne'],
            ['surfaceColor', 'Panele i pasek dolny'],
            ['accentColor', 'Kolor akcentu'],
            ['textColor', 'Tekst główny'],
            ['mutedTextColor', 'Tekst pomocniczy']
        ].forEach(([key, labelText]) => {
            const wrap = document.createElement('div');
            wrap.className = 'ytm-tp-color-wrap';
            const hex = document.createElement('span');
            hex.className = 'ytm-tp-val';
            const input = document.createElement('input');
            input.type = 'color';
            input.className = 'ytm-tp-color-input';
            input.addEventListener('input', () => {
                const patch = { enabled: true, preset: 'custom', [key]: input.value };
                if (key === 'accentColor') {
                    patch.adaptiveAccent = false;
                }
                updateAndSave(patch);
            });
            wrap.appendChild(hex);
            wrap.appendChild(input);
            colorsPane.appendChild(createRow(labelText, wrap));
            colorInputs[key] = { input, hex };
        });

        // === TAB 2: Tło i efekty ===
        const fxPane = tabContainers.effects;
        const ambientCheck = createCheckbox((v) => updateAndSave({ enabled: true, ambientBg: v }));
        fxPane.appendChild(createRow('Dynamiczne tło z okładki', ambientCheck));

        const ambientDarkRange = createRange(10, 92, '%', (v) => updateAndSave({ enabled: true, ambientDarkness: v }));
        fxPane.appendChild(createRow('Przyciemnienie tła', ambientDarkRange.wrap));

        const ambientBlurRange = createRange(0, 80, ' px', (v) => updateAndSave({ enabled: true, ambientBlur: v }));
        fxPane.appendChild(createRow('Rozmycie tła', ambientBlurRange.wrap));

        const customBgLabel = document.createElement('div');
        customBgLabel.className = 'ytm-tp-section-label';
        customBgLabel.textContent = 'Własne tło (URL obrazka)';
        fxPane.appendChild(customBgLabel);

        const customBgRow = document.createElement('div');
        customBgRow.className = 'ytm-tp-save-row';
        customBgRow.style.marginTop = '0';
        customBgRow.style.marginBottom = '10px';
        const customBgInput = document.createElement('input');
        customBgInput.type = 'text';
        customBgInput.className = 'ytm-tp-input';
        customBgInput.placeholder = 'https://.../tapeta.jpg';
        customBgInput.addEventListener('input', () => {
            updateAndSave({ enabled: true, customBgUrl: customBgInput.value });
        });
        const clearBgBtn = document.createElement('button');
        clearBgBtn.type = 'button';
        clearBgBtn.className = 'ytm-tp-btn';
        clearBgBtn.textContent = 'Wyczyść';
        clearBgBtn.addEventListener('click', () => {
            customBgInput.value = '';
            updateAndSave({ customBgUrl: '' });
        });
        customBgRow.appendChild(customBgInput);
        customBgRow.appendChild(clearBgBtn);
        fxPane.appendChild(customBgRow);

        const glassCheck = createCheckbox((v) => updateAndSave({ enabled: true, glassBlur: v }));
        fxPane.appendChild(createRow('Efekt szkła (blur pasków)', glassCheck));

        const appleGlassCheck = createCheckbox((v) => updateAndSave({ enabled: true, appleGlassUi: v }));
        fxPane.appendChild(createRow('Styl Apple Music (Dynamic Glass UI)', appleGlassCheck));

        const hideBannerCutCheck = createCheckbox((v) => updateAndSave({ enabled: true, hideHomeBannerCut: v }));
        fxPane.appendChild(createRow('Usuń poziomą kreskę tła na ekranie głównym', hideBannerCutCheck));

        const opacityRange = createRange(35, 100, '%', (v) => updateAndSave({ enabled: true, surfaceOpacity: v }));
        fxPane.appendChild(createRow('Przezroczystość paneli', opacityRange.wrap));

        const radiusRange = createRange(0, 24, ' px', (v) => updateAndSave({ enabled: true, radius: v }));
        fxPane.appendChild(createRow('Zaokrąglenie okładek', radiusRange.wrap));

        // === TAB 3: Układ UI ===
        const layoutPane = tabContainers.layout;

        const barPosSelect = document.createElement('select');
        barPosSelect.className = 'ytm-tp-select';
        [
            ['bottom', 'Na dole'],
            ['top', 'Na górze']
        ].forEach(([val, txt]) => {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = txt;
            barPosSelect.appendChild(opt);
        });
        barPosSelect.addEventListener('change', () => {
            updateAndSave({ enabled: true, playerBarPosition: barPosSelect.value }, true);
        });
        layoutPane.appendChild(createRow('Pozycja paska odtwarzacza', barPosSelect));

        const floatingBarCheck = createCheckbox((v) => updateAndSave({ enabled: true, floatingPlayerBar: v }));
        layoutPane.appendChild(createRow('Pływający pasek odtwarzacza', floatingBarCheck));

        const centeredCheck = createCheckbox((v) => updateAndSave({ enabled: true, centeredControls: v }));
        layoutPane.appendChild(createRow('Wyśrodkowane przyciski (Spotify)', centeredCheck));

        const spinCheck = createCheckbox((v) => updateAndSave({ enabled: true, spinCover: v }));
        layoutPane.appendChild(createRow('Obracająca się okładka (winyl)', spinCheck));

        const compactCheck = createCheckbox((v) => updateAndSave({ enabled: true, compactDensity: v }));
        layoutPane.appendChild(createRow('Kompaktowe listy utworów', compactCheck));

        const cardSelect = document.createElement('select');
        cardSelect.className = 'ytm-tp-select';
        [
            ['default', 'Domyślny'],
            ['glass', 'Szklane karty'],
            ['bordered', 'Karty z ramką']
        ].forEach(([val, txt]) => {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = txt;
            cardSelect.appendChild(opt);
        });
        cardSelect.addEventListener('change', () => {
            updateAndSave({ enabled: true, cardStyle: cardSelect.value });
        });
        layoutPane.appendChild(createRow('Styl kart albumów', cardSelect));

        const sidebarSelect = document.createElement('select');
        sidebarSelect.className = 'ytm-tp-select';
        [
            ['default', 'Domyślny'],
            ['compact', 'Kompaktowy (ikony)'],
            ['hidden', 'Ukryty']
        ].forEach(([val, txt]) => {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = txt;
            sidebarSelect.appendChild(opt);
        });
        sidebarSelect.addEventListener('change', () => {
            updateAndSave({ enabled: true, sidebarMode: sidebarSelect.value });
        });
        layoutPane.appendChild(createRow('Pasek boczny', sidebarSelect));

        const bordersCheck = createCheckbox((v) => updateAndSave({ enabled: true, showBorders: v }));
        layoutPane.appendChild(createRow('Obramowania pasków', bordersCheck));

        const hideUpgradeCheck = createCheckbox((v) => updateAndSave({ enabled: true, hideUpgrade: v }));
        layoutPane.appendChild(createRow('Ukryj reklamy / „Ulepsz”', hideUpgradeCheck));

        const hideScrollCheck = createCheckbox((v) => updateAndSave({ enabled: true, hideScrollbars: v }));
        layoutPane.appendChild(createRow('Ukryj paski przewijania', hideScrollCheck));

        const fontSelect = document.createElement('select');
        fontSelect.className = 'ytm-tp-select';
        FONT_OPTIONS.forEach((f) => {
            const opt = document.createElement('option');
            opt.value = f.id;
            opt.textContent = f.label;
            fontSelect.appendChild(opt);
        });
        fontSelect.addEventListener('change', () => {
            updateAndSave({ enabled: true, fontFamily: fontSelect.value });
        });
        layoutPane.appendChild(createRow('Czcionka UI', fontSelect));

        const scaleRange = createRange(85, 120, '%', (v) => updateAndSave({ enabled: true, uiScale: v }));
        layoutPane.appendChild(createRow('Skala interfejsu', scaleRange.wrap));

        // === TAB 3.5: Audio, Windows i Funkcje ===
        const featPane = tabContainers.features;

        const winLabel = document.createElement('div');
        winLabel.className = 'ytm-tp-section-label';
        winLabel.textContent = 'Integracja z Windows i oknem';
        featPane.appendChild(winLabel);

        const winBtnRow = document.createElement('div');
        winBtnRow.className = 'ytm-tp-btn-row';
        winBtnRow.style.marginBottom = '10px';
        const panelLyricsBtn = document.createElement('button');
        panelLyricsBtn.type = 'button';
        panelLyricsBtn.className = 'ytm-tp-btn';
        panelLyricsBtn.textContent = '🎤 Teksty (Alt+L)';
        panelLyricsBtn.addEventListener('click', () => toggleLyricsDrawer());
        winBtnRow.appendChild(panelLyricsBtn);

        const panelDuckBtn = document.createElement('button');
        panelDuckBtn.type = 'button';
        panelDuckBtn.className = 'ytm-tp-btn';
        panelDuckBtn.textContent = '🔉 Wycisz lekko (Alt+D)';
        panelDuckBtn.addEventListener('click', () => toggleAudioDuck());
        winBtnRow.appendChild(panelDuckBtn);
        featPane.appendChild(winBtnRow);

        const isDesktopApp = !(typeof window !== 'undefined' && window.__prismElectronBridge);
        if (isDesktopApp) {
            const loginLabel = document.createElement('div');
            loginLabel.className = 'ytm-tp-section-label';
            loginLabel.textContent = 'Logowanie Google (Cookies)';
            featPane.appendChild(loginLabel);

            const loginRow = document.createElement('div');
            loginRow.className = 'ytm-tp-btn-row';

            const importCookiesBtn = document.createElement('button');
            importCookiesBtn.type = 'button';
            importCookiesBtn.className = 'ytm-tp-btn primary';
            importCookiesBtn.textContent = '🔑 Importuj cookies (.txt / .json)';
            importCookiesBtn.addEventListener('click', async () => {
                const res = await ipcRenderer.invoke('ytm-import-cookies').catch(() => null);
                if (!res || res.canceled) return;
                if (res.ok) {
                    showToast(`Zaimportowano ${res.importedCount} cookies — przeładowywanie...`);
                } else {
                    showToast(res.error || 'Nie znaleziono cookies Google/YouTube w pliku');
                }
            });

            const openBrowserBtn = document.createElement('button');
            openBrowserBtn.type = 'button';
            openBrowserBtn.className = 'ytm-tp-btn';
            openBrowserBtn.textContent = '🌐 YT Music w przeglądarce';
            openBrowserBtn.addEventListener('click', () => {
                ipcRenderer.invoke('ytm-open-external', 'https://music.youtube.com/').catch(() => {});
            });

            const openGuideBtn = document.createElement('button');
            openGuideBtn.type = 'button';
            openGuideBtn.className = 'ytm-tp-btn';
            openGuideBtn.textContent = '📄 Poradnik (PL/EN)';
            openGuideBtn.addEventListener('click', () => {
                ipcRenderer.invoke('ytm-open-login-guide').catch(() => {});
            });

            loginRow.appendChild(importCookiesBtn);
            loginRow.appendChild(openBrowserBtn);
            loginRow.appendChild(openGuideBtn);
            featPane.appendChild(loginRow);
        }

        const rpcCheck = createCheckbox((v) => updateAndSave({ discordRpcEnabled: v }, true));
        featPane.appendChild(createRow('Status Discord RPC', rpcCheck));

        const trayCheck = createCheckbox((v) => updateAndSave({ minimizeToTray: v }, true));
        featPane.appendChild(createRow('Minimalizuj do traya zamiast zamykać', trayCheck));

        const globalKeysCheck = createCheckbox((v) => updateAndSave({ globalShortcuts: v }, true));
        featPane.appendChild(createRow('Skróty globalne (również w grach)', globalKeysCheck));

        const shortcutBox = document.createElement('div');
        shortcutBox.className = 'prism-shortcut-box';
        const shortcutBoxHdr = document.createElement('div');
        shortcutBoxHdr.className = 'prism-lfm-status';
        const scBoxTitle = document.createElement('span');
        scBoxTitle.textContent = 'Konfiguracja skrótów (kliknij i naciśnij klawisze)';
        scBoxTitle.style.fontSize = '11px';
        scBoxTitle.style.color = '#9ca3af';
        const scResetBtn = document.createElement('button');
        scResetBtn.type = 'button';
        scResetBtn.className = 'ytm-tp-btn';
        scResetBtn.style.padding = '2px 8px';
        scResetBtn.style.fontSize = '11px';
        scResetBtn.textContent = 'Domyślne';
        scResetBtn.addEventListener('click', () => {
            updateAndSave({ customShortcuts: { ...DEFAULT_THEME.customShortcuts } }, true);
            showToast('Przywrócono domyślne skróty globalne');
        });
        shortcutBoxHdr.appendChild(scBoxTitle);
        shortcutBoxHdr.appendChild(scResetBtn);
        shortcutBox.appendChild(shortcutBoxHdr);

        const formatAccelDisplay = (acc) => {
            if (!acc) return 'Wyłączony';
            return acc.replace('CommandOrControl', 'Ctrl');
        };
        const keyEventToAccelerator = (e) => {
            if (['Control', 'Shift', 'Alt', 'Meta', 'OS'].includes(e.key)) return null;
            const parts = [];
            if (e.ctrlKey || e.metaKey) parts.push('CommandOrControl');
            if (e.altKey) parts.push('Alt');
            if (e.shiftKey) parts.push('Shift');
            let keyName = '';
            if (e.code === 'Space' || e.key === ' ') keyName = 'Space';
            else if (e.code && e.code.startsWith('Arrow')) keyName = e.code.replace('Arrow', '');
            else if (e.code && /^Key[A-Z]$/.test(e.code)) keyName = e.code.slice(3);
            else if (e.code && /^Digit[0-9]$/.test(e.code)) keyName = e.code.slice(5);
            else if (/^F([1-9]|1[0-2])$/.test(e.key)) keyName = e.key;
            else if (['MediaPlayPause', 'MediaNextTrack', 'MediaPreviousTrack', 'MediaStop'].includes(e.key)) keyName = e.key;
            else if (e.key && e.key.length === 1 && /^[a-zA-Z0-9]$/.test(e.key)) keyName = e.key.toUpperCase();
            if (!keyName) return null;
            const isSingleSafe = /^F([1-9]|1[0-2])$/.test(keyName) || keyName.startsWith('Media');
            if (parts.length === 0 && !isSingleSafe) return null;
            parts.push(keyName);
            return parts.join('+');
        };

        const shortcutButtons = {};
        SHORTCUT_ACTION_LABELS.forEach(([action, labelTxt]) => {
            const row = document.createElement('div');
            row.className = 'prism-shortcut-row';
            const lbl = document.createElement('span');
            lbl.textContent = labelTxt;
            const kBtn = document.createElement('button');
            kBtn.type = 'button';
            kBtn.className = 'prism-shortcut-key';
            kBtn.title = 'Kliknij, aby ustawić skrót (Backspace wyłącza, Esc anuluje)';
            kBtn.addEventListener('click', () => {
                if (kBtn.classList.contains('recording')) return;
                kBtn.classList.add('recording');
                kBtn.textContent = 'Naciśnij...';
                const stopRec = (restore) => {
                    window.removeEventListener('keydown', onRecKey, true);
                    window.removeEventListener('mousedown', onOutsideClick, true);
                    kBtn.classList.remove('recording');
                    if (restore) syncAllPanels();
                };
                const onOutsideClick = (ev) => {
                    if (ev.target !== kBtn) stopRec(true);
                };
                const onRecKey = (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    ev.stopImmediatePropagation();
                    if (ev.key === 'Escape') {
                        stopRec(true);
                        return;
                    }
                    if (ev.key === 'Backspace' || ev.key === 'Delete') {
                        const nextMap = { ...currentTheme.customShortcuts, [action]: '' };
                        stopRec(false);
                        updateAndSave({ customShortcuts: nextMap }, true);
                        showToast(`Wyłączono skrót: ${labelTxt}`);
                        return;
                    }
                    const acc = keyEventToAccelerator(ev);
                    if (!acc) return;
                    const nextMap = { ...currentTheme.customShortcuts, [action]: acc };
                    stopRec(false);
                    updateAndSave({ globalShortcuts: true, customShortcuts: nextMap }, true);
                    showToast(`Skrót ${labelTxt}: ${formatAccelDisplay(acc)}`);
                };
                window.addEventListener('keydown', onRecKey, true);
                setTimeout(() => window.addEventListener('mousedown', onOutsideClick, true), 0);
            });
            row.appendChild(lbl);
            row.appendChild(kBtn);
            shortcutBox.appendChild(row);
            shortcutButtons[action] = kBtn;
        });
        featPane.appendChild(shortcutBox);

        const playLabel = document.createElement('div');
        playLabel.className = 'ytm-tp-section-label';
        playLabel.textContent = 'Odtwarzanie i automatyzacja';
        featPane.appendChild(playLabel);

        const sponsorCheck = createCheckbox((v) => {
            updateAndSave({ sponsorBlockEnabled: v }, true);
            if (v && currentTrackMeta.videoId) fetchSponsorSegments(currentTrackMeta.videoId);
            else activeSponsorSegments = [];
        });
        featPane.appendChild(createRow('SponsorBlock (pomijaj nie-muzyczne fragmenty)', sponsorCheck));

        const wheelVolCheck = createCheckbox((v) => updateAndSave({ wheelVolume: v }, true));
        featPane.appendChild(createRow('Zmiana głośności kółkiem myszy na pasku', wheelVolCheck));

        const logVolCheck = createCheckbox((v) => updateAndSave({ logVolume: v }, true));
        featPane.appendChild(createRow('Logarytmiczna skala głośności', logVolCheck));

        const skipDislikeCheck = createCheckbox((v) => updateAndSave({ skipDisliked: v }, true));
        featPane.appendChild(createRow('Auto-pomijanie nielubianych (Dislike)', skipDislikeCheck));

        const preferAudioCheck = createCheckbox((v) => updateAndSave({ preferAudioVersion: v }, true));
        featPane.appendChild(createRow('Preferuj wersję Audio (zamiast teledysku)', preferAudioCheck));

        const fadeCheck = createCheckbox((v) => updateAndSave({ smoothFade: v }, true));
        featPane.appendChild(createRow('Płynny Fade-In / Fade-Out (pauza/start)', fadeCheck));

        const crossfadeCheck = createCheckbox((v) => updateAndSave({ crossfadeEnabled: v }, true));
        featPane.appendChild(createRow('Płynne przejście utworów (Crossfade)', crossfadeCheck));

        const crossfadeRange = createRange(1, 4, ' s', (v) => updateAndSave({ crossfadeSec: v }, true));
        featPane.appendChild(createRow('Czas Crossfade', crossfadeRange.wrap));

        const resumeLaunchCheck = createCheckbox((v) => updateAndSave({ resumeOnLaunch: v }, true));
        featPane.appendChild(createRow('Wznów ostatni utwór po uruchomieniu', resumeLaunchCheck));

        const antiRepeatCheck = createCheckbox((v) => updateAndSave({ antiRepeat: v }, true));
        featPane.appendChild(createRow('Anti-Repeat (pomijaj powtórki w miksie)', antiRepeatCheck));

        const autoMutePauseCheck = createCheckbox((v) => updateAndSave({ autoPauseOnMute: v }, true));
        featPane.appendChild(createRow('Auto-pauza po wyciszeniu (Mute / 0%)', autoMutePauseCheck));

        const blockedLabel = document.createElement('div');
        blockedLabel.className = 'ytm-tp-hint';
        blockedLabel.style.margin = '6px 0 4px';
        blockedLabel.textContent = 'Czarna lista (auto-pomijaj frazy/wykonawców po przecinku):';
        featPane.appendChild(blockedLabel);

        const blockedInput = document.createElement('input');
        blockedInput.type = 'text';
        blockedInput.className = 'ytm-tp-input';
        blockedInput.style.marginBottom = '8px';
        blockedInput.placeholder = 'np. slowed, remix, live, sped up';
        blockedInput.addEventListener('input', () => {
            updateAndSave({ blockedTerms: blockedInput.value });
        });
        featPane.appendChild(blockedInput);

        const audioLabel = document.createElement('div');
        audioLabel.className = 'ytm-tp-section-label';
        audioLabel.textContent = 'Korektor dźwięku (Equalizer), Balans i Tryb Nocny';
        featPane.appendChild(audioLabel);

        const normCheck = createCheckbox((v) => updateAndSave({ normalizeAudio: v }, true));
        featPane.appendChild(createRow('Normalizacja głośności (Compressor)', normCheck));

        const nightCheck = createCheckbox((v) => updateAndSave({ nightMode: v }, true));
        featPane.appendChild(createRow('Tryb nocny (łagodniejsze basy i skoki)', nightCheck));

        const vizCheck = createCheckbox((v) => updateAndSave({ visualizerEnabled: v }, true));
        featPane.appendChild(createRow('Widmo audio (Visualizer nad paskiem)', vizCheck));

        const bassBoostRange = createRange(0, 12, ' dB', (v) => updateAndSave({ bassBoost: v }));
        featPane.appendChild(createRow('Wzmocnienie basu (Sub-Bass)', bassBoostRange.wrap));

        const balanceRange = createRange(-100, 100, '', (v) => updateAndSave({ audioBalance: v }));
        featPane.appendChild(createRow('Balans kanałów (L / P)', balanceRange.wrap));

        const audioOutSelect = document.createElement('select');
        audioOutSelect.className = 'ytm-tp-select';
        audioOutSelect.style.maxWidth = '185px';
        const populateAudioOut = (devices) => {
            if (!audioOutSelect.isConnected) {
                audioOutputRefreshCallbacks.delete(populateAudioOut);
                return;
            }
            audioOutSelect.textContent = '';
            devices.forEach((dev) => {
                const opt = document.createElement('option');
                opt.value = dev.deviceId;
                opt.textContent = dev.label;
                audioOutSelect.appendChild(opt);
            });
            audioOutSelect.value = currentTheme.audioOutputId || 'default';
            if (audioOutSelect.value !== (currentTheme.audioOutputId || 'default')) {
                audioOutSelect.value = 'default';
            }
        };
        audioOutputRefreshCallbacks.add(populateAudioOut);
        refreshAllAudioOutputSelects();
        audioOutSelect.addEventListener('change', () => {
            updateAndSave({ audioOutputId: audioOutSelect.value || 'default' }, true);
        });
        featPane.appendChild(createRow('Urządzenie wyjściowe audio', audioOutSelect));

        const eqCheck = createCheckbox((v) => updateAndSave({ eqEnabled: v }, true));
        featPane.appendChild(createRow('Włącz Equalizer 5-pasmowy', eqCheck));

        const eqPresetSelect = document.createElement('select');
        eqPresetSelect.className = 'ytm-tp-select';
        Object.keys(EQ_PRESETS).forEach((id) => {
            const opt = document.createElement('option');
            opt.value = id;
            opt.textContent = EQ_PRESETS[id].label;
            eqPresetSelect.appendChild(opt);
        });
        const customEqOpt = document.createElement('option');
        customEqOpt.value = 'custom';
        customEqOpt.textContent = 'Własny';
        eqPresetSelect.appendChild(customEqOpt);
        eqPresetSelect.addEventListener('change', () => {
            const p = EQ_PRESETS[eqPresetSelect.value];
            if (p) {
                updateAndSave({ eqEnabled: true, eqPreset: eqPresetSelect.value, eqBands: [...p.bands] }, true);
            }
        });
        featPane.appendChild(createRow('Preset EQ', eqPresetSelect));

        const eqGrid = document.createElement('div');
        eqGrid.className = 'ytm-eq-grid';
        const eqLabels = ['60Hz', '230Hz', '910Hz', '3.6k', '14k'];
        const eqSliders = [];
        EQ_FREQUENCIES.forEach((_freq, idx) => {
            const col = document.createElement('div');
            col.className = 'ytm-eq-col';
            const dbSpan = document.createElement('span');
            dbSpan.className = 'ytm-eq-db';
            const slider = document.createElement('input');
            slider.type = 'range';
            slider.min = '-12';
            slider.max = '12';
            slider.step = '1';
            slider.className = 'ytm-eq-slider';
            slider.addEventListener('input', () => {
                const nextBands = [...currentTheme.eqBands];
                nextBands[idx] = Number(slider.value);
                updateAndSave({ eqEnabled: true, eqPreset: 'custom', eqBands: nextBands });
            });
            const fSpan = document.createElement('span');
            fSpan.className = 'ytm-eq-freq';
            fSpan.textContent = eqLabels[idx];
            col.appendChild(dbSpan);
            col.appendChild(slider);
            col.appendChild(fSpan);
            eqGrid.appendChild(col);
            eqSliders.push({ slider, dbSpan });
        });
        featPane.appendChild(eqGrid);

        const sleepLabel = document.createElement('div');
        sleepLabel.className = 'ytm-tp-section-label';
        sleepLabel.textContent = 'Wyłącznik czasowy (Sleep Timer)';
        featPane.appendChild(sleepLabel);

        const sleepActionSelect = document.createElement('select');
        sleepActionSelect.className = 'ytm-tp-select';
        [
            ['pause', 'Wstrzymaj muzykę'],
            ['quit', 'Zamknij aplikację']
        ].forEach(([val, txt]) => {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = txt;
            sleepActionSelect.appendChild(opt);
        });
        featPane.appendChild(createRow('Akcja po zakończeniu', sleepActionSelect));

        const timerGrid = document.createElement('div');
        timerGrid.className = 'ytm-timer-grid';
        [
            [15, '15 min'],
            [30, '30 min'],
            [45, '45 min'],
            [60, '60 min'],
            ['track_end', 'Po utworze']
        ].forEach(([val, txt]) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'ytm-tp-btn';
            b.textContent = txt;
            b.addEventListener('click', () => startSleepTimer(val, sleepActionSelect.value));
            timerGrid.appendChild(b);
        });
        const cancelTimerBtn = document.createElement('button');
        cancelTimerBtn.type = 'button';
        cancelTimerBtn.className = 'ytm-tp-btn ytm-tp-btn-danger';
        cancelTimerBtn.textContent = 'Anuluj';
        cancelTimerBtn.addEventListener('click', () => cancelSleepTimer());
        timerGrid.appendChild(cancelTimerBtn);
        featPane.appendChild(timerGrid);

        const sleepStatusHint = document.createElement('div');
        sleepStatusHint.className = 'ytm-tp-hint';
        featPane.appendChild(sleepStatusHint);

        // === TAB 3.7: Lokalne statystyki słuchania ===
        const statsPane = tabContainers.stats;
        const statsSummaryGrid = document.createElement('div');
        statsSummaryGrid.className = 'ytm-stats-grid';

        const cardTime = document.createElement('div');
        cardTime.className = 'ytm-stat-card';
        const valTime = document.createElement('div');
        valTime.className = 'ytm-stat-val';
        const lblTime = document.createElement('div');
        lblTime.className = 'ytm-stat-lbl';
        lblTime.textContent = 'Czas słuchania';
        cardTime.appendChild(valTime);
        cardTime.appendChild(lblTime);

        const cardTracks = document.createElement('div');
        cardTracks.className = 'ytm-stat-card';
        const valTracks = document.createElement('div');
        valTracks.className = 'ytm-stat-val';
        const lblTracks = document.createElement('div');
        lblTracks.className = 'ytm-stat-lbl';
        lblTracks.textContent = 'Odtworzone utwory';
        cardTracks.appendChild(valTracks);
        cardTracks.appendChild(lblTracks);

        statsSummaryGrid.appendChild(cardTime);
        statsSummaryGrid.appendChild(cardTracks);
        statsPane.appendChild(statsSummaryGrid);

        const codecPill = document.createElement('div');
        codecPill.className = 'ytm-codec-pill';
        const codecLbl = document.createElement('span');
        codecLbl.textContent = 'Format audio:';
        const codecVal = document.createElement('span');
        codecVal.className = 'ytm-codec-val';
        codecPill.appendChild(codecLbl);
        codecPill.appendChild(codecVal);
        statsPane.appendChild(codecPill);

        const topArtistsLbl = document.createElement('div');
        topArtistsLbl.className = 'ytm-tp-section-label';
        topArtistsLbl.textContent = 'Top 5 wykonawców';
        statsPane.appendChild(topArtistsLbl);

        const topArtistsList = document.createElement('div');
        topArtistsList.className = 'ytm-stat-list';
        statsPane.appendChild(topArtistsList);

        const topTracksLbl = document.createElement('div');
        topTracksLbl.className = 'ytm-tp-section-label';
        topTracksLbl.textContent = 'Top 5 utworów';
        statsPane.appendChild(topTracksLbl);

        const topTracksList = document.createElement('div');
        topTracksList.className = 'ytm-stat-list';
        statsPane.appendChild(topTracksList);

        const recentLbl = document.createElement('div');
        recentLbl.className = 'ytm-tp-section-label';
        recentLbl.textContent = 'Ostatnio odtwarzane (kliknij, aby włączyć)';
        statsPane.appendChild(recentLbl);

        const recentStatsList = document.createElement('div');
        recentStatsList.className = 'ytm-stat-list';
        statsPane.appendChild(recentStatsList);

        const statsBtnRow = document.createElement('div');
        statsBtnRow.className = 'ytm-tp-btn-row';
        statsBtnRow.style.marginBottom = '8px';

        const exportFullBackupBtn = document.createElement('button');
        exportFullBackupBtn.type = 'button';
        exportFullBackupBtn.className = 'ytm-tp-btn';
        exportFullBackupBtn.textContent = 'Eksportuj .json';
        exportFullBackupBtn.addEventListener('click', () => downloadJsonBackup({ includeTheme: true, includeStats: true }));

        const importBackupBtn = document.createElement('button');
        importBackupBtn.type = 'button';
        importBackupBtn.className = 'ytm-tp-btn';
        importBackupBtn.textContent = 'Importuj .json';
        importBackupBtn.addEventListener('click', () => pickAndImportJsonFile());

        statsBtnRow.appendChild(exportFullBackupBtn);
        statsBtnRow.appendChild(importBackupBtn);
        statsPane.appendChild(statsBtnRow);

        const resetStatsBtn = document.createElement('button');
        resetStatsBtn.type = 'button';
        resetStatsBtn.className = 'ytm-tp-btn ytm-tp-btn-danger';
        resetStatsBtn.textContent = 'Wyczyść statystyki';
        resetStatsBtn.addEventListener('click', () => {
            listeningStats = { totalSeconds: 0, totalTracks: 0, artists: {}, tracks: {}, lastTrack: null, recentHistory: [] };
            activeStatCounted = false;
            ipcRenderer.invoke('ytm-stats-reset').catch(() => {});
            showToast('Statystyki wyczyszczone');
            syncAllPanels();
        });
        statsPane.appendChild(resetStatsBtn);

        const formatDurationStats = (totalSec) => {
            const s = Math.max(0, Math.round(totalSec || 0));
            const h = Math.floor(s / 3600);
            const m = Math.floor((s % 3600) / 60);
            if (h > 0) return `${h}h ${m}m`;
            if (m > 0) return `${m}m ${s % 60}s`;
            return `${s}s`;
        };

        const renderStatsPane = () => {
            flushListeningTime(false);
            valTime.textContent = formatDurationStats(listeningStats.totalSeconds);
            valTracks.textContent = String(listeningStats.totalTracks || 0);
            codecVal.textContent = currentAudioCodecInfo;

            topArtistsList.textContent = '';
            const artists = Object.entries(listeningStats.artists || {})
                .sort((a, b) => (b[1].seconds || 0) - (a[1].seconds || 0))
                .slice(0, 5);
            if (artists.length === 0) {
                const empty = document.createElement('span');
                empty.className = 'ytm-tp-hint';
                empty.textContent = 'Brak zebranych danych — słuchaj muzyki, a statystyki zaktualizują się same.';
                topArtistsList.appendChild(empty);
            } else {
                artists.forEach(([name, data], idx) => {
                    const row = document.createElement('div');
                    row.className = 'ytm-stat-item';
                    const nm = document.createElement('span');
                    nm.className = 'ytm-stat-name';
                    nm.textContent = `${idx + 1}. ${name}`;
                    const meta = document.createElement('span');
                    meta.className = 'ytm-stat-meta';
                    meta.textContent = `${formatDurationStats(data.seconds)} • ${data.plays || 0}x`;
                    row.appendChild(nm);
                    row.appendChild(meta);
                    topArtistsList.appendChild(row);
                });
            }

            topTracksList.textContent = '';
            const tracks = Object.values(listeningStats.tracks || {})
                .sort((a, b) => (b.seconds || 0) - (a.seconds || 0))
                .slice(0, 5);
            if (tracks.length === 0) {
                const empty = document.createElement('span');
                empty.className = 'ytm-tp-hint';
                empty.textContent = 'Brak utworów w historii.';
                topTracksList.appendChild(empty);
            } else {
                tracks.forEach((tr, idx) => {
                    const row = document.createElement('div');
                    row.className = 'ytm-stat-item';
                    const nm = document.createElement('span');
                    nm.className = 'ytm-stat-name';
                    nm.textContent = `${idx + 1}. ${tr.title}${tr.artist ? ` — ${tr.artist}` : ''}`;
                    const meta = document.createElement('span');
                    meta.className = 'ytm-stat-meta';
                    meta.textContent = `${formatDurationStats(tr.seconds)} • ${tr.plays || 0}x`;
                    row.appendChild(nm);
                    row.appendChild(meta);
                    topTracksList.appendChild(row);
                });
            }

            recentStatsList.textContent = '';
            const recents = Array.isArray(listeningStats.recentHistory) ? listeningStats.recentHistory.slice(0, 15) : [];
            if (recents.length === 0) {
                const empty = document.createElement('span');
                empty.className = 'ytm-tp-hint';
                empty.textContent = 'Brak niedawno odtwarzanych utworów.';
                recentStatsList.appendChild(empty);
            } else {
                recents.forEach((tr) => {
                    if (!tr || !tr.title) return;
                    const row = document.createElement('div');
                    row.className = tr.videoId ? 'ytm-stat-item clickable' : 'ytm-stat-item';
                    const nm = document.createElement('span');
                    nm.className = 'ytm-stat-name';
                    nm.textContent = `${tr.title}${tr.artist ? ` — ${tr.artist}` : ''}`;
                    const meta = document.createElement('span');
                    meta.className = 'ytm-stat-meta';
                    if (tr.playedAt) {
                        const d = new Date(tr.playedAt);
                        meta.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
                    }
                    row.appendChild(nm);
                    row.appendChild(meta);
                    if (tr.videoId) {
                        row.addEventListener('click', () => {
                            window.location.href = `https://music.youtube.com/watch?v=${encodeURIComponent(tr.videoId)}`;
                        });
                    }
                    recentStatsList.appendChild(row);
                });
            }
        };

        // === TAB 4: Ukrywanie elementów ===
        const hiderPane = tabContainers.hider;

        const pickBtn = document.createElement('button');
        pickBtn.type = 'button';
        pickBtn.className = 'ytm-tp-btn ytm-tp-btn-primary';
        pickBtn.textContent = '🎯 Wskaż myszką element do usunięcia';
        pickBtn.addEventListener('click', () => {
            startElementPicker();
        });
        hiderPane.appendChild(pickBtn);

        const homeCleanLabel = document.createElement('div');
        homeCleanLabel.className = 'ytm-tp-section-label';
        homeCleanLabel.textContent = 'Tryb czystej strony głównej (anty-losowe sekcje)';
        hiderPane.appendChild(homeCleanLabel);

        const whitelistCheck = createCheckbox((v) => updateAndSave({ homeWhitelistMode: v }, true));
        hiderPane.appendChild(createRow('Pokazuj na Głównej TYLKO dozwolone', whitelistCheck));

        const kwLabel = document.createElement('div');
        kwLabel.className = 'ytm-tp-hint';
        kwLabel.style.marginBottom = '4px';
        kwLabel.textContent = 'Ukrywaj sekcje zawierające słowa (po przecinku):';
        hiderPane.appendChild(kwLabel);

        const keywordsInput = document.createElement('input');
        keywordsInput.type = 'text';
        keywordsInput.className = 'ytm-tp-input';
        keywordsInput.style.marginBottom = '10px';
        keywordsInput.placeholder = 'np. hity, dance, społeczności, na żywo, nowości';
        keywordsInput.addEventListener('input', () => {
            updateAndSave({ hiddenKeywords: keywordsInput.value });
        });
        hiderPane.appendChild(keywordsInput);

        const quickHideLabel = document.createElement('div');
        quickHideLabel.className = 'ytm-tp-section-label';
        quickHideLabel.textContent = 'Szybkie ukrywanie';
        hiderPane.appendChild(quickHideLabel);

        const hideCommunityCheck = createCheckbox((v) => updateAndSave({ hideCommunity: v }, true));
        hiderPane.appendChild(createRow('Ukryj „Od społeczności”', hideCommunityCheck));

        const hidePodcastsCheck = createCheckbox((v) => updateAndSave({ hidePodcasts: v }, true));
        hiderPane.appendChild(createRow('Ukryj Podcasty / Programy', hidePodcastsCheck));

        const hideVideosCheck = createCheckbox((v) => updateAndSave({ hideMusicVideos: v }, true));
        hiderPane.appendChild(createRow('Ukryj „Teledyski”', hideVideosCheck));

        const hideSamplesCheck = createCheckbox((v) => updateAndSave({ hideSamples: v }, true));
        hiderPane.appendChild(createRow('Ukryj „Samples” / klipy', hideSamplesCheck));

        const hideChartsCheck = createCheckbox((v) => updateAndSave({ hideCharts: v }, true));
        hiderPane.appendChild(createRow('Ukryj „Listy przebojów”', hideChartsCheck));

        const hideChipsCheck = createCheckbox((v) => updateAndSave({ hideMoodChips: v }, true));
        hiderPane.appendChild(createRow('Ukryj paski nastrojów u góry', hideChipsCheck));

        const hideCastCheck = createCheckbox((v) => updateAndSave({ hideCastBtn: v }, true));
        hiderPane.appendChild(createRow('Ukryj przycisk Cast', hideCastCheck));

        const hiderUpgradeCheck = createCheckbox((v) => updateAndSave({ hideUpgrade: v }, true));
        hiderPane.appendChild(createRow('Ukryj reklamy / „Ulepsz”', hiderUpgradeCheck));

        const detectedHeaderRow = document.createElement('div');
        detectedHeaderRow.className = 'ytm-tp-row';
        detectedHeaderRow.style.marginTop = '10px';
        detectedHeaderRow.style.marginBottom = '6px';
        const detectedLabel = document.createElement('div');
        detectedLabel.className = 'ytm-tp-section-label';
        detectedLabel.style.margin = '0';
        detectedLabel.textContent = 'Sekcje na aktualnej stronie';
        const refreshShelvesBtn = document.createElement('button');
        refreshShelvesBtn.type = 'button';
        refreshShelvesBtn.className = 'ytm-tp-btn';
        refreshShelvesBtn.style.padding = '3px 8px';
        refreshShelvesBtn.style.fontSize = '11px';
        refreshShelvesBtn.textContent = 'Odśwież';
        refreshShelvesBtn.addEventListener('click', () => syncAllPanels());
        detectedHeaderRow.appendChild(detectedLabel);
        detectedHeaderRow.appendChild(refreshShelvesBtn);
        hiderPane.appendChild(detectedHeaderRow);

        const detectedList = document.createElement('div');
        detectedList.className = 'ytm-hider-list';
        hiderPane.appendChild(detectedList);

        const customHiddenLabel = document.createElement('div');
        customHiddenLabel.className = 'ytm-tp-section-label';
        customHiddenLabel.textContent = 'Ukryte ręcznie i wybrane myszką';
        hiderPane.appendChild(customHiddenLabel);

        const customHiddenList = document.createElement('div');
        customHiddenList.className = 'ytm-hider-list';
        hiderPane.appendChild(customHiddenList);

        const clearHiddenBtn = document.createElement('button');
        clearHiddenBtn.type = 'button';
        clearHiddenBtn.className = 'ytm-tp-btn';
        clearHiddenBtn.textContent = 'Przywróć wszystkie ukryte';
        clearHiddenBtn.addEventListener('click', () => {
            updateAndSave({
                hideCommunity: false,
                hidePodcasts: false,
                hideMusicVideos: false,
                hideSamples: false,
                hideCharts: false,
                hideMoodChips: false,
                hideCastBtn: false,
                hideUpgrade: false,
                homeWhitelistMode: false,
                hiddenKeywords: '',
                hiddenShelfTitles: [],
                hiddenSelectors: []
            }, true);
        });
        hiderPane.appendChild(clearHiddenBtn);

        // === TAB 5: CSS / Eksport ===
        const advPane = tabContainers.advanced;
        const cssLabel = document.createElement('div');
        cssLabel.className = 'ytm-tp-section-label';
        cssLabel.textContent = 'Własny kod CSS';
        advPane.appendChild(cssLabel);

        const customCssInput = document.createElement('textarea');
        customCssInput.className = 'ytm-tp-textarea';
        customCssInput.placeholder = 'np. ytmusic-player-bar { border-top: 2px solid #a855f7; }';
        customCssInput.addEventListener('input', () => {
            updateAndSave({ customCss: customCssInput.value });
        });
        advPane.appendChild(customCssInput);

        const ioLabel = document.createElement('div');
        ioLabel.className = 'ytm-tp-section-label';
        ioLabel.textContent = 'Eksport / Import konfiguracji i statystyk (JSON)';
        advPane.appendChild(ioLabel);

        const jsonIoInput = document.createElement('textarea');
        jsonIoInput.className = 'ytm-tp-textarea';
        jsonIoInput.style.minHeight = '64px';
        jsonIoInput.placeholder = 'Tu możesz wkleić wyeksportowany JSON motywu lub pełnego backupu...';
        advPane.appendChild(jsonIoInput);

        const btnRow = document.createElement('div');
        btnRow.className = 'ytm-tp-btn-row';
        const exportBtn = document.createElement('button');
        exportBtn.type = 'button';
        exportBtn.className = 'ytm-tp-btn';
        exportBtn.textContent = 'Kopiuj JSON';
        exportBtn.addEventListener('click', () => {
            const json = JSON.stringify(sanitizeThemeForExport(currentTheme), null, 2);
            jsonIoInput.value = json;
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(json).catch(() => {});
            }
            exportBtn.textContent = 'Skopiowano!';
            setTimeout(() => { exportBtn.textContent = 'Kopiuj JSON'; }, 1500);
        });

        const importBtn = document.createElement('button');
        importBtn.type = 'button';
        importBtn.className = 'ytm-tp-btn';
        importBtn.textContent = 'Wczytaj JSON';
        importBtn.addEventListener('click', () => {
            try {
                const parsed = JSON.parse(jsonIoInput.value);
                applyImportedBackupObject(parsed);
                importBtn.textContent = 'Wczytano!';
                setTimeout(() => { importBtn.textContent = 'Wczytaj JSON'; }, 1500);
            }
            catch (_err) {
                importBtn.textContent = 'Błędny JSON';
                setTimeout(() => { importBtn.textContent = 'Wczytaj JSON'; }, 1500);
            }
        });
        btnRow.appendChild(exportBtn);
        btnRow.appendChild(importBtn);
        advPane.appendChild(btnRow);

        const fileBtnRow = document.createElement('div');
        fileBtnRow.className = 'ytm-tp-btn-row';
        fileBtnRow.style.marginTop = '6px';
        const saveBackupFileBtn = document.createElement('button');
        saveBackupFileBtn.type = 'button';
        saveBackupFileBtn.className = 'ytm-tp-btn';
        saveBackupFileBtn.textContent = 'Pobierz backup .json';
        saveBackupFileBtn.addEventListener('click', () => downloadJsonBackup({ includeTheme: true, includeStats: true }));
        const loadBackupFileBtn = document.createElement('button');
        loadBackupFileBtn.type = 'button';
        loadBackupFileBtn.className = 'ytm-tp-btn';
        loadBackupFileBtn.textContent = 'Wczytaj z pliku .json';
        loadBackupFileBtn.addEventListener('click', () => pickAndImportJsonFile());
        fileBtnRow.appendChild(saveBackupFileBtn);
        fileBtnRow.appendChild(loadBackupFileBtn);
        advPane.appendChild(fileBtnRow);

        // Footer
        const footer = document.createElement('div');
        footer.className = 'ytm-tp-footer';
        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'ytm-tp-btn';
        resetBtn.textContent = 'Resetuj wszystko';
        resetBtn.addEventListener('click', () => {
            updateAndSave({ ...DEFAULT_THEME, savedPresets: currentTheme.savedPresets });
        });
        const hint = document.createElement('span');
        hint.className = 'ytm-tp-hint';
        hint.textContent = 'Ctrl+K: Paleta • Ctrl+Shift+T: Panel';
        footer.appendChild(resetBtn);
        footer.appendChild(hint);
        root.appendChild(footer);

        const renderSavedPresets = () => {
            savedGrid.textContent = '';
            if (currentTheme.savedPresets.length === 0) {
                const empty = document.createElement('span');
                empty.className = 'ytm-tp-hint';
                empty.style.gridColumn = '1 / -1';
                empty.textContent = 'Brak zapisanych własnych motywów.';
                savedGrid.appendChild(empty);
                return;
            }
            currentTheme.savedPresets.forEach((sp) => {
                const wrap = document.createElement('div');
                wrap.className = 'ytm-tp-preset-wrap';

                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'ytm-tp-preset-btn';
                btn.style.paddingRight = '26px';
                if (currentTheme.preset === sp.id) btn.classList.add('active');

                const swatch = document.createElement('span');
                swatch.className = 'ytm-tp-swatch';
                swatch.style.background = `linear-gradient(135deg, ${sp.bgColor || '#121212'} 45%, ${sp.accentColor || '#a855f7'} 55%)`;

                const nameSpan = document.createElement('span');
                nameSpan.textContent = sp.name;

                btn.appendChild(swatch);
                btn.appendChild(nameSpan);
                btn.addEventListener('click', () => {
                    const { id: _id, name: _name, hiddenShelfTitles: _hst, hiddenSelectors: _hs, hiddenKeywords: _hk, homeWhitelistMode: _hwm, allowedHomeTitles: _aht, ...presetValues } = sp;
                    updateAndSave({
                        ...presetValues,
                        preset: sp.id,
                        savedPresets: currentTheme.savedPresets
                    }, true);
                });

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'ytm-tp-preset-del';
                delBtn.textContent = '×';
                delBtn.title = 'Usuń zapisany motyw';
                delBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    updateAndSave({
                        savedPresets: currentTheme.savedPresets.filter((item) => item.id !== sp.id)
                    });
                });

                wrap.appendChild(btn);
                wrap.appendChild(delBtn);
                savedGrid.appendChild(wrap);
            });
        };

        const renderHiderLists = () => {
            detectedList.textContent = '';
            const seen = new Set();
            const titlesOnPage = [];
            document.querySelectorAll(SHELF_SELECTOR).forEach((shelf) => {
                const t = getShelfTitle(shelf);
                if (t && !seen.has(t.toLowerCase())) {
                    seen.add(t.toLowerCase());
                    titlesOnPage.push(t);
                }
            });

            if (titlesOnPage.length === 0) {
                const empty = document.createElement('span');
                empty.className = 'ytm-tp-hint';
                empty.textContent = 'Brak sekcji z nagłówkami na tym ekranie (przewiń stronę główną i kliknij Odśwież).';
                detectedList.appendChild(empty);
            } else {
                titlesOnPage.forEach((t) => {
                    const item = document.createElement('div');
                    item.className = 'ytm-hider-item';
                    const nameSpan = document.createElement('span');
                    nameSpan.className = 'ytm-hider-item-name';
                    nameSpan.textContent = t;
                    nameSpan.title = t;

                    const isHiddenByList = currentTheme.hiddenShelfTitles.some((x) => x.toLowerCase() === t.toLowerCase());
                    const isAllowed = currentTheme.allowedHomeTitles.some((x) => x.toLowerCase() === t.toLowerCase());
                    const isHiddenTotal = shouldHideShelf(t, currentTheme, null);

                    const toggleBtn = document.createElement('button');
                    toggleBtn.type = 'button';
                    toggleBtn.className = isHiddenTotal ? 'ytm-tp-btn' : 'ytm-tp-btn ytm-tp-btn-danger';
                    toggleBtn.style.padding = '3px 9px';
                    toggleBtn.style.fontSize = '11px';
                    toggleBtn.textContent = isHiddenTotal ? 'Pokaż' : 'Ukryj';
                    toggleBtn.addEventListener('click', () => {
                        if (currentTheme.homeWhitelistMode && isHomeRoute()) {
                            if (isHiddenTotal) {
                                updateAndSave({
                                    hiddenShelfTitles: currentTheme.hiddenShelfTitles.filter((x) => x.toLowerCase() !== t.toLowerCase()),
                                    allowedHomeTitles: isAllowed ? currentTheme.allowedHomeTitles : [...currentTheme.allowedHomeTitles, t]
                                }, true);
                            } else {
                                updateAndSave({
                                    allowedHomeTitles: currentTheme.allowedHomeTitles.filter((x) => x.toLowerCase() !== t.toLowerCase())
                                }, true);
                            }
                            return;
                        }
                        if (isHiddenByList) {
                            updateAndSave({
                                hiddenShelfTitles: currentTheme.hiddenShelfTitles.filter((x) => x.toLowerCase() !== t.toLowerCase())
                            }, true);
                        } else if (!isHiddenTotal) {
                            updateAndSave({
                                hiddenShelfTitles: [...currentTheme.hiddenShelfTitles, t]
                            }, true);
                        } else {
                            const lower = t.toLowerCase();
                            const patch = {};
                            if (/^(od społeczności|from the community|community playlists|od słuchaczy)$/i.test(lower)) patch.hideCommunity = false;
                            if (/(podcast|programy|episodes for later|odcinki|audycje)/i.test(lower)) patch.hidePodcasts = false;
                            if (/^(polecane teledyski|teledyski|recommended music videos|music videos|wideo)$/i.test(lower)) patch.hideMusicVideos = false;
                            if (/^(samples|krótkie klipy|shorts)$/i.test(lower)) patch.hideSamples = false;
                            if (/^(listy przebojów|charts|popularne|trending|na czasie)$/i.test(lower)) patch.hideCharts = false;
                            updateAndSave(patch, true);
                        }
                    });
                    item.appendChild(nameSpan);
                    item.appendChild(toggleBtn);
                    detectedList.appendChild(item);
                });
            }

            customHiddenList.textContent = '';
            const totalManual = currentTheme.hiddenShelfTitles.length + currentTheme.hiddenSelectors.length;
            if (totalManual === 0) {
                const empty = document.createElement('span');
                empty.className = 'ytm-tp-hint';
                empty.textContent = 'Brak ręcznie ukrytych sekcji ani elementów.';
                customHiddenList.appendChild(empty);
            } else {
                currentTheme.hiddenShelfTitles.forEach((t) => {
                    const item = document.createElement('div');
                    item.className = 'ytm-hider-item';
                    const nameSpan = document.createElement('span');
                    nameSpan.className = 'ytm-hider-item-name';
                    nameSpan.textContent = `Sekcja: ${t}`;
                    nameSpan.title = t;
                    const restoreBtn = document.createElement('button');
                    restoreBtn.type = 'button';
                    restoreBtn.className = 'ytm-tp-btn';
                    restoreBtn.style.padding = '3px 9px';
                    restoreBtn.style.fontSize = '11px';
                    restoreBtn.textContent = 'Przywróć';
                    restoreBtn.addEventListener('click', () => {
                        updateAndSave({
                            hiddenShelfTitles: currentTheme.hiddenShelfTitles.filter((x) => x !== t)
                        });
                    });
                    item.appendChild(nameSpan);
                    item.appendChild(restoreBtn);
                    customHiddenList.appendChild(item);
                });

                currentTheme.hiddenSelectors.forEach((sel) => {
                    const item = document.createElement('div');
                    item.className = 'ytm-hider-item';
                    const nameSpan = document.createElement('span');
                    nameSpan.className = 'ytm-hider-item-name';
                    nameSpan.textContent = `Element: ${sel}`;
                    nameSpan.title = sel;
                    const restoreBtn = document.createElement('button');
                    restoreBtn.type = 'button';
                    restoreBtn.className = 'ytm-tp-btn';
                    restoreBtn.style.padding = '3px 9px';
                    restoreBtn.style.fontSize = '11px';
                    restoreBtn.textContent = 'Przywróć';
                    restoreBtn.addEventListener('click', () => {
                        updateAndSave({
                            hiddenSelectors: currentTheme.hiddenSelectors.filter((x) => x !== sel)
                        });
                    });
                    item.appendChild(nameSpan);
                    item.appendChild(restoreBtn);
                    customHiddenList.appendChild(item);
                });
            }
        };

        const syncFn = () => {
            if (!root.isConnected) {
                syncCallbacks.delete(syncFn);
                return;
            }
            const isPanelVisible = root.id === 'ytm-theme-panel'
                ? root.classList.contains('open')
                : root.style.display !== 'none';
            if (!isPanelVisible) return;
            pillEnable.classList.toggle('active', currentTheme.enabled);
            pillAdaptive.classList.toggle('active', currentTheme.enabled && currentTheme.adaptiveAccent);
            pillAmbient.classList.toggle('active', currentTheme.enabled && currentTheme.ambientBg);

            Object.keys(tabButtons).forEach((id) => {
                tabButtons[id].classList.toggle('active', activeTab === id);
                tabContainers[id].style.display = activeTab === id ? 'block' : 'none';
            });
            builtInPresetBtns.forEach(({ id, btn }) => {
                btn.classList.toggle('active', currentTheme.preset === id);
            });
            renderSavedPresets();

            adaptiveCheck.checked = currentTheme.adaptiveAccent;
            const effectiveAccent = getEffectiveAccent(currentTheme);
            Object.keys(colorInputs).forEach((key) => {
                const val = key === 'accentColor' ? effectiveAccent : currentTheme[key];
                colorInputs[key].input.value = val;
                colorInputs[key].hex.textContent = val.toUpperCase();
            });
            ambientCheck.checked = currentTheme.ambientBg;
            ambientDarkRange.input.value = String(currentTheme.ambientDarkness);
            ambientDarkRange.valSpan.textContent = `${currentTheme.ambientDarkness}%`;
            ambientBlurRange.input.value = String(currentTheme.ambientBlur);
            ambientBlurRange.valSpan.textContent = `${currentTheme.ambientBlur} px`;
            if (document.activeElement !== customBgInput) {
                customBgInput.value = currentTheme.customBgUrl;
            }
            glassCheck.checked = currentTheme.glassBlur;
            appleGlassCheck.checked = currentTheme.appleGlassUi;
            hideBannerCutCheck.checked = currentTheme.hideHomeBannerCut;
            opacityRange.input.value = String(currentTheme.surfaceOpacity);
            opacityRange.valSpan.textContent = `${currentTheme.surfaceOpacity}%`;
            radiusRange.input.value = String(currentTheme.radius);
            radiusRange.valSpan.textContent = `${currentTheme.radius} px`;
            barPosSelect.value = currentTheme.playerBarPosition;
            floatingBarCheck.checked = currentTheme.floatingPlayerBar;
            centeredCheck.checked = currentTheme.centeredControls;
            spinCheck.checked = currentTheme.spinCover;
            compactCheck.checked = currentTheme.compactDensity;
            cardSelect.value = currentTheme.cardStyle;
            sidebarSelect.value = currentTheme.sidebarMode;
            bordersCheck.checked = currentTheme.showBorders;
            hideUpgradeCheck.checked = currentTheme.hideUpgrade;
            hideScrollCheck.checked = currentTheme.hideScrollbars;
            hideCommunityCheck.checked = currentTheme.hideCommunity;
            hidePodcastsCheck.checked = currentTheme.hidePodcasts;
            hideVideosCheck.checked = currentTheme.hideMusicVideos;
            hideSamplesCheck.checked = currentTheme.hideSamples;
            hideChartsCheck.checked = currentTheme.hideCharts;
            hideChipsCheck.checked = currentTheme.hideMoodChips;
            hideCastCheck.checked = currentTheme.hideCastBtn;
            hiderUpgradeCheck.checked = currentTheme.hideUpgrade;
            whitelistCheck.checked = currentTheme.homeWhitelistMode;
            if (document.activeElement !== keywordsInput) {
                keywordsInput.value = currentTheme.hiddenKeywords || '';
            }
            if (activeTab === 'hider') {
                const isPanelVisible = root.id === 'ytm-theme-panel'
                    ? root.classList.contains('open')
                    : root.style.display !== 'none';
                if (isPanelVisible) {
                    renderHiderLists();
                }
            }
            fontSelect.value = currentTheme.fontFamily;
            scaleRange.input.value = String(currentTheme.uiScale);
            scaleRange.valSpan.textContent = `${currentTheme.uiScale}%`;
            if (document.activeElement !== customCssInput) {
                customCssInput.value = currentTheme.customCss || '';
            }
            rpcCheck.checked = currentTheme.discordRpcEnabled;
            trayCheck.checked = currentTheme.minimizeToTray;
            globalKeysCheck.checked = currentTheme.globalShortcuts;
            shortcutBox.style.opacity = currentTheme.globalShortcuts ? '1' : '0.52';
            const scMap = currentTheme.customShortcuts || DEFAULT_THEME.customShortcuts;
            Object.keys(shortcutButtons).forEach((action) => {
                const b = shortcutButtons[action];
                if (!b.classList.contains('recording')) {
                    b.textContent = formatAccelDisplay(scMap[action]);
                }
            });
            ipcRenderer.invoke('ytm-shortcuts-status').then((st) => {
                if (!st || typeof st !== 'object') return;
                Object.keys(shortcutButtons).forEach((action) => {
                    const b = shortcutButtons[action];
                    const isBad = currentTheme.globalShortcuts && (st[action] === 'conflict' || st[action] === 'invalid');
                    b.classList.toggle('conflict', Boolean(isBad));
                    b.title = isBad
                        ? 'Konflikt lub nieobsługiwany skrót w systemie Windows — kliknij, aby zmienić'
                        : 'Kliknij, aby ustawić skrót (Backspace wyłącza, Esc anuluje)';
                });
            }).catch(() => {});

            sponsorCheck.checked = currentTheme.sponsorBlockEnabled;
            wheelVolCheck.checked = currentTheme.wheelVolume;
            logVolCheck.checked = currentTheme.logVolume;
            skipDislikeCheck.checked = currentTheme.skipDisliked;
            preferAudioCheck.checked = currentTheme.preferAudioVersion;
            fadeCheck.checked = currentTheme.smoothFade;
            crossfadeCheck.checked = currentTheme.crossfadeEnabled;
            const cfVal = clampNum(currentTheme.crossfadeSec, 1, 4, 2);
            crossfadeRange.input.value = String(cfVal);
            crossfadeRange.valSpan.textContent = `${cfVal} s`;
            resumeLaunchCheck.checked = currentTheme.resumeOnLaunch;
            antiRepeatCheck.checked = currentTheme.antiRepeat;
            autoMutePauseCheck.checked = currentTheme.autoPauseOnMute;
            if (document.activeElement !== blockedInput) {
                blockedInput.value = currentTheme.blockedTerms || '';
            }
            normCheck.checked = currentTheme.normalizeAudio;
            nightCheck.checked = currentTheme.nightMode;
            vizCheck.checked = currentTheme.visualizerEnabled;
            const bassVal = Number(currentTheme.bassBoost) || 0;
            bassBoostRange.input.value = String(bassVal);
            bassBoostRange.valSpan.textContent = `+${bassVal} dB`;
            panelDuckBtn.classList.toggle('active', audioDuckActive);
            const bal = Number(currentTheme.audioBalance) || 0;
            balanceRange.input.value = String(bal);
            balanceRange.valSpan.textContent = bal === 0 ? 'Środek' : (bal < 0 ? `L ${Math.abs(bal)}%` : `P ${bal}%`);
            if (Array.from(audioOutSelect.options).some((o) => o.value === (currentTheme.audioOutputId || 'default'))) {
                audioOutSelect.value = currentTheme.audioOutputId || 'default';
            }
            eqCheck.checked = currentTheme.eqEnabled;
            eqPresetSelect.value = currentTheme.eqPreset;
            eqSliders.forEach(({ slider, dbSpan }, idx) => {
                const v = Number(currentTheme.eqBands[idx]) || 0;
                slider.value = String(v);
                dbSpan.textContent = `${v > 0 ? '+' : ''}${v}dB`;
            });
            sleepStatusHint.textContent = `Status: ${getSleepTimerStatusText()}`;
            if (activeTab === 'stats') {
                const isPanelVisible = root.id === 'ytm-theme-panel'
                    ? root.classList.contains('open')
                    : root.style.display !== 'none';
                if (isPanelVisible) {
                    renderStatsPane();
                }
            }
            langBtn.textContent = currentTheme.language === 'en' ? 'EN' : 'PL';
            applyLanguageToDom(root);
            if (quickEqPopoverEl) applyLanguageToDom(quickEqPopoverEl);
        };

        syncCallbacks.add(syncFn);
        syncFn();
    }

    function buildFloatingPanel() {
        let panel = document.getElementById('ytm-theme-panel');
        if (panel) return panel;
        panel = document.createElement('div');
        panel.id = 'ytm-theme-panel';
        document.body.appendChild(panel);
        renderCustomizerBody(panel, {
            draggablePanel: panel,
            onClose: () => panel.classList.remove('open')
        });
        return panel;
    }

    function showUpdateModal(info) {
        if (!document.body || !info) return;
        let backdrop = document.getElementById('prism-update-backdrop');
        if (backdrop) backdrop.remove();

        const isEn = currentTheme.language === 'en';
        backdrop = document.createElement('div');
        backdrop.id = 'prism-update-backdrop';
        backdrop.style.cssText = 'position:fixed;inset:0;z-index:2147483645;background:rgba(0,0,0,0.62);display:flex;align-items:center;justify-content:center;padding:16px;';

        const modal = document.createElement('div');
        modal.id = 'prism-update-modal';
        modal.style.cssText = 'width:100%;max-width:420px;border-radius:18px;padding:20px 22px;background:rgba(16,16,24,0.96);border:1px solid rgba(255,255,255,0.16);box-shadow:0 24px 64px rgba(0,0,0,0.65);color:#fff;font-family:inherit;';

        const titleEl = document.createElement('div');
        titleEl.style.cssText = 'font-size:17px;font-weight:700;margin-bottom:8px;';
        titleEl.textContent = isEn ? 'Update available' : 'Dostępna aktualizacja';

        const msgEl = document.createElement('div');
        msgEl.style.cssText = 'font-size:13.5px;line-height:1.5;color:rgba(255,255,255,0.84);margin-bottom:14px;';
        msgEl.textContent = isEn
            ? `Update available from version ${info.currentVersion} to ${info.latestVersion}.`
            : `Dostępna aktualizacja z wersji ${info.currentVersion} na ${info.latestVersion}.`;

        const progWrap = document.createElement('div');
        progWrap.style.cssText = 'display:none;margin-bottom:14px;';
        const progTxt = document.createElement('div');
        progTxt.style.cssText = 'font-size:12px;color:rgba(255,255,255,0.75);margin-bottom:6px;';
        const progTrack = document.createElement('div');
        progTrack.style.cssText = 'height:7px;border-radius:999px;background:rgba(255,255,255,0.12);overflow:hidden;';
        const progFill = document.createElement('div');
        progFill.style.cssText = 'height:100%;width:0%;border-radius:999px;background:linear-gradient(90deg,#ff375f,#a855f7);transition:width 0.12s linear;';
        progTrack.appendChild(progFill);
        progWrap.appendChild(progTxt);
        progWrap.appendChild(progTrack);

        const btnRow = document.createElement('div');
        btnRow.style.cssText = 'display:flex;justify-content:flex-end;gap:10px;';

        const laterBtn = document.createElement('button');
        laterBtn.type = 'button';
        laterBtn.className = 'ytm-tp-btn';
        laterBtn.textContent = isEn ? 'Later' : 'Później';

        const nowBtn = document.createElement('button');
        nowBtn.type = 'button';
        nowBtn.className = 'ytm-tp-btn ytm-tp-btn-primary';
        nowBtn.textContent = isEn ? 'Update now' : 'Zaktualizuj teraz';

        let isDownloading = false;
        const onProgress = (_evt, p) => {
            if (!p) return;
            const pct = Math.max(0, Math.min(100, Number(p.percent) || 0));
            progFill.style.width = `${pct}%`;
            progTxt.textContent = isEn
                ? `Downloading update... ${pct}% (${p.receivedMB || '0'} / ${p.totalMB || '?'} MB)`
                : `Pobieranie aktualizacji... ${pct}% (${p.receivedMB || '0'} / ${p.totalMB || '?'} MB)`;
        };

        const cleanupModal = () => {
            if (isDownloading) return;
            if (ipcRenderer && typeof ipcRenderer.removeListener === 'function') {
                ipcRenderer.removeListener('ytm-update-progress', onProgress);
            }
            backdrop.remove();
        };

        laterBtn.addEventListener('click', cleanupModal);
        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) cleanupModal();
        });

        nowBtn.addEventListener('click', () => {
            if (isDownloading) return;
            if (!info.downloadUrl) {
                window.open(info.releaseUrl || 'https://github.com/polsacik67/PrismPlay/releases', '_blank', 'noopener');
                cleanupModal();
                return;
            }
            isDownloading = true;
            laterBtn.disabled = true;
            nowBtn.disabled = true;
            nowBtn.textContent = isEn ? 'Downloading...' : 'Pobieranie...';
            progWrap.style.display = 'block';
            progTxt.textContent = isEn ? 'Connecting to GitHub...' : 'Łączenie z GitHubem...';
            if (ipcRenderer && typeof ipcRenderer.on === 'function') {
                ipcRenderer.on('ytm-update-progress', onProgress);
            }
            ipcRenderer.invoke('ytm-install-update', { downloadUrl: info.downloadUrl }).then((res) => {
                if (res && res.ok) {
                    progFill.style.width = '100%';
                    progTxt.textContent = isEn ? 'Launching installer...' : 'Uruchamianie instalatora...';
                } else {
                    isDownloading = false;
                    laterBtn.disabled = false;
                    nowBtn.disabled = false;
                    nowBtn.textContent = isEn ? 'Update now' : 'Zaktualizuj teraz';
                    if (ipcRenderer && typeof ipcRenderer.removeListener === 'function') {
                        ipcRenderer.removeListener('ytm-update-progress', onProgress);
                    }
                    progTxt.textContent = (isEn ? 'Update failed: ' : 'Błąd aktualizacji: ') + (res && res.error ? res.error : '');
                }
            }).catch(() => {
                isDownloading = false;
                laterBtn.disabled = false;
                nowBtn.disabled = false;
                nowBtn.textContent = isEn ? 'Update now' : 'Zaktualizuj teraz';
                if (ipcRenderer && typeof ipcRenderer.removeListener === 'function') {
                    ipcRenderer.removeListener('ytm-update-progress', onProgress);
                }
                progTxt.textContent = isEn ? 'Download error' : 'Błąd pobierania';
            });
        });

        btnRow.appendChild(laterBtn);
        btnRow.appendChild(nowBtn);
        modal.appendChild(titleEl);
        modal.appendChild(msgEl);
        modal.appendChild(progWrap);
        modal.appendChild(btnRow);
        backdrop.appendChild(modal);
        document.body.appendChild(backdrop);
    }

    function togglePanel(forceOpen) {
        const panel = buildFloatingPanel();
        if (typeof forceOpen === 'boolean') {
            panel.classList.toggle('open', forceOpen);
        } else {
            panel.classList.toggle('open');
        }
        syncAllPanels();
    }

    // === Tryb wskazywania elementów myszką (Element Picker) ===
    let isPickerActive = false;

    function buildElementSelector(el) {
        if (!el || el === document.body || el === document.documentElement) return '';
        if (el.id && /^[a-zA-Z][\w-]*$/.test(el.id) && document.querySelectorAll(`#${el.id}`).length === 1) {
            return `#${el.id}`;
        }
        const tag = el.tagName.toLowerCase();
        if (tag === 'ytmusic-guide-entry-renderer') {
            const link = el.querySelector('a[href]');
            const href = link && link.getAttribute('href');
            if (href) {
                return `ytmusic-guide-entry-renderer:has(a[href="${href.replace(/"/g, '\\"')}"])`;
            }
        }
        if (tag === 'ytmusic-pivot-bar-item-renderer' && el.getAttribute('tab-id')) {
            return `ytmusic-pivot-bar-item-renderer[tab-id="${el.getAttribute('tab-id').replace(/"/g, '\\"')}"]`;
        }
        const parts = [];
        let cur = el;
        for (let depth = 0; cur && cur.nodeType === 1 && depth < 4; depth++) {
            const cTag = cur.tagName.toLowerCase();
            if (cTag === 'ytmusic-app' || cTag === 'body' || cTag === 'html') break;
            if (cur.id && /^[a-zA-Z][\w-]*$/.test(cur.id) && document.querySelectorAll(`#${cur.id}`).length === 1) {
                parts.unshift(`#${cur.id}`);
                break;
            }
            let part = cTag;
            const parent = cur.parentElement;
            if (parent) {
                const sameTag = Array.from(parent.children).filter((ch) => ch.tagName === cur.tagName);
                if (sameTag.length > 1) {
                    part += `:nth-of-type(${sameTag.indexOf(cur) + 1})`;
                }
            }
            parts.unshift(part);
            cur = parent;
        }
        return parts.join(' > ');
    }

    function pickSemanticTarget(rawEl) {
        if (!rawEl || !rawEl.closest) return null;
        if (rawEl.closest('#ytm-picker-banner, #ytm-picker-highlight, #ytm-theme-panel, ytmusic-settings-page')) {
            return null;
        }
        const snapped = rawEl.closest(
            'ytmusic-carousel-shelf-renderer, ytmusic-immersive-carousel-shelf-renderer, ytmusic-shelf-renderer, '
            + 'ytmusic-taste-builder-renderer, ytmusic-feed-filter-chip-bar-renderer, ytmusic-guide-entry-renderer, '
            + 'ytmusic-pivot-bar-item-renderer, ytmusic-two-row-item-renderer, ytmusic-responsive-list-item-renderer, '
            + 'ytmusic-mealbar-promo-renderer, ytmusic-statement-banner-renderer, ytmusic-cast-button'
        );
        if (snapped) return snapped;
        const tag = rawEl.tagName ? rawEl.tagName.toLowerCase() : '';
        if (['body', 'html', 'ytmusic-app', 'ytmusic-app-layout'].includes(tag)) return null;
        return rawEl;
    }

    function startElementPicker() {
        if (isPickerActive) return;
        isPickerActive = true;

        const floatingPanel = document.getElementById('ytm-theme-panel');
        const wasPanelOpen = Boolean(floatingPanel && floatingPanel.classList.contains('open'));
        if (floatingPanel) floatingPanel.classList.remove('open');

        const settingsDialog = document.querySelector('ytmusic-settings-page') && document.querySelector('ytmusic-settings-page').closest('tp-yt-paper-dialog');
        const wasDialogOpen = Boolean(settingsDialog && settingsDialog.getAttribute('aria-hidden') !== 'true');
        if (settingsDialog && typeof settingsDialog.close === 'function') {
            settingsDialog.close();
        }

        const banner = document.createElement('div');
        banner.id = 'ytm-picker-banner';
        const bannerTxt = document.createElement('span');
        bannerTxt.textContent = 'Kliknij sekcję lub element, który chcesz ukryć (PPM lub Esc anuluje)';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'ytm-tp-btn';
        cancelBtn.textContent = 'Anuluj';
        banner.appendChild(bannerTxt);
        banner.appendChild(cancelBtn);
        document.body.appendChild(banner);

        const highlight = document.createElement('div');
        highlight.id = 'ytm-picker-highlight';
        highlight.style.display = 'none';
        const label = document.createElement('div');
        label.id = 'ytm-picker-label';
        highlight.appendChild(label);
        document.body.appendChild(highlight);

        let hoveredTarget = null;

        function stopPicker(restoreUi) {
            if (!isPickerActive) return;
            isPickerActive = false;
            window.removeEventListener('mousemove', onMove, true);
            window.removeEventListener('click', onClick, true);
            window.removeEventListener('contextmenu', onCancel, true);
            window.removeEventListener('keydown', onKey, true);
            banner.remove();
            highlight.remove();
            if (restoreUi) {
                activeTab = 'hider';
                if (wasDialogOpen && settingsDialog && typeof settingsDialog.open === 'function') {
                    settingsDialog.open();
                    const navEntry = document.getElementById('ytm-settings-nav-entry');
                    if (navEntry) navEntry.click();
                } else if (wasPanelOpen || !wasDialogOpen) {
                    togglePanel(true);
                }
            }
        }

        function onMove(e) {
            const raw = document.elementFromPoint(e.clientX, e.clientY);
            const target = pickSemanticTarget(raw);
            hoveredTarget = target;
            if (!target) {
                highlight.style.display = 'none';
                return;
            }
            const rect = target.getBoundingClientRect();
            highlight.style.display = 'block';
            highlight.style.left = `${rect.left}px`;
            highlight.style.top = `${rect.top}px`;
            highlight.style.width = `${rect.width}px`;
            highlight.style.height = `${rect.height}px`;
            const shelfTitle = target.matches(SHELF_SELECTOR) ? getShelfTitle(target) : '';
            label.textContent = shelfTitle ? `Sekcja: ${shelfTitle}` : `Element: ${target.tagName.toLowerCase()}`;
        }

        function onClick(e) {
            if (e.target === cancelBtn || banner.contains(e.target)) {
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();

            const target = hoveredTarget || pickSemanticTarget(document.elementFromPoint(e.clientX, e.clientY));
            if (target) {
                const shelfTitle = target.matches(SHELF_SELECTOR) ? getShelfTitle(target) : '';
                if (shelfTitle) {
                    if (!currentTheme.hiddenShelfTitles.some((t) => t.toLowerCase() === shelfTitle.toLowerCase())) {
                        updateAndSave({
                            hiddenShelfTitles: [...currentTheme.hiddenShelfTitles, shelfTitle]
                        }, true);
                    }
                } else {
                    const sel = buildElementSelector(target);
                    if (sel && !currentTheme.hiddenSelectors.includes(sel)) {
                        updateAndSave({
                            hiddenSelectors: [...currentTheme.hiddenSelectors, sel]
                        }, true);
                    }
                }
            }
            stopPicker(true);
        }

        function onCancel(e) {
            e.preventDefault();
            e.stopPropagation();
            stopPicker(true);
        }

        function onKey(e) {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                stopPicker(true);
            }
        }

        cancelBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            stopPicker(true);
        });
        window.addEventListener('mousemove', onMove, true);
        window.addEventListener('click', onClick, true);
        window.addEventListener('contextmenu', onCancel, true);
        window.addEventListener('keydown', onKey, true);
    }

    // === Integracja z menu profilu i oknem Ustawień YouTube Music ===
    function integrateWithYoutubeSettings() {
        const popupMenu = document.querySelector('ytmusic-multi-page-menu-renderer #sections, ytmusic-multi-page-menu-renderer #container');
        if (popupMenu && !document.getElementById('ytm-menu-ui-entry')) {
            const entry = document.createElement('button');
            entry.id = 'ytm-menu-ui-entry';
            entry.type = 'button';
            entry.appendChild(createPaletteSvg());
            const textSpan = document.createElement('span');
            textSpan.textContent = 'Wygląd i motyw (UI)';
            entry.appendChild(textSpan);
            entry.addEventListener('click', (e) => {
                e.stopPropagation();
                const dropdown = popupMenu.closest('tp-yt-iron-dropdown');
                if (dropdown && typeof dropdown.close === 'function') {
                    dropdown.close();
                } else if (dropdown) {
                    dropdown.style.display = 'none';
                }
                togglePanel(true);
            });
            popupMenu.appendChild(entry);
        }

        const settingsPage = document.querySelector('ytmusic-settings-page');
        if (settingsPage) {
            const dialog = settingsPage.closest('tp-yt-paper-dialog');
            const categoryMenu = settingsPage.querySelector('.category-menu, tp-yt-paper-listbox');
            const categoryContent = settingsPage.querySelector('.category-content, #items');

            if (categoryMenu && categoryContent && !document.getElementById('ytm-settings-nav-entry')) {
                const navEntry = document.createElement('button');
                navEntry.id = 'ytm-settings-nav-entry';
                navEntry.type = 'button';
                navEntry.appendChild(createPaletteSvg());
                const label = document.createElement('span');
                label.textContent = 'Wygląd i motyw';
                navEntry.appendChild(label);

                let embeddedHost = document.getElementById('ytm-settings-embedded-host');
                if (!embeddedHost) {
                    embeddedHost = document.createElement('div');
                    embeddedHost.id = 'ytm-settings-embedded-host';
                    embeddedHost.className = 'ytm-embedded-customizer';
                    embeddedHost.style.display = 'none';
                    categoryContent.parentElement.insertBefore(embeddedHost, categoryContent.nextSibling);
                    renderCustomizerBody(embeddedHost);
                }

                const showNativeSettings = () => {
                    navEntry.classList.remove('active');
                    embeddedHost.style.display = 'none';
                    categoryContent.style.display = '';
                };

                navEntry.addEventListener('click', (e) => {
                    e.stopPropagation();
                    navEntry.classList.add('active');
                    categoryContent.style.display = 'none';
                    embeddedHost.style.display = 'block';
                    syncAllPanels();
                });

                categoryMenu.addEventListener('click', (e) => {
                    if (e.target !== navEntry && !navEntry.contains(e.target)) {
                        showNativeSettings();
                    }
                });

                if (dialog) {
                    dialog.addEventListener('iron-overlay-closed', showNativeSettings);
                }

                categoryMenu.appendChild(navEntry);
            } else if (dialog && dialog.getAttribute('aria-hidden') === 'true') {
                const navEntry = document.getElementById('ytm-settings-nav-entry');
                const embeddedHost = document.getElementById('ytm-settings-embedded-host');
                if (navEntry && embeddedHost && categoryContent && embeddedHost.style.display !== 'none') {
                    navEntry.classList.remove('active');
                    embeddedHost.style.display = 'none';
                    categoryContent.style.display = '';
                }
            }
        }
    }

    function buildCommandPaletteActions(query) {
        const q = (query || '').trim();
        const actions = [];
        if (q) {
            actions.push({
                label: `Szukaj „${q}” w YouTube Music`,
                sub: 'Przejdź do wyników wyszukiwania',
                kbd: 'Enter',
                run: () => {
                    window.location.href = `https://music.youtube.com/search?q=${encodeURIComponent(q)}`;
                }
            });
        }
        const dispatchMedia = (act) => {
            const map = {
                toggle: 'ytmusic-player-bar .play-pause-button, ytmusic-player-bar #play-pause-button',
                next: 'ytmusic-player-bar .next-button',
                prev: 'ytmusic-player-bar .previous-button',
                like: 'ytmusic-player-bar ytmusic-like-button-renderer #button-shape-like button, ytmusic-player-bar .like',
                mute: 'ytmusic-player-bar .volume'
            };
            const el = map[act] ? document.querySelector(map[act]) : null;
            if (el) el.click();
        };
        actions.push(
            { label: 'Odtwórz / Pauza', sub: 'Sterowanie', kbd: 'Space', run: () => dispatchMedia('toggle') },
            { label: 'Następny utwór', sub: 'Sterowanie', kbd: '', run: () => dispatchMedia('next') },
            { label: 'Poprzedni utwór', sub: 'Sterowanie', kbd: '', run: () => dispatchMedia('prev') },
            { label: 'Polub / Odznacz utwór', sub: 'Sterowanie', kbd: '', run: () => dispatchMedia('like') },
            { label: 'Wycisz / Odcisz dźwięk', sub: 'Audio', kbd: '', run: () => dispatchMedia('mute') },
            { label: 'Przełącz teksty piosenki (Karaoke)', sub: 'Panel boczny', kbd: 'Alt+L', run: () => toggleLyricsDrawer() },
            { label: 'Przyciszenie Audio Ducking', sub: 'Audio', kbd: 'Alt+D', run: () => toggleAudioDuck() },
            { label: 'Kopiuj link YouTube', sub: 'Schowek', kbd: 'Ctrl+Shift+C', run: () => copyCurrentTrackInfo(false) },
            ...(!(typeof window !== 'undefined' && window.__prismElectronBridge) ? [
                {
                    label: 'Importuj sesję / cookies (Logowanie Google)',
                    sub: 'Wczytaj cookies.txt lub .json z przeglądarki',
                    kbd: '',
                    run: async () => {
                        const res = await ipcRenderer.invoke('ytm-import-cookies').catch(() => null);
                        if (res && res.ok) showToast(`Zaimportowano ${res.importedCount} cookies`);
                        else if (res && !res.canceled) showToast(res.error || 'Brak cookies Google w pliku');
                    }
                },
                {
                    label: 'Otwórz poradnik logowania (cookies.txt)',
                    sub: 'Instrukcja PL / EN w Notatniku',
                    kbd: '',
                    run: () => { ipcRenderer.invoke('ytm-open-login-guide').catch(() => {}); }
                },
                {
                    label: 'Otwórz YT Music w domyślnej przeglądarce',
                    sub: 'Zaloguj się i wyeksportuj cookies',
                    kbd: '',
                    run: () => { ipcRenderer.invoke('ytm-open-external', 'https://music.youtube.com/').catch(() => {}); }
                },
                {
                    label: 'Pokaż ekran powitalny (Logowanie Google)',
                    sub: 'Okno powitalne PL / EN i import cookies',
                    kbd: '',
                    run: () => { openOnboardingModal(); }
                },
                {
                    label: 'Szybki korektor EQ i wyjście audio',
                    sub: 'Mini-popup przy pasku odtwarzacza',
                    kbd: '',
                    run: () => { toggleQuickEqPopover(true); }
                }
            ] : []),
            { label: 'Otwórz Ustawienia PrismPlay', sub: 'Panel UI', kbd: 'Ctrl+Shift+T', run: () => togglePanel(true) },
            { label: 'Przełącz pływający pasek odtwarzania', sub: currentTheme.floatingPlayerBar ? 'Włączony' : 'Wyłączony', kbd: '', run: () => updateAndSave({ floatingPlayerBar: !currentTheme.floatingPlayerBar }, true) },
            { label: 'Przełącz akcent koloru z okładki', sub: currentTheme.adaptiveAccent ? 'Włączony' : 'Wyłączony', kbd: '', run: () => updateAndSave({ adaptiveAccent: !currentTheme.adaptiveAccent }, true) },
            { label: 'Przełącz Visualizer widma', sub: currentTheme.visualizerEnabled ? 'Włączony' : 'Wyłączony', kbd: '', run: () => updateAndSave({ visualizerEnabled: !currentTheme.visualizerEnabled }, true) },
            { label: 'Przełącz Equalizer 5-pasmowy', sub: currentTheme.eqEnabled ? 'Włączony' : 'Wyłączony', kbd: '', run: () => updateAndSave({ eqEnabled: !currentTheme.eqEnabled }, true) },
            { label: 'Wskaż element UI do ukrycia', sub: 'Element Picker', kbd: '', run: () => startElementPicker() },
            { label: 'Eksportuj pełny backup (JSON)', sub: 'Motyw + statystyki', kbd: '', run: () => downloadJsonBackup({ includeTheme: true, includeStats: true }) },
            { label: 'Importuj backup / motyw (JSON)', sub: 'Z pliku', kbd: '', run: () => pickAndImportJsonFile() },
            { label: 'Sleep Timer: 30 min (Pauza)', sub: 'Wyłącznik czasowy', kbd: '', run: () => startSleepTimer(30, 'pause') },
            { label: 'Sleep Timer: Po obecnym utworze', sub: 'Wyłącznik czasowy', kbd: '', run: () => startSleepTimer('track_end', 'pause') }
        );
        [
            ['colors', 'Motywy i kolory'],
            ['effects', 'Szkło i tło'],
            ['layout', 'Układ interfejsu'],
            ['features', 'Audio, skróty i Last.fm'],
            ['stats', 'Statystyki słuchania'],
            ['hider', 'Ukrywanie elementów'],
            ['advanced', 'Własny CSS i Backup']
        ].forEach(([tabId, tabTitle]) => {
            actions.push({
                label: `Karta ustawień: ${tabTitle}`,
                sub: 'PrismPlay',
                kbd: '',
                run: () => {
                    activeTab = tabId;
                    togglePanel(true);
                }
            });
        });
        PRESETS.forEach((p) => {
            actions.push({
                label: `Motyw: ${p.name}`,
                sub: 'Preset',
                kbd: '',
                run: () => {
                    const { id: _id, name: _name, ...presetValues } = p;
                    updateAndSave({ ...presetValues, preset: p.id }, true);
                    showToast(`Motyw: ${p.name}`);
                }
            });
        });
        const recents = Array.isArray(listeningStats.recentHistory) ? listeningStats.recentHistory.slice(0, 8) : [];
        recents.forEach((tr) => {
            if (!tr || !tr.videoId || !tr.title) return;
            actions.push({
                label: `Odtwórz: ${tr.title}`,
                sub: tr.artist || 'Historia',
                kbd: '',
                run: () => {
                    window.location.href = `https://music.youtube.com/watch?v=${encodeURIComponent(tr.videoId)}`;
                }
            });
        });
        if (!q) return actions.slice(0, 18);
        const ql = q.toLowerCase();
        const filtered = actions.filter((a, idx) => idx === 0 || a.label.toLowerCase().includes(ql) || (a.sub && a.sub.toLowerCase().includes(ql)));
        return filtered.slice(0, 20);
    }

    function ensureCommandPalette() {
        let backdrop = document.getElementById('prism-cmd-palette-backdrop');
        if (backdrop) return backdrop;
        backdrop = document.createElement('div');
        backdrop.id = 'prism-cmd-palette-backdrop';

        const box = document.createElement('div');
        box.id = 'prism-cmd-palette';
        const input = document.createElement('input');
        input.id = 'prism-cmd-input';
        input.type = 'text';
        input.placeholder = 'Wpisz komendę, motyw, utwór lub frazę do wyszukania...';

        const list = document.createElement('div');
        list.id = 'prism-cmd-list';
        box.appendChild(input);
        box.appendChild(list);
        backdrop.appendChild(box);
        document.body.appendChild(backdrop);

        let selectedIndex = 0;
        let currentItems = [];

        const closePalette = () => {
            backdrop.classList.remove('open');
        };
        const renderList = () => {
            currentItems = buildCommandPaletteActions(input.value);
            if (selectedIndex >= currentItems.length) selectedIndex = 0;
            list.textContent = '';
            currentItems.forEach((act, idx) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = idx === selectedIndex ? 'prism-cmd-item selected' : 'prism-cmd-item';
                const left = document.createElement('span');
                left.textContent = act.label;
                if (act.sub) {
                    const sub = document.createElement('span');
                    sub.className = 'prism-cmd-sub';
                    sub.textContent = act.sub;
                    left.appendChild(sub);
                }
                btn.appendChild(left);
                if (act.kbd) {
                    const kbd = document.createElement('span');
                    kbd.className = 'prism-cmd-kbd';
                    kbd.textContent = act.kbd;
                    btn.appendChild(kbd);
                }
                btn.addEventListener('click', () => {
                    closePalette();
                    act.run();
                });
                list.appendChild(btn);
            });
        };

        input.addEventListener('input', () => {
            selectedIndex = 0;
            renderList();
        });
        input.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (currentItems.length > 0) {
                    selectedIndex = (selectedIndex + 1) % currentItems.length;
                    renderList();
                }
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (currentItems.length > 0) {
                    selectedIndex = (selectedIndex - 1 + currentItems.length) % currentItems.length;
                    renderList();
                }
            } else if (e.key === 'Enter') {
                e.preventDefault();
                const chosen = currentItems[selectedIndex];
                if (chosen) {
                    closePalette();
                    chosen.run();
                }
            } else if (e.key === 'Escape') {
                e.preventDefault();
                closePalette();
            }
        });
        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) closePalette();
        });
        backdrop._refreshPalette = () => {
            input.value = '';
            selectedIndex = 0;
            renderList();
            setTimeout(() => input.focus(), 10);
        };
        return backdrop;
    }

    function toggleCommandPalette(forceOpen) {
        const backdrop = ensureCommandPalette();
        const next = typeof forceOpen === 'boolean' ? forceOpen : !backdrop.classList.contains('open');
        backdrop.classList.toggle('open', next);
        if (next && typeof backdrop._refreshPalette === 'function') {
            backdrop._refreshPalette();
        }
    }

    let onboardingLang = currentTheme.language === 'en' ? 'en' : 'pl';
    function openOnboardingModal() {
        onboardingLang = currentTheme.language === 'en' ? 'en' : 'pl';
        if (typeof window !== 'undefined' && window.__prismElectronBridge) return;
        let backdrop = document.getElementById('prism-onboarding-backdrop');
        if (!backdrop) {
            backdrop = document.createElement('div');
            backdrop.id = 'prism-onboarding-backdrop';
            const modal = document.createElement('div');
            modal.id = 'prism-onboarding-modal';
            backdrop.appendChild(modal);
            document.body.appendChild(backdrop);
        }
        const modal = backdrop.querySelector('#prism-onboarding-modal');
        const renderContent = () => {
            const isPl = onboardingLang === 'pl';
            modal.textContent = '';

            const top = document.createElement('div');
            top.className = 'prism-ob-top';
            const title = document.createElement('div');
            title.className = 'prism-ob-title';
            title.textContent = isPl ? 'Witaj w PrismPlay — Logowanie Google' : 'Welcome to PrismPlay — Google Sign-In';

            const langBox = document.createElement('div');
            langBox.className = 'prism-ob-lang';
            ['pl', 'en'].forEach((code) => {
                const lBtn = document.createElement('button');
                lBtn.type = 'button';
                lBtn.textContent = code.toUpperCase();
                if (onboardingLang === code) lBtn.classList.add('active');
                lBtn.addEventListener('click', () => {
                    onboardingLang = code;
                    renderContent();
                });
                langBox.appendChild(lBtn);
            });
            top.appendChild(title);
            top.appendChild(langBox);

            const desc = document.createElement('div');
            desc.className = 'prism-ob-desc';
            desc.textContent = isPl
                ? 'Google blokuje bezpośrednie logowanie wewnątrz aplikacji desktopowych Electron. Możesz w kilka sekund przenieść swoją sesję ze zwykłej przeglądarki:'
                : 'Google blocks direct sign-in inside Electron desktop apps. You can transfer your signed-in session from your regular browser in seconds:';

            const steps = document.createElement('ol');
            steps.className = 'prism-ob-steps';
            const stepTexts = isPl ? [
                'Otwórz music.youtube.com w swojej przeglądarce (Chrome, Edge, Firefox) i zaloguj się na konto Google.',
                'Wyeksportuj cookies przez rozszerzenie „Get cookies.txt LOCALLY” (cookies.txt) lub „Cookie-Editor” (JSON).',
                'Kliknij poniżej „Importuj cookies”, wskaż pobrany plik i gotowe — po imporcie usuń plik z dysku.'
            ] : [
                'Open music.youtube.com in your regular browser (Chrome, Edge, Firefox) and sign in to your Google account.',
                'Export cookies using “Get cookies.txt LOCALLY” (cookies.txt) or “Cookie-Editor” (JSON).',
                'Click “Import cookies” below, pick the exported file, and delete it from disk afterwards.'
            ];
            stepTexts.forEach((txt) => {
                const li = document.createElement('li');
                li.textContent = txt;
                steps.appendChild(li);
            });

            const actions = document.createElement('div');
            actions.className = 'prism-ob-actions';

            const btnImport = document.createElement('button');
            btnImport.type = 'button';
            btnImport.className = 'ytm-tp-btn primary';
            btnImport.textContent = isPl ? '🔑 Importuj cookies (.txt / .json)' : '🔑 Import cookies (.txt / .json)';
            btnImport.addEventListener('click', async () => {
                const res = await ipcRenderer.invoke('ytm-import-cookies').catch(() => null);
                if (!res || res.canceled) return;
                if (res.ok) {
                    ipcRenderer.invoke('ytm-onboarding-dismiss').catch(() => {});
                    backdrop.classList.remove('open');
                    showToast(isPl ? `Zaimportowano ${res.importedCount} cookies!` : `Imported ${res.importedCount} cookies!`);
                } else {
                    showToast(res.error || (isPl ? 'Nie znaleziono cookies Google w pliku' : 'No Google auth cookies found in file'));
                }
            });

            const btnBrowser = document.createElement('button');
            btnBrowser.type = 'button';
            btnBrowser.className = 'ytm-tp-btn';
            btnBrowser.textContent = isPl ? '🌐 Otwórz YT Music w przeglądarce' : '🌐 Open YT Music in browser';
            btnBrowser.addEventListener('click', () => {
                ipcRenderer.invoke('ytm-open-external', 'https://music.youtube.com/').catch(() => {});
            });

            const btnTxt = document.createElement('button');
            btnTxt.type = 'button';
            btnTxt.className = 'ytm-tp-btn';
            btnTxt.textContent = isPl ? '📄 Poradnik (.txt)' : '📄 Text guide (.txt)';
            btnTxt.addEventListener('click', () => {
                ipcRenderer.invoke('ytm-open-login-guide').catch(() => {});
            });

            const btnSkip = document.createElement('button');
            btnSkip.type = 'button';
            btnSkip.className = 'ytm-tp-btn';
            btnSkip.textContent = isPl ? 'Kontynuuj bez logowania' : 'Continue without login';
            btnSkip.addEventListener('click', () => {
                ipcRenderer.invoke('ytm-onboarding-dismiss').catch(() => {});
                backdrop.classList.remove('open');
            });

            actions.appendChild(btnImport);
            actions.appendChild(btnBrowser);
            actions.appendChild(btnTxt);
            actions.appendChild(btnSkip);

            modal.appendChild(top);
            modal.appendChild(desc);
            modal.appendChild(steps);
            modal.appendChild(actions);
        };
        renderContent();
        backdrop.classList.add('open');
    }

    const prismTestState = { checked: false, isTestMode: false, resetOnClose: false };
    if (!(typeof window !== 'undefined' && window.__prismElectronBridge)) {
        ipcRenderer.invoke('ytm-test-status').then((st) => {
            prismTestState.checked = true;
            if (st && st.isTestMode) {
                prismTestState.isTestMode = true;
                prismTestState.resetOnClose = Boolean(st.resetOnClose);
                ensureToggleButton();
            }
        }).catch(() => {});
        ipcRenderer.invoke('ytm-onboarding-status').then((ob) => {
            if (ob && ob.shouldShow) {
                setTimeout(() => {
                    if (!document.querySelector('ytmusic-nav-bar #avatar-btn')) {
                        openOnboardingModal();
                    }
                }, 900);
            }
        }).catch(() => {});
    }

    function updateTestResetBtnVisual(testBtn) {
        if (!testBtn) return;
        const on = Boolean(prismTestState.resetOnClose);
        testBtn.textContent = on ? '🗑️ Reset data after closing: ON' : '🔄 Reset data after closing';
        testBtn.classList.toggle('active', on);
        testBtn.style.width = 'auto';
        testBtn.style.padding = '0 10px';
        testBtn.style.fontSize = '11px';
        testBtn.style.fontWeight = '600';
        testBtn.style.whiteSpace = 'nowrap';
        testBtn.style.borderRadius = '999px';
        testBtn.style.borderColor = on ? 'rgba(239, 68, 68, 0.78)' : '';
        testBtn.style.background = on ? 'rgba(239, 68, 68, 0.24)' : '';
        testBtn.style.color = on ? '#fecaca' : '';
    }

    function ensureQuickEqPopover() {
        let pop = document.getElementById('prism-eq-popover');
        if (pop) return pop;
        pop = document.createElement('div');
        pop.id = 'prism-eq-popover';

        const head = document.createElement('div');
        head.className = 'prism-eq-pop-head';
        const title = document.createElement('span');
        title.textContent = '🎛️ Szybkie Audio & EQ';
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'ytm-tp-close';
        closeBtn.textContent = '✕';
        closeBtn.addEventListener('click', () => toggleQuickEqPopover(false));
        head.appendChild(title);
        head.appendChild(closeBtn);
        pop.appendChild(head);

        const mkRow = (lbl, ctrl) => {
            const row = document.createElement('div');
            row.className = 'ytm-tp-row';
            const span = document.createElement('span');
            span.textContent = lbl;
            row.appendChild(span);
            row.appendChild(ctrl);
            return row;
        };

        const eqToggle = document.createElement('input');
        eqToggle.type = 'checkbox';
        eqToggle.className = 'ytm-tp-switch';
        eqToggle.addEventListener('change', () => updateAndSave({ eqEnabled: eqToggle.checked }, true));
        pop.appendChild(mkRow('Equalizer', eqToggle));

        const presetSel = document.createElement('select');
        presetSel.className = 'ytm-tp-select';
        Object.keys(EQ_PRESETS).forEach((id) => {
            const opt = document.createElement('option');
            opt.value = id;
            opt.textContent = EQ_PRESETS[id].label;
            presetSel.appendChild(opt);
        });
        const customOpt = document.createElement('option');
        customOpt.value = 'custom';
        customOpt.textContent = 'Własny';
        presetSel.appendChild(customOpt);
        presetSel.addEventListener('change', () => {
            const p = EQ_PRESETS[presetSel.value];
            if (p) updateAndSave({ eqEnabled: true, eqPreset: presetSel.value, eqBands: [...p.bands] }, true);
        });
        pop.appendChild(mkRow('Preset EQ', presetSel));

        const bassWrap = document.createElement('div');
        bassWrap.className = 'ytm-tp-range-wrap';
        const bassInput = document.createElement('input');
        bassInput.type = 'range';
        bassInput.className = 'ytm-tp-range';
        bassInput.min = '0';
        bassInput.max = '12';
        const bassValSpan = document.createElement('span');
        bassValSpan.className = 'ytm-tp-range-val';
        bassInput.addEventListener('input', () => {
            const v = Number(bassInput.value);
            bassValSpan.textContent = `+${v} dB`;
            updateAndSave({ bassBoost: v });
        });
        bassWrap.appendChild(bassInput);
        bassWrap.appendChild(bassValSpan);
        pop.appendChild(mkRow('Sub-Bass', bassWrap));

        const pillRow = document.createElement('div');
        pillRow.className = 'ytm-tp-btn-row';
        pillRow.style.margin = '8px 0';
        const nightPill = document.createElement('button');
        nightPill.type = 'button';
        nightPill.className = 'ytm-tp-btn';
        nightPill.textContent = '🌙 Tryb nocny';
        nightPill.addEventListener('click', () => updateAndSave({ nightMode: !currentTheme.nightMode }, true));
        const normPill = document.createElement('button');
        normPill.type = 'button';
        normPill.className = 'ytm-tp-btn';
        normPill.textContent = '🔊 Normalizacja';
        normPill.addEventListener('click', () => updateAndSave({ normalizeAudio: !currentTheme.normalizeAudio }, true));
        pillRow.appendChild(nightPill);
        pillRow.appendChild(normPill);
        pop.appendChild(pillRow);

        const outSel = document.createElement('select');
        outSel.className = 'ytm-tp-select';
        outSel.style.maxWidth = '165px';
        const fillOut = (devices) => {
            if (!outSel.isConnected) {
                audioOutputRefreshCallbacks.delete(fillOut);
                return;
            }
            outSel.textContent = '';
            devices.forEach((dev) => {
                const opt = document.createElement('option');
                opt.value = dev.deviceId;
                opt.textContent = dev.label;
                outSel.appendChild(opt);
            });
            outSel.value = currentTheme.audioOutputId || 'default';
        };
        audioOutputRefreshCallbacks.add(fillOut);
        outSel.addEventListener('change', () => updateAndSave({ audioOutputId: outSel.value || 'default' }, true));
        pop.appendChild(mkRow('Wyjście audio', outSel));

        const syncPop = () => {
            if (!pop.isConnected) {
                syncCallbacks.delete(syncPop);
                return;
            }
            eqToggle.checked = currentTheme.eqEnabled;
            presetSel.value = currentTheme.eqPreset;
            const bv = Number(currentTheme.bassBoost) || 0;
            bassInput.value = String(bv);
            bassValSpan.textContent = `+${bv} dB`;
            nightPill.classList.toggle('active', currentTheme.nightMode);
            normPill.classList.toggle('active', currentTheme.normalizeAudio);
            if (Array.from(outSel.options).some((o) => o.value === (currentTheme.audioOutputId || 'default'))) {
                outSel.value = currentTheme.audioOutputId || 'default';
            }
            const btn = document.getElementById('prism-eq-btn');
            if (btn) btn.classList.toggle('active', pop.classList.contains('open') || currentTheme.eqEnabled || (currentTheme.bassBoost || 0) > 0);
        };
        syncCallbacks.add(syncPop);
        syncPop();

        document.addEventListener('click', (e) => {
            if (!pop.classList.contains('open')) return;
            const eqBtn = document.getElementById('prism-eq-btn');
            if (!pop.contains(e.target) && (!eqBtn || !eqBtn.contains(e.target))) {
                toggleQuickEqPopover(false);
            }
        });

        document.body.appendChild(pop);
        refreshAllAudioOutputSelects();
        return pop;
    }

    function toggleQuickEqPopover(forceOpen) {
        const pop = ensureQuickEqPopover();
        const next = typeof forceOpen === 'boolean' ? forceOpen : !pop.classList.contains('open');
        pop.classList.toggle('open', next);
        if (next) {
            refreshAllAudioOutputSelects();
            const anchor = document.getElementById('prism-eq-btn') || document.querySelector('ytmusic-player-bar');
            const rect = anchor ? anchor.getBoundingClientRect() : { right: window.innerWidth - 20, top: window.innerHeight - 72, bottom: window.innerHeight - 20 };
            const left = Math.max(12, Math.min(window.innerWidth - 314, rect.right - 290));
            pop.style.left = `${left}px`;
            if (currentTheme.playerBarPosition === 'top' || rect.top < 280) {
                pop.style.top = `${Math.min(window.innerHeight - 260, rect.bottom + 10)}px`;
                pop.style.bottom = 'auto';
            } else {
                pop.style.bottom = `${Math.max(16, window.innerHeight - rect.top + 10)}px`;
                pop.style.top = 'auto';
            }
        }
        syncAllPanels();
    }

    function ensurePlayerBarEqButton() {
        const rightControls = document.querySelector('ytmusic-player-bar .right-controls, ytmusic-player-bar .right-controls-buttons');
        if (!rightControls) return;
        let eqBtn = document.getElementById('prism-eq-btn');
        if (!eqBtn) {
            eqBtn = document.createElement('button');
            eqBtn.id = 'prism-eq-btn';
            eqBtn.type = 'button';
            eqBtn.title = 'Szybki korektor EQ i wyjście audio';
            eqBtn.textContent = '🎛️';
            eqBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleQuickEqPopover();
            });
        }
        if (eqBtn.parentElement !== rightControls) {
            rightControls.insertBefore(eqBtn, rightControls.firstChild);
        }
        eqBtn.classList.toggle('active', Boolean(document.getElementById('prism-eq-popover')?.classList.contains('open') || currentTheme.eqEnabled || (currentTheme.bassBoost || 0) > 0));
    }

    function ensureToggleButton() {
        ensurePlayerBarEqButton();
        if (!document.body) return;
        const navRight = document.querySelector('ytmusic-nav-bar #right-content');
        let btn = document.getElementById('ytm-theme-toggle-btn');
        let lyricsBtn = document.getElementById('ytm-lyrics-btn');
        let copyBtn = document.getElementById('ytm-copy-btn');
        let cmdBtn = document.getElementById('prism-cmd-btn');
        let testResetBtn = document.getElementById('prism-test-reset-btn');

        if (prismTestState.isTestMode && !testResetBtn) {
            testResetBtn = document.createElement('button');
            testResetBtn.id = 'prism-test-reset-btn';
            testResetBtn.type = 'button';
            testResetBtn.className = 'ytm-nav-icon-btn';
            testResetBtn.title = 'Po zamknięciu PrismPlay-test zresetuje wszystkie dane profilu testowego';
            updateTestResetBtnVisual(testResetBtn);
            testResetBtn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const st = await ipcRenderer.invoke('ytm-test-reset-toggle').catch(() => null);
                if (st && st.isTestMode) {
                    prismTestState.resetOnClose = Boolean(st.resetOnClose);
                    updateTestResetBtnVisual(testResetBtn);
                    showToast(prismTestState.resetOnClose
                        ? 'Dane testowe zostaną usunięte po zamknięciu aplikacji'
                        : 'Wyłączono reset danych po zamknięciu');
                }
            });
        }

        if (!cmdBtn) {
            cmdBtn = document.createElement('button');
            cmdBtn.id = 'prism-cmd-btn';
            cmdBtn.type = 'button';
            cmdBtn.className = 'ytm-nav-icon-btn';
            cmdBtn.title = 'Szybka paleta poleceń (Ctrl+K)';
            cmdBtn.textContent = '⚡';
            cmdBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleCommandPalette();
            });
        }

        if (!copyBtn) {
            copyBtn = document.createElement('button');
            copyBtn.id = 'ytm-copy-btn';
            copyBtn.type = 'button';
            copyBtn.className = 'ytm-nav-icon-btn';
            copyBtn.title = 'Kopiuj link utworu (PPM / Shift+klik: Wykonawca - Tytuł)';
            copyBtn.textContent = '🔗';
            copyBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                copyCurrentTrackInfo(e.shiftKey);
            });
            copyBtn.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
                copyCurrentTrackInfo(true);
            });
        }

        if (!lyricsBtn) {
            lyricsBtn = document.createElement('button');
            lyricsBtn.id = 'ytm-lyrics-btn';
            lyricsBtn.type = 'button';
            lyricsBtn.className = 'ytm-nav-icon-btn';
            lyricsBtn.title = 'Zsynchronizowany tekst piosenki (Alt+L)';
            lyricsBtn.textContent = '🎤';
            lyricsBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleLyricsDrawer();
            });
        }

        if (!btn) {
            btn = document.createElement('button');
            btn.id = 'ytm-theme-toggle-btn';
            btn.type = 'button';
            btn.title = 'Personalizuj wygląd i funkcje (Ctrl+Shift+T)';
            btn.appendChild(createPaletteSvg());
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                togglePanel();
            });
        }

        if (navRight) {
            if (btn.parentElement !== navRight) {
                btn.classList.remove('ytm-floating');
                navRight.insertBefore(btn, navRight.firstChild);
                navRight.insertBefore(lyricsBtn, btn);
                navRight.insertBefore(copyBtn, lyricsBtn);
                navRight.insertBefore(cmdBtn, copyBtn);
            }
            if (prismTestState.isTestMode && testResetBtn && testResetBtn.parentElement !== navRight) {
                navRight.insertBefore(testResetBtn, cmdBtn);
            }
        } else if (!btn.parentElement) {
            btn.classList.add('ytm-floating');
            document.body.appendChild(btn);
        }
    }

    function buildRestoredGlassTheme(base) {
        return normalizeTheme({
            ...(base || {}),
            enabled: true,
            preset: 'adaptive-glass',
            appleGlassUi: true,
            bgColor: DEFAULT_THEME.bgColor,
            surfaceColor: DEFAULT_THEME.surfaceColor,
            accentColor: DEFAULT_THEME.accentColor,
            adaptiveAccent: true,
            textColor: DEFAULT_THEME.textColor,
            mutedTextColor: DEFAULT_THEME.mutedTextColor,
            radius: DEFAULT_THEME.radius,
            glassBlur: true,
            surfaceOpacity: DEFAULT_THEME.surfaceOpacity,
            ambientBg: true,
            ambientDarkness: DEFAULT_THEME.ambientDarkness,
            ambientBlur: DEFAULT_THEME.ambientBlur,
            floatingPlayerBar: true,
            centeredControls: true,
            cardStyle: 'glass',
            showBorders: false,
            redesignGlassRestoredV2: true
        });
    }

    // 1. Natychmiastowe załadowanie z localStorage, a potem synchronizacja z pliku userData
    let cachedJson = '';
    try {
        const cached = window.localStorage.getItem(LOCAL_STORAGE_KEY);
        if (cached) {
            const parsedCached = JSON.parse(cached);
            const resolvedCached = parsedCached && !parsedCached.redesignGlassRestoredV2
                ? buildRestoredGlassTheme(parsedCached)
                : parsedCached;
            applyTheme(resolvedCached);
            cachedJson = JSON.stringify(currentTheme);
        } else {
            applyTheme(DEFAULT_THEME);
            cachedJson = JSON.stringify(currentTheme);
        }
    }
    catch (_err) {
        applyTheme(DEFAULT_THEME);
    }

    ipcRenderer.invoke('ytm-theme-get').then((saved) => {
        let targetTheme = null;
        let shouldPersist = false;
        if (!saved) {
            targetTheme = normalizeTheme(DEFAULT_THEME);
            shouldPersist = true;
        } else if (!saved.redesignGlassRestoredV2) {
            targetTheme = buildRestoredGlassTheme(saved);
            shouldPersist = true;
        } else {
            targetTheme = normalizeTheme(saved);
        }

        const savedJson = JSON.stringify(targetTheme);
        if (savedJson !== cachedJson || shouldPersist) {
            applyTheme(targetTheme);
            try {
                window.localStorage.setItem(LOCAL_STORAGE_KEY, savedJson);
            }
            catch (_err) {}
            if (shouldPersist) {
                ipcRenderer.invoke('ytm-theme-save', targetTheme).catch(() => {});
            }
            syncAllPanels();
        }
    }).catch(() => {});

    let prevTrackSigForTimer = '';
    window.addEventListener('ytm-playback-state', (e) => {
        if (!e || !e.detail) return;
        const { coverUrl, isPlaying, title, artist, album, videoId } = e.detail;

        if (typeof isPlaying === 'boolean' && isPlaying !== isCurrentlyPlaying) {
            if (!isPlaying && activeListenStartTs) {
                flushListeningTime(true);
                activeListenStartTs = 0;
            }
            isCurrentlyPlaying = isPlaying;
            document.documentElement.classList.toggle('ytm-is-playing', isCurrentlyPlaying);
            if (isCurrentlyPlaying && activeStatTrackKey) {
                activeListenStartTs = Date.now();
            }
            ensureVisualizerLoop();
            syncLyricPreciseTimer();
        }

        const nextTrackSig = `${title || ''}|${artist || ''}|${videoId || ''}`;
        const trackChanged = nextTrackSig !== prevTrackSigForTimer && Boolean(title);
        if (trackChanged) {
            flushListeningTime(false);
            if (prevTrackSigForTimer && sleepState.active && sleepState.mode === 'track_end') {
                executeSleepTimerAction();
            }
            prevTrackSigForTimer = nextTrackSig;
            currentTrackMeta = {
                title: title || '',
                artist: artist || '',
                album: album || '',
                videoId: videoId || ''
            };
            const cleanArtist = (artist || '').replace(/Nieznany wykonawca/i, '').trim();
            activeStatTrackKey = videoId || `${cleanArtist}|${title}`;
            activeStatArtist = cleanArtist.split(',')[0].trim();
            activeStatTitle = title || '';
            activeStatCounted = false;
            activeListenStartTs = isCurrentlyPlaying ? Date.now() : 0;

            if (activeStatTrackKey) {
                if (recentSessionTracks[recentSessionTracks.length - 1] !== activeStatTrackKey) {
                    recentSessionTracks.push(activeStatTrackKey);
                    if (recentSessionTracks.length > 20) recentSessionTracks.shift();
                }
            }
            if (videoId && title) {
                recordRecentHistoryTrack(videoId, title, cleanArtist || '');
            }
            if (codecDetectTimer) clearTimeout(codecDetectTimer);
            codecDetectTimer = setTimeout(() => {
                codecDetectTimer = null;
                detectAudioStreamQuality();
            }, 1500);

            if (videoId) {
                fetchSponsorSegments(videoId);
            } else {
                activeSponsorSegments = [];
            }
            scheduleTrackPreferenceChecks();
            lyricsState.inlineShowNative = false;
            if (lyricsState.open || isInlineLyricsVisible()) {
                loadLyricsForCurrentTrack();
            }
        }

        ensureVideoFeatureBinding();

        if (typeof coverUrl === 'string' && coverUrl !== currentCoverUrl) {
            currentCoverUrl = coverUrl;
            updateAmbientLayer();
            maybeExtractAdaptiveAccent(coverUrl);
        }
        scheduleMarqueeUpdate(false, 80);
    });

    injectUiCss();
    ensureToggleButton();
    integrateWithYoutubeSettings();
    updatePlayerMarquee(true);

    let hideTimer = null;
    let settingsCheckTimer = null;
    const IGNORED_MUTATION_TAGS = new Set(['TP-YT-PAPER-RIPPLE', 'YT-INTERACTION', 'YTMUSIC-PLAY-BUTTON-RENDERER', 'PAPER-RIPPLE', 'SVG', 'PATH', 'G', 'STYLE', 'SCRIPT', 'CANVAS']);
    const uiObserver = new MutationObserver((mutations) => {
        if (document.hidden) return;
        const hasRelevant = mutations.some((m) => {
            const node = m.target;
            const el = node && node.nodeType === 3 ? node.parentElement : node;
            if (!el) return false;
            if (IGNORED_MUTATION_TAGS.has(el.tagName)) return false;
            const id = el.id;
            if (id === 'tooltip' || id === 'progress-bar') return false;
            if (!el.closest) return true;
            return !el.closest('#ytm-theme-panel, #ytm-lyrics-drawer, #ytm-inline-lyrics, #ytm-queue-tools, #ytm-playlist-tools, #ytm-toast, #ytm-picker-banner, #ytm-picker-highlight, #prism-cmd-palette-backdrop, .time-info, #progress-bar, tp-yt-paper-ripple, yt-interaction, #tooltip, ytmusic-play-button-renderer');
        });
        if (!hasRelevant) return;

        if (!hideTimer) {
            hideTimer = setTimeout(() => {
                hideTimer = null;
                if (document.hidden) return;
                applyHiddenElements();
                scheduleMarqueeUpdate(false, 40);
            }, 600);
        }
        if (!settingsCheckTimer) {
            settingsCheckTimer = setTimeout(() => {
                settingsCheckTimer = null;
                if (document.hidden) return;
                ensureToggleButton();
                integrateWithYoutubeSettings();
                syncInlineLyricsHost();
                ensureQueueAndPlaylistTools();
                if (currentTheme.enabled && currentTheme.ambientBg && document.querySelector('ytmusic-player-page') && !document.getElementById('ytm-player-ambient-bg')) {
                    updateAmbientLayer();
                }
            }, 1200);
        }
    });
    if (document.body) {
        uiObserver.observe(document.body, { childList: true, subtree: true });
    }
    window.addEventListener('beforeunload', () => {
        flushListeningTime(true);
        if (saveTimer) {
            clearTimeout(saveTimer);
            saveTimer = null;
            ipcRenderer.invoke('ytm-theme-save', normalizeTheme(currentTheme)).catch(() => {});
        }
    });
    window.addEventListener('resize', () => scheduleMarqueeUpdate(true, 150));

    window.addEventListener('keydown', (e) => {
        const activeTag = document.activeElement ? document.activeElement.tagName : '';
        const inInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeTag)
            || (document.activeElement && document.activeElement.isContentEditable);

        if (e.code === 'Space' && !inInput && !e.ctrlKey && !e.altKey && !e.metaKey && !e.repeat) {
            if (currentTheme.smoothFade && !ytmBypassFadePause) {
                const v = getMainVideo();
                if (v && !v.paused && !v.ended) {
                    e.preventDefault();
                    e.stopPropagation();
                    e.stopImmediatePropagation();
                    fadeOutAndPause(v, () => {
                        const btn = document.querySelector('ytmusic-player-bar .play-pause-button, ytmusic-player-bar #play-pause-button');
                        if (btn) btn.click();
                        else v.pause();
                    });
                    return;
                }
            }
        }
        if (e.ctrlKey && e.shiftKey && (e.key === 'T' || e.key === 't')) {
            e.preventDefault();
            togglePanel();
        } else if (e.ctrlKey && e.shiftKey && (e.key === 'C' || e.key === 'c')) {
            e.preventDefault();
            copyCurrentTrackInfo(false);
        } else if (e.altKey && (e.key === 'L' || e.key === 'l')) {
            e.preventDefault();
            toggleLyricsDrawer();
        } else if (e.altKey && (e.key === 'D' || e.key === 'd')) {
            e.preventDefault();
            toggleAudioDuck();
        } else if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === 'K' || e.key === 'k')) {
            e.preventDefault();
            toggleCommandPalette();
        } else if (e.key === '/' && !e.ctrlKey && !e.altKey && !e.metaKey && !inInput) {
            const searchInput = document.querySelector('ytmusic-search-box input');
            if (searchInput) {
                e.preventDefault();
                searchInput.focus();
                searchInput.select();
            }
        } else if (e.key === 'Escape') {
            const cmdBackdrop = document.getElementById('prism-cmd-palette-backdrop');
            const panel = document.getElementById('ytm-theme-panel');
            if (cmdBackdrop && cmdBackdrop.classList.contains('open')) {
                cmdBackdrop.classList.remove('open');
            } else if (panel && panel.classList.contains('open')) {
                panel.classList.remove('open');
            } else if (lyricsState.open) {
                toggleLyricsDrawer(false);
            }
        }
    }, true);
})();
