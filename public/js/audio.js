/* ============================================================
   ALPHA.BET 2026 COMPETITION - AUDIO & PRONUNCIATION ENGINE
   With Android TV unlock, persistent IndexedDB + Cache API storage
   (works on both HTTPS and LAN HTTP), automatic background download
   on new machines, and zero-latency local playback
   ============================================================ */

const AUDIO_CACHE_NAME = 'alphabet-audio-cache-v1';
const AUDIO_DB_NAME = 'alphabet-audio-db-v1';
const AUDIO_STORE_NAME = 'audio_files';
const AUDIO_VERSIONS_KEY = 'alphabet_audio_versions_v1';

class SoundEngine {
    constructor() {
        this.audioCtx = null;
        this.synth = window.speechSynthesis;
        this.preferredVoice = null;
        this.audioUnlocked = false;
        this.preloadedAudio = null;
        this.preloadedWord = null;
        this.preloadedObjectUrl = null;
        this.activeWordAudio = null;
        this._lastSelectSoundAt = 0;
        this._speakSeq = 0;
        this.isCaching = false;
        this._dbPromise = null;
        this._cacheListeners = [];
        this.initVoice();

        // Auto-unlock audio on ANY user interaction (critical for Android TV / Smart Boards)
        this._unlockHandler = () => this.unlockAudio();
        document.addEventListener('click', this._unlockHandler, { once: false });
        document.addEventListener('touchstart', this._unlockHandler, { once: false });
        document.addEventListener('touchend', this._unlockHandler, { once: false });
        document.addEventListener('keydown', this._unlockHandler, { once: false });
    }

    normalizeWord(word) {
        if (!word) return '';
        return String(word).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    }

    // ============================================================
    // INDEXEDDB STORAGE (Works on http://LAN_IP, localhost & https)
    // ============================================================
    openDB() {
        if (this._dbPromise) return this._dbPromise;
        if (!('indexedDB' in window)) {
            return Promise.resolve(null);
        }
        this._dbPromise = new Promise((resolve) => {
            try {
                const req = indexedDB.open(AUDIO_DB_NAME, 1);
                req.onupgradeneeded = (e) => {
                    const db = e.target.result;
                    if (!db.objectStoreNames.contains(AUDIO_STORE_NAME)) {
                        db.createObjectStore(AUDIO_STORE_NAME);
                    }
                };
                req.onsuccess = (e) => resolve(e.target.result);
                req.onerror = () => resolve(null);
            } catch (e) {
                resolve(null);
            }
        });
        return this._dbPromise;
    }

    async getStoredAudioBlob(normalizedWord) {
        const db = await this.openDB();
        if (db) {
            const blob = await new Promise((resolve) => {
                try {
                    const tx = db.transaction(AUDIO_STORE_NAME, 'readonly');
                    const store = tx.objectStore(AUDIO_STORE_NAME);
                    const req = store.get(normalizedWord);
                    req.onsuccess = () => resolve(req.result || null);
                    req.onerror = () => resolve(null);
                } catch (e) {
                    resolve(null);
                }
            });
            if (blob instanceof Blob) return blob;
        }

        // Secondary fallback: legacy Cache API (HTTPS / localhost)
        if ('caches' in window) {
            try {
                const cache = await caches.open(AUDIO_CACHE_NAME);
                const networkUrl = `/api/audio-lookup/${encodeURIComponent(normalizedWord)}`;
                const cachedResponse = await cache.match(networkUrl);
                if (cachedResponse) {
                    return await cachedResponse.blob();
                }
            } catch (e) {}
        }

        return null;
    }

    async putStoredAudioBlob(normalizedWord, blob) {
        if (!normalizedWord || !(blob instanceof Blob)) return false;
        const db = await this.openDB();
        if (db) {
            const ok = await new Promise((resolve) => {
                try {
                    const tx = db.transaction(AUDIO_STORE_NAME, 'readwrite');
                    const store = tx.objectStore(AUDIO_STORE_NAME);
                    const req = store.put(blob, normalizedWord);
                    req.onsuccess = () => resolve(true);
                    req.onerror = () => resolve(false);
                } catch (e) {
                    resolve(false);
                }
            });
            if (ok) return true;
        }

        // Fallback to Cache API if IndexedDB unavailable
        if ('caches' in window) {
            try {
                const cache = await caches.open(AUDIO_CACHE_NAME);
                const networkUrl = `/api/audio-lookup/${encodeURIComponent(normalizedWord)}`;
                await cache.put(networkUrl, new Response(blob, { status: 200, headers: { 'Content-Type': blob.type || 'audio/mpeg' } }));
                return true;
            } catch (e) {}
        }
        return false;
    }

    async deleteStoredAudioBlob(normalizedWord) {
        const db = await this.openDB();
        if (db) {
            await new Promise((resolve) => {
                try {
                    const tx = db.transaction(AUDIO_STORE_NAME, 'readwrite');
                    tx.objectStore(AUDIO_STORE_NAME).delete(normalizedWord);
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => resolve();
                } catch (e) { resolve(); }
            });
        }
        if ('caches' in window) {
            try {
                const cache = await caches.open(AUDIO_CACHE_NAME);
                await cache.delete(`/api/audio-lookup/${encodeURIComponent(normalizedWord)}`);
            } catch (e) {}
        }
    }

    async getAllStoredKeys() {
        const keySet = new Set();
        const db = await this.openDB();
        if (db) {
            const keys = await new Promise((resolve) => {
                try {
                    const tx = db.transaction(AUDIO_STORE_NAME, 'readonly');
                    const req = tx.objectStore(AUDIO_STORE_NAME).getAllKeys();
                    req.onsuccess = () => resolve(req.result || []);
                    req.onerror = () => resolve([]);
                } catch (e) {
                    resolve([]);
                }
            });
            keys.forEach(k => keySet.add(k));
        }

        if ('caches' in window) {
            try {
                const cache = await caches.open(AUDIO_CACHE_NAME);
                const requests = await cache.keys();
                requests.forEach(r => {
                    const part = r.url.split('/api/audio-lookup/')[1];
                    if (part) keySet.add(decodeURIComponent(part));
                });
            } catch (e) {}
        }
        return keySet;
    }

    initAudioContext() {
        if (!this.audioCtx) {
            const AudioContext = window.AudioContext || window.webkitAudioContext;
            if (AudioContext) {
                this.audioCtx = new AudioContext();
            }
        }
        if (this.audioCtx && this.audioCtx.state === 'suspended') {
            this.audioCtx.resume();
        }
    }

    // Unlock audio for Android TV / iOS — must be called during a user gesture
    unlockAudio() {
        if (this.audioUnlocked) return;

        try {
            this.initAudioContext();

            const silentAudio = new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=');
            silentAudio.volume = 0.01;
            const playPromise = silentAudio.play();
            if (playPromise) {
                playPromise.then(() => {
                    silentAudio.pause();
                    silentAudio.currentTime = 0;
                    this.audioUnlocked = true;
                }).catch(() => {});
            }

            if (this.thisCtxRunning()) {
                const osc = this.audioCtx.createOscillator();
                const gain = this.audioCtx.createGain();
                gain.gain.value = 0;
                osc.connect(gain);
                gain.connect(this.audioCtx.destination);
                osc.start();
                osc.stop(this.audioCtx.currentTime + 0.001);
                this.audioUnlocked = true;
            }
        } catch (e) {
            console.warn('[Audio] Unlock attempt failed:', e);
        }
    }

    thisCtxRunning() {
        return this.audioCtx && this.audioCtx.state === 'running';
    }

    initVoice() {
        if (!this.synth) return;
        const setVoice = () => {
            const voices = this.synth.getVoices();
            this.preferredVoice = voices.find(v => v.lang === 'en-GB' || v.name.includes('UK') || v.name.includes('British')) ||
                                 voices.find(v => v.lang.startsWith('en')) ||
                                 voices[0];
        };
        setVoice();
        if (this.synth.onvoiceschanged !== undefined) {
            this.synth.onvoiceschanged = setVoice;
        }
    }

    // Resolve an audio URL: returns { url, isObjectUrl } from IndexedDB/Cache, or network URL
    async resolveAudioUrl(word) {
        const cleanWord = this.normalizeWord(word);
        if (!cleanWord) return null;

        try {
            const blob = await this.getStoredAudioBlob(cleanWord);
            if (blob) {
                return URL.createObjectURL(blob);
            }
        } catch (e) {
            console.warn('[AudioCache] Lookup error:', e);
        }

        return `/api/audio-lookup/${encodeURIComponent(cleanWord)}`;
    }

    // Preload audio for a word so it plays instantly when triggered
    async preloadAudio(word) {
        const cleanWord = this.normalizeWord(word);
        if (!cleanWord) return;
        if (this.preloadedWord === cleanWord && this.preloadedAudio) return;

        if (this.preloadedAudio) {
            this.preloadedAudio.pause();
            this.preloadedAudio.removeAttribute('src');
            this.preloadedAudio.load();
        }
        if (this.preloadedObjectUrl) {
            URL.revokeObjectURL(this.preloadedObjectUrl);
            this.preloadedObjectUrl = null;
        }

        const audioUrl = await this.resolveAudioUrl(cleanWord);
        if (audioUrl && audioUrl.startsWith('blob:')) {
            this.preloadedObjectUrl = audioUrl;
        }

        const audio = new Audio();
        audio.preload = 'auto';
        audio.src = audioUrl;
        audio.load();

        this.preloadedAudio = audio;
        this.preloadedWord = cleanWord;
    }

    // Play synthetic sound effect
    playSound(type) {
        try {
            this.initAudioContext();
            if (!this.audioCtx) return;

            const now = this.audioCtx.currentTime;

            if (type === 'select') {
                this._lastSelectSoundAt = Date.now();
                const osc = this.audioCtx.createOscillator();
                const gain = this.audioCtx.createGain();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(587.33, now);
                osc.frequency.exponentialRampToValueAtTime(880, now + 0.08);
                gain.gain.setValueAtTime(0.2, now);
                gain.gain.exponentialRampToValueAtTime(0.01, now + 0.08);
                osc.connect(gain);
                gain.connect(this.audioCtx.destination);
                osc.start(now);
                osc.stop(now + 0.08);
            } else if (type === 'submit') {
                const osc = this.audioCtx.createOscillator();
                const gain = this.audioCtx.createGain();
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(440, now);
                osc.frequency.exponentialRampToValueAtTime(659.25, now + 0.15);
                gain.gain.setValueAtTime(0.25, now);
                gain.gain.exponentialRampToValueAtTime(0.01, now + 0.15);
                osc.connect(gain);
                gain.connect(this.audioCtx.destination);
                osc.start(now);
                osc.stop(now + 0.15);
            } else if (type === 'correct') {
                const notes = [523.25, 659.25, 783.99, 1046.50];
                notes.forEach((freq, idx) => {
                    const osc = this.audioCtx.createOscillator();
                    const gain = this.audioCtx.createGain();
                    const t = now + (idx * 0.09);
                    osc.type = 'sine';
                    osc.frequency.setValueAtTime(freq, t);
                    gain.gain.setValueAtTime(0.25, t);
                    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
                    osc.connect(gain);
                    gain.connect(this.audioCtx.destination);
                    osc.start(t);
                    osc.stop(t + 0.35);
                });
            } else if (type === 'wrong') {
                const osc = this.audioCtx.createOscillator();
                const gain = this.audioCtx.createGain();
                osc.type = 'sawtooth';
                osc.frequency.setValueAtTime(180, now);
                osc.frequency.linearRampToValueAtTime(110, now + 0.35);
                gain.gain.setValueAtTime(0.3, now);
                gain.gain.exponentialRampToValueAtTime(0.01, now + 0.35);
                osc.connect(gain);
                gain.connect(this.audioCtx.destination);
                osc.start(now);
                osc.stop(now + 0.35);
            } else if (type === 'round_change') {
                const freqs = [392, 523.25, 659.25, 783.99];
                freqs.forEach((f, i) => {
                    const osc = this.audioCtx.createOscillator();
                    const gain = this.audioCtx.createGain();
                    const t = now + (i * 0.12);
                    osc.type = 'triangle';
                    osc.frequency.setValueAtTime(f, t);
                    gain.gain.setValueAtTime(0.25, t);
                    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
                    osc.connect(gain);
                    gain.connect(this.audioCtx.destination);
                    osc.start(t);
                    osc.stop(t + 0.4);
                });
            }
        } catch (err) {
            console.warn('Audio effect error:', err);
        }
    }

    // Pronounce Word: uses ONLY source-folder audio files (IndexedDB/Cache or /api/audio-lookup) — no Web Speech TTS fallback
    stopWordAudio() {
        this._speakSeq++;
        if (this.activeWordAudio) {
            try {
                this.activeWordAudio.pause();
                this.activeWordAudio.currentTime = 0;
            } catch (e) {}
            this.activeWordAudio = null;
        }
    }

    async speakWord(word, onStart, onEnd) {
        if (!word) return;
        const rawWord = String(word).trim();
        const cleanWord = this.normalizeWord(rawWord);

        this.stopWordAudio();
        const mySeq = this._speakSeq;

        // Wait for any just-played 'select' chime to finish so first playback is crystal clear
        const sinceSelect = Date.now() - (this._lastSelectSoundAt || 0);
        if (sinceSelect >= 0 && sinceSelect < 150) {
            await new Promise(r => setTimeout(r, 150 - sinceSelect));
            if (mySeq !== this._speakSeq) return;
        }

        let audio;
        let tempObjectUrl = null;

        if (this.preloadedWord === cleanWord && this.preloadedAudio) {
            audio = this.preloadedAudio;
            audio.currentTime = 0;
        } else {
            let blob = await this.getStoredAudioBlob(cleanWord);
            if (mySeq !== this._speakSeq) return;

            if (!blob && cleanWord) {
                // Buffer the full audio file into a Blob before playing so first playback is as clear as Play Again
                try {
                    const res = await fetch(`/api/audio-lookup/${encodeURIComponent(cleanWord)}`, { cache: 'no-store' });
                    if (res.ok) {
                        blob = await res.blob();
                        this.putStoredAudioBlob(cleanWord, blob).catch(() => {});
                    }
                } catch (e) {}
                if (mySeq !== this._speakSeq) return;
            }

            if (!blob) {
                console.warn(`[Audio] No source audio file found for "${rawWord}"`);
                if (onEnd) onEnd({ missing: true });
                return;
            }

            tempObjectUrl = URL.createObjectURL(blob);
            audio = new Audio(tempObjectUrl);
            audio.preload = 'auto';
        }

        if (mySeq !== this._speakSeq) {
            if (tempObjectUrl) URL.revokeObjectURL(tempObjectUrl);
            return;
        }

        this.activeWordAudio = audio;

        const cleanupTempUrl = () => {
            if (this.activeWordAudio === audio) {
                this.activeWordAudio = null;
            }
            if (tempObjectUrl) {
                URL.revokeObjectURL(tempObjectUrl);
                tempObjectUrl = null;
            }
        };

        audio.onplay = () => {
            if (onStart) onStart();
        };
        audio.onended = () => {
            cleanupTempUrl();
            if (onEnd) onEnd();
        };
        audio.onerror = () => {
            cleanupTempUrl();
            if (onEnd) onEnd({ missing: true });
        };

        try {
            await audio.play();
        } catch (err) {
            cleanupTempUrl();
            console.warn('[Audio] Playback failed:', err);
            if (onEnd) onEnd({ error: true });
        }
    }

    speakWithSynthesis(text, onStart, onEnd) {
        if (!this.synth) {
            if (onEnd) onEnd();
            return;
        }
        this.synth.cancel();

        const utterance = new SpeechSynthesisUtterance(text);
        if (this.preferredVoice) {
            utterance.voice = this.preferredVoice;
        }
        utterance.rate = 0.85;
        utterance.pitch = 1.0;

        utterance.onstart = () => { if (onStart) onStart(); };
        utterance.onend = () => { if (onEnd) onEnd(); };
        utterance.onerror = () => { if (onEnd) onEnd(); };

        this.synth.speak(utterance);
    }

    async cacheSingleWord(word, force = false) {
        const cleanWord = this.normalizeWord(word);
        if (!cleanWord) return false;
        if (!force) {
            const existing = await this.getStoredAudioBlob(cleanWord);
            if (existing) return true;
        }
        const url = `/api/audio-lookup/${encodeURIComponent(cleanWord)}`;
        const res = await fetch(url, { cache: force ? 'reload' : 'default' });
        if (!res.ok) return false;
        const blob = await res.blob();
        return await this.putStoredAudioBlob(cleanWord, blob);
    }

    // ============================================================
    // BATCH CACHING FOR OFFLINE USE (IndexedDB + Cache API)
    // ============================================================
    async getCacheStatus() {
        const supported = ('indexedDB' in window) || ('caches' in window);
        if (!supported) return { supported: false, count: 0 };
        try {
            const keys = await this.getAllStoredKeys();
            return { supported: true, count: keys.size };
        } catch (e) {
            return { supported: false, count: 0 };
        }
    }

    async cacheAllAudio(onProgress, onComplete, onError, options = {}) {
        const supported = ('indexedDB' in window) || ('caches' in window);
        if (!supported) {
            if (onError) onError('Local storage (IndexedDB/Cache API) is not supported on this device.');
            return;
        }

        if (this.isCaching) return;
        this.isCaching = true;

        try {
            let words = [];
            let versions = {};
            if (options.manifest) {
                words = options.manifest.words || [];
                versions = options.manifest.versions || {};
            } else {
                const res = await fetch('/api/audio/list', { cache: 'no-store' });
                const data = await res.json();
                words = data.words || [];
                versions = data.versions || {};
            }

            const { storedVersions, toDownload } = await this._diffManifest(words, versions, Boolean(options.force));

            if (!words.length) {
                this.isCaching = false;
                this._notifyCacheListeners();
                if (onComplete) onComplete(0, 0);
                return;
            }

            const total = words.length;
            let completed = total - toDownload.length;

            if (toDownload.length === 0) {
                this.isCaching = false;
                if (onProgress) onProgress(total, total, '', 100);
                if (onComplete) onComplete(total, 0);
                return;
            }

            if (onProgress) {
                const initPct = Math.round((completed / total) * 100);
                onProgress(completed, total, toDownload[0], initPct);
            }

            const CONCURRENCY = 6;
            let index = 0;
            let downloadedCount = 0;

            const downloadWorker = async () => {
                while (index < toDownload.length) {
                    const currentIndex = index++;
                    const word = toDownload[currentIndex];
                    const cleanWord = this.normalizeWord(word);
                    const ver = versions[cleanWord];
                    const url = `/api/audio-lookup/${encodeURIComponent(cleanWord)}${ver ? `?v=${encodeURIComponent(ver)}` : ''}`;

                    try {
                        const audioRes = await fetch(url, { cache: 'reload' });
                        if (audioRes.ok) {
                            const blob = await audioRes.blob();
                            await this.putStoredAudioBlob(cleanWord, blob);
                            if (ver) storedVersions[cleanWord] = ver;
                            if (this.preloadedWord === cleanWord) {
                                this.preloadedWord = null;
                                this.preloadedAudio = null;
                            }
                            downloadedCount++;
                        }
                    } catch (err) {
                        console.warn(`[AudioCache] Failed caching ${word}:`, err);
                    }

                    completed++;
                    if (onProgress) {
                        const percent = Math.round((completed / total) * 100);
                        onProgress(completed, total, word, percent);
                    }
                }
            };

            const workers = [];
            for (let i = 0; i < Math.min(CONCURRENCY, toDownload.length); i++) {
                workers.push(downloadWorker());
            }

            await Promise.all(workers);
            this.saveStoredAudioVersions(storedVersions);
            this.isCaching = false;
            this._notifyCacheListeners();
            if (onComplete) onComplete(total, downloadedCount);
        } catch (e) {
            this.isCaching = false;
            if (onError) onError(e.message || 'Failed to download audio files.');
        }
    }

    getStoredAudioVersions() {
        try {
            const raw = localStorage.getItem(AUDIO_VERSIONS_KEY);
            return raw ? JSON.parse(raw) : {};
        } catch (e) {
            return {};
        }
    }

    saveStoredAudioVersions(versions) {
        try {
            localStorage.setItem(AUDIO_VERSIONS_KEY, JSON.stringify(versions || {}));
        } catch (e) {}
    }

    async _diffManifest(words = [], versions = {}, force = false) {
        const existingKeys = await this.getAllStoredKeys();
        const storedVersions = force ? {} : this.getStoredAudioVersions();
        const serverWordSet = new Set(words.map(w => this.normalizeWord(w)).filter(Boolean));

        // Remove deleted / orphaned audio files from local browser cache
        let pruned = false;
        for (const key of existingKeys) {
            if (!serverWordSet.has(key)) {
                await this.deleteStoredAudioBlob(key);
                delete storedVersions[key];
                if (this.preloadedWord === key) {
                    this.preloadedWord = null;
                    this.preloadedAudio = null;
                }
                pruned = true;
            }
        }
        for (const key of Object.keys(storedVersions)) {
            if (!serverWordSet.has(key)) {
                delete storedVersions[key];
                pruned = true;
            }
        }
        if (pruned) {
            this.saveStoredAudioVersions(storedVersions);
        }

        // Identify missing or outdated (replaced) audio files
        const toDownload = words.filter((w) => {
            const clean = this.normalizeWord(w);
            if (!clean) return false;
            if (force || !existingKeys.has(clean)) return true;
            const serverVer = versions[clean];
            if (serverVer && storedVersions[clean] !== serverVer) return true;
            return false;
        });

        return { existingKeys, storedVersions, toDownload, pruned };
    }

    async invalidateAndRecache(words = []) {
        for (const w of words) {
            const clean = this.normalizeWord(w);
            if (!clean) continue;
            await this.deleteStoredAudioBlob(clean);
            if (this.preloadedWord === clean) {
                this.preloadedWord = null;
                this.preloadedAudio = null;
            }
            await this.cacheSingleWord(clean, true).catch(() => {});
        }
        this._notifyCacheListeners();
    }

    async clearAudioCache() {
        const db = await this.openDB();
        if (db) {
            await new Promise((resolve) => {
                try {
                    const tx = db.transaction(AUDIO_STORE_NAME, 'readwrite');
                    tx.objectStore(AUDIO_STORE_NAME).clear();
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => resolve();
                } catch (e) { resolve(); }
            });
        }
        if ('caches' in window) {
            try {
                await caches.delete(AUDIO_CACHE_NAME);
            } catch (e) {}
        }
        try {
            localStorage.removeItem(AUDIO_VERSIONS_KEY);
        } catch (e) {}
        this._notifyCacheListeners();
        console.log('[AudioCache] Cleared audio cache');
    }

    onCacheUpdate(fn) {
        if (typeof fn === 'function') this._cacheListeners.push(fn);
    }

    _notifyCacheListeners() {
        this._cacheListeners.forEach(fn => {
            try { fn(); } catch (e) {}
        });
    }

    // ============================================================
    // AUTO-DOWNLOAD ON NEW MACHINE (Host / Classroom / Control / Display)
    // ============================================================
    shouldAutoDownloadOnPage() {
        const path = (window.location.pathname || '/').toLowerCase();
        // Student screens cache words lazily on playback to avoid overloading school Wi-Fi
        if (path.startsWith('/student')) return false;
        // Skip inside split-view iframes if parent or duplicate? Actually control/display in split:
        // Only run once per origin if not already running; IndexedDB is shared across tabs/iframes.
        // In split.html, control & display are iframes — let control/top-level handle it, skip /display inside iframe.
        if (window.self !== window.top && path.startsWith('/display')) return false;
        return true;
    }

    ensureSyncPill() {
        let pill = document.getElementById('autoAudioSyncPill');
        if (pill) return pill;

        pill = document.createElement('div');
        pill.id = 'autoAudioSyncPill';
        pill.style.cssText = [
            'position:fixed',
            'bottom:16px',
            'right:16px',
            'z-index:99999',
            'background:rgba(15, 23, 42, 0.94)',
            'backdrop-filter:blur(12px)',
            'border:1px solid rgba(56, 189, 248, 0.45)',
            'border-radius:14px',
            'padding:10px 14px',
            'min-width:250px',
            'max-width:320px',
            'box-shadow:0 10px 30px rgba(0,0,0,0.45)',
            'color:#f8fafc',
            'font-family:system-ui,-apple-system,sans-serif',
            'font-size:12px',
            'display:none',
            'transition:opacity 0.3s ease'
        ].join(';');

        pill.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
                <span id="autoAudioSyncTitle" style="font-weight:800;color:#38bdf8;">⬇ Downloading Audio...</span>
                <span id="autoAudioSyncPct" style="font-weight:900;color:#e2e8f0;">0%</span>
            </div>
            <div style="width:100%;height:6px;background:rgba(255,255,255,0.12);border-radius:999px;overflow:hidden;margin-bottom:5px;">
                <div id="autoAudioSyncBar" style="width:0%;height:100%;background:linear-gradient(90deg,#38bdf8,#818cf8,#34d399);transition:width 0.2s ease;"></div>
            </div>
            <div id="autoAudioSyncSub" style="font-size:11px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Preparing offline audio...</div>
        `;
        document.body.appendChild(pill);
        return pill;
    }

    async startAutoSyncOnLoad() {
        try {
            const res = await fetch('/api/audio/list', { cache: 'no-store' });
            const data = await res.json();
            const words = data.words || [];
            const versions = data.versions || {};

            const { existingKeys, storedVersions, toDownload, pruned } = await this._diffManifest(words, versions, false);

            // On student screens, only prune deleted files & refresh already-cached words that changed
            if (!this.shouldAutoDownloadOnPage()) {
                const staleCached = toDownload.filter(w => existingKeys.has(this.normalizeWord(w)));
                for (const w of staleCached) {
                    const clean = this.normalizeWord(w);
                    if (await this.cacheSingleWord(clean, true).catch(() => false)) {
                        if (versions[clean]) storedVersions[clean] = versions[clean];
                    }
                }
                if (staleCached.length || pruned) {
                    this.saveStoredAudioVersions(storedVersions);
                    this._notifyCacheListeners();
                }
                return;
            }

            if (!words.length || toDownload.length === 0) {
                if (pruned) this._notifyCacheListeners();
                return; // Already 100% up-to-date on this machine
            }

            const pill = this.ensureSyncPill();
            const titleEl = document.getElementById('autoAudioSyncTitle');
            const pctEl = document.getElementById('autoAudioSyncPct');
            const barEl = document.getElementById('autoAudioSyncBar');
            const subEl = document.getElementById('autoAudioSyncSub');
            pill.style.display = 'block';
            pill.style.opacity = '1';

            await this.cacheAllAudio(
                (completed, total, word, percent) => {
                    if (pctEl) pctEl.textContent = `${percent}%`;
                    if (barEl) barEl.style.width = `${percent}%`;
                    if (subEl) subEl.textContent = `${completed} / ${total} words (${word})`;
                },
                (total, downloaded) => {
                    if (titleEl) {
                        titleEl.textContent = '✅ Audio Ready Offline';
                        titleEl.style.color = '#4ade80';
                    }
                    if (pctEl) pctEl.textContent = '100%';
                    if (barEl) barEl.style.width = '100%';
                    if (subEl) subEl.textContent = downloaded > 0
                        ? `Synced ${downloaded} updated file(s) (${total} total)`
                        : `All ${total} audio files cached locally`;
                    setTimeout(() => {
                        pill.style.opacity = '0';
                        setTimeout(() => { pill.style.display = 'none'; }, 350);
                    }, 3500);
                },
                (err) => {
                    if (titleEl) {
                        titleEl.textContent = '⚠ Audio Sync Paused';
                        titleEl.style.color = '#fbbf24';
                    }
                    if (subEl) subEl.textContent = err || 'Will retry on next load';
                    setTimeout(() => {
                        pill.style.opacity = '0';
                        setTimeout(() => { pill.style.display = 'none'; }, 350);
                    }, 4500);
                },
                { manifest: { words, versions } }
            );
        } catch (e) {
            console.warn('[Audio] Auto-sync check failed:', e);
        }
    }

    async handleServerAudioUpdate(payload) {
        if (!payload) return;
        const words = Array.isArray(payload.words) ? payload.words : [];
        const versions = payload.versions || {};
        try {
            const { existingKeys, storedVersions, toDownload, pruned } = await this._diffManifest(words, versions, false);
            if (!this.shouldAutoDownloadOnPage()) {
                const staleCached = toDownload.filter(w => existingKeys.has(this.normalizeWord(w)));
                for (const w of staleCached) {
                    const clean = this.normalizeWord(w);
                    if (await this.cacheSingleWord(clean, true).catch(() => false)) {
                        if (versions[clean]) storedVersions[clean] = versions[clean];
                    }
                }
                if (staleCached.length || pruned) {
                    this.saveStoredAudioVersions(storedVersions);
                    this._notifyCacheListeners();
                }
                return;
            }
            if (toDownload.length > 0) {
                await this.cacheAllAudio(null, null, null, { manifest: { words, versions } });
            } else if (pruned) {
                this._notifyCacheListeners();
            }
        } catch (e) {
            console.warn('[Audio] Live audio update sync failed:', e);
        }
    }

    // ============================================================
    // WORD AUDIO AUDIT NOTIFICATION (ALL PAGES)
    // ============================================================
    _escapeHtml(str) {
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    async fetchWordAudioAudit(code) {
        const path = (window.location.pathname || '/').toLowerCase();
        if (window.self !== window.top && path.startsWith('/display')) return null;

        try {
            const compCode = code || new URLSearchParams(window.location.search).get('code');
            const url = compCode
                ? `/api/audio/check-words?code=${encodeURIComponent(compCode)}`
                : '/api/audio/check-words';
            const res = await fetch(url);
            if (!res.ok) return null;
            const audit = await res.json();
            if (audit && audit.success) {
                this.showMissingAudioAlert(audit);
            }
            return audit;
        } catch (e) {
            console.warn('[Audio] Word audio audit fetch failed:', e);
            return null;
        }
    }

    async checkWordsAudio(words, options = {}) {
        try {
            const res = await fetch('/api/audio/check-words', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    words: Array.isArray(words) ? words : [],
                    broadcast: Boolean(options.broadcast),
                    code: options.code || undefined
                })
            });
            if (!res.ok) return null;
            const audit = await res.json();
            if (audit && audit.success) {
                this.showMissingAudioAlert(audit);
            }
            return audit;
        } catch (e) {
            console.warn('[Audio] Word audio check failed:', e);
            return null;
        }
    }

    showMissingAudioAlert(audit) {
        const path = (window.location.pathname || '/').toLowerCase();
        if (window.self !== window.top && path.startsWith('/display')) return;

        let pill = document.getElementById('missingAudioAlertPill');
        if (!audit || !audit.missingCount || audit.missingCount <= 0) {
            if (pill) pill.remove();
            return;
        }

        const missingWords = Array.isArray(audit.missingWords) ? audit.missingWords : [];
        const totalWords = audit.totalWords || missingWords.length;
        const missingCount = audit.missingCount || missingWords.length;
        const previewLimit = 8;
        const hasMore = missingWords.length > previewLimit;

        if (!pill) {
            pill = document.createElement('div');
            pill.id = 'missingAudioAlertPill';
            pill.style.cssText = [
                'position:fixed',
                'bottom:16px',
                'left:16px',
                'z-index:99998',
                'background:rgba(24, 14, 12, 0.96)',
                'backdrop-filter:blur(12px)',
                'border:1px solid rgba(245, 158, 11, 0.65)',
                'border-radius:14px',
                'padding:12px 14px',
                'min-width:270px',
                'max-width:min(440px, calc(100vw - 32px))',
                'box-shadow:0 12px 34px rgba(0,0,0,0.55)',
                'color:#fef3c7',
                'font-family:system-ui,-apple-system,sans-serif',
                'font-size:12px'
            ].join(';');
            document.body.appendChild(pill);
        }

        const previewHtml = missingWords.slice(0, previewLimit)
            .map(w => `<span style="display:inline-block;background:rgba(245,158,11,0.16);border:1px solid rgba(245,158,11,0.35);color:#fde68a;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:700;">${this._escapeHtml(w)}</span>`)
            .join('');
        const allHtml = missingWords
            .map(w => `<span style="display:inline-block;background:rgba(245,158,11,0.16);border:1px solid rgba(245,158,11,0.35);color:#fde68a;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:700;">${this._escapeHtml(w)}</span>`)
            .join('');

        pill.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:6px;">
                <span style="font-weight:800;color:#fbbf24;font-size:13px;">⚠ Missing Audio: ${missingCount} / ${totalWords} word${totalWords === 1 ? '' : 's'}</span>
                <button type="button" id="missingAudioDismissBtn" aria-label="Dismiss missing audio alert" style="background:transparent;border:none;color:#cbd5e1;font-size:14px;font-weight:800;cursor:pointer;padding:2px 6px;line-height:1;">✕</button>
            </div>
            <div style="font-size:11px;color:#fcd34d;opacity:0.9;margin-bottom:7px;">
                These words have no audio file in the source audio folder:
            </div>
            <div id="missingAudioWordsWrap" style="display:flex;flex-wrap:wrap;gap:4px;max-height:140px;overflow-y:auto;">
                ${previewHtml}
                ${hasMore ? `<span id="missingAudioMoreBadge" style="font-size:11px;color:#fbbf24;font-weight:700;padding:2px 4px;">+${missingWords.length - previewLimit} more</span>` : ''}
            </div>
            ${hasMore ? `<button type="button" id="missingAudioToggleBtn" style="margin-top:7px;background:rgba(245,158,11,0.15);border:1px solid rgba(245,158,11,0.4);color:#fde68a;border-radius:8px;padding:3px 9px;font-size:11px;font-weight:700;cursor:pointer;">Show all (${missingWords.length})</button>` : ''}
        `;

        const dismissBtn = pill.querySelector('#missingAudioDismissBtn');
        if (dismissBtn) {
            dismissBtn.onclick = () => pill.remove();
        }

        const toggleBtn = pill.querySelector('#missingAudioToggleBtn');
        const wordsWrap = pill.querySelector('#missingAudioWordsWrap');
        if (toggleBtn && wordsWrap) {
            let expanded = false;
            toggleBtn.onclick = () => {
                expanded = !expanded;
                wordsWrap.innerHTML = expanded
                    ? allHtml
                    : `${previewHtml}<span style="font-size:11px;color:#fbbf24;font-weight:700;padding:2px 4px;">+${missingWords.length - previewLimit} more</span>`;
                toggleBtn.textContent = expanded ? 'Show less' : `Show all (${missingWords.length})`;
            };
        }
    }
}

window.soundEngine = new SoundEngine();

function initFullscreenButton() {
    if (window.self !== window.top) return; // Inside split.html iframe — parent has fullscreen button
    if (document.getElementById('fullscreenToggleBtn')) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'fullscreenToggleBtn';
    btn.title = 'Toggle Fullscreen';
    btn.style.cssText = [
        'display:inline-flex',
        'align-items:center',
        'gap:0.35rem',
        'background:rgba(15, 23, 42, 0.75)',
        'border:1px solid rgba(56, 189, 248, 0.45)',
        'color:#e2e8f0',
        'padding:0.4rem 0.85rem',
        'border-radius:999px',
        'font-size:0.75rem',
        'font-weight:800',
        'cursor:pointer',
        'white-space:nowrap',
        'transition:all 0.2s ease'
    ].join(';');

    const updateLabel = () => {
        const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
        btn.textContent = isFs ? '⛶ Exit Fullscreen' : '⛶ Fullscreen';
    };

    btn.addEventListener('click', () => {
        const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
        if (!isFs) {
            const el = document.documentElement;
            if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
            else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
        } else {
            if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
            else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
        }
    });

    document.addEventListener('fullscreenchange', updateLabel);
    document.addEventListener('webkitfullscreenchange', updateLabel);
    updateLabel();

    const headerStatus = document.querySelector('.header-status');
    if (headerStatus) {
        headerStatus.appendChild(btn);
    } else {
        btn.style.position = 'fixed';
        btn.style.top = '12px';
        btn.style.right = '12px';
        btn.style.zIndex = '99997';
        document.body.appendChild(btn);
    }
}

function initAudioEngineOnLoad() {
    setTimeout(() => {
        window.soundEngine.startAutoSyncOnLoad();
        window.soundEngine.fetchWordAudioAudit();
        initFullscreenButton();
    }, 400);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAudioEngineOnLoad);
} else {
    initAudioEngineOnLoad();
}
