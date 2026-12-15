/* ============================================================
   ALPHA.BET 2026 COMPETITION - TEACHER CONTROL PANEL LOGIC
   The Teacher evaluates answers and controls competition.
   Teacher does NOT select questions.
   ============================================================ */

document.addEventListener('DOMContentLoaded', () => {
    const socket = io();

    // DOM Elements - Top Bar
    const currentStudentNameEl = document.getElementById('currentStudentName');
    const studentScoreEl = document.getElementById('studentScore');
    const studentQuestionsCountEl = document.getElementById('studentQuestionsCount');
    const studentSelectDropdownEl = document.getElementById('studentSelectDropdown');
    const addStudentBtnEl = document.getElementById('addStudentBtn');
    const currentRoundTitleEl = document.getElementById('currentRoundTitle');
    const pauseBtnEl = document.getElementById('pauseBtn');

    // DOM Elements - Main Stage
    const waitingStageEl = document.getElementById('waitingStage');
    const evaluationStageEl = document.getElementById('evaluationStage');

    // Active Question Elements
    const selectedBoxPillEl = document.getElementById('selectedBoxPill');
    const selectedBoxLabelEl = document.getElementById('selectedBoxLabel');
    const correctWordDisplayEl = document.getElementById('correctWordDisplay');
    const pronunciationContainerEl = document.getElementById('pronunciationContainer');
    const wordPronunciationDisplayEl = document.getElementById('wordPronunciationDisplay');
    const wordMeaningDisplayEl = document.getElementById('wordMeaningDisplay');

    // Audio Buttons
    const playWordBtnEl = document.getElementById('playWordBtn');
    const replayWordBtnEl = document.getElementById('replayWordBtn');
    const audioStatePillEl = document.getElementById('audioStatePill');

    // Answer and Auto/Manual Check Elements
    const studentAnswerDisplayEl = document.getElementById('studentAnswerDisplay');
    const autoCheckBadgeEl = document.getElementById('autoCheckBadge');
    const acceptResultBtnEl = document.getElementById('acceptResultBtn');
    const overrideResultBtnEl = document.getElementById('overrideResultBtn');
    const manualCorrectBtnEl = document.getElementById('manualCorrectBtn');
    const manualWrongBtnEl = document.getElementById('manualWrongBtn');
    const evalModeBadgeEl = document.getElementById('evalModeBadge');

    // Round 2 Meaning Elements
    const round2MeaningSectionEl = document.getElementById('round2MeaningSection');
    const meaningCorrectBtnEl = document.getElementById('meaningCorrectBtn');
    const meaningIncorrectBtnEl = document.getElementById('meaningIncorrectBtn');

    // Confirm Button
    const confirmQuestionBtnEl = document.getElementById('confirmQuestionBtn');

    // Round Control Buttons
    const btnRound1El = document.getElementById('btnRound1');
    const btnRound2El = document.getElementById('btnRound2');
    const btnTieBreakerEl = document.getElementById('btnTieBreaker');
    const endTieBreakerBtnEl = document.getElementById('endTieBreakerBtn');

    // Settings Elements
    const questionsPerStudentInputEl = document.getElementById('questionsPerStudentInput');
    const setQuestionsPerStudentBtnEl = document.getElementById('setQuestionsPerStudentBtn');
    const enableTypingBtnEl = document.getElementById('enableTypingBtn');
    const disableTypingBtnEl = document.getElementById('disableTypingBtn');
    const typingModeStatusBadgeEl = document.getElementById('typingModeStatusBadge');
    const audioFileInputEl = document.getElementById('audioFileInput');
    const audioFolderInputEl = document.getElementById('audioFolderInput');
    const chooseAudioFolderBtnEl = document.getElementById('chooseAudioFolderBtn');
    const audioQueueStatusEl = document.getElementById('audioQueueStatus');
    const uploadAudioBtnEl = document.getElementById('uploadAudioBtn');
    const resetCompetitionBtnEl = document.getElementById('resetCompetitionBtn');

    // Leaderboard Elements
    const controlLeaderboardListEl = document.getElementById('controlLeaderboardList');
    const toggleLeaderboardBtnEl = document.getElementById('toggleLeaderboardBtn');

    // Modals
    const addStudentModalEl = document.getElementById('addStudentModal');
    const newStudentInputEl = document.getElementById('newStudentInput');
    const saveStudentBtnEl = document.getElementById('saveStudentBtn');
    const cancelStudentBtnEl = document.getElementById('cancelStudentBtn');

    // Upload Category Panel Elements (inline panel, no modal)
    const excelFileInputEl = document.getElementById('excelFileInput');
    const uploadExcelBtnEl = document.getElementById('uploadExcelBtn');
    const studentsExcelFileInputEl = document.getElementById('studentsExcelFileInput');
    const uploadStudentsExcelSubmitBtnEl = document.getElementById('uploadStudentsExcelSubmitBtn');
    const uploadCategorySelectEl = document.getElementById('uploadCategorySelect');
    const uploadCenterCardEl = document.getElementById('uploadCenterCard');
    const uploadPanelWordsEl = document.getElementById('uploadPanelWords');
    const uploadPanelAudioEl = document.getElementById('uploadPanelAudio');
    const uploadPanelStudentsEl = document.getElementById('uploadPanelStudents');

    // Header shortcut buttons (scroll to upload panel)
    const openExcelModalBtnEl = document.getElementById('openExcelModalBtn');
    const openStudentExcelModalBtnEl = document.getElementById('openStudentExcelModalBtn');
    const importStudentsExcelBtnEl = document.getElementById('importStudentsExcelBtn');

    const scoreboardModalEl = document.getElementById('scoreboardModal');
    const openScoreboardBtnEl = document.getElementById('openScoreboardBtn');
    const closeScoreboardBtnEl = document.getElementById('closeScoreboardBtn');
    const scoreboardListEl = document.getElementById('scoreboardList');
    const broadcastScoreboardBtnEl = document.getElementById('broadcastScoreboardBtn');
    const dismissScoreboardBtnEl = document.getElementById('dismissScoreboardBtn');

    const resetConfirmModalEl = document.getElementById('resetConfirmModal');
    const cancelResetBtnEl = document.getElementById('cancelResetBtn');
    const confirmResetBtnEl = document.getElementById('confirmResetBtn');
    const resetGridBtnEl = document.getElementById('resetGridBtn');

    // Clear Words Elements
    const clearAllWordsBtnEl = document.getElementById('clearAllWordsBtn');
    const clearWordsDangerBtnEl = document.getElementById('clearWordsDangerBtn');
    const clearWordsConfirmModalEl = document.getElementById('clearWordsConfirmModal');
    const cancelClearWordsBtnEl = document.getElementById('cancelClearWordsBtn');
    const confirmClearWordsBtnEl = document.getElementById('confirmClearWordsBtn');

    // Clear Audio Elements
    const clearUploadedAudioBtnEl = document.getElementById('clearUploadedAudioBtn');
    const clearAudioConfirmModalEl = document.getElementById('clearAudioConfirmModal');
    const cancelClearAudioBtnEl = document.getElementById('cancelClearAudioBtn');
    const confirmClearAudioBtnEl = document.getElementById('confirmClearAudioBtn');

    let currentGameState = null;
    let competitionCode = null;
    let previousStudentId = null;
    let wasScoreboardVisible = false;

    // Extract competition code from URL path: /control/ABC123
    function extractCompetitionCode() {
        const pathParts = window.location.pathname.split('/').filter(p => p);
        if (pathParts.length >= 2 && pathParts[0] === 'control') {
            return pathParts[1].toUpperCase();
        }
        return null;
    }

    // Register Role as Control on connect & reconnect
    function registerRole() {
        competitionCode = extractCompetitionCode();
        if (competitionCode) {
            document.getElementById('compCodeDisplay').textContent = competitionCode;
        }
        socket.emit('register_role', { role: 'control', code: competitionCode });
    }
    socket.on('connect', registerRole);
    registerRole();

    socket.on('word_audio_audit', (audit) => {
        if (window.soundEngine && typeof window.soundEngine.showMissingAudioAlert === 'function') {
            window.soundEngine.showMissingAudioAlert(audit);
        }
    });

    socket.on('audio_cache_updated', (payload) => {
        if (window.soundEngine && typeof window.soundEngine.handleServerAudioUpdate === 'function') {
            window.soundEngine.handleServerAudioUpdate(payload);
        }
    });

    // Handle State Updates
    socket.on('state_update', (state) => {
        const currentStudentId = state.currentStudentId;
        const isScoreboardVisible = state.isScoreboardVisible;

        // Detect student auto-advance after scoreboard dismissal
        if (wasScoreboardVisible && !isScoreboardVisible && previousStudentId && currentStudentId !== previousStudentId) {
            const nextStudent = state.students?.find(s => s.id === currentStudentId);
            if (nextStudent) {
                showToast(`➡️ Next student: ${nextStudent.name}`, 'success');
            }
        }

        previousStudentId = currentStudentId;
        wasScoreboardVisible = isScoreboardVisible;

        currentGameState = state;
        renderDashboard(state);
        renderActiveQuestion(state);
        if (isScoreboardVisible) {
            openScoreboard();
        }
    });

    socket.on('show_scoreboard', () => {
        openScoreboard();
    });

    socket.on('competition_reset', () => {
        showToast('⚡ New Competition Started! All scores & 20 questions reset.', 'success');
        if (scoreboardModalEl) scoreboardModalEl.classList.remove('active');
        if (resetConfirmModalEl) resetConfirmModalEl.classList.remove('active');
        registerRole();
    });

    // Handle Audio Trigger (so teacher hears the word pronunciation as well)
    socket.on('audio_trigger', (data) => {
        if (window.soundEngine && data && data.word) {
            audioStatePillEl.textContent = '🔊 Playing Pronunciation...';
            audioStatePillEl.className = 'role-badge student';
            // In split.html iframe, Student panel plays the audio so panels don't echo
            if (window.self !== window.top) {
                setTimeout(() => {
                    audioStatePillEl.textContent = '✓ Played';
                    audioStatePillEl.className = 'role-badge';
                }, 1800);
                return;
            }
            window.soundEngine.speakWord(data.word, 
                () => {},
                () => {
                    audioStatePillEl.textContent = '✓ Played';
                    audioStatePillEl.className = 'role-badge';
                }
            );
        }
    });

    // Handle Action Errors
    socket.on('action_error', (data) => {
        showToast(data.message || 'Action error', 'danger');
    });

    function updateControlWordBankBanners(state) {
        const mainContainer = document.querySelector('.control-main') || document.querySelector('main') || document.body;
        let banner = document.getElementById('wordBankStatusBanner');

        const needsWordBank = state.hasWordBank === false;
        const shortage = state.wordShortage;

        if (!needsWordBank && !shortage) {
            if (banner) banner.remove();
            return;
        }

        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'wordBankStatusBanner';
            banner.style.cssText = [
                'display:flex',
                'align-items:center',
                'justify-content:space-between',
                'gap:1rem',
                'flex-wrap:wrap',
                'padding:0.85rem 1.25rem',
                'margin:0.75rem 1.25rem 0',
                'border-radius:14px',
                'background:rgba(245, 158, 11, 0.14)',
                'border:1px solid rgba(245, 158, 11, 0.55)',
                'color:#fef3c7',
                'font-weight:700',
                'font-size:0.92rem'
            ].join(';');
            mainContainer.prepend(banner);
        }

        if (needsWordBank) {
            banner.innerHTML = `
                <span>📚 <strong>Word Excel Required:</strong> Upload the competition's Word Excel (.xlsx / .xls) file to start the competition.</span>
                <button type="button" id="bannerUploadWordBtn" class="btn btn-warning" style="padding:0.45rem 1rem;font-size:0.82rem;font-weight:800;">
                    📤 Upload Word Excel
                </button>
            `;
            const btn = banner.querySelector('#bannerUploadWordBtn');
            if (btn) {
                btn.onclick = () => {
                    switchUploadPanel('words', true);
                };
            }
        } else if (shortage) {
            const msg = shortage.exhausted
                ? `⚠ All competition words (${state.totalWordBankCount || 0}) have been used! Upload a new Word Excel file to continue (no word repetition).`
                : `⚠ Word Shortage: Only ${shortage.remaining} unused unique word(s) remaining (${shortage.missingBoxes} box(es) omitted to prevent repetition).`;
            banner.innerHTML = `<span>${msg}</span>`;
        }
    }

    // Render Dashboard
    function renderDashboard(state) {
        if (!state) return;

        const cur = state.currentStudent || { name: 'Student 1', totalScore: 0, questionsCompleted: 0 };
        currentStudentNameEl.textContent = cur.name;
        studentScoreEl.textContent = cur.totalScore || 0;
        const qps = state.roundSettings?.questionsPerStudent || 5;
        studentQuestionsCountEl.textContent = `${cur.questionsCompleted || 0} / ${qps} Questions`;
        if (questionsPerStudentInputEl) questionsPerStudentInputEl.value = qps;

        currentRoundTitleEl.textContent = state.currentRound;

        // Word bank required / shortage banners
        updateControlWordBankBanners(state);

        // Populate student dropdown
        const currentId = state.currentStudentId;
        studentSelectDropdownEl.innerHTML = '';
        (state.students || []).forEach(s => {
            const opt = document.createElement('option');
            opt.value = s.id;
            opt.textContent = `${s.name} (${s.totalScore || 0} pts)`;
            if (s.id === currentId) opt.selected = true;
            studentSelectDropdownEl.appendChild(opt);
        });

        // Pause state
        if (state.isPaused) {
            pauseBtnEl.innerHTML = '▶ RESUME COMPETITION';
            pauseBtnEl.className = 'btn btn-warning';
        } else {
            pauseBtnEl.innerHTML = '⏸ PAUSE';
            pauseBtnEl.className = 'btn btn-secondary';
        }

        // Round button highlights
        btnRound1El.className = state.roundKey === 'round_1' ? 'btn btn-primary' : 'btn btn-secondary';
        btnRound2El.className = state.roundKey === 'round_2' ? 'btn btn-primary' : 'btn btn-secondary';
        btnTieBreakerEl.className = state.roundKey === 'tie_breaker' ? 'btn btn-warning' : 'btn btn-secondary';

        // Tie Breaker end button visibility
        if (state.roundKey === 'tie_breaker') {
            endTieBreakerBtnEl.style.display = 'inline-flex';
        } else {
            endTieBreakerBtnEl.style.display = 'none';
        }

        // Student Typing Mode toggle state
        const isTypingEnabled = state.roundSettings?.studentTypingEnabled !== false;
        if (typingModeStatusBadgeEl) {
            typingModeStatusBadgeEl.className = `mode-status-pill ${isTypingEnabled ? 'typing-on' : 'typing-off'}`;
            typingModeStatusBadgeEl.innerHTML = isTypingEnabled ? '⌨️ TYPING ON' : '🎤 ORAL MODE';
        }
        if (enableTypingBtnEl && disableTypingBtnEl) {
            enableTypingBtnEl.className = isTypingEnabled ? 'btn btn-primary' : 'btn btn-secondary';
            disableTypingBtnEl.className = isTypingEnabled ? 'btn btn-secondary' : 'btn btn-primary';
        }

        // Render Control Panel Leaderboard
        renderControlLeaderboard(state);
    }

    // Render Control Panel Leaderboard
    function renderControlLeaderboard(state) {
        if (!controlLeaderboardListEl || !state.students) return;

        const sorted = [...state.students].sort((a, b) => (b.totalScore || 0) - (a.totalScore || 0));
        controlLeaderboardListEl.innerHTML = '';

        sorted.forEach((s, idx) => {
            const item = document.createElement('div');
            let rankClass = '';
            let rankNumClass = '';
            if (idx === 0) { rankClass = 'champion'; rankNumClass = ''; }
            else if (idx === 1) { rankNumClass = 'silver'; }
            else if (idx === 2) { rankNumClass = 'bronze'; }
            if (s.id === state.currentStudentId) rankClass += ' current-student';

            item.className = `leaderboard-item ${rankClass}`;

            const r1 = s.scoreR1 || 0;
            const r2 = s.scoreR2 || 0;
            const tb = s.scoreTB || 0;

            item.innerHTML = `
                <div class="leaderboard-rank">
                    <span class="rank-number ${rankNumClass}">#${idx + 1}</span>
                    <span>${s.name}</span>
                </div>
                <div class="leaderboard-scores">
                    <span class="score-breakdown">R1:${r1} R2:${r2} TB:${tb}</span>
                    <span class="total-score">${s.totalScore || 0}</span>
                </div>
            `;
            controlLeaderboardListEl.appendChild(item);
        });
    }

    // Render Main Evaluation Stage
    function renderActiveQuestion(state) {
        const q = state.activeQuestion;

        if (!q) {
            waitingStageEl.style.display = 'flex';
            evaluationStageEl.style.display = 'none';
            return;
        }

        waitingStageEl.style.display = 'none';
        evaluationStageEl.style.display = 'flex';

        selectedBoxPillEl.textContent = `BOX ${q.boxLabel}`;
        selectedBoxLabelEl.textContent = `STUDENT SELECTED: QUESTION ${q.boxLabel}`;
        correctWordDisplayEl.textContent = q.word;
        if (wordPronunciationDisplayEl) {
            if (q.pronunciation) {
                wordPronunciationDisplayEl.textContent = q.pronunciation;
                wordPronunciationDisplayEl.classList.remove('empty');
            } else {
                wordPronunciationDisplayEl.textContent = '—';
                wordPronunciationDisplayEl.classList.add('empty');
            }
        }
        wordMeaningDisplayEl.textContent = q.meaning ? `"${q.meaning}"` : "(No definition provided)";

        // Preload audio for instant playback when teacher clicks "Play Word"
        if (window.soundEngine && q.word) {
            window.soundEngine.preloadAudio(q.word);
        }

        // Check typing mode setting
        const isTypingEnabled = state.roundSettings?.studentTypingEnabled !== false;

        if (evalModeBadgeEl) {
            evalModeBadgeEl.textContent = isTypingEnabled ? 'Typing Mode' : 'Oral Mode';
            evalModeBadgeEl.style.color = isTypingEnabled ? 'var(--primary-cyan)' : 'var(--accent-gold)';
        }

        // Student Answer display
        if (q.studentAnswer) {
            studentAnswerDisplayEl.innerHTML = `<span style="color:#ffffff">${q.studentAnswer}</span>`;
        } else if (!isTypingEnabled) {
            studentAnswerDisplayEl.innerHTML = `<span style="color:var(--accent-gold); font-size:1.1rem; font-weight:800; display:flex; align-items:center; gap:0.5rem;">🎤 ORAL SPELLING (Student spells aloud)</span>`;
        } else {
            studentAnswerDisplayEl.innerHTML = `<span class="waiting-student-type">Student listening / typing spelling...</span>`;
        }

        // Spelling Evaluation: Auto or Manual Verdict
        const effectiveVerdict = q.manualOverride || q.autoResult;

        if (effectiveVerdict) {
            if (effectiveVerdict === 'correct') {
                autoCheckBadgeEl.className = 'check-verdict-badge correct';
                autoCheckBadgeEl.innerHTML = `✓ SPELLING RIGHT (+1) ${q.manualOverride ? '(MANUAL)' : ''}`;
                if (manualCorrectBtnEl) manualCorrectBtnEl.className = 'btn btn-success active';
                if (manualWrongBtnEl) manualWrongBtnEl.className = 'btn btn-secondary';
            } else {
                autoCheckBadgeEl.className = 'check-verdict-badge incorrect';
                autoCheckBadgeEl.innerHTML = `✕ SPELLING WRONG (+0) ${q.manualOverride ? '(MANUAL)' : ''}`;
                if (manualCorrectBtnEl) manualCorrectBtnEl.className = 'btn btn-secondary';
                if (manualWrongBtnEl) manualWrongBtnEl.className = 'btn btn-danger active';
            }
            confirmQuestionBtnEl.disabled = false;
        } else if (q.status === 'submitted') {
            // Submitted in typing mode but no verdict yet
            autoCheckBadgeEl.className = 'check-verdict-badge';
            autoCheckBadgeEl.style.background = 'rgba(255,255,255,0.08)';
            autoCheckBadgeEl.style.color = '#ffffff';
            autoCheckBadgeEl.innerHTML = `Submitted — Click Right or Wrong`;
            if (manualCorrectBtnEl) manualCorrectBtnEl.className = 'btn btn-secondary';
            if (manualWrongBtnEl) manualWrongBtnEl.className = 'btn btn-secondary';
            confirmQuestionBtnEl.disabled = true;
        } else if (!isTypingEnabled) {
            // Oral mode — awaiting judge click
            autoCheckBadgeEl.className = 'check-verdict-badge';
            autoCheckBadgeEl.style.background = 'rgba(245, 158, 11, 0.12)';
            autoCheckBadgeEl.style.border = '1px solid rgba(245, 158, 11, 0.35)';
            autoCheckBadgeEl.style.color = 'var(--accent-gold)';
            autoCheckBadgeEl.innerHTML = `⚡ Awaiting Decision: Click Right or Wrong below`;
            if (manualCorrectBtnEl) manualCorrectBtnEl.className = 'btn btn-secondary';
            if (manualWrongBtnEl) manualWrongBtnEl.className = 'btn btn-secondary';
            confirmQuestionBtnEl.disabled = true;
        } else {
            // Typing mode — awaiting student submission
            autoCheckBadgeEl.className = 'check-verdict-badge';
            autoCheckBadgeEl.style.background = 'rgba(255,255,255,0.05)';
            autoCheckBadgeEl.style.border = '1px solid rgba(255,255,255,0.1)';
            autoCheckBadgeEl.style.color = '#94a3b8';
            autoCheckBadgeEl.innerHTML = `Waiting for student submit...`;
            if (manualCorrectBtnEl) manualCorrectBtnEl.className = 'btn btn-secondary';
            if (manualWrongBtnEl) manualWrongBtnEl.className = 'btn btn-secondary';
            confirmQuestionBtnEl.disabled = true;
        }

        // Round 2 Oral Meaning Check
        if (state.roundKey === 'round_2') {
            round2MeaningSectionEl.style.display = 'flex';
            if (q.meaningResult === 'correct') {
                meaningCorrectBtnEl.className = 'btn btn-success';
                meaningIncorrectBtnEl.className = 'btn btn-secondary';
            } else if (q.meaningResult === 'incorrect') {
                meaningCorrectBtnEl.className = 'btn btn-secondary';
                meaningIncorrectBtnEl.className = 'btn btn-danger';
            } else {
                meaningCorrectBtnEl.className = 'btn btn-secondary';
                meaningIncorrectBtnEl.className = 'btn btn-secondary';
            }
        } else {
            round2MeaningSectionEl.style.display = 'none';
        }
    }

    // Audio Play Trigger
    playWordBtnEl.addEventListener('click', () => {
        socket.emit('teacher_play_audio');
    });

    replayWordBtnEl.addEventListener('click', () => {
        socket.emit('teacher_play_audio');
    });

    // Manual Correct / Wrong Handlers (Works for ALL rounds)
    if (manualCorrectBtnEl) {
        manualCorrectBtnEl.addEventListener('click', () => {
            socket.emit('teacher_override_result', { newResult: 'correct' });
            showToast('Marked as RIGHT ✓', 'success');
        });
    }

    if (manualWrongBtnEl) {
        manualWrongBtnEl.addEventListener('click', () => {
            socket.emit('teacher_override_result', { newResult: 'incorrect' });
            showToast('Marked as WRONG ✕', 'warning');
        });
    }

    // Toggle Student Typing Mode Handlers
    if (enableTypingBtnEl) {
        enableTypingBtnEl.addEventListener('click', () => {
            socket.emit('teacher_toggle_student_typing', { enabled: true });
            showToast('Student Typing Mode ENABLED ⌨️', 'success');
        });
    }

    if (disableTypingBtnEl) {
        disableTypingBtnEl.addEventListener('click', () => {
            socket.emit('teacher_toggle_student_typing', { enabled: false });
            showToast('Student Typing Mode DISABLED (Oral Mode) 🎤', 'warning');
        });
    }

    // Accept / Confirm Result
    if (acceptResultBtnEl) {
        acceptResultBtnEl.addEventListener('click', () => {
            showToast('Automatic result accepted. Click Confirm & Record to finish.', 'info');
        });
    }

    // Override Result
    if (overrideResultBtnEl) {
        overrideResultBtnEl.addEventListener('click', () => {
            socket.emit('teacher_override_result', {});
        });
    }

    // Round 2 Meaning Marking
    meaningCorrectBtnEl.addEventListener('click', () => {
        socket.emit('teacher_mark_meaning', { result: 'correct' });
    });

    meaningIncorrectBtnEl.addEventListener('click', () => {
        socket.emit('teacher_mark_meaning', { result: 'incorrect' });
    });

    // Confirm and Record Score (transitions question to USED)
    confirmQuestionBtnEl.addEventListener('click', () => {
        socket.emit('teacher_confirm_question');
    });

    // Student Switcher
    studentSelectDropdownEl.addEventListener('change', (e) => {
        socket.emit('teacher_switch_student', { studentId: e.target.value });
    });

    // Pause / Resume
    pauseBtnEl.addEventListener('click', () => {
        const nextPaused = !currentGameState?.isPaused;
        socket.emit('teacher_set_paused', { isPaused: nextPaused });
    });

    // Round Switchers
    async function switchRound(roundKey, roundTitle) {
        socket.emit('teacher_change_round', { roundType: roundKey });
        try {
            await fetch(`/api/competitions/${competitionCode}/change-round`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ roundType: roundKey })
            });
        } catch (e) {}
        showToast(`Switched to ${roundTitle}! 20 fresh questions loaded.`, 'success');
    }

    btnRound1El.addEventListener('click', () => {
        switchRound('round_1', 'Round 1 — Spell It');
    });

    btnRound2El.addEventListener('click', () => {
        switchRound('round_2', 'Round 2 — Spell & Meaning');
    });

    btnTieBreakerEl.addEventListener('click', () => {
        switchRound('tie_breaker', 'Tie-Breaker Challenge');
    });

    endTieBreakerBtnEl.addEventListener('click', () => {
        openScoreboard();
    });

    if (resetGridBtnEl) {
        resetGridBtnEl.addEventListener('click', () => {
            socket.emit('teacher_reset_grid');
            showToast('🎲 Question grid reset with 20 fresh words!', 'success');
        });
    }

    // Add Student Modal Handlers
    addStudentBtnEl.addEventListener('click', () => {
        newStudentInputEl.value = '';
        addStudentModalEl.classList.add('active');
        newStudentInputEl.focus();
    });

    cancelStudentBtnEl.addEventListener('click', () => {
        addStudentModalEl.classList.remove('active');
    });

    saveStudentBtnEl.addEventListener('click', () => {
        const name = newStudentInputEl.value.trim();
        if (name) {
            socket.emit('teacher_add_student', { name });
            addStudentModalEl.classList.remove('active');
        }
    });

    // =====================================================
    // UPLOAD CATEGORY PANEL – Dropdown + Subpanel Logic
    // =====================================================

    /** Switch the visible upload subpanel and optionally scroll to the card */
    function switchUploadPanel(category, scrollToCard = false) {
        if (!uploadCategorySelectEl) return;
        uploadCategorySelectEl.value = category;
        if (uploadPanelWordsEl)    uploadPanelWordsEl.style.display    = category === 'words'    ? 'flex' : 'none';
        if (uploadPanelAudioEl)    uploadPanelAudioEl.style.display    = category === 'audio'    ? 'flex' : 'none';
        if (uploadPanelStudentsEl) uploadPanelStudentsEl.style.display = category === 'students' ? 'flex' : 'none';

        // Auto-expand the card if collapsed
        const bodyEl = document.getElementById('uploadCenterBody');
        const cardEl = document.getElementById('uploadCenterCard');
        const toggleEl = document.getElementById('uploadCenterToggle');
        if (bodyEl && bodyEl.style.display === 'none') {
            bodyEl.style.display = 'block';
            if (cardEl) cardEl.classList.add('expanded');
            if (toggleEl) toggleEl.setAttribute('aria-expanded', 'true');
        }

        if (scrollToCard && uploadCenterCardEl) {
            uploadCenterCardEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
            uploadCenterCardEl.classList.add('highlight-focus');
            setTimeout(() => uploadCenterCardEl.classList.remove('highlight-focus'), 1800);
        }
    }

    // Dropdown change event
    if (uploadCategorySelectEl) {
        uploadCategorySelectEl.addEventListener('change', () => {
            switchUploadPanel(uploadCategorySelectEl.value, false);
        });
    }

    // Header shortcut: Word Bank → switch to 'words' tab
    if (openExcelModalBtnEl) {
        openExcelModalBtnEl.addEventListener('click', () => switchUploadPanel('words', true));
    }

    // Header shortcut: Student List → switch to 'students' tab
    if (openStudentExcelModalBtnEl) {
        openStudentExcelModalBtnEl.addEventListener('click', () => switchUploadPanel('students', true));
    }

    // Left-column "📁 Excel" button → switch to 'students' tab
    if (importStudentsExcelBtnEl) {
        importStudentsExcelBtnEl.addEventListener('click', () => switchUploadPanel('students', true));
    }

    // Word Bank upload handler
    if (uploadExcelBtnEl) {
        uploadExcelBtnEl.addEventListener('click', async () => {
            const file = excelFileInputEl ? excelFileInputEl.files[0] : null;
            if (!file) {
                showToast('Please select an Excel (.xlsx, .xls) file first.', 'warning');
                return;
            }
            const formData = new FormData();
            formData.append('file', file);
            try {
                uploadExcelBtnEl.disabled = true;
                uploadExcelBtnEl.textContent = 'Uploading...';
                const res = await fetch(`/api/competitions/${competitionCode}/upload-words`, {
                    method: 'POST',
                    body: formData
                });
                const data = await res.json();
                if (data.success) {
                    showToast(`✅ Word bank updated with ${data.count} words.`, 'success');
                    if (data.missingAudio) {
                        if (window.soundEngine && typeof window.soundEngine.showMissingAudioAlert === 'function') {
                            window.soundEngine.showMissingAudioAlert(data.missingAudio);
                        }
                        if (data.missingAudio.missingCount > 0) {
                            showToast(`⚠ ${data.missingAudio.missingCount} of ${data.missingAudio.totalWords} words are missing audio files!`, 'warning');
                        }
                    }
                    if (data.wordShortage) {
                        const s = data.wordShortage;
                        showToast(
                            s.exhausted
                                ? '⚠ Uploaded Excel has 0 usable words!'
                                : `⚠ Only ${s.remaining} unique words available — grid shows ${s.remaining} boxes (no repetition).`,
                            'warning'
                        );
                    }
                    if (excelFileInputEl) excelFileInputEl.value = '';
                } else {
                    showToast(`Upload failed: ${data.error}`, 'danger');
                }
            } catch (err) {
                showToast(`Network error: ${err.message}`, 'danger');
            } finally {
                uploadExcelBtnEl.disabled = false;
                uploadExcelBtnEl.textContent = '📤 Upload & Refresh Grid';
            }
        });
    }

    // Student list import handler (inline panel)
    if (uploadStudentsExcelSubmitBtnEl) {
        uploadStudentsExcelSubmitBtnEl.addEventListener('click', async () => {
            const file = studentsExcelFileInputEl?.files?.[0];
            if (!file) {
                showToast('Please choose an Excel file (.xlsx / .xls / .csv) first', 'warning');
                return;
            }

            const importModeEl = document.querySelector('input[name="studentImportMode"]:checked');
            const replaceExisting = importModeEl ? importModeEl.value === 'replace' : false;

            const formData = new FormData();
            formData.append('file', file);
            formData.append('replaceExisting', replaceExisting);

            try {
                uploadStudentsExcelSubmitBtnEl.disabled = true;
                uploadStudentsExcelSubmitBtnEl.textContent = 'Importing...';

                const res = await fetch(`/api/competitions/${competitionCode}/upload-students`, {
                    method: 'POST',
                    body: formData
                });
                const data = await res.json();

                if (data.success) {
                    showToast(`✅ Imported ${data.count} student(s). Total: ${data.totalStudents}`, 'success');
                    if (studentsExcelFileInputEl) studentsExcelFileInputEl.value = '';
                } else {
                    showToast(`Import failed: ${data.error}`, 'danger');
                }
            } catch (err) {
                showToast(`Network error: ${err.message}`, 'danger');
            } finally {
                uploadStudentsExcelSubmitBtnEl.disabled = false;
                uploadStudentsExcelSubmitBtnEl.textContent = '👥 Import Students';
            }
        });
    }

    // Scoreboard Modal
    function openScoreboard() {
        if (!currentGameState) return;
        scoreboardListEl.innerHTML = '';

        // Sort students by total score descending
        const sorted = [...(currentGameState.students || [])].sort((a, b) => (b.totalScore || 0) - (a.totalScore || 0));

        sorted.forEach((s, idx) => {
            const item = document.createElement('div');
            item.className = `leaderboard-item ${s.id === currentGameState.currentStudentId ? 'active' : ''}`;
            item.innerHTML = `
                <div class="item-rank-name">
                    <span style="color:var(--accent-gold); font-family:var(--font-mono); font-size:1.3rem;">#${idx + 1}</span>
                    <span style="font-size:1.2rem;">${s.name}</span>
                </div>
                <div style="display:flex; align-items:center; gap:1.5rem;">
                    <span style="color:#94a3b8; font-size:0.85rem;">R1: ${s.scoreR1 || 0} | R2: ${s.scoreR2 || 0} | TB: ${s.scoreTB || 0}</span>
                    <span class="item-score">${s.totalScore || 0} pts</span>
                </div>
            `;
            scoreboardListEl.appendChild(item);
        });

        scoreboardModalEl.classList.add('active');
    }

    openScoreboardBtnEl.addEventListener('click', openScoreboard);
    closeScoreboardBtnEl.addEventListener('click', () => {
        scoreboardModalEl.classList.remove('active');
    });

    if (broadcastScoreboardBtnEl) {
        broadcastScoreboardBtnEl.addEventListener('click', () => {
            socket.emit('teacher_show_scoreboard');
            showToast('Scoreboard broadcast to display', 'info');
        });
    }

    const nextStudentConfirmModalEl = document.getElementById('nextStudentConfirmModal');
    const nextStudentSelectEl = document.getElementById('nextStudentSelect');
    const nextStudentNameInputEl = document.getElementById('nextStudentNameInput');
    const nextStudentNotifyMsgEl = document.getElementById('nextStudentNotifyMsg');
    const confirmNextStudentBtnEl = document.getElementById('confirmNextStudentBtn');
    const cancelNextStudentBtnEl = document.getElementById('cancelNextStudentBtn');

    function openNextStudentConfirmModal() {
        if (!nextStudentConfirmModalEl || !currentGameState) {
            socket.emit('teacher_dismiss_scoreboard');
            scoreboardModalEl.classList.remove('active');
            return;
        }

        const students = currentGameState.students || [];
        const curIdx = students.findIndex(s => s.id === currentGameState.currentStudentId);
        const curStudent = curIdx >= 0 ? students[curIdx] : null;
        const nextIdx = students.length > 0 ? ((curIdx >= 0 ? curIdx + 1 : 0) % students.length) : -1;
        const suggested = nextIdx >= 0 ? students[nextIdx] : null;

        if (nextStudentNotifyMsgEl) {
            nextStudentNotifyMsgEl.textContent = curStudent
                ? `${curStudent.name}'s turn is complete. Select or type the next student and click OK to confirm.`
                : 'Select or type the next student and click OK to confirm.';
        }

        if (nextStudentSelectEl) {
            nextStudentSelectEl.innerHTML = '';
            students.forEach((s) => {
                const opt = document.createElement('option');
                opt.value = s.id;
                opt.textContent = `${s.name} (${s.totalScore || 0} pts)`;
                if (suggested && s.id === suggested.id) opt.selected = true;
                nextStudentSelectEl.appendChild(opt);
            });
        }
        if (nextStudentNameInputEl) {
            nextStudentNameInputEl.value = '';
        }

        nextStudentConfirmModalEl.classList.add('active');
    }

    if (dismissScoreboardBtnEl) {
        dismissScoreboardBtnEl.addEventListener('click', () => {
            if (currentGameState && currentGameState.isScoreboardVisible) {
                openNextStudentConfirmModal();
            } else {
                socket.emit('teacher_dismiss_scoreboard');
                scoreboardModalEl.classList.remove('active');
            }
        });
    }

    if (cancelNextStudentBtnEl && nextStudentConfirmModalEl) {
        cancelNextStudentBtnEl.addEventListener('click', () => {
            nextStudentConfirmModalEl.classList.remove('active');
        });
    }

    if (confirmNextStudentBtnEl && nextStudentConfirmModalEl) {
        confirmNextStudentBtnEl.addEventListener('click', () => {
            const newStudentName = nextStudentNameInputEl ? nextStudentNameInputEl.value.trim() : '';
            const chosenId = nextStudentSelectEl ? nextStudentSelectEl.value : null;
            socket.emit('teacher_confirm_next_student', {
                studentId: chosenId,
                newStudentName: newStudentName || undefined
            });
            nextStudentConfirmModalEl.classList.remove('active');
            scoreboardModalEl.classList.remove('active');
            showToast(newStudentName ? `Confirmed next student: ${newStudentName}` : 'Next student confirmed!', 'success');
        });
    }

    // Questions Per Student Setting
    setQuestionsPerStudentBtnEl.addEventListener('click', () => {
        const count = parseInt(questionsPerStudentInputEl.value, 10);
        if (isNaN(count) || count < 1 || count > 20) {
            showToast('Please enter a number between 1 and 20', 'warning');
            return;
        }
        socket.emit('teacher_set_questions_per_student', { count });
        showToast(`Questions per student set to ${count}`, 'success');
    });

    // Toggle Leaderboard Panel
    let leaderboardExpanded = true;
    toggleLeaderboardBtnEl.addEventListener('click', () => {
        leaderboardExpanded = !leaderboardExpanded;
        if (controlLeaderboardListEl) {
            controlLeaderboardListEl.style.display = leaderboardExpanded ? 'flex' : 'none';
        }
        toggleLeaderboardBtnEl.textContent = leaderboardExpanded ? '▼ Collapse' : '▲ Expand';
    });

    // Audio File / Folder Upload
    const AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a|aac)$/i;
    let queuedAudioFiles = [];

    function setQueuedAudioFiles(fileList, sourceLabel) {
        const allFiles = Array.from(fileList || []);
        const validFiles = allFiles.filter(f => AUDIO_EXT_RE.test(f.name));
        queuedAudioFiles = validFiles;

        if (!audioQueueStatusEl) return;
        if (validFiles.length > 0) {
            const noun = validFiles.length === 1 ? 'audio file' : 'audio files';
            audioQueueStatusEl.textContent = `${validFiles.length} ${noun} ready from ${sourceLabel}`;
        } else if (allFiles.length > 0) {
            audioQueueStatusEl.textContent = `No valid audio files (.mp3, .wav, .ogg, .m4a, .aac) found in ${sourceLabel}`;
        } else {
            audioQueueStatusEl.textContent = '';
        }
    }

    if (chooseAudioFolderBtnEl && audioFolderInputEl) {
        chooseAudioFolderBtnEl.addEventListener('click', () => {
            audioFolderInputEl.click();
        });
    }

    if (audioFolderInputEl) {
        audioFolderInputEl.addEventListener('change', () => {
            if (audioFileInputEl) audioFileInputEl.value = '';
            setQueuedAudioFiles(audioFolderInputEl.files, 'folder');
        });
    }

    if (audioFileInputEl) {
        audioFileInputEl.addEventListener('change', () => {
            if (audioFolderInputEl) audioFolderInputEl.value = '';
            setQueuedAudioFiles(audioFileInputEl.files, 'files');
        });
    }

    uploadAudioBtnEl.addEventListener('click', async () => {
        const files = queuedAudioFiles.length > 0
            ? queuedAudioFiles
            : Array.from(audioFileInputEl.files || []).filter(f => AUDIO_EXT_RE.test(f.name));

        if (files.length === 0) {
            showToast('Please select audio file(s) or a source folder first', 'warning');
            return;
        }

        const BATCH_SIZE = 20;
        const totalFiles = files.length;
        let totalUploaded = 0;
        const uploadedWords = [];
        let failedMessage = null;

        try {
            uploadAudioBtnEl.disabled = true;
            if (chooseAudioFolderBtnEl) chooseAudioFolderBtnEl.disabled = true;

            for (let start = 0; start < totalFiles; start += BATCH_SIZE) {
                const end = Math.min(start + BATCH_SIZE, totalFiles);
                const batch = files.slice(start, end);
                uploadAudioBtnEl.textContent = `Uploading ${start + 1}-${end} / ${totalFiles}...`;

                const formData = new FormData();
                for (const file of batch) {
                    formData.append('audios', file);
                }

                const res = await fetch(`/api/competitions/${competitionCode}/upload-audio-bulk`, {
                    method: 'POST',
                    body: formData
                });

                const rawText = await res.text();
                let data = null;
                if (rawText) {
                    try {
                        data = JSON.parse(rawText);
                    } catch (_) {
                        data = null;
                    }
                }

                if (!res.ok || !data || !data.success) {
                    const statusFallback = res.statusText
                        ? `HTTP ${res.status} ${res.statusText}`
                        : `HTTP ${res.status}`;
                    failedMessage = (data && data.error) ? data.error : statusFallback;
                    break;
                }

                const batchCount = typeof data.count === 'number'
                    ? data.count
                    : (Array.isArray(data.files) ? data.files.length : batch.length);
                totalUploaded += batchCount;

                if (Array.isArray(data.files)) {
                    for (const f of data.files) {
                        if (f && f.word) {
                            uploadedWords.push(f.word);
                        }
                    }
                }
            }

            if (failedMessage) {
                const prefix = totalUploaded > 0
                    ? `Uploaded ${totalUploaded} of ${totalFiles} audio file(s); upload failed`
                    : 'Upload failed';
                showToast(`${prefix}: ${failedMessage}`, 'danger');
            } else {
                showToast(`Successfully uploaded ${totalUploaded} audio file(s)`, 'success');
                queuedAudioFiles = [];
                if (audioFileInputEl) audioFileInputEl.value = '';
                if (audioFolderInputEl) audioFolderInputEl.value = '';
                if (audioQueueStatusEl) audioQueueStatusEl.textContent = '';
            }
        } catch (err) {
            showToast(`Network error: ${err.message}`, 'danger');
        } finally {
            if (window.soundEngine && uploadedWords.length > 0) {
                window.soundEngine.invalidateAndRecache(uploadedWords);
            }
            uploadAudioBtnEl.disabled = false;
            if (chooseAudioFolderBtnEl) chooseAudioFolderBtnEl.disabled = false;
            uploadAudioBtnEl.textContent = '📤 Upload Audio(s)';
        }
    });

    // Competition Reset Modal
    if (resetCompetitionBtnEl) {
        resetCompetitionBtnEl.addEventListener('click', () => {
            if (resetConfirmModalEl) {
                resetConfirmModalEl.classList.add('active');
            }
        });
    }

    if (cancelResetBtnEl) {
        cancelResetBtnEl.addEventListener('click', () => {
            if (resetConfirmModalEl) {
                resetConfirmModalEl.classList.remove('active');
            }
        });
    }

    if (confirmResetBtnEl) {
        confirmResetBtnEl.addEventListener('click', async () => {
            confirmResetBtnEl.disabled = true;
            confirmResetBtnEl.textContent = 'Resetting...';
            try {
                // 1. Emit socket reset event
                socket.emit('teacher_reset_all');
                // 2. Also call API endpoint for guaranteed execution
                await fetch(`/api/competitions/${competitionCode}/reset`, { method: 'POST' }).catch(() => {});
                showToast('Competition has been completely reset!', 'success');
            } catch (err) {
                console.error('Reset error:', err);
                showToast('Reset failed: ' + err.message, 'danger');
            } finally {
                confirmResetBtnEl.disabled = false;
                confirmResetBtnEl.textContent = 'Yes, Reset Everything';
                if (resetConfirmModalEl) {
                    resetConfirmModalEl.classList.remove('active');
                }
            }
        });
    }

    // Clear Words Modal Handlers
    function openClearWordsModal() {
        if (clearWordsConfirmModalEl) {
            clearWordsConfirmModalEl.classList.add('active');
        }
    }

    function closeClearWordsModal() {
        if (clearWordsConfirmModalEl) {
            clearWordsConfirmModalEl.classList.remove('active');
        }
    }

    if (clearAllWordsBtnEl) clearAllWordsBtnEl.addEventListener('click', openClearWordsModal);
    if (clearWordsDangerBtnEl) clearWordsDangerBtnEl.addEventListener('click', openClearWordsModal);
    if (cancelClearWordsBtnEl) cancelClearWordsBtnEl.addEventListener('click', closeClearWordsModal);

    if (confirmClearWordsBtnEl) {
        confirmClearWordsBtnEl.addEventListener('click', async () => {
            confirmClearWordsBtnEl.disabled = true;
            confirmClearWordsBtnEl.textContent = 'Clearing...';
            try {
                const res = await fetch(`/api/competitions/${competitionCode}/clear-words`, { method: 'POST' });
                const data = await res.json();
                if (data.success) {
                    showToast('All words cleared from database! You can now upload fresh new words.', 'success');
                    closeClearWordsModal();
                } else {
                    showToast(`Error: ${data.error}`, 'danger');
                }
            } catch (err) {
                showToast(`Network error: ${err.message}`, 'danger');
            } finally {
                confirmClearWordsBtnEl.disabled = false;
                confirmClearWordsBtnEl.textContent = 'Yes, Clear All Words';
            }
        });
    }

    // Clear Uploaded Audio Files
    function openClearAudioModal() {
        if (clearAudioConfirmModalEl) {
            clearAudioConfirmModalEl.classList.add('active');
        }
    }

    function closeClearAudioModal() {
        if (clearAudioConfirmModalEl) {
            clearAudioConfirmModalEl.classList.remove('active');
        }
    }

    if (clearUploadedAudioBtnEl) clearUploadedAudioBtnEl.addEventListener('click', openClearAudioModal);
    if (cancelClearAudioBtnEl) cancelClearAudioBtnEl.addEventListener('click', closeClearAudioModal);

    if (confirmClearAudioBtnEl) {
        confirmClearAudioBtnEl.addEventListener('click', async () => {
            confirmClearAudioBtnEl.disabled = true;
            confirmClearAudioBtnEl.textContent = 'Clearing...';
            try {
                const res = await fetch(`/api/competitions/${competitionCode}/clear-uploaded-audio`, { method: 'POST' });
                const data = await res.json();
                if (data.success) {
                    showToast(`Cleared ${data.deleted} uploaded audio file(s).`, 'success');
                    closeClearAudioModal();
                } else {
                    showToast(`Error: ${data.error}`, 'danger');
                }
            } catch (err) {
                showToast(`Network error: ${err.message}`, 'danger');
            } finally {
                confirmClearAudioBtnEl.disabled = false;
                confirmClearAudioBtnEl.textContent = 'Yes, Clear All Audio';
            }
        });
    }

    // =====================================================
    // ACCORDION LOGIC (Upload Category + Settings cards)
    // =====================================================
    function setupAccordion(toggleId, bodyId, cardEl) {
        const toggleEl = document.getElementById(toggleId);
        const bodyEl = document.getElementById(bodyId);
        if (!toggleEl || !bodyEl || !cardEl) return;

        function toggle() {
            const willOpen = !cardEl.classList.contains('expanded');
            if (willOpen) {
                cardEl.classList.add('expanded');
                bodyEl.style.display = 'block';
                toggleEl.setAttribute('aria-expanded', 'true');
            } else {
                cardEl.classList.remove('expanded');
                bodyEl.style.display = 'none';
                toggleEl.setAttribute('aria-expanded', 'false');
            }
        }

        toggleEl.addEventListener('click', (e) => {
            e.preventDefault();
            toggle();
        });

        toggleEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggle();
            }
        });
    }

    setupAccordion('uploadCenterToggle', 'uploadCenterBody', document.getElementById('uploadCenterCard'));
    setupAccordion('settingsCardToggle', 'settingsCardBody', document.getElementById('settingsCard'));

    // Toast Utility
    function showToast(msg, type = 'info') {
        const container = document.getElementById('toastContainer');
        if (!container) return;
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.textContent = msg;
        container.appendChild(toast);
        setTimeout(() => toast.remove(), 3500);
    }
});
