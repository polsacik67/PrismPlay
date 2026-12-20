'use strict';

const accentCache = new Map();

function md5Hex(inputStr) {
    const utf8 = new TextEncoder().encode(String(inputStr || ''));
    const bitLen = utf8.length * 8;
    const padLen = ((56 - ((utf8.length + 1) % 64)) + 64) % 64;
    const totalLen = utf8.length + 1 + padLen + 8;
    const buf = new Uint8Array(totalLen);
    buf.set(utf8);
    buf[utf8.length] = 0x80;
    const view = new DataView(buf.buffer);
    view.setUint32(totalLen - 8, bitLen >>> 0, true);
    view.setUint32(totalLen - 4, Math.floor(bitLen / 0x100000000), true);

    const K = [
        0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
        0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
        0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
        0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
        0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
        0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
        0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
        0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391
    ];
    const S = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
        5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
        4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
        6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
    ];

    let a0 = 0x67452301;
    let b0 = 0xefcdab89;
    let c0 = 0x98badcfe;
    let d0 = 0x10325476;

    for (let offset = 0; offset < totalLen; offset += 64) {
        const M = new Uint32Array(16);
        for (let i = 0; i < 16; i++) {
            M[i] = view.getUint32(offset + i * 4, true);
        }
        let A = a0, B = b0, C = c0, D = d0;
        for (let i = 0; i < 64; i++) {
            let F, g;
            if (i < 16) {
                F = (B & C) | ((~B) & D);
                g = i;
            } else if (i < 32) {
                F = (D & B) | ((~D) & C);
                g = (5 * i + 1) % 16;
            } else if (i < 48) {
                F = B ^ C ^ D;
                g = (3 * i + 5) % 16;
            } else {
                F = C ^ (B | (~D));
                g = (7 * i) % 16;
            }
            const sum = (F + A + K[i] + M[g]) >>> 0;
            A = D;
            D = C;
            C = B;
            const rot = S[i];
            B = (B + ((sum << rot) | (sum >>> (32 - rot)))) >>> 0;
        }
        a0 = (a0 + A) >>> 0;
        b0 = (b0 + B) >>> 0;
        c0 = (c0 + C) >>> 0;
        d0 = (d0 + D) >>> 0;
    }

    const out = [a0, b0, c0, d0];
    return out.map((val) => {
        let hex = '';
        for (let i = 0; i < 4; i++) {
            hex += ((val >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
        }
        return hex;
    }).join('');
}

async function handleFetchJson(url) {
    const allowedPrefixes = [
        'https://sponsor.ajay.app/',
        'https://lrclib.net/',
        'https://music.163.com/',
        'https://api.lyrics.ovh/'
    ];
    if (typeof url !== 'string' || !allowedPrefixes.some((p) => url.startsWith(p))) {
        return { ok: false, status: 403, data: null };
    }
    try {
        const res = await fetch(url, { method: 'GET' });
        if (!res.ok) return { ok: false, status: res.status, data: null };
        const data = await res.json();
        return { ok: true, status: 200, data };
    }
    catch (_err) {
        return { ok: false, status: 0, data: null };
    }
}

async function handleExtractAccent(url) {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
    if (accentCache.has(url)) return accentCache.get(url);
    try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const blob = await res.blob();
        if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
            return null;
        }
        const bitmap = await createImageBitmap(blob);
        const canvas = new OffscreenCanvas(16, 16);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0, 16, 16);
        if (typeof bitmap.close === 'function') bitmap.close();
        const pixels = ctx.getImageData(0, 0, 16, 16).data;
        let bestScore = -1;
        let bestRgb = null;
        for (let i = 0; i + 3 < pixels.length; i += 4) {
            const r = pixels[i];
            const g = pixels[i + 1];
            const b = pixels[i + 2];
            const a = pixels[i + 3];
            if (a < 128) continue;
            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            const delta = max - min;
            const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            if (lum < 28 || lum > 238 || delta < 18) continue;
            const sat = delta / (max || 1);
            const score = sat * (1 - Math.abs(lum - 135) / 170);
            if (score > bestScore) {
                bestScore = score;
                bestRgb = [r, g, b];
            }
        }
        if (!bestRgb) return null;
        let [r, g, b] = bestRgb;
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (lum < 90 && lum > 0) {
            const boost = Math.min(1.8, 105 / lum);
            r = Math.min(255, Math.round(r * boost));
            g = Math.min(255, Math.round(g * boost));
            b = Math.min(255, Math.round(b * boost));
        }
        const hex = `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
        if (accentCache.size >= 24) {
            accentCache.delete(accentCache.keys().next().value);
        }
        accentCache.set(url, hex);
        return hex;
    }
    catch (_err) {
        return null;
    }
}

async function postLastfm(params, apiSecret) {
    try {
        const signed = { ...params };
        const keys = Object.keys(signed)
            .filter((k) => k !== 'format' && k !== 'callback' && signed[k] !== undefined && signed[k] !== null && signed[k] !== '')
            .sort();
        let sigBase = '';
        for (const k of keys) sigBase += k + String(signed[k]);
        sigBase += apiSecret;
        signed.api_sig = md5Hex(sigBase);
        signed.format = 'json';

        const body = new URLSearchParams(signed).toString();
        const res = await fetch('https://ws.audioscrobbler.com/2.0/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
            body
        });
        const json = await res.json().catch(() => ({}));
        if (json && json.error) {
            return { ok: false, code: json.error, error: json.message || `Last.fm error ${json.error}` };
        }
        if (!res.ok) {
            return { ok: false, code: res.status, error: `HTTP ${res.status}` };
        }
        return { ok: true, data: json };
    }
    catch (err) {
        return { ok: false, error: err && err.message ? err.message : 'Błąd sieci Last.fm' };
    }
}

async function handleLastfmAuth(payload) {
    if (!payload || typeof payload !== 'object') return { ok: false, error: 'Brak danych logowania' };
    const apiKey = String(payload.apiKey || '').trim();
    const apiSecret = String(payload.apiSecret || '').trim();
    const username = String(payload.username || '').trim();
    const password = String(payload.password || '');
    if (!apiKey || !apiSecret || !username || !password) {
        return { ok: false, error: 'Wypełnij API Key, API Secret, login oraz hasło.' };
    }
    const res = await postLastfm({
        method: 'auth.getMobileSession',
        api_key: apiKey,
        username,
        password
    }, apiSecret);
    if (!res.ok || !res.data || !res.data.session || !res.data.session.key) {
        return { ok: false, error: res.error || 'Nie udało się uzyskać sesji Last.fm' };
    }
    return {
        ok: true,
        sessionKey: String(res.data.session.key),
        username: String(res.data.session.name || username)
    };
}

async function handleLastfmUpdate(payload) {
    if (!payload || typeof payload !== 'object') return { ok: false, error: 'Brak danych utworu' };
    const apiKey = String(payload.apiKey || '').trim();
    const apiSecret = String(payload.apiSecret || '').trim();
    const sk = String(payload.sessionKey || '').trim();
    const artist = String(payload.artist || '').trim();
    const track = String(payload.track || '').trim();
    if (!apiKey || !apiSecret || !sk || !artist || !track) {
        return { ok: false, error: 'Brak danych sesji lub utworu' };
    }
    const isScrobble = payload.mode === 'scrobble';
    const params = {
        method: isScrobble ? 'track.scrobble' : 'track.updateNowPlaying',
        api_key: apiKey,
        sk,
        artist: artist.slice(0, 250),
        track: track.slice(0, 250)
    };
    if (payload.album && String(payload.album).trim()) {
        params.album = String(payload.album).trim().slice(0, 250);
    }
    const dur = Number(payload.duration);
    if (Number.isFinite(dur) && dur > 5 && dur < 86400) {
        params.duration = String(Math.round(dur));
    }
    if (isScrobble) {
        const ts = Number(payload.timestamp);
        params.timestamp = String(Number.isFinite(ts) && ts > 1000000000 ? Math.round(ts) : Math.floor(Date.now() / 1000));
    }
    return postLastfm(params, apiSecret);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;
    const { type, payload } = msg;
    if (type === 'ytm-fetch-json') {
        handleFetchJson(payload).then(sendResponse);
        return true;
    }
    if (type === 'ytm-extract-accent') {
        handleExtractAccent(payload).then(sendResponse);
        return true;
    }
    if (type === 'ytm-lastfm-auth') {
        handleLastfmAuth(payload).then(sendResponse);
        return true;
    }
    if (type === 'ytm-lastfm-update') {
        handleLastfmUpdate(payload).then(sendResponse);
        return true;
    }
    return false;
});

chrome.commands.onCommand.addListener((command) => {
    const actionMap = {
        'media-toggle': 'toggle',
        'media-next': 'next',
        'media-prev': 'prev'
    };
    const action = actionMap[command];
    if (!action) return;
    chrome.tabs.query({ url: 'https://music.youtube.com/*' }, (tabs) => {
        if (!Array.isArray(tabs) || tabs.length === 0) return;
        const active = tabs.find((t) => t.active) || tabs[0];
        if (active && typeof active.id === 'number') {
            chrome.tabs.sendMessage(active.id, { channel: 'ytm-media-action', data: action }, () => {
                void chrome.runtime.lastError;
            });
        }
    });
});
