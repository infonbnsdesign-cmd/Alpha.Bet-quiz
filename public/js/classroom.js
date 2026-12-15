/* ============================================================
   ALPHA.BET 2026 — CLASSROOM SMART BOARD LEARNING MODE
   Standalone JS — LocalStorage persistence per grade
   ============================================================ */

'use strict';

// ============================================================
// STATE
// ============================================================
const STATE = {
    // Session config
    students: [],          // [{ name, score, spellingCorrect, meaningCorrect, questionsAnswered, finished }]
    currentStudentIdx: 0,
    questionsPerStudent: 5,
    roundMode: 'spelling', // 'spelling' | 'meaning' | 'both'
    selectedGrade: 'all',

    // Word pools
    allWords: [],          // master list after grade filter [{ word, meaning, grade? }]
    wordPool: [],          // remaining unused words
    gridWords: [],         // current 20 words on screen (index = box 0..19)
    usedBoxes: new Set(),  // box indices already answered

    // Active turn
    activeBoxIdx: null,
    activeWord: null,      // { word, meaning }
    spellingJudged: false,
    meaningJudged: false,

    // Audio
    currentAudio: null,

    // Advance timer
    advanceTimer: null,
    advanceCountdown: 3,

    // Session active?
    sessionStarted: false,
};

// ============================================================
// LOCAL STORAGE KEYS & HELPERS
// ============================================================
const STORAGE_PREFIX_STUDENTS = 'alphabet_classroom_students_';
const STORAGE_PREFIX_SCORES   = 'alphabet_classroom_scores_';

function getSavedStudents(grade) {
    try {
        const raw = localStorage.getItem(STORAGE_PREFIX_STUDENTS + grade);
        return raw ? JSON.parse(raw) : null;
    } catch (e) {
        return null;
    }
}

function saveStudentsForGrade(grade, names) {
    try {
        localStorage.setItem(STORAGE_PREFIX_STUDENTS + grade, JSON.stringify(names));
    } catch (e) {
        console.warn('Storage save failed:', e);
    }
}

function getSavedScores(grade) {
    try {
        const raw = localStorage.getItem(STORAGE_PREFIX_SCORES + grade);
        return raw ? JSON.parse(raw) : null;
    } catch (e) {
        return null;
    }
}

function saveScoresForGrade(grade, studentData) {
    try {
        const payload = {
            date: new Date().toLocaleDateString() + ' ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            grade: grade,
            roundMode: STATE.roundMode,
            students: studentData
        };
        localStorage.setItem(STORAGE_PREFIX_SCORES + grade, JSON.stringify(payload));
    } catch (e) {
        console.warn('Storage save failed:', e);
    }
}

// Update the Setup Modal's "Saved Data" card when grade changes
function updateGradeMemoryCard(grade) {
    const card = document.getElementById('gradeMemoryCard');
    const label = document.getElementById('gradeMemoryLabel');
    const dateSpan = document.getElementById('gradeMemoryDate');
    const savedScores = getSavedScores(grade);
    const savedStudents = getSavedStudents(grade);

    if (savedScores || (savedStudents && savedStudents.length)) {
        label.textContent = grade === 'all' ? 'All Grades' : `Grade ${grade}`;
        if (savedScores) {
            dateSpan.textContent = `Last session: ${savedScores.date} (${savedScores.students.length} students)`;
            document.getElementById('btnViewLastScores').style.display = 'inline-block';
        } else {
            dateSpan.textContent = `Saved list: ${savedStudents.length} students found`;
            document.getElementById('btnViewLastScores').style.display = 'none';
        }
        card.classList.remove('hidden');
    } else {
        card.classList.add('hidden');
    }
}

// ============================================================
// DEFAULT WORDS LOADER
// ============================================================
async function loadDefaultWords() {
    try {
        const r = await fetch('/data/default_words.json');
        if (!r.ok) throw new Error('not found');
        const words = await r.json();
        return Array.isArray(words) ? words : [];
    } catch (e) {
        console.warn('[Classroom] Could not load default_words.json:', e.message);
        return [];
    }
}

// ============================================================
// SETUP MODAL LOGIC
// ============================================================
let setupStudents  = [];  // parsed from file or textarea
let setupWordBank  = [];  // parsed from file; empty = use default

// Q-per-student picker
document.querySelectorAll('#qPerStudentPicker .setup-option-card').forEach(card => {
    card.addEventListener('click', () => {
        document.querySelectorAll('#qPerStudentPicker .setup-option-card').forEach(c => c.classList.remove('selected'));
        card.classList.add('selected');
        validateSetup();
    });
});

// Round mode picker
document.querySelectorAll('#roundModePicker .setup-round-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('#roundModePicker .setup-round-btn').forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
    });
});

// Grade Filter Change -> Check LocalStorage memory
document.getElementById('gradeFilterSelect').addEventListener('change', (e) => {
    const grade = e.target.value;
    updateGradeMemoryCard(grade);
});

// "Load Saved Names" button
document.getElementById('btnLoadSavedStudents').addEventListener('click', () => {
    const grade = document.getElementById('gradeFilterSelect').value;
    const saved = getSavedStudents(grade) || (getSavedScores(grade) ? getSavedScores(grade).students.map(s => s.name) : null);
    if (saved && saved.length) {
        setupStudents = [...saved];
        document.getElementById('studentNamesInput').value = saved.join('\n');
        const status = document.getElementById('studentUploadStatus');
        status.textContent = `✅ ${saved.length} student(s) loaded from saved Grade ${grade} list`;
        status.className = 'setup-upload-status ok';
        validateSetup();
        showToast(`Loaded ${saved.length} students for Grade ${grade}`, 'success');
    } else {
        showToast('No saved students found for this grade', 'warning');
    }
});

// "View Last Scores" button -> Open History Modal
document.getElementById('btnViewLastScores').addEventListener('click', () => {
    const grade = document.getElementById('gradeFilterSelect').value;
    const savedScores = getSavedScores(grade);
    if (!savedScores) {
        showToast('No previous scores found', 'info');
        return;
    }
    document.getElementById('gradeHistoryTitle').textContent = `📊 Last Scores: Grade ${grade} (${savedScores.date})`;
    renderScoreboardList('gradeHistoryList', savedScores.students);
    document.getElementById('gradeHistoryModal').classList.remove('hidden');
});

document.getElementById('closeGradeHistoryBtn').addEventListener('click', () => {
    document.getElementById('gradeHistoryModal').classList.add('hidden');
});

// Download Last History CSV
document.getElementById('downloadHistoryCsvBtn').addEventListener('click', () => {
    const grade = document.getElementById('gradeFilterSelect').value;
    const savedScores = getSavedScores(grade);
    if (!savedScores || !savedScores.students) return;
    downloadCustomScoresCSV(savedScores.students, `grade_${grade}_last_scores`);
});

// Use History Students
document.getElementById('useHistoryStudentsBtn').addEventListener('click', () => {
    const grade = document.getElementById('gradeFilterSelect').value;
    const savedScores = getSavedScores(grade);
    if (savedScores && savedScores.students) {
        const names = savedScores.students.map(s => s.name);
        setupStudents = [...names];
        document.getElementById('studentNamesInput').value = names.join('\n');
        validateSetup();
        document.getElementById('gradeHistoryModal').classList.add('hidden');
        showToast(`Loaded ${names.length} students from history`, 'success');
    }
});

// Student Excel upload
document.getElementById('studentFileInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const status = document.getElementById('studentUploadStatus');
    try {
        setupStudents = await parseExcelStudents(file);
        status.textContent = `✅ ${setupStudents.length} students loaded from ${file.name}`;
        status.className = 'setup-upload-status ok';
        document.getElementById('studentNamesInput').value = setupStudents.join('\n');
        validateSetup();
    } catch (err) {
        status.textContent = `❌ Error: ${err.message}`;
        status.className = 'setup-upload-status err';
    }
});

// Student textarea input
document.getElementById('studentNamesInput').addEventListener('input', () => {
    setupStudents = document.getElementById('studentNamesInput').value
        .split('\n').map(s => s.trim()).filter(Boolean);
    const status = document.getElementById('studentUploadStatus');
    if (setupStudents.length > 0) {
        status.textContent = `${setupStudents.length} student(s) entered`;
        status.className = 'setup-upload-status ok';
    } else {
        status.textContent = 'No students added yet';
        status.className = 'setup-upload-status';
    }
    validateSetup();
});

// Word bank Excel upload
document.getElementById('wordFileInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const status = document.getElementById('wordUploadStatus');
    try {
        setupWordBank = await parseExcelWords(file);
        status.textContent = `✅ ${setupWordBank.length} words loaded from ${file.name}`;
        status.className = 'setup-upload-status ok';

        // Auto-populate grade dropdown from data
        const grades = [...new Set(setupWordBank.map(w => w.grade).filter(Boolean).map(String))].sort();
        const sel = document.getElementById('gradeFilterSelect');
        Array.from(sel.options).forEach(o => { if (o.dataset.dynamic) o.remove(); });
        if (grades.length) {
            grades.forEach(g => {
                const opt = document.createElement('option');
                opt.value = g;
                opt.textContent = `Grade ${g}`;
                opt.dataset.dynamic = '1';
                sel.appendChild(opt);
            });
        }
        validateSetup();

        if (window.soundEngine && typeof window.soundEngine.checkWordsAudio === 'function') {
            const audit = await window.soundEngine.checkWordsAudio(setupWordBank, { broadcast: true });
            if (audit && audit.missingCount > 0) {
                showToast(`⚠ ${audit.missingCount} of ${audit.totalWords} words are missing audio files!`, 'warning');
            }
        }
    } catch (err) {
        status.textContent = `❌ Error: ${err.message}`;
        status.className = 'setup-upload-status err';
    }
});

function validateSetup() {
    const hasStudents = setupStudents.length > 0 ||
        document.getElementById('studentNamesInput').value.trim().length > 0;
    document.getElementById('startSessionBtn').disabled = !hasStudents;
}

// ============================================================
// START SESSION
// ============================================================
document.getElementById('startSessionBtn').addEventListener('click', async () => {
    // Gather students
    const nameText = document.getElementById('studentNamesInput').value;
    const names = nameText.split('\n').map(s => s.trim()).filter(Boolean);
    if (!names.length) { showToast('Add at least one student!', 'warning'); return; }

    STATE.students = names.map(name => ({
        name, score: 0,
        spellingCorrect: 0, meaningCorrect: 0,
        questionsAnswered: 0, finished: false
    }));
    STATE.currentStudentIdx = 0;

    // Questions per student
    const qCard = document.querySelector('#qPerStudentPicker .setup-option-card.selected');
    STATE.questionsPerStudent = qCard ? parseInt(qCard.dataset.q) : 5;

    // Round mode
    const rBtn = document.querySelector('#roundModePicker .setup-round-btn.selected');
    STATE.roundMode = rBtn ? rBtn.dataset.mode : 'spelling';

    // Grade filter
    STATE.selectedGrade = document.getElementById('gradeFilterSelect').value;

    // Auto-save student list for this grade
    saveStudentsForGrade(STATE.selectedGrade, names);

    // Word bank (only uploaded words — no hardcoded/pre-loaded defaults)
    const baseWords = setupWordBank.length ? setupWordBank : await loadDefaultWords();
    if (!baseWords.length) {
        showToast('Please upload a Word Excel (.xlsx) file first!', 'warning');
        return;
    }

    let rawWords = baseWords;
    if (STATE.selectedGrade !== 'all') {
        rawWords = baseWords.filter(w => String(w.grade || '') === STATE.selectedGrade);
        if (!rawWords.length) {
            showToast(`No words found for Grade ${STATE.selectedGrade} — using all ${baseWords.length} uploaded words`, 'warning');
            rawWords = baseWords;
        }
    }

    STATE.allWords  = shuffle([...rawWords]);
    STATE.wordPool  = [...STATE.allWords];
    STATE.usedBoxes = new Set();
    STATE.sessionStarted = true;

    // Hide setup, render UI
    document.getElementById('setupOverlay').classList.add('hidden');
    updateSidebarMeta();
    fillGrid();
    setCurrentStudent(0);
});

// Re-open setup for settings mid-session
document.getElementById('openSetupBtn').addEventListener('click', () => {
    updateGradeMemoryCard(document.getElementById('gradeFilterSelect').value);
    document.getElementById('setupOverlay').classList.remove('hidden');
});

// ============================================================
// GRID MANAGEMENT
// ============================================================
function updateGridDimensions(boxCount) {
    const grid = document.getElementById('classroomGrid');
    if (!grid) return;

    const count = Math.max(1, boxCount || grid.children.length || 20);
    const isPortrait = window.innerWidth < window.innerHeight || window.innerWidth < 640;

    let cols = isPortrait ? 4 : 5;
    if (count !== 20) {
        cols = isPortrait
            ? Math.max(2, Math.min(4, Math.ceil(Math.sqrt(count))))
            : Math.max(3, Math.min(6, Math.ceil(Math.sqrt(count * 1.25))));
    }
    const rows = Math.ceil(count / cols);

    grid.style.setProperty('--grid-cols', String(cols));
    grid.style.setProperty('--grid-rows', String(rows));
}

function fillGrid() {
    const grid = document.getElementById('classroomGrid');
    grid.innerHTML = '';
    STATE.gridWords = [];
    STATE.usedBoxes = new Set();

    // Pull next 20 from pool
    for (let i = 0; i < 20; i++) {
        if (!STATE.wordPool.length) {
            STATE.wordPool = shuffle([...STATE.allWords]);
        }
        STATE.gridWords.push(STATE.wordPool.shift());
    }

    // Render boxes
    for (let i = 0; i < 20; i++) {
        const box = document.createElement('div');
        box.className = 'classroom-box';
        box.id = `box-${i}`;
        box.dataset.idx = i;
        box.innerHTML = `<span class="box-number">${String(i + 1).padStart(2, '0')}</span>`;
        box.addEventListener('click', () => onBoxClick(i));
        box.addEventListener('touchend', (e) => { e.preventDefault(); onBoxClick(i); });
        grid.appendChild(box);
    }

    updateGridDimensions(20);
    updatePoolBadge();
}

function updatePoolBadge() {
    document.getElementById('poolBadge').textContent = `Pool: ${STATE.wordPool.length} words`;
}

async function refillGridAfterDelay() {
    const overlay = document.getElementById('gridRefillOverlay');
    overlay.classList.add('visible');
    await delay(1200);
    fillGrid();
    overlay.classList.remove('visible');
    showToast('Grid refreshed with new words! 🔄', 'info');
}

// ============================================================
// BOX CLICK — Core interaction
// ============================================================
function onBoxClick(idx) {
    if (!STATE.sessionStarted) return;
    if (STATE.usedBoxes.has(idx)) return;
    if (STATE.activeBoxIdx !== null) return; // already answering

    const student = STATE.students[STATE.currentStudentIdx];
    if (!student || student.finished) return;

    STATE.activeBoxIdx = idx;
    STATE.activeWord   = STATE.gridWords[idx];
    STATE.spellingJudged = false;
    STATE.meaningJudged  = false;

    // Mark box as active
    document.getElementById(`box-${idx}`).classList.add('box-active');

    // Open answer panel
    openAnswerPanel(idx);

    // AUTO-PLAY AUDIO immediately
    playWordAudio(STATE.activeWord.word);
}

// ============================================================
// AUDIO — Auto-play + Play Again (with persistent offline cache support)
// ============================================================
async function playWordAudio(word) {
    if (!word) return;

    if (STATE.currentAudio) {
        STATE.currentAudio.pause();
        STATE.currentAudio.currentTime = 0;
        STATE.currentAudio = null;
    }

    const barsWrap    = document.getElementById('soundBarsWrap');
    const statusText  = document.getElementById('audioStatusText');

    barsWrap.classList.add('audio-playing');
    statusText.textContent = 'Playing pronunciation...';

    if (window.soundEngine && typeof window.soundEngine.speakWord === 'function') {
        window.soundEngine.speakWord(
            word,
            () => {
                barsWrap.classList.add('audio-playing');
                statusText.textContent = 'Playing pronunciation...';
            },
            () => {
                barsWrap.classList.remove('audio-playing');
                statusText.textContent = 'Pronunciation played — type spelling below';
            }
        );
        return;
    }

    let resolvedSrc = `/api/audio-lookup/${encodeURIComponent(word)}`;
    const audio = new Audio(resolvedSrc);
    audio.volume = 1.0;
    STATE.currentAudio = audio;

    audio.addEventListener('ended', () => {
        barsWrap.classList.remove('audio-playing');
        statusText.textContent = 'Pronunciation played — type spelling below';
        STATE.currentAudio = null;
    });

    audio.addEventListener('error', () => {
        barsWrap.classList.remove('audio-playing');
        statusText.textContent = 'Listen and spell the word';
        STATE.currentAudio = null;
    });

    audio.play().catch(() => {
        barsWrap.classList.remove('audio-playing');
        statusText.textContent = 'Tap "Play Again" to hear the word';
    });
}

// Play Again button
document.getElementById('playAgainBtn').addEventListener('click', () => {
    if (STATE.activeWord) playWordAudio(STATE.activeWord.word);
});

// ============================================================
// ANSWER PANEL
// ============================================================
function openAnswerPanel(idx) {
    const panel = document.getElementById('answerPanel');
    document.getElementById('answerBoxBadge').textContent = `BOX ${String(idx + 1).padStart(2, '0')}`;
    document.getElementById('roundModeBadge').textContent =
        STATE.roundMode === 'spelling' ? 'Round 1 — Spelling' :
        STATE.roundMode === 'meaning'  ? 'Round 2 — Spell + Meaning' :
                                          'Teacher Mode';

    // Reset state
    const spellingInput = document.getElementById('classroomSpellingInput');
    spellingInput.value = '';
    spellingInput.disabled = false;

    document.getElementById('submitSpellingBtn').disabled = false;
    document.getElementById('oralCorrectBtn').disabled = false;
    document.getElementById('oralWrongBtn').disabled = false;
    document.getElementById('verdictDisplay').className = 'verdict-display';
    document.getElementById('meaningCheckSection').classList.remove('visible');

    panel.classList.add('panel-open');

    // Focus input
    setTimeout(() => spellingInput.focus(), 450);
}

function closeAnswerPanel() {
    document.getElementById('answerPanel').classList.remove('panel-open');
    STATE.activeBoxIdx = null;
    STATE.activeWord   = null;

    // Stop audio
    if (STATE.currentAudio) {
        STATE.currentAudio.pause();
        STATE.currentAudio = null;
    }
    document.getElementById('soundBarsWrap').classList.remove('audio-playing');
}

// ============================================================
// SPELLING SUBMISSION & BIG FULLSCREEN VERDICT MODAL
// ============================================================
document.getElementById('submitSpellingBtn').addEventListener('click', submitSpelling);
document.getElementById('classroomSpellingInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitSpelling();
});
document.getElementById('oralCorrectBtn').addEventListener('click', () => recordSpellingVerdict(true, null));
document.getElementById('oralWrongBtn').addEventListener('click', () => recordSpellingVerdict(false, null));

function submitSpelling() {
    if (STATE.spellingJudged || !STATE.activeWord) return;
    const raw = document.getElementById('classroomSpellingInput').value.trim();
    if (!raw) { showToast('Please type your spelling first', 'warning'); return; }

    const correct = STATE.activeWord.word;
    const isCorrect = raw.toLowerCase() === correct.toLowerCase();
    recordSpellingVerdict(isCorrect, raw);
}

function recordSpellingVerdict(isCorrect, typedText) {
    if (STATE.spellingJudged || !STATE.activeWord) return;

    const correct = STATE.activeWord.word;
    const meaning = STATE.activeWord.meaning || 'No definition available';

    STATE.spellingJudged = true;

    // Disable panel input and evaluation buttons
    document.getElementById('classroomSpellingInput').disabled = true;
    document.getElementById('submitSpellingBtn').disabled = true;
    document.getElementById('oralCorrectBtn').disabled = true;
    document.getElementById('oralWrongBtn').disabled = true;

    // Update box on grid style
    const box = document.getElementById(`box-${STATE.activeBoxIdx}`);
    box.classList.remove('box-active');
    box.classList.add(isCorrect ? 'box-correct' : 'box-wrong');
    box.querySelector('.box-number').insertAdjacentHTML('afterend',
        `<span class="box-result-icon">${isCorrect ? '✅' : '❌'}</span>`);

    // Update student score stats
    const student = STATE.students[STATE.currentStudentIdx];
    if (isCorrect) {
        student.score++;
        student.spellingCorrect++;
    }
    student.questionsAnswered++;

    // Stop audio
    if (STATE.currentAudio) {
        STATE.currentAudio.pause();
        STATE.currentAudio = null;
        document.getElementById('soundBarsWrap').classList.remove('audio-playing');
    }

    if (window.soundEngine && typeof window.soundEngine.playSound === 'function') {
        window.soundEngine.playSound(isCorrect ? 'correct' : 'wrong');
    }

    // Populate and open BIG FULLSCREEN VERDICT MODAL
    showBigVerdictModal(isCorrect, typedText, correct, meaning);
}

// Show the prominent Big Verdict Modal
function showBigVerdictModal(isCorrect, typed, correct, meaning) {
    const modalOverlay = document.getElementById('verdictModalOverlay');
    const card         = document.getElementById('verdictModalCard');
    const badge        = document.getElementById('verdictModalBadge');
    const icon         = document.getElementById('verdictModalIcon');
    const wordDisplay  = document.getElementById('verdictModalWord');
    const comparison   = document.getElementById('verdictModalComparison');
    const meaningText  = document.getElementById('verdictModalMeaning');
    const meaningAct   = document.getElementById('verdictModalMeaningActions');
    const okBtn        = document.getElementById('verdictOkBtn');

    // Setup card theme
    card.className = 'verdict-modal-card ' + (isCorrect ? 'is-correct' : 'is-wrong');
    badge.textContent = isCorrect ? '✅ CORRECT' : '❌ INCORRECT';
    icon.textContent  = isCorrect ? '🎉' : '❌';
    wordDisplay.textContent = correct;

    // Comparison if wrong
    if (!isCorrect && typed !== null && typed !== undefined) {
        comparison.style.display = 'block';
        comparison.innerHTML = `You typed: <span style="color:#ffffff;text-decoration:line-through;">${escHtml(typed)}</span> &nbsp;➔&nbsp; Correct: <strong style="color:#86efac;">${escHtml(correct)}</strong>`;
    } else if (!isCorrect) {
        comparison.style.display = 'block';
        comparison.innerHTML = `Correct spelling: <strong style="color:#86efac;">${escHtml(correct)}</strong>`;
    } else {
        comparison.style.display = 'none';
    }

    // Meaning text
    meaningText.textContent = meaning;

    // Check round mode
    if (STATE.roundMode === 'meaning' || STATE.roundMode === 'both') {
        // Show teacher meaning grading buttons
        meaningAct.classList.remove('hidden');
        okBtn.style.display = 'none'; // OK button shown after meaning judged or handled by meaning buttons
    } else {
        // Spelling only
        meaningAct.classList.add('hidden');
        okBtn.style.display = 'inline-flex';
        okBtn.focus();
    }

    modalOverlay.classList.remove('hidden');
}

// OK Button Handler to dismiss Big Verdict Modal and advance
document.getElementById('verdictOkBtn').addEventListener('click', closeVerdictAndAdvance);

function closeVerdictAndAdvance() {
    document.getElementById('verdictModalOverlay').classList.add('hidden');
    finaliseTurn();
}

// Round 2 Meaning Buttons inside Verdict Modal
document.getElementById('modalMeaningCorrectBtn').addEventListener('click', () => judgeModalMeaning(true));
document.getElementById('modalMeaningWrongBtn').addEventListener('click', () => judgeModalMeaning(false));

function judgeModalMeaning(isCorrect) {
    if (STATE.meaningJudged) return;
    STATE.meaningJudged = true;

    const student = STATE.students[STATE.currentStudentIdx];
    if (isCorrect) {
        student.score++;
        student.meaningCorrect++;
        showToast('Meaning marked Correct! (+1)', 'success');
    } else {
        showToast('Meaning marked Wrong', 'warning');
    }

    // Dismiss modal and proceed
    document.getElementById('verdictModalOverlay').classList.add('hidden');
    finaliseTurn();
}

// ============================================================
// FINALISE TURN (one question complete)
// ============================================================
function finaliseTurn() {
    const idx     = STATE.activeBoxIdx;
    const student = STATE.students[STATE.currentStudentIdx];

    // Mark box as used
    STATE.usedBoxes.add(idx);
    closeAnswerPanel();

    // Update progress
    updateProgress(student);

    // Check if student has finished their quota
    if (student.questionsAnswered >= STATE.questionsPerStudent) {
        student.finished = true;
        triggerAdvanceCountdown();
        return;
    }

    // Check if grid is all used
    if (STATE.usedBoxes.size >= 20) {
        refillGridAfterDelay();
    }
}

// ============================================================
// AUTO-ADVANCE COUNTDOWN
// ============================================================
function triggerAdvanceCountdown() {
    const student = STATE.students[STATE.currentStudentIdx];
    const nextIdx = findNextStudent();

    document.getElementById('advanceStudentName').textContent = student.name;
    document.getElementById('advanceScoreReveal').textContent = `${student.questionsAnswered} Questions Done`;
    document.getElementById('advanceDoneLabel').textContent   = '🎉 Turn Complete!';

    // Countdown
    STATE.advanceCountdown = 3;
    document.getElementById('advanceCountdown').textContent = '3';
    document.getElementById('advanceOverlay').classList.add('visible');

    clearInterval(STATE.advanceTimer);
    STATE.advanceTimer = setInterval(() => {
        STATE.advanceCountdown--;
        document.getElementById('advanceCountdown').textContent = STATE.advanceCountdown;
        if (STATE.advanceCountdown <= 0) {
            clearInterval(STATE.advanceTimer);
            doAdvanceStudent(nextIdx);
        }
    }, 1000);
}

document.getElementById('advanceNowBtn').addEventListener('click', () => {
    clearInterval(STATE.advanceTimer);
    const nextIdx = findNextStudent();
    doAdvanceStudent(nextIdx);
});

function findNextStudent() {
    const total = STATE.students.length;
    for (let offset = 1; offset <= total; offset++) {
        const i = (STATE.currentStudentIdx + offset) % total;
        if (!STATE.students[i].finished) return i;
    }
    return null; // all finished
}

function doAdvanceStudent(nextIdx) {
    document.getElementById('advanceOverlay').classList.remove('visible');

    if (nextIdx === null) {
        // All students finished! Show final score and store in localStorage
        showSessionComplete();
        return;
    }

    if (STATE.usedBoxes.size >= 20) {
        refillGridAfterDelay().then(() => setCurrentStudent(nextIdx));
    } else {
        setCurrentStudent(nextIdx);
    }
}

// ============================================================
// STUDENT MANAGEMENT
// ============================================================
function setCurrentStudent(idx) {
    STATE.currentStudentIdx = idx;
    const student = STATE.students[idx];

    document.getElementById('currentStudentName').textContent = student.name;
    updateProgress(student);

    showToast(`Active Learner: ${student.name}`, 'info');
}

function updateProgress(student) {
    const done  = student.questionsAnswered;
    const total = STATE.questionsPerStudent;
    const pct   = Math.min((done / total) * 100, 100);

    document.getElementById('progressText').textContent    = `${done} / ${total}`;
    document.getElementById('progressBarFill').style.width = pct + '%';
}

function updateSidebarMeta() {
    document.getElementById('metaRoundMode').textContent =
        STATE.roundMode === 'spelling' ? 'Spelling Only' :
        STATE.roundMode === 'meaning'  ? 'Spell + Meaning' : 'Both';
    document.getElementById('metaGrade').textContent    = STATE.selectedGrade === 'all' ? 'All' : `Grade ${STATE.selectedGrade}`;
    document.getElementById('metaStudents').textContent = STATE.students.length;
    document.getElementById('metaWordsLeft').textContent = STATE.wordPool.length;
    document.getElementById('sessionGradeBadge').textContent =
        'Grade: ' + (STATE.selectedGrade === 'all' ? 'ALL' : STATE.selectedGrade.toUpperCase());
}

// ============================================================
// SESSION COMPLETE & STORAGE PERSISTENCE
// ============================================================
function showSessionComplete() {
    const sorted = [...STATE.students].sort((a, b) => b.score - a.score);
    const top = sorted[0];
    const msg = `${STATE.students.length} students completed • ${top ? top.name + ' achieved ' + top.score + ' pts!' : ''}`;
    document.getElementById('sessionCompleteMsg').textContent = msg;
    renderScoreboardList('finalScoreboardList', sorted);
    document.getElementById('sessionCompleteOverlay').classList.add('visible');

    // Automatically persist to LocalStorage for this Grade!
    saveScoresForGrade(STATE.selectedGrade, sorted);
    saveStudentsForGrade(STATE.selectedGrade, STATE.students.map(s => s.name));
    showToast('Session scores and student list saved locally! 💾', 'success');
}

document.getElementById('newSessionBtn').addEventListener('click', () => {
    document.getElementById('sessionCompleteOverlay').classList.remove('visible');
    // Reset state
    Object.assign(STATE, {
        students: [], currentStudentIdx: 0,
        allWords: [], wordPool: [], gridWords: [], usedBoxes: new Set(),
        activeBoxIdx: null, activeWord: null,
        spellingJudged: false, meaningJudged: false,
        currentAudio: null, sessionStarted: false,
    });
    setupStudents = [];
    setupWordBank = [];
    document.getElementById('studentNamesInput').value  = '';
    document.getElementById('studentUploadStatus').textContent = 'No file selected';
    document.getElementById('wordUploadStatus').textContent    = 'No word bank uploaded (please upload Excel)';
    document.getElementById('startSessionBtn').disabled = true;
    updateGradeMemoryCard(document.getElementById('gradeFilterSelect').value);
    document.getElementById('setupOverlay').classList.remove('hidden');
});

// ============================================================
// SCOREBOARD
// ============================================================
document.getElementById('scoreboardBtn').addEventListener('click', openScoreboard);
document.getElementById('closeScoreboardBtn').addEventListener('click', () => {
    document.getElementById('scoreboardOverlay').classList.add('hidden');
});

function openScoreboard() {
    const sorted = [...STATE.students].sort((a, b) => b.score - a.score);
    renderScoreboardList('scoreboardList', sorted);
    document.getElementById('scoreboardOverlay').classList.remove('hidden');
}

function renderScoreboardList(containerId, sortedStudents) {
    const container = document.getElementById(containerId);
    if (!sortedStudents || !sortedStudents.length) {
        container.innerHTML = '<p style="color:#64748b;text-align:center;padding:1rem;">No students yet</p>';
        return;
    }
    const medals = ['🥇','🥈','🥉'];
    container.innerHTML = sortedStudents.map((s, i) => `
        <div class="scoreboard-item ${i < 3 ? 'rank-' + (i+1) : ''}">
            <span class="scoreboard-rank">${medals[i] || i+1}</span>
            <span class="scoreboard-name">${escHtml(s.name)}</span>
            <div style="text-align:right;">
                <div class="scoreboard-score-val">${s.score} <span style="font-size:0.75rem;font-weight:600;color:#64748b;">PTS</span></div>
                <div class="scoreboard-detail">
                    ✍️ ${s.spellingCorrect || 0} spell
                    ${STATE.roundMode !== 'spelling' ? `&nbsp;💬 ${s.meaningCorrect || 0} meaning` : ''}
                    &nbsp;/&nbsp;${s.questionsAnswered || 0} Q
                </div>
            </div>
        </div>
    `).join('');
}

// ============================================================
// SCORE CSV DOWNLOAD
// ============================================================
function downloadScoresCSV() {
    const sorted = [...STATE.students].sort((a, b) => b.score - a.score);
    downloadCustomScoresCSV(sorted, `classroom_scores_grade_${STATE.selectedGrade}`);
}

function downloadCustomScoresCSV(studentList, filenamePrefix) {
    const date = new Date().toISOString().slice(0, 10);
    const header = ['Rank', 'Name', 'Total Score', 'Spelling Correct', 'Meaning Correct', 'Questions Answered'];
    const rows   = studentList.map((s, i) => [
        i + 1,
        `"${(s.name || '').replace(/"/g, '""')}"`,
        s.score || 0,
        s.spellingCorrect || 0,
        s.meaningCorrect || 0,
        s.questionsAnswered || 0
    ]);

    const csv = [header.join(','), ...rows.map(r => r.join(','))].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = `${filenamePrefix}_${date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Scores downloaded successfully!', 'success');
}

document.getElementById('downloadScoresBtn').addEventListener('click', downloadScoresCSV);
document.getElementById('downloadFromScoreboardBtn').addEventListener('click', downloadScoresCSV);
document.getElementById('downloadFinalBtn').addEventListener('click', downloadScoresCSV);

// ============================================================
// EXCEL PARSING (client-side via SheetJS)
// ============================================================
async function parseExcelStudents(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const wb    = XLSX.read(e.target.result, { type: 'array' });
                const sheet = wb.Sheets[wb.SheetNames[0]];
                const rows  = XLSX.utils.sheet_to_json(sheet, { header: 1 });
                const names = [];
                for (const row of rows) {
                    const cell = row[0];
                    if (cell && typeof cell === 'string' && cell.trim()) {
                        const name = cell.trim();
                        if (name.toLowerCase() !== 'name') names.push(name);
                    }
                }
                if (!names.length) reject(new Error('No names found. Column A must contain student names.'));
                else resolve(names);
            } catch (err) { reject(err); }
        };
        reader.onerror = () => reject(new Error('File read error'));
        reader.readAsArrayBuffer(file);
    });
}

async function parseExcelWords(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const wb    = XLSX.read(e.target.result, { type: 'array' });
                const sheet = wb.Sheets[wb.SheetNames[0]];
                const rows  = XLSX.utils.sheet_to_json(sheet, { defval: '' });
                const words = [];
                for (const row of rows) {
                    const word    = (row.Word    || row.word    || row.WORD    || '').toString().trim();
                    const meaning = (row.Meaning || row.meaning || row.MEANING || '').toString().trim();
                    const grade   = (row.Grade   || row.grade   || row.GRADE   || '').toString().trim();
                    if (word) words.push({ word, meaning, grade });
                }
                if (!words.length) reject(new Error('No words found. Columns must be: Word, Meaning, Grade'));
                else resolve(words);
            } catch (err) { reject(err); }
        };
        reader.onerror = () => reject(new Error('File read error'));
        reader.readAsArrayBuffer(file);
    });
}

// ============================================================
// UTILITIES
// ============================================================
function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function escHtml(str) {
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function showToast(msg, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = msg;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
}

// ============================================================
// INIT
// ============================================================
let audioUnlocked = false;
function unlockAudio() {
    if (audioUnlocked) return;
    const silent = new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=');
    silent.volume = 0.01;
    silent.play().then(() => { audioUnlocked = true; }).catch(() => {});
}
document.addEventListener('click',      unlockAudio, { once: false });
document.addEventListener('touchstart', unlockAudio, { once: false });
document.addEventListener('touchend',   unlockAudio, { once: false });

// Render placeholder grid
(function initPlaceholderGrid() {
    const grid = document.getElementById('classroomGrid');
    for (let i = 0; i < 20; i++) {
        const box = document.createElement('div');
        box.className = 'classroom-box';
        box.style.opacity = '0.3';
        box.style.cursor  = 'not-allowed';
        box.innerHTML = `<span class="box-number">${String(i + 1).padStart(2, '0')}</span>`;
        grid.appendChild(box);
    }
    updateGridDimensions(20);
    window.addEventListener('resize', () => updateGridDimensions());
    // Check initial grade memory
    updateGradeMemoryCard('all');
})();

// ============================================================
// OFFLINE AUDIO MANAGER MODAL LOGIC (Android TV / Smart Board)
// ============================================================
async function updateOfflineAudioModalUI() {
    const badge = document.getElementById('cacheBadgeStatus');
    const countDisplay = document.getElementById('cacheCountDisplay');
    const progressBar = document.getElementById('cacheProgressBar');
    const detailText = document.getElementById('cacheDetailText');

    if (!badge || !countDisplay || !window.soundEngine) return;

    try {
        const [res, status] = await Promise.all([
            fetch('/api/audio/list'),
            window.soundEngine.getCacheStatus()
        ]);
        if (!status.supported) {
            badge.textContent = 'NOT SUPPORTED';
            badge.style.color = '#ef4444';
            countDisplay.textContent = 'Offline Storage Unavailable';
            return;
        }

        const data = await res.json();
        const totalWords = data.count || 0;
        const cachedCount = status.count || 0;

        countDisplay.textContent = `${cachedCount} / ${totalWords} Words Cached`;
        const pct = totalWords > 0 ? Math.min(100, Math.round((cachedCount / totalWords) * 100)) : 0;
        progressBar.style.width = `${pct}%`;

        if (cachedCount >= totalWords && totalWords > 0) {
            badge.textContent = '100% READY (OFFLINE)';
            badge.style.color = '#4ade80';
            badge.style.borderColor = '#4ade80';
            detailText.textContent = 'All audio files are saved locally on this device. Instant 0ms playback ready!';
        } else if (cachedCount > 0) {
            badge.textContent = `${pct}% CACHED`;
            badge.style.color = '#60a5fa';
            detailText.textContent = `${cachedCount} files saved. Click below to download remaining files.`;
        } else {
            badge.textContent = 'NOT CACHED';
            badge.style.color = '#fbbf24';
            detailText.textContent = 'Click "Download All Audio" to save files to this device for zero-lag teaching.';
        }
    } catch (e) {
        console.warn('Cache status error:', e);
    }
}

if (window.soundEngine && typeof window.soundEngine.onCacheUpdate === 'function') {
    window.soundEngine.onCacheUpdate(() => {
        const modal = document.getElementById('offlineAudioModal');
        if (modal && !modal.classList.contains('hidden')) {
            updateOfflineAudioModalUI();
        }
    });
}

const openOfflineAudioBtn = document.getElementById('openOfflineAudioBtn');
const offlineAudioModal = document.getElementById('offlineAudioModal');
const closeOfflineAudioBtn = document.getElementById('closeOfflineAudioBtn');
const btnStartCachingAudio = document.getElementById('btnStartCachingAudio');
const btnClearAudioCache = document.getElementById('btnClearAudioCache');

if (openOfflineAudioBtn && offlineAudioModal) {
    openOfflineAudioBtn.addEventListener('click', () => {
        offlineAudioModal.classList.remove('hidden');
        updateOfflineAudioModalUI();
    });
}
if (closeOfflineAudioBtn && offlineAudioModal) {
    closeOfflineAudioBtn.addEventListener('click', () => {
        offlineAudioModal.classList.add('hidden');
    });
}
if (offlineAudioModal) {
    offlineAudioModal.addEventListener('click', (e) => {
        if (e.target.id === 'offlineAudioModal') offlineAudioModal.classList.add('hidden');
    });
}
if (btnStartCachingAudio) {
    btnStartCachingAudio.addEventListener('click', async () => {
        if (!window.soundEngine) return;
        btnStartCachingAudio.disabled = true;
        btnStartCachingAudio.textContent = '⏳ DOWNLOADING...';
        
        const progressBar = document.getElementById('cacheProgressBar');
        const countDisplay = document.getElementById('cacheCountDisplay');
        const detailText = document.getElementById('cacheDetailText');

        await window.soundEngine.cacheAllAudio(
            (current, total, word, percent) => {
                countDisplay.textContent = `${current} / ${total} Words Cached`;
                progressBar.style.width = `${percent}%`;
                detailText.textContent = `Downloading: "${word}" (${percent}%)...`;
            },
            (total) => {
                btnStartCachingAudio.disabled = false;
                btnStartCachingAudio.textContent = '✅ CACHE COMPLETE';
                updateOfflineAudioModalUI();
                showToast(`Downloaded ${total} audio files locally!`, 'success');
            },
            (err) => {
                btnStartCachingAudio.disabled = false;
                btnStartCachingAudio.textContent = '⚡ RETRY DOWNLOAD';
                showToast(err, 'danger');
            }
        );
    });
}
if (btnClearAudioCache) {
    btnClearAudioCache.addEventListener('click', async () => {
        if (!confirm('Clear all cached audio from this device?')) return;
        if (window.soundEngine) {
            await window.soundEngine.clearAudioCache();
            updateOfflineAudioModalUI();
            showToast('Local audio cache cleared.', 'info');
        }
    });
}

console.log('[Classroom] Loaded with Grade Memory & Offline Audio Manager');
