(function initPrismElectronBridge() {
    'use strict';

    if (typeof window === 'undefined' || window.__prismElectronBridge) {
        return;
    }

    const THEME_STORAGE_KEY = 'prism_theme_config';
    const STATS_STORAGE_KEY = 'prism_listening_stats';
    const listeners = new Map();

    function storageGet(key) {
        return new Promise((resolve) => {
            try {
                chrome.storage.local.get(key, (res) => {
                    if (chrome.runtime && chrome.runtime.lastError) {
                        resolve(null);
                        return;
                    }
                    resolve(res && Object.prototype.hasOwnProperty.call(res, key) ? res[key] : null);
                });
            }
            catch (_err) {
                resolve(null);
            }
        });
    }

    function storageSet(obj) {
        return new Promise((resolve) => {
            try {
                chrome.storage.local.set(obj, () => {
                    resolve(!(chrome.runtime && chrome.runtime.lastError));
                });
            }
            catch (_err) {
                resolve(false);
            }
        });
    }

    function storageRemove(key) {
        return new Promise((resolve) => {
            try {
                chrome.storage.local.remove(key, () => {
                    resolve(!(chrome.runtime && chrome.runtime.lastError));
                });
            }
            catch (_err) {
                resolve(false);
            }
        });
    }

    function sendBgMessage(type, payload) {
        return new Promise((resolve) => {
            try {
                chrome.runtime.sendMessage({ type, payload }, (resp) => {
                    if (chrome.runtime && chrome.runtime.lastError) {
                        resolve(null);
                        return;
                    }
                    resolve(resp !== undefined ? resp : null);
                });
            }
            catch (_err) {
                resolve(null);
            }
        });
    }

    const ipcRenderer = {
        send(_channel, _data) {
            // Desktop-only notifications/RPC/thumbar are graceful no-ops in browser mode
        },
        on(channel, fn) {
            if (typeof fn !== 'function') return;
            if (!listeners.has(channel)) listeners.set(channel, new Set());
            listeners.get(channel).add(fn);
        },
        async invoke(channel, payload) {
            if (channel === 'ytm-theme-get') {
                return storageGet(THEME_STORAGE_KEY);
            }
            if (channel === 'ytm-theme-save') {
                return storageSet({ [THEME_STORAGE_KEY]: payload });
            }
            if (channel === 'ytm-stats-get') {
                return storageGet(STATS_STORAGE_KEY);
            }
            if (channel === 'ytm-stats-save') {
                return storageSet({ [STATS_STORAGE_KEY]: payload });
            }
            if (channel === 'ytm-stats-reset') {
                return storageRemove(STATS_STORAGE_KEY);
            }
            if (channel === 'ytm-shortcuts-status') {
                return {};
            }
            if (channel === 'ytm-window-control') {
                if (payload === 'quit-app') {
                    const video = document.querySelector('video');
                    if (video && !video.paused) video.pause();
                }
                return true;
            }
            if (
                channel === 'ytm-fetch-json'
                || channel === 'ytm-extract-accent'
                || channel === 'ytm-lastfm-auth'
                || channel === 'ytm-lastfm-update'
            ) {
                const res = await sendBgMessage(channel, payload);
                if (channel === 'ytm-fetch-json' && !res) {
                    return { ok: false, status: 0, data: null };
                }
                if ((channel === 'ytm-lastfm-auth' || channel === 'ytm-lastfm-update') && !res) {
                    return { ok: false, error: 'Brak odpowiedzi z background worker' };
                }
                return res;
            }
            return null;
        }
    };

    const webFrame = {
        setZoomFactor(zoom) {
            try {
                const z = Number(zoom);
                if (document.documentElement) {
                    document.documentElement.style.zoom = (Number.isFinite(z) && z !== 1) ? String(z) : '';
                }
            }
            catch (_err) {}
        }
    };

    try {
        chrome.runtime.onMessage.addListener((msg) => {
            if (!msg || typeof msg !== 'object') return;
            if (msg.channel && listeners.has(msg.channel)) {
                listeners.get(msg.channel).forEach((fn) => {
                    try { fn({}, msg.data); } catch (_err) {}
                });
            }
            else if (msg.type === 'prism-open-panel') {
                const btn = document.getElementById('ytm-theme-toggle-btn');
                if (btn) btn.click();
            }
            else if (msg.type === 'prism-open-palette') {
                const cmdBtn = document.getElementById('prism-cmd-btn');
                if (cmdBtn) cmdBtn.click();
            }
        });
    }
    catch (_err) {}

    window.__prismElectronBridge = { ipcRenderer, webFrame };
})();
