/* ============================================================
   ALPHA.BET 2026 COMPETITION - AUDIO & PRONUNCIATION ENGINE
   With Android TV unlock, persistent browser Cache API storage,
   batch offline download, and zero-latency local playback
   ============================================================ */

const AUDIO_CACHE_NAME = 'alphabet-audio-cache-v1';

class SoundEngine {
    constructor() {
        this.audioCtx = null;
        this.synth = window.speechSynthesis;
        this.preferredVoice = null;
        this.audioUnlocked = false;
        this.preloadedAudio = null;     // Preloaded Audio element for current word
        this.preloadedWord = null;      // Which word is preloaded
        this.isCaching = false;
        this.initVoice();

        // Auto-unlock audio on ANY user interaction (critical for Android TV / Smart Boards)
        this._unlockHandler = () => this.unlockAudio();
        document.addEventListener('click', this._unlockHandler, { once: false });
        document.addEventListener('touchstart', this._unlockHandler, { once: false });
        document.addEventListener('touchend', this._unlockHandler, { once: false });
        document.addEventListener('keydown', this._unlockHandler, { once: false });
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
            // 1. Resume AudioContext
            this.initAudioContext();

            // 2. Play a tiny silent sound to unlock HTML5 Audio on Android
            const silentAudio = new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=');
            silentAudio.volume = 0.01;
            const playPromise = silentAudio.play();
            if (playPromise) {
                playPromise.then(() => {
                    silentAudio.pause();
                    silentAudio.currentTime = 0;
                    this.audioUnlocked = true;
                    console.log('[Audio] Android TV audio unlocked successfully');
                }).catch(() => {});
            }

            // 3. Silent oscillator to fully unlock Web Audio API
            if (this.audioCtx && this.audioCtx.state === 'running') {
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

    // Resolve an audio URL: returns a blob URL if stored locally in browser Cache, or network URL
    async resolveAudioUrl(word) {
        if (!word) return null;
        const cleanWord = String(word).trim().toLowerCase();
        const networkUrl = `/api/audio-lookup/${encodeURIComponent(cleanWord)}`;

        if ('caches' in window) {
            try {
                const cache = await caches.open(AUDIO_CACHE_NAME);
                const cachedResponse = await cache.match(networkUrl);
                if (cachedResponse) {
                    const blob = await cachedResponse.blob();
                    return URL.createObjectURL(blob);
                }
            } catch (e) {
                console.warn('[AudioCache] Cache match error:', e);
            }
        }

        return networkUrl;
    }

    // Preload audio for a word so it plays instantly when triggered
    async preloadAudio(word) {
        if (!word) return;
        const cleanWord = String(word).trim();
        if (this.preloadedWord === cleanWord && this.preloadedAudio) return;

        if (this.preloadedAudio) {
            this.preloadedAudio.pause();
            this.preloadedAudio.removeAttribute('src');
            this.preloadedAudio.load();
        }

        const audioUrl = await this.resolveAudioUrl(cleanWord);
        const audio = new Audio();
        audio.preload = 'auto';
        audio.src = audioUrl;
        audio.load();

        this.preloadedAudio = audio;
        this.preloadedWord = cleanWord;
        console.log(`[Audio] Preloaded audio for: ${cleanWord}`);
    }

    // Play synthetic sound effect
    playSound(type) {
        try {
            this.initAudioContext();
            if (!this.audioCtx) return;

            const now = this.audioCtx.currentTime;

            if (type === 'select') {
                const osc = this.audioCtx.createOscillator();
                const gain = this.audioCtx.createGain();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(587.33, now); // D5
                osc.frequency.exponentialRampToValueAtTime(880, now + 0.08); // A5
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

    // Pronounce Word: checks local cache first, otherwise streams from server, fallback to SpeechSynthesis
    async speakWord(word, onStart, onEnd) {
        if (!word) return;
        const cleanWord = String(word).trim();

        let audio;
        if (this.preloadedWord === cleanWord && this.preloadedAudio) {
            audio = this.preloadedAudio;
            audio.currentTime = 0;
            console.log(`[Audio] Using preloaded audio for: ${cleanWord}`);
        } else {
            const audioUrl = await this.resolveAudioUrl(cleanWord);
            audio = new Audio(audioUrl);
            audio.preload = 'auto';
        }

        let hasStarted = false;

        audio.onplay = () => {
            hasStarted = true;
            if (onStart) onStart();
        };
        audio.onended = () => {
            if (onEnd) onEnd();
        };
        audio.onerror = () => {
            if (!hasStarted) {
                this.speakWithSynthesis(cleanWord, onStart, onEnd);
            } else if (onEnd) {
                onEnd();
            }
        };

        const playPromise = audio.play();
        if (playPromise !== undefined) {
            playPromise.then(() => {}).catch(() => {
                if (!hasStarted) {
                    this.speakWithSynthesis(cleanWord, onStart, onEnd);
                }
            });
        } else {
            this.speakWithSynthesis(cleanWord, onStart, onEnd);
        }
    }

    speakWithSynthesis(text, onStart, onEnd) {
        if (!this.synth) return;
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

    // ============================================================
    // BATCH CACHING FOR OFFLINE USE (Android TV / Smart Boards)
    // ============================================================
    async getCacheStatus() {
        if (!('caches' in window)) return { supported: false, count: 0 };
        try {
            const cache = await caches.open(AUDIO_CACHE_NAME);
            const keys = await cache.keys();
            return { supported: true, count: keys.length };
        } catch (e) {
            return { supported: false, count: 0 };
        }
    }

    async cacheAllAudio(onProgress, onComplete, onError) {
        if (!('caches' in window)) {
            if (onError) onError('Browser Cache API is not supported on this device.');
            return;
        }

        if (this.isCaching) return;
        this.isCaching = true;

        try {
            // 1. Fetch word list
            const res = await fetch('/api/audio/list');
            const data = await res.json();
            const words = data.words || [];

            if (!words.length) {
                this.isCaching = false;
                if (onComplete) onComplete(0);
                return;
            }

            const cache = await caches.open(AUDIO_CACHE_NAME);
            const total = words.length;
            let completed = 0;

            // Concurrency pool (batch 6 requests at a time)
            const CONCURRENCY = 6;
            let index = 0;

            const downloadWorker = async () => {
                while (index < words.length) {
                    const currentIndex = index++;
                    const word = words[currentIndex];
                    const url = `/api/audio-lookup/${encodeURIComponent(word)}`;

                    try {
                        const match = await cache.match(url);
                        if (!match) {
                            const audioRes = await fetch(url);
                            if (audioRes.ok) {
                                await cache.put(url, audioRes);
                            }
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
            for (let i = 0; i < Math.min(CONCURRENCY, words.length); i++) {
                workers.push(downloadWorker());
            }

            await Promise.all(workers);
            this.isCaching = false;
            if (onComplete) onComplete(total);
        } catch (e) {
            this.isCaching = false;
            if (onError) onError(e.message || 'Failed to download audio files.');
        }
    }

    async clearAudioCache() {
        if ('caches' in window) {
            await caches.delete(AUDIO_CACHE_NAME);
            console.log('[AudioCache] Cleared audio cache');
        }
    }
}

window.soundEngine = new SoundEngine();
