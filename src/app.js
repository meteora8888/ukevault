/* UkeVault app. SITE_CONFIG is written into each page by scripts/build.mjs,
   SONG_DATABASE comes from assets/songs.js (built from src/songs.json). */
const SITE_CONFIG = window.SITE_CONFIG;
const SONG_DATABASE = window.SONG_DATABASE;
const ADS_ENABLED = Boolean(SITE_CONFIG.adsenseClient);
const ADMIN_MODE = new URLSearchParams(window.location.search).has('admin');

function songPath(slug) {
    return `${SITE_CONFIG.basePath}/tabs/${slug}/`;
}

const BEAT_CYCLE_OPTIONS = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 4.0, 5.0];
const STRINGS = ['A', 'E', 'C', 'G'];
const BASE_FREQS = { G: 392.00, C: 261.63, E: 329.63, A: 440.00 };
const BASE_MIDI = { G: 67, C: 60, E: 64, A: 69 };
const STRUM_ORDER = ['G', 'C', 'E', 'A'];
const NUM_FRETS = 10;
const INLAY_FRETS = [5, 7, 10];
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

let currentSong = SONG_DATABASE[0];
let SONG_PARTS = [];
let FLAT_STEPS = [];
let catalogFilter = { query: '', difficulty: 'all' };

function midiToNoteName(midi) {
    const rounded = Math.round(midi);
    return `${NOTE_NAMES[((rounded % 12) + 12) % 12]}${Math.floor(rounded / 12) - 1}`;
}

function getStepTargetMidis(notesObj) {
    return Object.entries(notesObj).map(([str, fret]) => ({
        str,
        fret,
        midi: BASE_MIDI[str] + fret,
        label: `${midiToNoteName(BASE_MIDI[str] + fret)} (${str}:${fret})`
    }));
}

function cloneSongParts(song) {
    return song.parts.map((part, idx) => ({
        id: idx,
        title: part.title,
        subtitle: part.subtitle || '',
        steps: part.steps.map(s => ({
            notes: { ...s.notes },
            beats: s.beats,
            lyric: s.lyric || '·'
        }))
    }));
}

function rebuildFlatSteps() {
    FLAT_STEPS = [];
    let cumulativeBeat = currentSong.initialBeatOffset || 0;
    SONG_PARTS.forEach((part, partIndex) => {
        part.startIndex = FLAT_STEPS.length;
        part.steps.forEach((step, stepIndexInPart) => {
            const startBeat = cumulativeBeat;
            const endBeat = +(cumulativeBeat + step.beats).toFixed(4);
            const endsOnBarline = Math.abs(endBeat % 4) < 0.001 && stepIndexInPart < part.steps.length - 1;
            FLAT_STEPS.push({
                globalIndex: FLAT_STEPS.length,
                partIndex,
                stepIndexInPart,
                notes: step.notes,
                beats: step.beats,
                lyric: step.lyric,
                startBeat,
                endBeat,
                endsOnBarline
            });
            cumulativeBeat = endBeat;
        });
        part.endIndex = FLAT_STEPS.length - 1;
    });
}

/**
 * =====================================================================
 * 3. DYNAMIC SEO ENGINE (Meta Tags, URL Hash & JSON-LD Schema)
 * =====================================================================
 */
function updateSeoForSong(song, historyMode) {
    const pageUrl = `${SITE_CONFIG.siteUrl}/tabs/${song.slug}/`;
    const fullTitle = `${song.title} Ukulele Tab | UkeVault Interactive Tabs`;

    document.title = fullTitle;
    document.getElementById('seoDescription').setAttribute('content', song.seoDescription);
    document.getElementById('seoCanonical').setAttribute('href', pageUrl);
    document.getElementById('ogTitle').setAttribute('content', fullTitle);
    document.getElementById('ogDescription').setAttribute('content', song.seoDescription);
    document.getElementById('ogUrl').setAttribute('content', pageUrl);
    document.getElementById('twTitle').setAttribute('content', fullTitle);
    document.getElementById('twDescription').setAttribute('content', song.seoDescription);

    document.getElementById('breadcrumbSongTitle').textContent = song.title;
    document.getElementById('songTitleHeading').textContent = song.title;
    document.getElementById('songMetaLine').innerHTML = `
        <span><strong>Artist:</strong> ${song.artist}</span>
        <span class="text-stone-300">•</span>
        <span><strong>Tuning:</strong> ${song.tuning}</span>
        <span class="text-stone-300">•</span>
        <span><strong>Difficulty:</strong> ${song.difficulty}</span>
        <span class="text-stone-300">•</span>
        <span><strong>Tempo:</strong> ${song.defaultBpm} BPM</span>
    `;
    document.getElementById('seoGuideHeading').textContent = `How to Play ${song.title} on Ukulele`;

    // Update JSON-LD Structured Data
    const schemaData = {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "MusicComposition",
                "name": song.title,
                "composer": { "@type": "Person", "name": song.artist },
                "instrument": `Ukulele (${song.tuning})`,
                "url": pageUrl
            },
            {
                "@type": "BreadcrumbList",
                "itemListElement": [
                    { "@type": "ListItem", "position": 1, "name": "Home", "item": `${SITE_CONFIG.siteUrl}/` },
                    { "@type": "ListItem", "position": 2, "name": "Ukulele Tabs", "item": `${SITE_CONFIG.siteUrl}/#song-library` },
                    { "@type": "ListItem", "position": 3, "name": song.title, "item": pageUrl }
                ]
            }
        ]
    };
    document.getElementById('seoSchema').textContent = JSON.stringify(schemaData);

    // Each song has its own static page (built by scripts/build.mjs), so switching
    // songs in place moves the URL to that page.
    try {
        if (historyMode === 'push') history.pushState({ slug: song.slug }, '', songPath(song.slug));
        else if (historyMode === 'replace') history.replaceState({ slug: song.slug }, '', songPath(song.slug));
    } catch (_) {}
}

/**
 * =====================================================================
 * 4. WEB AUDIO UKULELE SYNTHESIZER
 * =====================================================================
 */
let audioCtx = null;

function ensureAudioContext() {
    if (!audioCtx) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        audioCtx = new AudioContextClass();
    }
    if (audioCtx.state === 'suspended') {
        audioCtx.resume();
    }
}

function playUkeNote(stringName, fret, delaySec = 0, durationSec = 0.8) {
    try {
        ensureAudioContext();
        const now = audioCtx.currentTime + delaySec;
        const freq = BASE_FREQS[stringName] * Math.pow(2, fret / 12);
        const sustainTail = Math.max(0.65, Math.min(durationSec * 1.15, 3.4));
        const midDecay = Math.min(sustainTail * 0.45, 1.1);

        const masterGain = audioCtx.createGain();
        masterGain.gain.setValueAtTime(0.0001, now);
        masterGain.gain.linearRampToValueAtTime(0.32, now + 0.008);
        masterGain.gain.exponentialRampToValueAtTime(0.11, now + midDecay);
        masterGain.gain.exponentialRampToValueAtTime(0.0001, now + sustainTail);

        const filter = audioCtx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(Math.min(freq * 6, 4800), now);
        filter.frequency.exponentialRampToValueAtTime(Math.max(freq * 1.5, 520), now + midDecay);
        filter.Q.value = 1.1;

        const osc1 = audioCtx.createOscillator();
        osc1.type = 'triangle';
        osc1.frequency.setValueAtTime(freq, now);

        const osc2 = audioCtx.createOscillator();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(freq, now);
        const osc2Gain = audioCtx.createGain();
        osc2Gain.gain.value = 0.45;

        const osc3 = audioCtx.createOscillator();
        osc3.type = 'triangle';
        osc3.frequency.setValueAtTime(freq * 2, now);
        const osc3Gain = audioCtx.createGain();
        osc3Gain.gain.setValueAtTime(0.18, now);
        osc3Gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

        osc1.connect(filter);
        osc2.connect(osc2Gain);
        osc2Gain.connect(filter);
        osc3.connect(osc3Gain);
        osc3Gain.connect(filter);

        filter.connect(masterGain);
        masterGain.connect(audioCtx.destination);

        osc1.start(now);
        osc2.start(now);
        osc3.start(now);
        const stopTime = now + sustainTail + 0.05;
        osc1.stop(stopTime);
        osc2.stop(stopTime);
        osc3.stop(stopTime);
    } catch (err) {
        console.error('Audio synthesis error:', err);
    }
}

function playStepNotes(notesObj, durationSec = 0.8) {
    STRUM_ORDER.filter(s => notesObj[s] !== undefined).forEach((str, idx) => {
        playUkeNote(str, notesObj[str], idx * 0.018, durationSec);
    });
}

function playMetronomeClick(accent = false, delaySec = 0) {
    try {
        ensureAudioContext();
        const now = audioCtx.currentTime + delaySec;
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(accent ? 1150 : 780, now);
        osc.frequency.exponentialRampToValueAtTime(300, now + 0.03);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(accent ? 0.13 : 0.07, now + 0.002);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.05);
    } catch (_) {}
}

/**
 * =====================================================================
 * 5. APPLICATION STATE & DOM REFERENCES
 * =====================================================================
 */
const state = {
    isPlaying: false,
    currentIndex: 0,
    baseBpm: 88,
    speedMultiplier: 1,
    section: 'all',
    loop: true,
    metronome: false,
    showLyrics: true,
    editTiming: false,
    timingModified: false,
    timerId: null
};

const micState = {
    active: false,
    waitMode: true,            // false = Play Along (timed)
    sensitivity: 3.0,
    headphones: false,         // keep playback audible while listening
    offsetMs: 0,               // user timing calibration
    grades: new Map(),         // step index -> perfect|good|early|late|wrong|missed
    events: [],                // play-along: { id, index, time, graded }
    eventSeq: 0,
    ignoreUntil: 0,            // ctx time: our own synth is sounding, ignore strikes
    lastLateOffsets: [],       // offsets of correct strikes, for the calibration hint
    lastEvent: null,           // most recent step start, kept after it leaves `events`
};

// Shared microphone input (used by Mic Practice and the Tuner)
const mic = {
    stream: null, source: null, gain: null, analyser: null, worklet: null,
    users: new Set(), timeBuf: null, freqBuf: null, onStrike: null,
};
const LISTEN = {
    fftSize: 4096,
    analyseAfterMs: 100,       // spectrum taken this long after a strike (see scripts/test-listen.mjs)
    assignWindowMs: 380,       // a strike further than this from any step start is ignored
};

const fretboardGrid = document.getElementById('fretboardGrid');
const fretNumbersRow = document.getElementById('fretNumbersRow');
const tabSheetContainer = document.getElementById('tabSheetContainer');
const currentNoteBadge = document.getElementById('currentNoteBadge');
const progressIndicator = document.getElementById('progressIndicator');
const karaokeBanner = document.getElementById('karaokeBanner');
const karaokePartTag = document.getElementById('karaokePartTag');
const karaokeLine = document.getElementById('karaokeLine');
const currentBeatBadge = document.getElementById('currentBeatBadge');

const playPauseBtn = document.getElementById('playPauseBtn');
const playIcon = document.getElementById('playIcon');
const pauseIcon = document.getElementById('pauseIcon');
const playPauseLabel = document.getElementById('playPauseLabel');
const resetBtn = document.getElementById('resetBtn');
const stepBackBtn = document.getElementById('stepBackBtn');
const stepFwdBtn = document.getElementById('stepFwdBtn');
const bpmSlider = document.getElementById('bpmSlider');
const bpmDisplay = document.getElementById('bpmDisplay');
const speedBtns = document.querySelectorAll('.speed-btn');
const sectionSelect = document.getElementById('sectionSelect');
const loopBtn = document.getElementById('loopBtn');
const loopStateText = document.getElementById('loopStateText');
const metroBtn = document.getElementById('metroBtn');
const metroStateText = document.getElementById('metroStateText');
const lyricsToggleBtn = document.getElementById('lyricsToggleBtn');
const lyricsStateText = document.getElementById('lyricsStateText');
const editTimingBtn = document.getElementById('editTimingBtn');
const resetTimingBtn = document.getElementById('resetTimingBtn');
const printBtn = document.getElementById('printBtn');

const micPracticeBtn = document.getElementById('micPracticeBtn');
const micStateText = document.getElementById('micStateText');
const micPanel = document.getElementById('micPanel');
const micStatusMsg = document.getElementById('micStatusMsg');
const micWaitModeBtn = document.getElementById('micWaitModeBtn');
const micPlayAlongBtn = document.getElementById('micPlayAlongBtn');
const micSkipBtn = document.getElementById('micSkipBtn');
const micClearHitsBtn = document.getElementById('micClearHitsBtn');
const micStats = document.getElementById('micStats');
const micTargetNote = document.getElementById('micTargetNote');
const micHeardNote = document.getElementById('micHeardNote');
const micCentsDisplay = document.getElementById('micCentsDisplay');
const micFeedbackBadge = document.getElementById('micFeedbackBadge');
const micLevelBar = document.getElementById('micLevelBar');
const micSensSlider = document.getElementById('micSensSlider');
const micSensValue = document.getElementById('micSensValue');
const micHeadphonesToggle = document.getElementById('micHeadphonesToggle');
const micOffsetSlider = document.getElementById('micOffsetSlider');
const micOffsetValue = document.getElementById('micOffsetValue');
const micAvgOffset = document.getElementById('micAvgOffset');
const tunerBtn = document.getElementById('tunerBtn');
const tunerStateText = document.getElementById('tunerStateText');
const tunerPanel = document.getElementById('tunerPanel');

function getActiveRange() {
    if (state.section === 'all') {
        return { start: 0, end: FLAT_STEPS.length - 1 };
    }
    const part = SONG_PARTS[Number(state.section)];
    return part ? { start: part.startIndex, end: part.endIndex } : { start: 0, end: FLAT_STEPS.length - 1 };
}

function getSecondsPerBeat() {
    return 60 / (state.baseBpm * state.speedMultiplier);
}

function getStepDurationSec(step) {
    return step.beats * getSecondsPerBeat();
}

/**
 * =====================================================================
 * 6. SONG CATALOG RENDERER & SONG LOADER
 * =====================================================================
 */
function renderSongCatalog() {
    const listEl = document.getElementById('songCatalogList');
    const countBadge = document.getElementById('songCountBadge');
    const q = catalogFilter.query.trim().toLowerCase();

    const filtered = SONG_DATABASE.filter(song => {
        const matchesDiff = catalogFilter.difficulty === 'all' || song.difficulty === catalogFilter.difficulty;
        const matchesQuery = !q || song.title.toLowerCase().includes(q) || song.artist.toLowerCase().includes(q);
        return matchesDiff && matchesQuery;
    });

    countBadge.textContent = `${filtered.length} song${filtered.length === 1 ? '' : 's'}`;
    listEl.innerHTML = '';

    if (filtered.length === 0) {
        listEl.innerHTML = `<div class="col-span-full text-xs text-stone-500 py-3 text-center">No matching songs in database.</div>`;
        return;
    }

    filtered.forEach(song => {
        const isSelected = song.slug === currentSong.slug;
        const btn = document.createElement('a');
        btn.href = songPath(song.slug);
        btn.className = `text-left p-3 rounded-xl border transition flex flex-col justify-between gap-1.5 ${
            isSelected
                ? 'bg-crimson-50 border-crimson-400 ring-1 ring-crimson-400/50 shadow-2xs'
                : 'bg-parchment/40 border-stone-200 hover:border-stone-300 hover:bg-parchment/80'
        }`;
        btn.innerHTML = `
            <div class="flex items-start justify-between gap-2">
                <span class="font-bold text-xs sm:text-sm ${isSelected ? 'text-crimson-800' : 'text-stone-800'} line-clamp-1">${song.title}</span>
                <span class="shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    song.difficulty === 'Beginner' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                }">${song.difficulty}</span>
            </div>
            <div class="flex items-center justify-between text-[11px] text-stone-500">
                <span class="truncate">${song.artist}</span>
                <span class="font-mono shrink-0 ml-2">${song.defaultBpm} BPM</span>
            </div>
        `;
        btn.addEventListener('click', (e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // let new-tab clicks through
            e.preventDefault();
            if (song.slug !== currentSong.slug) loadSongBySlug(song.slug);
        });
        listEl.appendChild(btn);
    });
}

function loadSongBySlug(slug, { historyMode = 'push', updateSeo = true } = {}) {
    const found = SONG_DATABASE.find(s => s.slug === slug) || SONG_DATABASE[0];
    stopPlayback();
    currentSong = found;
    SONG_PARTS = cloneSongParts(currentSong);
    rebuildFlatSteps();

    state.currentIndex = 0;
    state.baseBpm = currentSong.defaultBpm;
    state.section = 'all';
    state.timingModified = false;
    resetGrades();

    bpmSlider.value = state.baseBpm;
    bpmDisplay.textContent = `${state.baseBpm} BPM`;
    resetTimingBtn.classList.add('hidden');

    // Rebuild section selector dropdown
    sectionSelect.innerHTML = '<option value="all">Full Song</option>';
    SONG_PARTS.forEach((p, idx) => {
        const opt = document.createElement('option');
        opt.value = String(idx);
        opt.textContent = p.title;
        sectionSelect.appendChild(opt);
    });

    if (updateSeo) updateSeoForSong(currentSong, historyMode);
    renderSongCatalog();
    renderTabSheet();
    updateVisualSelection(0, false);
    if (micState.active) updateMicTargetDisplay();
}

/**
 * =====================================================================
 * 7. FRETBOARD & PROPORTIONAL TAB SHEET RENDERING (WITH IN-FEED ADS)
 * =====================================================================
 */
function renderFretboard() {
    const colTemplate = '56px repeat(10, minmax(0, 1fr))';
    fretboardGrid.style.display = 'grid';
    fretboardGrid.style.gridTemplateColumns = colTemplate;
    fretNumbersRow.style.gridTemplateColumns = colTemplate;
    fretboardGrid.innerHTML = '';
    fretNumbersRow.innerHTML = '';

    STRINGS.forEach((strName, rowIdx) => {
        const thickness = { A: 1.5, E: 2.2, C: 3, G: 2 }[strName];
        for (let fret = 0; fret <= NUM_FRETS; fret++) {
            const cell = document.createElement('button');
            cell.type = 'button';
            cell.dataset.string = strName;
            cell.dataset.fret = fret;
            cell.className = 'fret-cell relative h-10 sm:h-11 flex items-center justify-center focus:outline-none group cursor-pointer';
            if (fret === 0) cell.classList.add('bg-black/30');

            const wire = document.createElement('div');
            wire.className = fret === 0
                ? 'fret-nut absolute right-0 top-0 bottom-0 w-2 z-10 pointer-events-none'
                : 'fret-wire absolute right-0 top-0 bottom-0 w-[3px] z-10 pointer-events-none';
            cell.appendChild(wire);

            if (rowIdx === 1 && INLAY_FRETS.includes(fret)) {
                const inlay = document.createElement('div');
                inlay.className = 'absolute bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2 w-3.5 h-3.5 rounded-full bg-amber-100/80 shadow-inner pointer-events-none z-0';
                cell.appendChild(inlay);
            }

            const stringEl = document.createElement('div');
            stringEl.className = 'string-line absolute left-0 right-0 top-1/2 -translate-y-1/2 pointer-events-none z-10';
            stringEl.style.height = `${thickness}px`;
            cell.appendChild(stringEl);

            if (fret === 0) {
                const lbl = document.createElement('span');
                lbl.textContent = strName;
                lbl.className = 'relative z-20 font-mono text-xs font-bold text-amber-100/90 bg-wood-dark/90 px-1.5 py-0.5 rounded shadow pointer-events-none';
                cell.appendChild(lbl);
            }

            const dot = document.createElement('div');
            dot.className = 'finger-dot hidden absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full items-center justify-center font-mono text-xs font-bold text-white z-30 pointer-events-none';
            dot.textContent = fret;
            cell.appendChild(dot);

            cell.addEventListener('click', () => {
                playUkeNote(strName, fret, 0, 1.0);
                dot.classList.remove('hidden', 'bg-crimson-600', 'finger-dot-active');
                dot.classList.add('flex', 'bg-gold-500', 'finger-dot-manual');
                currentNoteBadge.textContent = `Plucked: ${strName}:${fret}`;
                clearTimeout(cell._flashTimeout);
                cell._flashTimeout = setTimeout(() => {
                    highlightFretboard(FLAT_STEPS[state.currentIndex].notes);
                }, 360);
            });

            fretboardGrid.appendChild(cell);
        }
    });

    for (let fret = 0; fret <= NUM_FRETS; fret++) {
        const numEl = document.createElement('div');
        numEl.textContent = fret === 0 ? 'Open' : fret;
        if (INLAY_FRETS.includes(fret)) numEl.className = 'text-gold-700 font-bold';
        fretNumbersRow.appendChild(numEl);
    }
}

function highlightFretboard(notesObj) {
    fretboardGrid.querySelectorAll('.finger-dot').forEach(dot => {
        dot.classList.add('hidden');
        dot.classList.remove('flex', 'bg-crimson-600', 'bg-gold-500', 'finger-dot-active', 'finger-dot-manual');
    });

    const labels = [];
    STRINGS.forEach(str => {
        if (notesObj[str] !== undefined) {
            const fret = notesObj[str];
            labels.push(`${str}:${fret}`);
            const cell = fretboardGrid.querySelector(`.fret-cell[data-string="${str}"][data-fret="${fret}"]`);
            if (cell) {
                const dot = cell.querySelector('.finger-dot');
                dot.classList.remove('hidden');
                dot.classList.add('flex', 'bg-crimson-600', 'finger-dot-active');
            }
        }
    });
    currentNoteBadge.textContent = labels.length ? labels.join(' + ') : 'Rest';
}

function updateKaraokeBanner(stepData) {
    if (!state.showLyrics) {
        karaokeBanner.classList.add('hidden');
        return;
    }
    karaokeBanner.classList.remove('hidden');
    const part = SONG_PARTS[stepData.partIndex];
    karaokePartTag.textContent = part.title;
    currentBeatBadge.textContent = `${stepData.beats}b`;

    karaokeLine.innerHTML = '';
    part.steps.forEach((s, idx) => {
        const span = document.createElement('span');
        const isActive = idx === stepData.stepIndexInPart;
        span.textContent = s.lyric;
        span.className = isActive
            ? 'px-2 py-0.5 rounded-lg bg-crimson-600 text-white font-bold shadow-sm transition-all scale-105'
            : (idx < stepData.stepIndexInPart ? 'text-crimson-700/70' : 'text-stone-500');
        karaokeLine.appendChild(span);
    });
}

function renderTabSheet() {
    tabSheetContainer.innerHTML = '';

    SONG_PARTS.forEach((part, partIdx) => {
        const card = document.createElement('div');
        card.className = 'tab-card bg-white rounded-2xl border border-stone-200/80 shadow-sm p-4 transition-all';

        const header = document.createElement('div');
        header.className = 'flex flex-wrap items-center justify-between gap-2 mb-3';
        header.innerHTML = `
            <div class="flex flex-wrap items-baseline gap-2">
                <h3 class="font-bold text-stone-800 text-sm sm:text-base">${part.title}</h3>
                <span class="text-xs text-stone-400 font-medium">${part.subtitle}</span>
            </div>
            <button data-play-part="${part.id}" class="no-print text-xs font-semibold text-crimson-700 hover:text-crimson-800 bg-crimson-50 hover:bg-crimson-100 px-2.5 py-1 rounded-lg transition">
                Practice Part
            </button>
        `;
        card.appendChild(header);

        const staffWrapper = document.createElement('div');
        staffWrapper.className = 'overflow-x-auto no-scrollbar pb-1';
        const staff = document.createElement('div');
        staff.className = 'flex items-stretch min-w-full bg-parchment/45 rounded-xl p-2.5 border border-stone-200/60';

        const labelCol = document.createElement('div');
        labelCol.className = 'flex flex-col pr-2.5 mr-1 border-r-2 border-stone-400/70 select-none shrink-0';
        STRINGS.forEach(s => {
            const el = document.createElement('div');
            el.className = 'h-7 flex items-center justify-center font-mono text-xs font-bold text-stone-600';
            el.textContent = s;
            labelCol.appendChild(el);
        });
        if (state.showLyrics) {
            const sp = document.createElement('div');
            sp.className = 'h-6 flex items-center justify-center text-[10px] text-stone-400 mt-1';
            sp.textContent = '♪';
            labelCol.appendChild(sp);
        }
        if (state.editTiming) {
            const sp = document.createElement('div');
            sp.className = 'h-6 flex items-center justify-center text-[10px] font-mono text-stone-400 mt-1';
            sp.textContent = 'b';
            labelCol.appendChild(sp);
        }
        staff.appendChild(labelCol);

        const colsContainer = document.createElement('div');
        colsContainer.className = 'flex flex-1 items-stretch';

        part.steps.forEach((step, localIdx) => {
            const globalIdx = part.startIndex + localIdx;
            const flatStep = FLAT_STEPS[globalIdx];
            const grade = GRADE_STYLE[micState.grades.get(globalIdx)];

            const colWrapper = document.createElement('div');
            colWrapper.dataset.globalIndex = globalIdx;
            const minWidthPx = Math.max(40, Math.round(step.beats * 52));
            colWrapper.style.flex = `${step.beats} 0 ${minWidthPx}px`;
            colWrapper.className = `tab-col relative flex flex-col rounded-lg py-0.5 transition-colors hover:bg-gold-100/60 cursor-pointer overflow-hidden ${flatStep.endsOnBarline ? 'barline-right' : ''} ${grade ? grade.col : ''}`;

            const playhead = document.createElement('div');
            playhead.className = 'note-playhead-bar hidden';
            colWrapper.appendChild(playhead);

            STRINGS.forEach(strName => {
                const row = document.createElement('div');
                row.className = 'tab-string-bg h-7 flex items-center justify-start pl-2 relative z-10';
                if (step.notes[strName] !== undefined) {
                    const num = document.createElement('span');
                    num.className = `tab-num relative z-10 font-mono text-xs sm:text-sm font-bold px-1.5 py-0.5 rounded leading-none ${grade ? grade.num : 'text-stone-800 bg-parchment/95'}`;
                    num.textContent = step.notes[strName];
                    row.appendChild(num);
                }
                colWrapper.appendChild(row);
            });

            if (state.showLyrics) {
                const lyricEl = document.createElement('div');
                lyricEl.className = `tab-lyric relative z-10 h-6 flex items-center justify-start pl-1.5 pr-1 mt-1 text-xs whitespace-nowrap truncate ${grade ? grade.lyric + ' font-semibold' : 'font-medium text-stone-600'}`;
                lyricEl.textContent = step.lyric;
                colWrapper.appendChild(lyricEl);
            }

            if (state.editTiming) {
                const badgeRow = document.createElement('div');
                badgeRow.className = 'relative z-20 h-6 flex items-center justify-start pl-1.5 mt-1 no-print';
                const badgeBtn = document.createElement('button');
                badgeBtn.type = 'button';
                badgeBtn.textContent = `${step.beats}b`;
                badgeBtn.className = 'px-1.5 py-0.5 rounded bg-gold-100 hover:bg-amber-200 text-gold-700 font-mono text-[10px] font-bold border border-amber-300';
                badgeBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const currIdx = BEAT_CYCLE_OPTIONS.indexOf(step.beats);
                    step.beats = BEAT_CYCLE_OPTIONS[(currIdx + 1) % BEAT_CYCLE_OPTIONS.length];
                    state.timingModified = true;
                    resetTimingBtn.classList.remove('hidden');
                    rebuildFlatSteps();
                    renderTabSheet();
                    updateVisualSelection(state.currentIndex, false);
                });
                badgeRow.appendChild(badgeBtn);
                colWrapper.appendChild(badgeRow);
            }

            colWrapper.addEventListener('click', () => jumpToStep(globalIdx, true));
            colsContainer.appendChild(colWrapper);
        });

        staff.appendChild(colsContainer);
        staffWrapper.appendChild(staff);
        card.appendChild(staffWrapper);
        tabSheetContainer.appendChild(card);

        // Automatically inject an In-Feed Ad banner after every N parts
        if (ADS_ENABLED && SITE_CONFIG.adSlots['in-feed'] && (partIdx + 1) % SITE_CONFIG.inFeedAdEveryNParts === 0 && partIdx < SONG_PARTS.length - 1) {
            const adDiv = document.createElement('div');
            adDiv.dataset.adPosition = 'in-feed';
            adDiv.className = 'no-print ad-slot-frame min-h-[90px] rounded-2xl border border-dashed border-stone-300 flex flex-col items-center justify-center p-3 text-center';
            adDiv.innerHTML = `
                <span class="text-[10px] font-bold uppercase tracking-widest text-stone-400">Advertisement • In-Feed Tab Unit #${Math.floor((partIdx + 1) / SITE_CONFIG.inFeedAdEveryNParts)}</span>
                <span class="text-xs text-stone-500 mt-0.5">Fluid in-article banner (728×90 / 300×250)</span>
            `;
            tabSheetContainer.appendChild(adDiv);
            fillAdSlot(adDiv);
        }
    });

    document.querySelectorAll('[data-play-part]').forEach(btn => {
        btn.addEventListener('click', () => {
            sectionSelect.value = btn.dataset.playPart;
            state.section = btn.dataset.playPart;
            jumpToStep(getActiveRange().start, false);
            startPlayback();
        });
    });
}

function updateVisualSelection(index, animatePlayhead = false) {
    document.querySelectorAll('.tab-col-active').forEach(el => {
        el.classList.remove('tab-col-active', 'ring-2', 'ring-crimson-500/80', 'bg-crimson-50/40');
        paintGrade(el, Number(el.dataset.globalIndex));
        const bar = el.querySelector('.note-playhead-bar');
        if (bar) {
            bar.classList.add('hidden');
            bar.style.transition = 'none';
            bar.style.width = '0%';
        }
    });

    const stepData = FLAT_STEPS[index];
    if (!stepData) return;
    const activeCol = document.querySelector(`.tab-col[data-global-index="${index}"]`);
    if (activeCol) {
        clearGradeClasses(activeCol);
        activeCol.classList.add('tab-col-active', 'ring-2', 'ring-crimson-500/80', 'bg-crimson-50/40');
        activeCol.querySelectorAll('.tab-num').forEach(n => n.classList.add('bg-crimson-600', 'text-white'));
        const lyric = activeCol.querySelector('.tab-lyric');
        if (lyric) lyric.classList.add('text-crimson-700', 'font-bold');
        const bar = activeCol.querySelector('.note-playhead-bar');
        if (bar && animatePlayhead) {
            const durationMs = getStepDurationSec(stepData) * 1000;
            bar.classList.remove('hidden');
            bar.style.transition = 'none';
            bar.style.width = '0%';
            void bar.offsetWidth;
            bar.style.transition = `width ${durationMs}ms linear`;
            bar.style.width = '100%';
        }
    }

    highlightFretboard(stepData.notes);
    updateKaraokeBanner(stepData);
    progressIndicator.textContent = `Part ${stepData.partIndex + 1} • Note ${index + 1} / ${FLAT_STEPS.length} (${stepData.beats}b)`;
}

/**
 * =====================================================================
 * 8. MICROPHONE: STRIKE DETECTION, NOTE/CHORD CHECK, TIMING GRADES, TUNER
 * =====================================================================
 * Analysis lives in listen.js (window.UkeListen, tested by
 * scripts/test-listen.mjs). Strikes come from an AudioWorklet with
 * AudioContext timestamps; LISTEN.analyseAfterMs after each strike the
 * spectrum is checked against the notes the tab expects.
 *
 * Wait Mode: right notes -> green and the tab moves on; wrong -> red flash.
 * Play Along: playback runs; each strike is matched to the nearest step
 * start and graded perfect (blue) / good (green) / early-late (yellow) /
 * wrong (red); steps nobody played become missed (grey).
 */
const GRADE_STYLE = {
    perfect: { col: 'bg-sky-100', num: 'bg-sky-600 text-white', lyric: 'text-sky-800', label: 'Perfect', text: 'text-sky-600' },
    good:    { col: 'bg-emerald-100', num: 'bg-emerald-600 text-white', lyric: 'text-emerald-800', label: 'Good', text: 'text-emerald-600' },
    early:   { col: 'bg-amber-100', num: 'bg-amber-500 text-white', lyric: 'text-amber-800', label: 'Early', text: 'text-amber-600' },
    late:    { col: 'bg-amber-100', num: 'bg-amber-500 text-white', lyric: 'text-amber-800', label: 'Late', text: 'text-amber-600' },
    wrong:   { col: 'bg-red-100', num: 'bg-red-600 text-white', lyric: 'text-red-800', label: 'Wrong notes', text: 'text-red-600' },
    missed:  { col: 'bg-stone-200/70', num: 'bg-stone-400 text-white', lyric: 'text-stone-500', label: 'Missed', text: 'text-stone-500' },
};
const ALL_GRADE_CLASSES = [...new Set(Object.values(GRADE_STYLE).flatMap(g => `${g.col} ${g.num} ${g.lyric}`.split(' ')))];

function clearGradeClasses(col) {
    col.classList.remove(...ALL_GRADE_CLASSES);
    col.querySelectorAll('.tab-num').forEach(n => n.classList.remove(...ALL_GRADE_CLASSES, 'bg-crimson-600', 'text-white', 'bg-parchment/95', 'text-stone-800'));
    const lyric = col.querySelector('.tab-lyric');
    if (lyric) lyric.classList.remove(...ALL_GRADE_CLASSES, 'text-crimson-700', 'font-bold', 'font-semibold', 'text-stone-600', 'font-medium');
}

function paintGrade(col, index) {
    clearGradeClasses(col);
    const g = GRADE_STYLE[micState.grades.get(index)];
    if (g) col.classList.add(...g.col.split(' '));
    col.querySelectorAll('.tab-num').forEach(n => n.classList.add(...(g ? g.num : 'bg-parchment/95 text-stone-800').split(' ')));
    const lyric = col.querySelector('.tab-lyric');
    if (lyric) lyric.classList.add(...(g ? `${g.lyric} font-semibold` : 'text-stone-600 font-medium').split(' '));
}

function setGrade(index, grade) {
    micState.grades.set(index, grade);
    const col = document.querySelector(`.tab-col[data-global-index="${index}"]`);
    if (col && !col.classList.contains('tab-col-active')) paintGrade(col, index);
    else if (col) {
        // keep the active ring, but show the result colour on the column background
        col.classList.remove(...ALL_GRADE_CLASSES, 'bg-crimson-50/40');
        col.classList.add(...GRADE_STYLE[grade].col.split(' '));
    }
    updateMicStats();
}

function resetGrades() {
    micState.grades.clear();
    micState.events = [];
    micState.lastEvent = null;
    micState.lastLateOffsets = [];
    updateMicStats();
}

function updateMicStats() {
    const counts = { perfect: 0, good: 0, early: 0, late: 0, wrong: 0, missed: 0 };
    micState.grades.forEach(g => { counts[g]++; });
    const played = Object.values(counts).reduce((a, b) => a + b, 0);
    if (!played) { micStats.textContent = `0 / ${FLAT_STEPS.length} steps`; return; }
    const score = counts.perfect + counts.good * 0.85 + (counts.early + counts.late) * 0.5;
    micStats.textContent = micState.waitMode
        ? `Correct ${counts.good} / ${FLAT_STEPS.length}`
        : `Perfect ${counts.perfect} · Good ${counts.good} · Early/Late ${counts.early + counts.late} · Wrong ${counts.wrong} · Missed ${counts.missed} — ${Math.round(100 * score / played)}%`;
    const offs = micState.lastLateOffsets;
    if (offs.length >= 4) {
        const avg = Math.round(offs.reduce((a, b) => a + b, 0) / offs.length);
        micAvgOffset.textContent = `Your recent strikes average ${avg > 0 ? '+' : ''}${avg} ms (${avg > 0 ? 'late' : 'early'}).`;
    }
}

function midiListLabel(midis) {
    return [...new Set(midis)].sort((a, b) => a - b).map(midiToNoteName).join(' ') || '—';
}

function updateMicTargetDisplay() {
    const step = FLAT_STEPS[state.currentIndex];
    if (!step) return;
    const midis = getStepTargetMidis(step.notes).map(t => t.midi);
    micTargetNote.textContent = midis.length === 1 ? getStepTargetMidis(step.notes)[0].label : `Chord: ${midiListLabel(midis)}`;
}

// --- the site's own sound must not be graded as the player's strike -----------
// While listening through speakers, playback is muted (the mic would grade
// it); a single note you click while stopped still plays and is ignored.
function speakersAllowed() {
    return !micState.active || micState.headphones || !state.isPlaying;
}
function playStepNotesHeard(notes, durationSec) {
    if (!speakersAllowed()) return;
    playStepNotes(notes, durationSec);
    if (micState.active && !micState.headphones && audioCtx) {
        micState.ignoreUntil = Math.max(micState.ignoreUntil, audioCtx.currentTime + Math.min(durationSec, 1.5) + 0.15);
    }
}

// --- shared microphone input ------------------------------------------------------
async function micAcquire(user) {
    mic.users.add(user);
    if (mic.stream) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Microphone API unavailable in this browser.');
    ensureAudioContext();
    const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    mic.stream = stream;
    mic.source = audioCtx.createMediaStreamSource(stream);
    mic.gain = audioCtx.createGain();
    mic.analyser = audioCtx.createAnalyser();
    mic.analyser.fftSize = LISTEN.fftSize;
    mic.analyser.smoothingTimeConstant = 0;
    mic.timeBuf = new Float32Array(mic.analyser.fftSize);
    mic.freqBuf = new Float32Array(mic.analyser.frequencyBinCount);
    mic.source.connect(mic.gain);
    mic.gain.connect(mic.analyser);
    applySensitivity();

    if (audioCtx.audioWorklet) {
        await audioCtx.audioWorklet.addModule(`${SITE_CONFIG.basePath}/assets/onset-worklet.js?v=${SITE_CONFIG.version}`);
        mic.worklet = new AudioWorkletNode(audioCtx, 'uke-onset', { numberOfOutputs: 0 });
        mic.gain.connect(mic.worklet);
        mic.worklet.port.onmessage = (e) => {
            if (e.data.type === 'onset' && mic.onStrike) mic.onStrike(e.data.time);
            else if (e.data.type === 'level') micLevelBar.style.width = `${Math.min(100, Math.round(e.data.peak * 140))}%`;
        };
        applySensitivity();
    } else {
        throw new Error('This browser has no AudioWorklet support; use a current Chrome, Edge, Firefox or Safari.');
    }
}

function micRelease(user) {
    mic.users.delete(user);
    if (mic.users.size || !mic.stream) return;
    try { mic.source.disconnect(); mic.gain.disconnect(); } catch (_) {}
    if (mic.worklet) { mic.worklet.port.onmessage = null; try { mic.worklet.disconnect(); } catch (_) {} }
    mic.stream.getTracks().forEach(t => t.stop());
    Object.assign(mic, { stream: null, source: null, gain: null, analyser: null, worklet: null });
}

function applySensitivity() {
    if (mic.gain) mic.gain.gain.value = micState.sensitivity;
    // higher sensitivity = lower strike gate (dB of treble-weighted energy)
    if (mic.worklet) mic.worklet.port.postMessage({ gateDb: -48 - micState.sensitivity * 4 });
}

// --- strikes ------------------------------------------------------------------------
function onStrike(strikeTime) {
    if (!micState.active || strikeTime < micState.ignoreUntil) return;
    const due = (strikeTime + LISTEN.analyseAfterMs / 1000 - audioCtx.currentTime) * 1000;
    setTimeout(() => analyseStrike(strikeTime), Math.max(0, due + 5));
}

function checkStep(index) {
    const step = FLAT_STEPS[index];
    const targets = getStepTargetMidis(step.notes).map(x => x.midi);
    const prev = FLAT_STEPS[index - 1];
    const ringing = prev ? getStepTargetMidis(prev.notes).map(x => x.midi) : [];
    return UkeListen.matchNotes(mic.freqBuf, audioCtx.sampleRate, targets, { ringingMidis: ringing });
}

// Upcoming step in play-along: a strike can come a little before it starts.
function nextStepIndex(index) {
    const { start, end } = getActiveRange();
    if (index < end) return index + 1;
    return state.loop ? start : -1;
}

function analyseStrike(strikeTime) {
    if (!micState.active || !mic.analyser) return;
    mic.analyser.getFloatFrequencyData(mic.freqBuf);
    const timed = !micState.waitMode && state.isPlaying;

    let index, event = null, offsetMs = 0, r;
    if (!timed) {
        index = state.currentIndex;
        r = checkStep(index);
    } else {
        // Candidates: steps that started recently and are not graded yet, plus
        // the next step (early strike). Among the two nearest, the one whose
        // notes match wins; otherwise the nearest one is graded wrong.
        const t = strikeTime - micState.offsetMs / 1000;
        const cands = micState.events.filter(ev => !ev.graded).map(ev => ({ ev, d: (t - ev.time) * 1000 }));
        const last = micState.events[micState.events.length - 1] || micState.lastEvent;
        if (last) {
            const ni = nextStepIndex(last.index);
            if (ni >= 0) {
                const startsAt = last.time + getStepDurationSec(FLAT_STEPS[last.index]);
                cands.push({ ev: { id: ++micState.eventSeq, index: ni, time: startsAt, graded: false, early: true }, d: (t - startsAt) * 1000 });
            }
        }
        const near = cands.filter(c => Math.abs(c.d) <= LISTEN.assignWindowMs).sort((a, b) => Math.abs(a.d) - Math.abs(b.d)).slice(0, 2);
        if (!near.length) return;
        let pick = near[0];
        r = checkStep(pick.ev.index);
        if (r.verdict !== 'match' && near[1]) {
            const r2 = checkStep(near[1].ev.index);
            if (r2.verdict === 'match') { pick = near[1]; r = r2; }
        }
        event = pick.ev;
        index = event.index;
        offsetMs = pick.d;
        if (event.early) {
            delete event.early;
            micState.events.push(event);   // recordStepStart will adopt it
        }
    }
    if (r.verdict === 'silent') return;

    micHeardNote.textContent = midiListLabel(r.present.concat(r.extra));
    micCentsDisplay.textContent = timed ? `${offsetMs > 0 ? '+' : ''}${Math.round(offsetMs)} ms` : '';

    let grade;
    if (r.verdict !== 'match') grade = 'wrong';
    else if (!timed) grade = 'good';
    else {
        grade = UkeListen.gradeTiming(offsetMs);
        micState.lastLateOffsets.push(Math.round(offsetMs));
        if (micState.lastLateOffsets.length > 12) micState.lastLateOffsets.shift();
    }

    const style = GRADE_STYLE[grade];
    micHeardNote.className = `font-mono text-base sm:text-lg font-bold ${style.text}`;
    micFeedbackBadge.textContent = grade === 'wrong' && r.missing.length ? `Wrong — missing ${midiListLabel(r.missing)}` : style.label;
    micFeedbackBadge.className = `normal-case font-sans text-xs font-bold ${style.text}`;

    if (event) {
        event.graded = true;
        setGrade(index, grade);
        return;
    }
    // Wait Mode
    if (grade === 'wrong') {
        flashWrong(index);
        return;
    }
    setGrade(index, 'good');
    const nextIdx = nextStepIndex(state.currentIndex);
    if (nextIdx >= 0 && nextIdx !== state.currentIndex) jumpToStep(nextIdx, false);
}

function flashWrong(index) {
    const col = document.querySelector(`.tab-col[data-global-index="${index}"]`);
    if (!col) return;
    col.classList.add('bg-red-100');
    setTimeout(() => col.classList.remove('bg-red-100'), 550);
}

// play-along bookkeeping: when each step started, and which ones nobody played
function recordStepStart(index) {
    const audibleAt = audioCtx.currentTime + (micState.headphones ? (audioCtx.outputLatency || audioCtx.baseLatency || 0) : 0);
    // an early strike may already have created this step's event
    const adopted = micState.events.find(ev => ev.index === index && Math.abs(ev.time - audibleAt) < 0.12);
    if (!adopted) micState.events.push({ id: ++micState.eventSeq, index, time: audibleAt, graded: false });
    micState.lastEvent = adopted || micState.events[micState.events.length - 1];
    finalizeMissed(false);
}

function finalizeMissed(all) {
    if (!audioCtx) return;
    const cutoff = audioCtx.currentTime - (LISTEN.assignWindowMs + LISTEN.analyseAfterMs + 60) / 1000;
    micState.events = micState.events.filter(ev => {
        if (!all && ev.time > cutoff) return true;
        if (!ev.graded && micState.active && !micState.waitMode) setGrade(ev.index, 'missed');
        return false;
    });
}

function setPracticeMode(wait) {
    micState.waitMode = wait;
    finalizeMissed(true);
    if (wait && state.isPlaying) stopPlayback();
    micWaitModeBtn.className = `px-2.5 py-1 rounded-lg text-xs font-semibold transition ${wait ? 'bg-white text-emerald-700 shadow-sm' : 'text-stone-600 hover:text-stone-900'}`;
    micPlayAlongBtn.className = `px-2.5 py-1 rounded-lg text-xs font-semibold transition ${!wait ? 'bg-white text-emerald-700 shadow-sm' : 'text-stone-600 hover:text-stone-900'}`;
    micStatusMsg.className = 'text-xs text-stone-500';
    micStatusMsg.textContent = wait
        ? 'Wait Mode: play the highlighted notes, the tab moves on when they are right.'
        : 'Play Along: press Play and strum with the moving highlight. Each strike is graded for notes and timing.';
    updateMicStats();
}

async function startMicPractice() {
    try {
        await micAcquire('practice');
        mic.onStrike = onStrike;
        micState.active = true;
        micState.ignoreUntil = audioCtx.currentTime + 0.3;
        micPanel.classList.remove('hidden');
        micStateText.textContent = 'On';
        micPracticeBtn.className = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition bg-emerald-50 text-emerald-800 border-emerald-300';
        setPracticeMode(micState.waitMode);
        updateMicTargetDisplay();
    } catch (err) {
        micRelease('practice');
        micPanel.classList.remove('hidden');
        micStatusMsg.textContent = `Microphone error: ${err.message}`;
        micStatusMsg.className = 'text-xs text-crimson-700 font-medium';
    }
}

function stopMicPractice() {
    finalizeMissed(true);
    micState.active = false;
    mic.onStrike = null;
    micRelease('practice');
    micPanel.classList.add('hidden');
    micStateText.textContent = 'Off';
    micPracticeBtn.className = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition bg-stone-100 text-stone-700 border-stone-200 hover:bg-emerald-50 hover:text-emerald-800';
}

// --- tuner ----------------------------------------------------------------------------
const tuner = { active: false, target: 'auto', rafId: null, history: [], inTuneSince: 0 };
const TUNER_STRINGS = { G: 67, C: 60, E: 64, A: 69 };

async function startTuner() {
    try {
        await micAcquire('tuner');
        tuner.active = true;
        tunerPanel.classList.remove('hidden');
        tunerStateText.textContent = 'On';
        tunerBtn.className = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition bg-sky-50 text-sky-800 border-sky-300';
        tunerLoop();
    } catch (err) {
        micRelease('tuner');
        tunerPanel.classList.remove('hidden');
        document.getElementById('tunerStatusMsg').textContent = `Microphone error: ${err.message}`;
    }
}

function stopTuner() {
    tuner.active = false;
    cancelAnimationFrame(tuner.rafId);
    micRelease('tuner');
    tunerPanel.classList.add('hidden');
    tunerStateText.textContent = 'Off';
    tunerBtn.className = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition bg-stone-100 text-stone-700 border-stone-200 hover:bg-sky-50 hover:text-sky-800 hover:border-sky-300';
}

function tunerLoop() {
    if (!tuner.active || !mic.analyser) return;
    mic.analyser.getFloatTimeDomainData(mic.timeBuf);
    const frame = mic.timeBuf.subarray(mic.timeBuf.length - 2048);
    const { freq } = UkeListen.detectPitch(frame, audioCtx.sampleRate);
    const noteEl = document.getElementById('tunerNote');
    const targetEl = document.getElementById('tunerTarget');
    const centsEl = document.getElementById('tunerCents');
    const needle = document.getElementById('tunerNeedle');
    const status = document.getElementById('tunerStatusMsg');

    if (freq > 0 && freq < 1200) {
        tuner.history.push(freq);
        if (tuner.history.length > 5) tuner.history.shift();
        const f = [...tuner.history].sort((a, b) => a - b)[tuner.history.length >> 1]; // median
        const midi = UkeListen.hzToMidi(f);
        const name = tuner.target === 'auto'
            ? Object.keys(TUNER_STRINGS).reduce((a, b) => Math.abs(midi - TUNER_STRINGS[a]) < Math.abs(midi - TUNER_STRINGS[b]) ? a : b)
            : tuner.target;
        const cents = Math.round((midi - TUNER_STRINGS[name]) * 100);
        const shown = Math.max(-50, Math.min(50, cents));
        const inTune = Math.abs(cents) <= 5;
        const now = performance.now();
        if (inTune && !tuner.inTuneSince) tuner.inTuneSince = now;
        if (!inTune) tuner.inTuneSince = 0;
        const locked = inTune && now - tuner.inTuneSince > 400;

        noteEl.textContent = midiToNoteName(Math.round(midi));
        noteEl.className = `font-mono text-4xl font-bold ${locked ? 'text-emerald-600' : inTune ? 'text-emerald-500' : Math.abs(cents) <= 20 ? 'text-amber-600' : 'text-red-600'}`;
        targetEl.textContent = `${name} string · ${f.toFixed(1)} Hz`;
        centsEl.textContent = `${cents > 0 ? '+' : ''}${cents}¢`;
        needle.style.left = `${50 + shown}%`;
        needle.className = `absolute top-1 bottom-1 w-1.5 -translate-x-1/2 rounded-full transition-all duration-100 ${inTune ? 'bg-emerald-600' : 'bg-red-500'}`;
        status.textContent = locked ? `${name} string is in tune ✓`
            : Math.abs(cents) > 50 ? `Far from ${name}: ${cents < 0 ? 'tighten (tune up) a lot' : 'loosen (tune down) a lot'}`
            : cents < 0 ? `Flat: tighten the ${name} string a little` : cents > 0 ? `Sharp: loosen the ${name} string a little` : 'In tune';
    }
    tuner.rafId = requestAnimationFrame(tunerLoop);
}

/**
 * =====================================================================
 * 9. PLAYBACK ENGINE
 * =====================================================================
 */
function updatePlayButtonUI() {
    if (state.isPlaying) {
        playIcon.classList.add('hidden');
        pauseIcon.classList.remove('hidden');
        playPauseLabel.textContent = 'Pause';
        playPauseBtn.classList.replace('bg-crimson-600', 'bg-gold-600');
        playPauseBtn.classList.replace('hover:bg-crimson-700', 'hover:bg-gold-700');
    } else {
        playIcon.classList.remove('hidden');
        pauseIcon.classList.add('hidden');
        playPauseLabel.textContent = 'Play';
        playPauseBtn.classList.replace('bg-gold-600', 'bg-crimson-600');
        playPauseBtn.classList.replace('hover:bg-gold-700', 'hover:bg-crimson-700');
    }
}

function scheduleMetronomeForStep(step) {
    if (!state.metronome || !speakersAllowed()) return;
    const secPerBeat = getSecondsPerBeat();
    for (let b = Math.ceil(step.startBeat - 0.0001); b < step.endBeat - 0.0001; b++) {
        playMetronomeClick((b % 4) === 0, Math.max(0, (b - step.startBeat) * secPerBeat));
    }
}

function triggerCurrentStep() {
    const step = FLAT_STEPS[state.currentIndex];
    updateVisualSelection(state.currentIndex, state.isPlaying);
    if (micState.active) {
        updateMicTargetDisplay();
        if (!micState.waitMode && state.isPlaying) recordStepStart(state.currentIndex);
    }
    playStepNotesHeard(step.notes, getStepDurationSec(step));
    if (state.isPlaying) scheduleMetronomeForStep(step);
}

function scheduleNextTick() {
    clearTimeout(state.timerId);
    if (!state.isPlaying) return;
    const durationMs = getStepDurationSec(FLAT_STEPS[state.currentIndex]) * 1000;
    state.timerId = setTimeout(() => {
        if (!state.isPlaying) return;
        const { start, end } = getActiveRange();
        if (state.currentIndex < end) {
            state.currentIndex++;
            triggerCurrentStep();
            scheduleNextTick();
        } else if (state.loop) {
            state.currentIndex = start;
            triggerCurrentStep();
            scheduleNextTick();
        } else {
            stopPlayback();
        }
    }, durationMs);
}

function startPlayback() {
    ensureAudioContext();
    const { start, end } = getActiveRange();
    if (state.currentIndex < start || state.currentIndex > end) state.currentIndex = start;
    state.isPlaying = true;
    updatePlayButtonUI();
    triggerCurrentStep();
    scheduleNextTick();
}

function stopPlayback() {
    state.isPlaying = false;
    finalizeMissed(true);
    clearTimeout(state.timerId);
    updatePlayButtonUI();
    updateVisualSelection(state.currentIndex, false);
}

function jumpToStep(index, shouldPlayNote = true) {
    state.currentIndex = Math.max(0, Math.min(FLAT_STEPS.length - 1, index));
    const step = FLAT_STEPS[state.currentIndex];
    updateVisualSelection(state.currentIndex, state.isPlaying);
    if (micState.active) updateMicTargetDisplay();
    if (shouldPlayNote) playStepNotesHeard(step.notes, getStepDurationSec(step));
    if (state.isPlaying) {
        scheduleMetronomeForStep(step);
        scheduleNextTick();
    }
}

/**
 * =====================================================================
 * 10. ADBLOCK DETECTION ENGINE (DOM Bait Element Check)
 * =====================================================================
 */
const adblockModal = document.getElementById('adblockModal');
const adblockDismissBtn = document.getElementById('adblockDismissBtn');

function showAdblockModal() {
    if (SITE_CONFIG.strictAdblockWall) {
        adblockDismissBtn.classList.add('hidden');
    }
    adblockModal.classList.remove('hidden');
}

function runAdblockDetection() {
    try {
        const bait = document.createElement('div');
        bait.className = 'adsbox ad-banner pub_300x250 pub_728x90 text-ad textAd';
        bait.style.cssText = 'width:1px;height:1px;position:absolute;left:-9999px;top:-9999px;pointer-events:none;';
        bait.innerHTML = '&nbsp;';
        document.body.appendChild(bait);

        setTimeout(() => {
            const style = window.getComputedStyle(bait);
            const blocked =
                !document.body.contains(bait) ||
                bait.offsetHeight === 0 ||
                bait.offsetParent === null ||
                style.display === 'none' ||
                style.visibility === 'hidden';

            if (bait.parentNode) bait.parentNode.removeChild(bait);
            if (blocked) showAdblockModal();
        }, 450);
    } catch (_) {}
}

/**
 * =====================================================================
 * 11. EVENT LISTENERS & SONG DATABASE MANAGER
 * =====================================================================
 */
playPauseBtn.addEventListener('click', () => (state.isPlaying ? stopPlayback() : startPlayback()));
resetBtn.addEventListener('click', () => { stopPlayback(); jumpToStep(getActiveRange().start, false); });
stepBackBtn.addEventListener('click', () => {
    const { start, end } = getActiveRange();
    jumpToStep(state.currentIndex > start ? state.currentIndex - 1 : end, true);
});
stepFwdBtn.addEventListener('click', () => {
    const { start, end } = getActiveRange();
    jumpToStep(state.currentIndex < end ? state.currentIndex + 1 : start, true);
});

bpmSlider.addEventListener('input', (e) => {
    state.baseBpm = Number(e.target.value);
    bpmDisplay.textContent = `${state.baseBpm} BPM`;
});

speedBtns.forEach(btn => {
    btn.addEventListener('click', () => {
        state.speedMultiplier = Number(btn.dataset.speed);
        speedBtns.forEach(b => {
            b.classList.remove('bg-white', 'text-crimson-700', 'shadow-sm');
            b.classList.add('text-stone-600');
        });
        btn.classList.add('bg-white', 'text-crimson-700', 'shadow-sm');
    });
});

sectionSelect.addEventListener('change', (e) => {
    state.section = e.target.value;
    jumpToStep(getActiveRange().start, false);
});

loopBtn.addEventListener('click', () => {
    state.loop = !state.loop;
    loopStateText.textContent = state.loop ? 'On' : 'Off';
    loopBtn.className = state.loop
        ? 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition bg-gold-50 text-gold-700 border-amber-300'
        : 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition bg-stone-100 text-stone-600 border-stone-200';
});

metroBtn.addEventListener('click', () => {
    state.metronome = !state.metronome;
    metroStateText.textContent = state.metronome ? 'On' : 'Off';
    metroBtn.className = state.metronome
        ? 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition bg-crimson-50 text-crimson-700 border-crimson-200'
        : 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition bg-stone-100 text-stone-600 border-stone-200';
});

lyricsToggleBtn.addEventListener('click', () => {
    state.showLyrics = !state.showLyrics;
    lyricsStateText.textContent = state.showLyrics ? 'On' : 'Off';
    renderTabSheet();
    updateVisualSelection(state.currentIndex, state.isPlaying);
});

editTimingBtn.addEventListener('click', () => {
    state.editTiming = !state.editTiming;
    editTimingBtn.className = state.editTiming
        ? 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition bg-gold-100 text-gold-700 border-amber-300'
        : 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition bg-white text-stone-700 border-stone-200';
    if (state.editTiming) resetTimingBtn.classList.remove('hidden');
    else if (!state.timingModified) resetTimingBtn.classList.add('hidden');
    renderTabSheet();
    updateVisualSelection(state.currentIndex, state.isPlaying);
});

resetTimingBtn.addEventListener('click', () => {
    SONG_PARTS = cloneSongParts(currentSong);
    state.timingModified = false;
    if (!state.editTiming) resetTimingBtn.classList.add('hidden');
    rebuildFlatSteps();
    renderTabSheet();
    updateVisualSelection(state.currentIndex, state.isPlaying);
});

printBtn.addEventListener('click', () => window.print());

// Mic Practice & Tuner controls
micPracticeBtn.addEventListener('click', () => (micState.active ? stopMicPractice() : startMicPractice()));
micWaitModeBtn.addEventListener('click', () => setPracticeMode(true));
micPlayAlongBtn.addEventListener('click', () => setPracticeMode(false));
micSkipBtn.addEventListener('click', () => {
    const { start, end } = getActiveRange();
    jumpToStep(state.currentIndex < end ? state.currentIndex + 1 : start, false);
});
micClearHitsBtn.addEventListener('click', () => {
    resetGrades();
    renderTabSheet();
    updateVisualSelection(state.currentIndex, state.isPlaying);
});
micSensSlider.addEventListener('input', (e) => {
    micState.sensitivity = Number(e.target.value);
    micSensValue.textContent = `${micState.sensitivity.toFixed(1)}x`;
    applySensitivity();
});
micHeadphonesToggle.addEventListener('change', (e) => { micState.headphones = e.target.checked; });
micOffsetSlider.addEventListener('input', (e) => {
    micState.offsetMs = Number(e.target.value);
    micOffsetValue.textContent = `${micState.offsetMs > 0 ? '+' : ''}${micState.offsetMs} ms`;
});
tunerBtn.addEventListener('click', () => (tuner.active ? stopTuner() : startTuner()));
document.querySelectorAll('.tuner-string-btn').forEach(btn => btn.addEventListener('click', () => {
    tuner.target = btn.dataset.tunerString;
    document.querySelectorAll('.tuner-string-btn').forEach(b => {
        b.className = `tuner-string-btn px-2.5 py-1 rounded-lg text-xs font-semibold ${b === btn ? 'bg-white text-sky-700 shadow-sm' : 'text-stone-600'}`;
    });
}));

// Search & difficulty filter
const syncSearch = (val) => {
    catalogFilter.query = val;
    document.getElementById('globalSearchInput').value = val;
    document.getElementById('mobileSearchInput').value = val;
    renderSongCatalog();
};
document.getElementById('globalSearchInput').addEventListener('input', (e) => syncSearch(e.target.value));
document.getElementById('mobileSearchInput').addEventListener('input', (e) => syncSearch(e.target.value));
document.querySelectorAll('.diff-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        catalogFilter.difficulty = btn.dataset.diff;
        document.querySelectorAll('.diff-filter-btn').forEach(b => {
            b.className = 'diff-filter-btn px-2.5 py-1 rounded-lg font-semibold bg-stone-100 text-stone-600 hover:bg-stone-200 transition';
        });
        btn.className = 'diff-filter-btn px-2.5 py-1 rounded-lg font-semibold bg-crimson-600 text-white transition';
        renderSongCatalog();
    });
});

// Sticky bottom ad close & Adblock modal controls
document.getElementById('closeStickyAdBtn').addEventListener('click', () => {
    document.getElementById('stickyBottomAd').classList.add('hidden');
});
document.getElementById('testAdblockBtn').addEventListener('click', showAdblockModal);
document.getElementById('adblockReloadBtn').addEventListener('click', () => window.location.reload());
adblockDismissBtn.addEventListener('click', () => adblockModal.classList.add('hidden'));

// Song Database Manager Modal
const songManagerModal = document.getElementById('songManagerModal');
const songManagerMsg = document.getElementById('songManagerMsg');

function showManagerMessage(text, isError = false) {
    songManagerMsg.textContent = text;
    songManagerMsg.className = `text-xs font-semibold px-3 py-2 rounded-xl ${
        isError ? 'bg-crimson-50 text-crimson-700 border border-crimson-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
    }`;
    songManagerMsg.classList.remove('hidden');
}

document.getElementById('openSongManagerBtn').addEventListener('click', () => {
    songManagerMsg.classList.add('hidden');
    songManagerModal.classList.remove('hidden');
});
document.getElementById('closeSongManagerBtn').addEventListener('click', () => {
    songManagerModal.classList.add('hidden');
});

document.getElementById('addSongSubmitBtn').addEventListener('click', () => {
    const title = document.getElementById('newSongTitle').value.trim();
    const artist = document.getElementById('newSongArtist').value.trim() || 'Traditional';
    const defaultBpm = Number(document.getElementById('newSongBpm').value) || 100;
    const difficulty = document.getElementById('newSongDiff').value;

    if (!title) {
        showManagerMessage('Please enter a song title.', true);
        return;
    }
    try {
        const parsedParts = JSON.parse(document.getElementById('newSongPartsJson').value);
        if (!Array.isArray(parsedParts) || parsedParts.length === 0) {
            throw new Error('Parts JSON must be a non-empty array.');
        }
        const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || `song-${Date.now()}`;
        const newSong = {
            slug,
            title,
            artist,
            difficulty,
            tuning: 'Standard (G–C–E–A)',
            capo: 'No capo',
            defaultBpm,
            initialBeatOffset: 0,
            seoDescription: `Play ${title} by ${artist} on ukulele with interactive tabs and live microphone pitch detection.`,
            parts: parsedParts
        };
        SONG_DATABASE.unshift(newSong);
        loadSongBySlug(slug, { historyMode: 'none' });
        showManagerMessage(`Added "${title}" to your catalog and loaded it!`);
    } catch (err) {
        showManagerMessage(`Invalid Parts JSON: ${err.message}`, true);
    }
});

document.getElementById('exportDbJsonBtn').addEventListener('click', () => {
    const tempArea = document.createElement('textarea');
    tempArea.value = JSON.stringify(SONG_DATABASE, null, 2);
    document.body.appendChild(tempArea);
    tempArea.select();
    try {
        document.execCommand('copy');
        showManagerMessage('Full SONG_DATABASE JSON copied to clipboard! Paste it into your site or backend.');
    } catch (err) {
        showManagerMessage('Could not copy automatically. Select and copy manually.', true);
    }
    document.body.removeChild(tempArea);
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    if (e.code === 'Space') { e.preventDefault(); state.isPlaying ? stopPlayback() : startPlayback(); }
    else if (e.code === 'ArrowRight') { e.preventDefault(); stepFwdBtn.click(); }
    else if (e.code === 'ArrowLeft') { e.preventDefault(); stepBackBtn.click(); }
});

/**
 * =====================================================================
 * 12. ADS (Google AdSense, only when site.config.json has adsenseClient)
 * =====================================================================
 * Each [data-ad-position] placeholder becomes an AdSense unit when
 * adSlots has an ID for that position; otherwise it is removed.
 */
function fillAdSlot(el) {
    const slotId = ADS_ENABLED && SITE_CONFIG.adSlots[el.dataset.adPosition];
    if (!slotId) {
        el.remove();
        return;
    }
    el.className = el.className.replace(/\b(ad-slot-frame|border-dashed|border)\b/g, '').trim();
    el.innerHTML = `<ins class="adsbygoogle" style="display:block;width:100%" data-ad-client="${SITE_CONFIG.adsenseClient}" data-ad-slot="${slotId}" data-ad-format="auto" data-full-width-responsive="true"></ins>`;
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (_) {}
}

function initAds() {
    document.querySelectorAll('[data-ad-position]').forEach(fillAdSlot);
    const stickyAd = document.getElementById('stickyBottomAd');
    if (!stickyAd.querySelector('[data-ad-position]')) stickyAd.remove();
    else document.body.classList.add('pb-24');
    // Rails whose slots were all removed would leave empty columns
    document.querySelectorAll('aside[aria-label$="Advertisement Rail"], aside[aria-label$="Advertisement Sidebar"]').forEach(rail => {
        if (!rail.querySelector('[data-ad-position]')) rail.remove();
    });
}

// Boot: the page's own song comes from <body data-song>; old #slug links still work
window.addEventListener('DOMContentLoaded', () => {
    // Song manager and adblock-wall preview are dev tools: only with ?admin in the URL
    if (!ADMIN_MODE) document.querySelectorAll('[data-admin]').forEach(el => el.remove());
    initAds();
    renderFretboard();
    const hashSlug = window.location.hash.replace('#', '');
    const pageSlug = document.body.dataset.song;
    if (hashSlug && hashSlug !== pageSlug && SONG_DATABASE.some(s => s.slug === hashSlug)) {
        loadSongBySlug(hashSlug, { historyMode: 'replace' });
    } else {
        loadSongBySlug(pageSlug, { historyMode: 'none', updateSeo: false });
    }
    if (ADS_ENABLED) runAdblockDetection();
});

window.addEventListener('popstate', () => {
    const match = window.location.pathname.match(/\/tabs\/([^/]+)\/?$/);
    // Back to a page with its own head (home): reload it rather than rebuild its meta tags
    if (!match) { window.location.reload(); return; }
    loadSongBySlug(match[1], { historyMode: 'none' });
});
