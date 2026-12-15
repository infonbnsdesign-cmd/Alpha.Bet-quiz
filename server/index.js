const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

const competitionManager = require('./competitionManager');
const wordsLoader = require('./wordsLoader');

process.on('uncaughtException', (err) => {
    console.error('[CRITICAL] Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('[CRITICAL] Unhandled Rejection at:', promise, 'reason:', reason);
});

const app = express();
app.use(cors());
app.use(express.json());

// Public assets — with caching for static files
const publicPath = path.join(__dirname, '../public');
app.use(express.static(publicPath, {
    maxAge: '1h',
    etag: true,
    lastModified: true
}));

// --- AUDIO SERVING & LOOKUP (CACHED FOR SPEED) ---
const uploadedAudioPath = path.join(publicPath, 'audio/uploaded');
fs.mkdirSync(uploadedAudioPath, { recursive: true });

const AUDIO_EXTS = ['.mp3', '.wav', '.ogg', '.m4a', '.aac'];

// ========== IN-MEMORY AUDIO CACHE ==========
// Maps normalized word name -> absolute file path
// Built once at startup, refreshed only on upload/delete
let audioCache = new Map();
let audioVersionCache = new Map();

function buildAudioCache() {
    const startTime = Date.now();
    const newCache = new Map();
    const newVersionCache = new Map();
    const bankPath = path.join(publicPath, 'audio/bank');
    const bankWordPath = path.join(publicPath, 'audio/bank/word');

    // Priority order (lowest to highest):
    // 1. public/audio/bank root files (non-recursive, excludes meaning/syllables/example)
    // 2. public/audio/bank/word (word pronunciations)
    // 3. public/audio/uploaded (highest priority)
    const scanTargets = [
        { dir: bankPath, recursive: false },
        { dir: bankWordPath, recursive: true },
        { dir: uploadedAudioPath, recursive: true }
    ];

    for (const target of scanTargets) {
        if (!target.dir || !fs.existsSync(target.dir)) continue;
        try {
            scanDir(target.dir, newCache, newVersionCache, target.recursive);
        } catch (e) {
            console.warn(`[AudioCache] Error scanning ${target.dir}:`, e.message);
        }
    }

    audioCache = newCache;
    audioVersionCache = newVersionCache;
    console.log(`[AudioCache] Built cache with ${audioCache.size} word audio files in ${Date.now() - startTime}ms`);
}

function scanDir(dir, cache, versionCache, recursive = true) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (recursive) {
                scanDir(fullPath, cache, versionCache, true);
            }
        } else if (entry.isFile()) {
            const ext = path.extname(entry.name).toLowerCase();
            if (AUDIO_EXTS.includes(ext)) {
                const normalizedName = path.basename(entry.name, ext)
                    .toLowerCase()
                    .replace(/[^a-z0-9_-]/g, '_');
                cache.set(normalizedName, fullPath);
                try {
                    const stat = fs.statSync(fullPath);
                    versionCache.set(normalizedName, `${Math.round(stat.mtimeMs)}-${stat.size}`);
                } catch (e) {
                    versionCache.set(normalizedName, '0');
                }
            }
        }
    }
}

// Build cache once at startup
buildAudioCache();

// Fast cached lookup — O(1) Map lookup instead of scanning thousands of files
function findAudioFileForWord(word) {
    if (!word) return null;
    const clean = String(word).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    return audioCache.get(clean) || null;
}

// Rebuild cache after uploads/deletes
function refreshAudioCache() {
    buildAudioCache();
}

let latestWordAudioAudit = null;

function readDefaultWordsList() {
    try {
        const jsonPath = path.join(__dirname, '../data/default_words.json');
        if (fs.existsSync(jsonPath)) {
            const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
            if (Array.isArray(parsed)) return parsed;
        }
    } catch (e) {
        console.warn('[AudioAudit] Failed to read default_words.json:', e.message);
    }
    return Array.isArray(wordsLoader.words) ? wordsLoader.words : [];
}

function checkWordsAudio(words = []) {
    buildAudioCache();
    const uniqueWords = new Map();
    for (const item of Array.isArray(words) ? words : []) {
        const raw = typeof item === 'string' ? item : item?.word;
        if (!raw) continue;
        const word = String(raw).trim();
        if (!word) continue;
        const key = word.toLowerCase();
        if (!uniqueWords.has(key)) {
            uniqueWords.set(key, word);
        }
    }

    const missingWords = [];
    let presentCount = 0;
    for (const word of uniqueWords.values()) {
        const filePath = findAudioFileForWord(word);
        if (filePath && fs.existsSync(filePath)) {
            presentCount++;
        } else {
            missingWords.push(word);
        }
    }

    return {
        totalWords: uniqueWords.size,
        presentCount,
        missingCount: missingWords.length,
        missingWords
    };
}

function emitWordAudioAudit(code, audit) {
    latestWordAudioAudit = {
        code: code || null,
        updatedAt: Date.now(),
        ...audit
    };
    io.emit('word_audio_audit', latestWordAudioAudit);
    return latestWordAudioAudit;
}

function emitAudioCacheUpdated() {
    io.emit('audio_cache_updated', {
        words: Array.from(audioCache.keys()),
        versions: Object.fromEntries(audioVersionCache)
    });
}

// API: Audio lookup — now instant via cache
app.get('/api/audio-lookup/:word', (req, res) => {
    const word = req.params.word;
    const filePath = findAudioFileForWord(word);
    if (filePath && fs.existsSync(filePath)) {
        res.set({
            'Cache-Control': 'public, max-age=0, must-revalidate',
            'X-Audio-Source': 'cached-lookup'
        });
        return res.sendFile(filePath);
    }
    return res.status(404).send('Audio not found');
});

// API: Get full list of available audio words for offline device caching
app.get('/api/audio/list', (req, res) => {
    const list = Array.from(audioCache.keys());
    res.json({
        success: true,
        count: list.length,
        words: list,
        versions: Object.fromEntries(audioVersionCache)
    });
});

// API: Check which words have/miss audio files (reads competition ?code= or data/default_words.json)
app.get('/api/audio/check-words', (req, res) => {
    const rawCode = req.query?.code ? String(req.query.code).trim().toUpperCase() : null;
    let words = null;
    let code = null;

    if (rawCode && /^[A-Z0-9_-]+$/.test(rawCode) && competitionManager.hasCompetition(rawCode)) {
        const comp = competitionManager.getCompetition(rawCode);
        words = comp?.state?.wordBank?.length ? comp.state.wordBank : (comp?.state?.questions || []);
        code = rawCode;
    } else {
        words = readDefaultWordsList();
        code = latestWordAudioAudit?.code || null;
    }

    const audit = checkWordsAudio(words);
    return res.json({ success: true, code, ...audit });
});

// API: Check an arbitrary list of words (strings or { word } objects) for missing audio
app.post('/api/audio/check-words', (req, res) => {
    if (!Array.isArray(req.body?.words)) {
        return res.status(400).json({ success: false, error: 'Request body must include a words array.' });
    }
    const audit = checkWordsAudio(req.body.words);
    if (req.body.broadcast === true) {
        const code = req.body.code ? String(req.body.code).trim().toUpperCase() : null;
        emitWordAudioAudit(code, audit);
    }
    return res.json({ success: true, ...audit });
});

// Serve direct /audio/:filename requests with cached fallback
app.get('/audio/:filename', (req, res, next) => {
    const rawName = req.params.filename;
    const wordName = path.basename(rawName, path.extname(rawName));
    const filePath = findAudioFileForWord(wordName);
    if (filePath && fs.existsSync(filePath)) {
        res.set({ 'Cache-Control': 'public, max-age=0, must-revalidate' });
        return res.sendFile(filePath);
    }
    next();
});

app.use('/audio/uploaded', express.static(uploadedAudioPath, { maxAge: '1d' }));

// --- MULTER CONFIGS ---
// Word bank Excel upload (memory)
const excelUpload = multer({ storage: multer.memoryStorage() });

// Audio file upload (saved to public/audio/uploaded/<word>.mp3)
const audioStorage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadedAudioPath);
    },
    filename: (req, file, cb) => {
        // Sanitise filename: lowercase, strip non-word chars
        const ext = path.extname(file.originalname).toLowerCase() || '.mp3';
        const base = path.basename(file.originalname, path.extname(file.originalname))
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, '_');
        cb(null, base + ext);
    }
});
const MAX_AUDIO_FILE_SIZE = 20 * 1024 * 1024; // 20 MB
const MAX_BULK_AUDIO_FILES = 50;

const audioUpload = multer({
    storage: audioStorage,
    fileFilter: (req, file, cb) => {
        const ok = /\.(mp3|wav|ogg|m4a|aac)$/i.test(file.originalname);
        if (!ok) {
            const err = new Error(`Unsupported audio file type "${path.extname(file.originalname) || file.originalname}". Allowed formats: mp3, wav, ogg, m4a, aac.`);
            err.status = 400;
            return cb(err, false);
        }
        cb(null, true);
    },
    limits: {
        fileSize: MAX_AUDIO_FILE_SIZE,
        files: MAX_BULK_AUDIO_FILES
    }
});

// --- COMPETITION CODE ROUTES ---
// All panel routes now require a competition code
function requireCompetition(req, res, next) {
    const code = req.params.code;
    if (!code || code.includes('.') || !/^[A-Za-z0-9_-]+$/.test(code)) {
        if (req.originalUrl && req.originalUrl.startsWith('/api/')) {
            return res.status(404).json({ success: false, error: 'Invalid or missing competition code' });
        }
        return res.status(404).send('Invalid or missing competition code');
    }
    req.competition = competitionManager.getCompetition(code.toUpperCase());
    next();
}

// Landing page - create/join competition
app.get('/', (req, res) => {
    res.sendFile(path.join(publicPath, 'index.html'));
});

// Create new competition
app.post('/api/competitions', (req, res) => {
    const rawCode = req.body?.code ? String(req.body.code).trim().toUpperCase() : null;
    if (rawCode && !/^[A-Z0-9_-]{2,20}$/.test(rawCode)) {
        return res.status(400).json({ success: false, error: 'Code must be 2–20 alphanumeric characters.' });
    }
    const result = competitionManager.createCompetition(rawCode);
    if (result.success) {
        io.emit('competitions_updated', { competitions: competitionManager.listCompetitions() });
        res.json(result);
    } else {
        res.status(400).json(result);
    }
});

// List all competitions
app.get('/api/competitions', (req, res) => {
    res.json({ competitions: competitionManager.listCompetitions() });
});

// Delete competition
app.delete('/api/competitions/:code', (req, res) => {
    const code = req.params.code.toUpperCase();
    const result = competitionManager.deleteCompetition(code);
    if (result.success) {
        // Notify all clients in this competition
        io.to(`comp_${code}`).emit('competition_reset');
        io.emit('competitions_updated', { competitions: competitionManager.listCompetitions() });
    }
    res.json(result);
});

// Get competition info (do not auto-create on lookup)
app.get('/api/competitions/:code', (req, res) => {
    const code = (req.params.code || '').toUpperCase();
    if (!code || !/^[A-Z0-9_-]+$/.test(code) || !competitionManager.hasCompetition(code)) {
        return res.status(404).json({ success: false, error: 'Competition not found' });
    }
    const comp = competitionManager.getCompetition(code);
    res.json({ success: true, competition: comp.getState('control') });
});

// Panel routes with competition code
app.get('/student/:code', requireCompetition, (req, res) => res.sendFile(path.join(publicPath, 'student.html')));
app.get('/control/:code', requireCompetition, (req, res) => res.sendFile(path.join(publicPath, 'control.html')));
app.get('/display/:code', requireCompetition, (req, res) => res.sendFile(path.join(publicPath, 'display.html')));
app.get('/split/:code',   requireCompetition, (req, res) => res.sendFile(path.join(publicPath, 'split.html')));

// ====================================================
// CLASSROOM SMART BOARD LEARNING MODE (standalone)
// ====================================================
app.get('/classroom', (req, res) => res.sendFile(path.join(publicPath, 'classroom.html')));

// Serve JSON data files (default_words.json etc.) for classroom mode
app.get('/data/:filename', (req, res) => {
    const dataPath = path.join(__dirname, '../data', path.basename(req.params.filename));
    if (fs.existsSync(dataPath)) {
        res.set('Cache-Control', 'public, max-age=3600');
        res.sendFile(dataPath);
    } else {
        res.status(404).json({ error: 'File not found' });
    }
});

// API: Upload custom Excel word bank
app.post('/api/competitions/:code/upload-words', requireCompetition, excelUpload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ success: false, error: 'No file uploaded.' });
    const result = wordsLoader.parseExcel(req.file.buffer, { persistDefault: false });
    if (result.success) {
        req.competition.setWordBank(result.words);
        broadcastState(req.competition);
        const missingAudio = checkWordsAudio(result.words);
        emitWordAudioAudit(req.competition.code, missingAudio);
        return res.json({
            success: true,
            count: result.count,
            totalQuestions: req.competition.state.totalQuestions,
            wordShortage: req.competition.state.wordShortage,
            missingAudio
        });
    }
    return res.status(400).json({ success: false, error: result.error });
});

// API: Clear all words from database
app.post('/api/competitions/:code/clear-words', requireCompetition, (req, res) => {
    req.competition.clearAllWords();
    broadcastState(req.competition);
    refreshAudioCache();
    emitWordAudioAudit(req.competition.code, {
        totalWords: 0,
        presentCount: 0,
        missingCount: 0,
        missingWords: []
    });
    return res.json({ 
        success: true, 
        message: 'All words have been cleared. You can now upload fresh new words.' 
    });
});

// API: Upload custom Excel student list
app.post('/api/competitions/:code/upload-students', requireCompetition, excelUpload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ success: false, error: 'No file uploaded.' });
    const replaceExisting = req.body.replaceExisting === 'true' || req.body.replaceExisting === true;
    const result = wordsLoader.parseStudentsExcel(req.file.buffer);
    if (result.success) {
        req.competition.importStudents(result.names, replaceExisting);
        broadcastState(req.competition);
        return res.json({ 
            success: true, 
            count: result.count, 
            totalStudents: req.competition.state.students.length 
        });
    }
    return res.status(400).json({ success: false, error: result.error });
});

// API: Upload a single audio file for a specific word
app.post('/api/competitions/:code/upload-audio', requireCompetition, audioUpload.single('audio'), (req, res) => {
    if (!req.file) return res.status(400).json({ success: false, error: 'No audio file uploaded.' });
    const finalPath = `/audio/uploaded/${req.file.filename}`;
    console.log(`[Audio] Competition ${req.competition.code}: Uploaded ${req.file.filename} → ${finalPath}`);
    refreshAudioCache();
    emitAudioCacheUpdated();
    emitWordAudioAudit(req.competition.code, checkWordsAudio(readDefaultWordsList()));
    return res.json({
        success: true,
        filename: req.file.filename,
        url: finalPath,
        word: path.basename(req.file.filename, path.extname(req.file.filename))
    });
});

// API: Upload multiple audio files at once
app.post('/api/competitions/:code/upload-audio-bulk', requireCompetition, audioUpload.array('audios', MAX_BULK_AUDIO_FILES), (req, res) => {
    if (!req.files || req.files.length === 0) {
        return res.status(400).json({ success: false, error: 'No audio files uploaded.' });
    }
    const uploaded = req.files.map(f => ({
        filename: f.filename,
        url: `/audio/uploaded/${f.filename}`,
        word: path.basename(f.filename, path.extname(f.filename))
    }));
    console.log(`[Audio] Competition ${req.competition.code}: Bulk uploaded ${uploaded.length} audio files.`);
    refreshAudioCache();
    emitAudioCacheUpdated();
    emitWordAudioAudit(req.competition.code, checkWordsAudio(readDefaultWordsList()));
    return res.json({ success: true, count: uploaded.length, files: uploaded });
});

// API: List uploaded audio files
app.get('/api/competitions/:code/audio-files', requireCompetition, (req, res) => {
    try {
        const files = fs.readdirSync(uploadedAudioPath)
            .filter(f => /\.(mp3|wav|ogg|m4a|aac)$/i.test(f))
            .map(f => ({
                filename: f,
                word: path.basename(f, path.extname(f)),
                url: `/audio/uploaded/${f}`
            }));
        res.json({ success: true, files });
    } catch (e) {
        res.json({ success: true, files: [] });
    }
});

// API: Delete specific uploaded audio file
app.delete('/api/competitions/:code/audio-files/:filename', requireCompetition, (req, res) => {
    const filename = path.basename(req.params.filename);
    const filePath = path.join(uploadedAudioPath, filename);
    try {
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            refreshAudioCache();
            emitAudioCacheUpdated();
            emitWordAudioAudit(req.competition.code, checkWordsAudio(readDefaultWordsList()));
            return res.json({ success: true });
        }
        return res.status(404).json({ success: false, error: 'File not found.' });
    } catch (e) {
        return res.status(500).json({ success: false, error: e.message });
    }
});

// API: Clear ALL uploaded audio files
app.post('/api/competitions/:code/clear-uploaded-audio', requireCompetition, (req, res) => {
    try {
        const files = fs.readdirSync(uploadedAudioPath);
        let deleted = 0;
        for (const f of files) {
            const ext = path.extname(f).toLowerCase();
            if (AUDIO_EXTS.includes(ext)) {
                try {
                    fs.unlinkSync(path.join(uploadedAudioPath, f));
                    deleted++;
                } catch (e) {}
            }
        }
        refreshAudioCache();
        emitAudioCacheUpdated();
        emitWordAudioAudit(req.competition.code, checkWordsAudio(readDefaultWordsList()));
        console.log(`[Audio] Competition ${req.competition.code}: Cleared ${deleted} uploaded audio files.`);
        return res.json({ success: true, deleted });
    } catch (e) {
        return res.status(500).json({ success: false, error: e.message });
    }
});

// API: Reset entire competition
app.post('/api/competitions/:code/reset', requireCompetition, (req, res) => {
    console.log(`[API] Competition ${req.competition.code}: Full competition reset requested`);
    req.competition.resetEntireCompetition();
    broadcastState(req.competition);
    io.to(`comp_${req.competition.code}`).emit('competition_reset');
    res.json({ success: true });
});

// API: Change round
app.post('/api/competitions/:code/change-round', requireCompetition, (req, res) => {
    const roundType = req.body?.roundType || 'round_1';
    console.log(`[API] Competition ${req.competition.code}: Change round requested to: ${roundType}`);
    const result = req.competition.changeRound(roundType);
    if (result.success) {
        broadcastState(req.competition);
        io.to(`comp_${req.competition.code}`).emit('play_sound', { sound: 'round_change' });
        res.json({ success: true, round: req.competition.state.currentRound });
    } else {
        res.status(400).json({ success: false, error: result.error });
    }
});

// JSON 404 handler for unmatched /api/* routes
app.use('/api', (req, res) => {
    return res.status(404).json({
        success: false,
        error: `API endpoint not found: ${req.method} ${req.originalUrl}`
    });
});

// JSON error handler for /api/* routes (Multer, JSON parse, and unexpected Express errors)
app.use('/api', (err, req, res, next) => {
    if (res.headersSent) {
        return next(err);
    }

    if (err instanceof multer.MulterError) {
        let status = 400;
        let message = err.message || 'File upload error.';

        if (err.code === 'LIMIT_FILE_SIZE') {
            status = 413;
            message = `File too large. Maximum allowed size is ${Math.round(MAX_AUDIO_FILE_SIZE / (1024 * 1024))} MB per file.`;
        } else if (err.code === 'LIMIT_FILE_COUNT') {
            message = `Too many files in one batch. Maximum is ${MAX_BULK_AUDIO_FILES} files per upload request.`;
        } else if (err.code === 'LIMIT_UNEXPECTED_FILE') {
            if (req.path.endsWith('/upload-audio-bulk') && err.field === 'audios') {
                message = `Too many files in one batch. Maximum is ${MAX_BULK_AUDIO_FILES} audio files per upload request.`;
            } else {
                message = `Unexpected upload field${err.field ? ` "${err.field}"` : ''}.`;
            }
        } else if (
            err.code === 'LIMIT_PART_COUNT' ||
            err.code === 'LIMIT_FIELD_KEY' ||
            err.code === 'LIMIT_FIELD_VALUE' ||
            err.code === 'LIMIT_FIELD_COUNT'
        ) {
            message = 'Upload request exceeded form field limits.';
        }

        return res.status(status).json({
            success: false,
            error: message,
            code: err.code
        });
    }

    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
        return res.status(400).json({
            success: false,
            error: 'Invalid JSON request body.'
        });
    }

    const status = Number.isInteger(err.statusCode)
        ? err.statusCode
        : (Number.isInteger(err.status) ? err.status : 500);
    const message = err.message || 'Internal server error.';
    console.error(`[API Error] ${req.method} ${req.originalUrl}:`, err);
    return res.status(status).json({
        success: false,
        error: message
    });
});

// --- SOCKET.IO ---
const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: "*", methods: ["GET", "POST"] }
});

function broadcastState(competition) {
    const code = competition.code;
    io.to(`comp_${code}_control`).emit('state_update', competition.getState('control'));
    io.to(`comp_${code}_student`).emit('state_update', competition.getState('student'));
    io.to(`comp_${code}_display`).emit('state_update', competition.getState('display'));
    io.to(`comp_${code}_generic`).emit('state_update', competition.getState('display'));
}

io.on('connection', (socket) => {
    let clientRole = 'generic';
    let competitionCode = null;

    if (latestWordAudioAudit) {
        socket.emit('word_audio_audit', latestWordAudioAudit);
    }

    socket.on('register_role', ({ role, code }) => {
        clientRole = role || 'generic';
        competitionCode = code?.toUpperCase();
        
        if (!competitionCode) {
            socket.emit('action_error', { message: 'Competition code required' });
            return;
        }

        const competition = competitionManager.getCompetition(competitionCode);
        
        // Join competition-specific rooms
        socket.join(`comp_${competitionCode}`);
        socket.join(`comp_${competitionCode}_${clientRole}`);
        
        console.log(`[Socket] ${socket.id} joined competition ${competitionCode} as ${clientRole}`);
        socket.emit('state_update', competition.getState(clientRole));
    });

    // Helper to get competition for this socket
    function getComp() {
        if (!competitionCode) return null;
        return competitionManager.getCompetition(competitionCode);
    }

    // ---- STUDENT ACTIONS ----
    socket.on('student_select_question', ({ boxNo }) => {
        const comp = getComp();
        if (!comp) return socket.emit('action_error', { message: 'Invalid competition' });
        
        console.log(`[Action] Competition ${comp.code}: Student selecting question box #${boxNo}`);
        const result = comp.selectQuestion(boxNo);
        if (result.success) {
            comp.state.activeQuestion.hasAudioPlayed = true;
            comp.saveState();
            broadcastState(comp);
            io.to(`comp_${comp.code}`).emit('audio_trigger', {
                word: comp.state.activeQuestion.word,
                meaning: comp.state.activeQuestion.meaning,
                audioFile: comp.state.activeQuestion.audioFile
            });
        } else {
            socket.emit('action_error', { message: result.error });
        }
    });

    socket.on('student_submit_answer', ({ answer }) => {
        const comp = getComp();
        if (!comp) return socket.emit('action_error', { message: 'Invalid competition' });
        
        console.log(`[Action] Competition ${comp.code}: Student submitted answer: "${answer}"`);
        const result = comp.submitStudentAnswer(answer);
        if (result.success) {
            broadcastState(comp);
            io.to(`comp_${comp.code}`).emit('play_sound', { sound: 'submit' });
        } else {
            socket.emit('action_error', { message: result.error });
        }
    });

    // ---- TEACHER ACTIONS ----
    socket.on('teacher_play_audio', () => {
        const comp = getComp();
        if (!comp) return;
        
        const result = comp.playAudio();
        if (result.success) {
            broadcastState(comp);
            io.to(`comp_${comp.code}`).emit('audio_trigger', {
                word: result.word,
                audioFile: result.audioFile
            });
        }
    });

    // Student requests audio replay (after teacher has played it at least once)
    socket.on('student_request_audio', () => {
        const comp = getComp();
        if (!comp) return;
        if (!comp.state.activeQuestion || !comp.state.activeQuestion.hasAudioPlayed) return;
        // Send audio_trigger only back to this specific student socket
        socket.emit('audio_trigger', {
            word: comp.state.activeQuestion.word,
            audioFile: comp.state.activeQuestion.audioFile
        });
    });

    socket.on('teacher_override_result', ({ newResult }) => {
        const comp = getComp();
        if (!comp) return;
        const result = comp.overrideResult(newResult);
        if (result.success) broadcastState(comp);
    });

    socket.on('teacher_mark_meaning', ({ result }) => {
        const comp = getComp();
        if (!comp) return;
        const res = comp.markMeaning(result);
        if (res.success) broadcastState(comp);
    });

    socket.on('teacher_confirm_question', () => {
        const comp = getComp();
        if (!comp) return;
        
        const result = comp.confirmAndFinishQuestion();
        if (result.success) {
            broadcastState(comp);
            if (result.lastResult) {
                const s = result.lastResult.isSpellingCorrect ? 'correct' : 'wrong';
                io.to(`comp_${comp.code}`).emit('play_sound', { sound: s });
            }
            // Auto-trigger full-screen scoreboard if limit reached (e.g. 5 questions)
            if (result.scoreboardTriggered) {
                console.log(`[Scoreboard] Competition ${comp.code}: Questions limit reached (${comp.state.roundSettings?.questionsPerStudent || 5} questions). Showing scoreboard on student & display panels.`);
                io.to(`comp_${comp.code}`).emit('show_scoreboard', {
                    students: comp.state.students,
                    currentStudentId: comp.state.currentStudentId,
                    round: comp.state.currentRound,
                    isScoreboardVisible: true,
                    autoTriggered: true
                });
                io.to(`comp_${comp.code}`).emit('play_sound', { sound: 'round_change' });
            }
        } else {
            socket.emit('action_error', { message: result.error });
        }
    });

    socket.on('teacher_dismiss_scoreboard', () => {
        const comp = getComp();
        if (!comp) return;
        console.log(`[Scoreboard] Competition ${comp.code}: Teacher dismissed scoreboard`);
        comp.dismissScoreboard();
        broadcastState(comp);
        io.to(`comp_${comp.code}`).emit('hide_scoreboard');
    });

    socket.on('teacher_show_scoreboard', () => {
        const comp = getComp();
        if (!comp) return;
        console.log(`[Scoreboard] Competition ${comp.code}: Teacher broadcast scoreboard to all panels`);
        comp.showScoreboard();
        broadcastState(comp);
        io.to(`comp_${comp.code}`).emit('show_scoreboard', {
            students: comp.state.students,
            currentStudentId: comp.state.currentStudentId,
            round: comp.state.currentRound,
            isScoreboardVisible: true
        });
    });

    socket.on('teacher_set_questions_per_student', ({ count }) => {
        const comp = getComp();
        if (!comp) return;
        console.log(`[Action] Competition ${comp.code}: Teacher set questionsPerStudent: ${count}`);
        const result = comp.setQuestionsPerStudent(count);
        if (result.success) broadcastState(comp);
        else socket.emit('action_error', { message: result.error });
    });

    socket.on('teacher_toggle_student_typing', ({ enabled }) => {
        const comp = getComp();
        if (!comp) return;
        console.log(`[Action] Competition ${comp.code}: Teacher set studentTypingEnabled: ${enabled}`);
        comp.setStudentTyping(enabled);
        broadcastState(comp);
    });

    socket.on('teacher_switch_student', ({ studentId }) => {
        const comp = getComp();
        if (!comp) return;
        const res = comp.setCurrentStudent(studentId);
        if (res.success) broadcastState(comp);
    });

    socket.on('teacher_add_student', ({ name }) => {
        const comp = getComp();
        if (!comp) return;
        const res = comp.addStudent(name);
        if (res.success) broadcastState(comp);
    });

    socket.on('teacher_confirm_next_student', ({ studentId, newStudentName } = {}) => {
        const comp = getComp();
        if (!comp) return;

        const wasScoreboardVisible = !!comp.state.isScoreboardVisible;
        if (wasScoreboardVisible) {
            comp.dismissScoreboard();
        }

        const trimmedName = typeof newStudentName === 'string' ? newStudentName.trim() : '';
        if (trimmedName) {
            const existing = comp.state.students.find(
                s => s.name && s.name.trim().toLowerCase() === trimmedName.toLowerCase()
            );
            if (existing) {
                comp.setCurrentStudent(existing.id);
            } else {
                const addRes = comp.addStudent(trimmedName);
                if (!addRes.success) {
                    socket.emit('action_error', { message: 'Could not add student.' });
                    return;
                }
            }
        } else if (studentId) {
            const switchRes = comp.setCurrentStudent(studentId);
            if (!switchRes.success) {
                socket.emit('action_error', { message: switchRes.error || 'Student not found.' });
                return;
            }
        }

        broadcastState(comp);
        if (wasScoreboardVisible) {
            io.to(`comp_${comp.code}`).emit('hide_scoreboard');
        }
    });

    socket.on('teacher_change_round', ({ roundType }) => {
        const comp = getComp();
        if (!comp) return;
        console.log(`[Action] Competition ${comp.code}: Teacher changing round to: ${roundType}`);
        const res = comp.changeRound(roundType);
        if (res.success) {
            broadcastState(comp);
            io.to(`comp_${comp.code}`).emit('play_sound', { sound: 'round_change' });
        }
    });

    socket.on('teacher_set_paused', ({ isPaused }) => {
        const comp = getComp();
        if (!comp) return;
        const res = comp.setPaused(isPaused);
        if (res.success) broadcastState(comp);
    });

    socket.on('teacher_reset_grid', () => {
        const comp = getComp();
        if (!comp) return;
        console.log(`[Action] Competition ${comp.code}: Teacher resetting question grid with 20 fresh words`);
        const res = comp.resetGrid();
        if (res.success) {
            broadcastState(comp);
            io.to(`comp_${comp.code}`).emit('play_sound', { sound: 'round_change' });
        }
    });

    socket.on('teacher_reset_all', () => {
        const comp = getComp();
        if (!comp) return;
        console.log(`[Action] Competition ${comp.code}: FULL COMPETITION RESET & NEW COMPETITION START`);
        const res = comp.resetEntireCompetition();
        if (res.success) {
            broadcastState(comp);
            io.to(`comp_${comp.code}`).emit('competition_reset');
            io.to(`comp_${comp.code}`).emit('play_sound', { sound: 'round_change' });
        }
    });

    socket.on('disconnect', () => {});
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, '0.0.0.0', () => {
    console.log(`=================================================`);
    console.log(`   ALPHA.BET 2026 COMPETITION SERVER ACTIVE      `);
    console.log(`   Local URL:    http://localhost:${PORT}        `);
    console.log(`   Landing:      http://localhost:${PORT}/       `);
    console.log(`   Student:      http://localhost:${PORT}/student/<CODE>`);
    console.log(`   Teacher:      http://localhost:${PORT}/control/<CODE>`);
    console.log(`   Display/OBS:  http://localhost:${PORT}/display/<CODE>`);
    console.log(`   Simulation:   http://localhost:${PORT}/split/<CODE>  `);
    console.log(`=================================================`);
});