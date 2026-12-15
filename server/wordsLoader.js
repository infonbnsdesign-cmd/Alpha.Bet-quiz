const fs = require('fs');
const path = require('path');
const xlsx = require('xlsx');

class WordsLoader {
    constructor() {
        this.words = [];
        this.loadDefaultWords();
    }

    loadDefaultWords() {
        try {
            const jsonPath = path.join(__dirname, '../data/default_words.json');
            if (fs.existsSync(jsonPath)) {
                const raw = fs.readFileSync(jsonPath, 'utf8');
                this.words = JSON.parse(raw);
                console.log(`[WordsLoader] Loaded ${this.words.length} default words from JSON.`);
                return;
            }
        } catch (e) {
            console.error('[WordsLoader] Error loading default_words.json:', e);
        }

        // No pre-loaded fallback words — require user-uploaded words
        this.words = [];
    }

    clearWords() {
        this.words = [];
        const jsonPath = path.join(__dirname, '../data/default_words.json');
        try {
            fs.writeFileSync(jsonPath, JSON.stringify([], null, 2), 'utf8');
        } catch (e) {
            console.error('[WordsLoader] Error clearing default_words.json:', e);
        }
        console.log('[WordsLoader] Cleared all words from database.');
        return { success: true };
    }

    get20Questions(seedOffset = 0, excludeWords = [], customBank = null) {
        const sourceBank = Array.isArray(customBank) ? customBank : this.words;
        if (!sourceBank || sourceBank.length === 0) {
            return [];
        }

        const excludeSet = new Set(
            (Array.isArray(excludeWords) ? excludeWords : [])
                .map(w => String(w || '').trim().toLowerCase())
                .filter(Boolean)
        );

        const uniqueBank = [];
        const seen = new Set();
        for (const item of sourceBank) {
            const word = String(item?.word || '').trim();
            if (!word) continue;
            const key = word.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            if (!excludeSet.has(key)) {
                uniqueBank.push({
                    word,
                    meaning: item?.meaning ? String(item.meaning).trim() : '',
                    pronunciation: item?.pronunciation ? String(item.pronunciation).trim() : ''
                });
            }
        }

        if (uniqueBank.length === 0) {
            return [];
        }

        // Fisher-Yates shuffle for truly fresh and unpredictable question generation
        const copy = [...uniqueBank];
        for (let i = copy.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [copy[i], copy[j]] = [copy[j], copy[i]];
        }

        const selected = copy.slice(0, 20);

        return selected.map((item, index) => {
            const num = index + 1;
            const pad = num < 10 ? `0${num}` : `${num}`;
            return {
                id: `q_${num}_${Date.now()}`,
                boxNo: num,
                boxLabel: pad,
                word: item.word,
                meaning: item.meaning || '',
                pronunciation: item.pronunciation || '',
                audioFile: `${item.word.toLowerCase()}.mp3`
            };
        });
    }

    parseExcel(buffer, options = {}) {
        const { persistDefault = true } = options;
        try {
            const workbook = xlsx.read(buffer, { type: 'buffer' });
            const firstSheetName = workbook.SheetNames[0];
            const worksheet = workbook.Sheets[firstSheetName];
            const rows = xlsx.utils.sheet_to_json(worksheet);

            const parsed = [];
            const seen = new Set();
            const getCell = (row, candidates) => {
                for (const key of Object.keys(row)) {
                    if (candidates.includes(key.trim().toLowerCase())) {
                        return row[key];
                    }
                }
                return '';
            };

            for (const row of rows) {
                const word = getCell(row, ['words', 'word']);
                const meaning = getCell(row, ['meanings', 'meaning']);
                const pronunciation = getCell(row, ['pronunciation', 'pronunciations']);
                if (word && String(word).trim()) {
                    const cleanWord = String(word).trim();
                    const key = cleanWord.toLowerCase();
                    if (!seen.has(key)) {
                        seen.add(key);
                        parsed.push({
                            word: cleanWord,
                            meaning: String(meaning || '').trim(),
                            pronunciation: String(pronunciation || '').trim()
                        });
                    }
                }
            }

            if (parsed.length > 0) {
                if (persistDefault) {
                    this.words = parsed;
                    const jsonPath = path.join(__dirname, '../data/default_words.json');
                    fs.writeFileSync(jsonPath, JSON.stringify(this.words, null, 2), 'utf8');
                }
                console.log(`[WordsLoader] Successfully parsed ${parsed.length} unique custom words (persistDefault=${persistDefault}).`);
                return { success: true, count: parsed.length, words: parsed };
            }
            return { success: false, error: 'No valid word rows found in sheet.' };
        } catch (err) {
            console.error('[WordsLoader] Error parsing Excel:', err);
            return { success: false, error: err.message };
        }
    }

    parseStudentsExcel(buffer) {
        try {
            const workbook = xlsx.read(buffer, { type: 'buffer' });
            const firstSheetName = workbook.SheetNames[0];
            const worksheet = workbook.Sheets[firstSheetName];
            
            // Method 1: Check object rows with column headers
            const objRows = xlsx.utils.sheet_to_json(worksheet);
            const names = [];
            const headerKeywords = ['name', 'student', 'participant', 'candidate'];
            
            if (objRows.length > 0) {
                for (const row of objRows) {
                    let foundName = null;
                    for (const key of Object.keys(row)) {
                        if (headerKeywords.some(kw => key.toLowerCase().includes(kw))) {
                            const val = String(row[key]).trim();
                            if (val && isNaN(val)) {
                                foundName = val;
                                break;
                            }
                        }
                    }
                    if (!foundName) {
                        for (const key of Object.keys(row)) {
                            const val = String(row[key]).trim();
                            if (val && isNaN(val) && val.length > 1) {
                                foundName = val;
                                break;
                            }
                        }
                    }
                    if (foundName && !names.includes(foundName)) {
                        names.push(foundName);
                    }
                }
            }

            // Method 2: Raw 2D array parsing fallback (for single-column or unheadered sheets)
            if (names.length === 0) {
                const rawRows = xlsx.utils.sheet_to_json(worksheet, { header: 1 });
                const skipKeywords = ['student name', 'name', 'student', 'students', 'participant', 'participants', 's.no', 'sno', 'no', '#', 'sl no', 'serial no'];
                for (const row of rawRows) {
                    if (!Array.isArray(row)) continue;
                    for (const cell of row) {
                        if (cell !== undefined && cell !== null) {
                            const val = String(cell).trim();
                            if (val && !skipKeywords.includes(val.toLowerCase()) && isNaN(val) && val.length > 1) {
                                if (!names.includes(val)) {
                                    names.push(val);
                                }
                                break;
                            }
                        }
                    }
                }
            }

            if (names.length > 0) {
                return { success: true, count: names.length, names };
            }
            return { success: false, error: 'No valid student names found in the Excel sheet.' };
        } catch (err) {
            console.error('[WordsLoader] Error parsing Students Excel:', err);
            return { success: false, error: err.message };
        }
    }
}

module.exports = new WordsLoader();
