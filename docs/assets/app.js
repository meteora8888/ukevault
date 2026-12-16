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
    waitMode: true,
    stream: null,
    source: null,
    gainNode: null,
    analyser: null,
    buffer: null,
    rafId: null,
    sensitivity: 3.0,
    hitIndices: new Set(),
    matchFrames: 0,
    cooldownUntil: 0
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
const micFreeModeBtn = document.getElementById('micFreeModeBtn');
const micSkipBtn = document.getElementById('micSkipBtn');
const micClearHitsBtn = document.getElementById('micClearHitsBtn');
const micHitBadge = document.getElementById('micHitBadge');
const micTargetNote = document.getElementById('micTargetNote');
const micHeardNote = document.getElementById('micHeardNote');
const micCentsDisplay = document.getElementById('micCentsDisplay');
const micFeedbackBadge = document.getElementById('micFeedbackBadge');
const micLevelBar = document.getElementById('micLevelBar');
const micSensSlider = document.getElementById('micSensSlider');
const micSensValue = document.getElementById('micSensValue');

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
    micState.hitIndices.clear();

    bpmSlider.value = state.baseBpm;
    bpmDisplay.textContent = `${state.baseBpm} BPM`;
    resetTimingBtn.classList.add('hidden');
    micHitBadge.textContent = `Hits: 0 / ${FLAT_STEPS.length}`;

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
            const isHit = micState.hitIndices.has(globalIdx);

            const colWrapper = document.createElement('div');
            colWrapper.dataset.globalIndex = globalIdx;
            const minWidthPx = Math.max(40, Math.round(step.beats * 52));
            colWrapper.style.flex = `${step.beats} 0 ${minWidthPx}px`;
            colWrapper.className = `tab-col relative flex flex-col rounded-lg py-0.5 transition-colors hover:bg-gold-100/60 cursor-pointer overflow-hidden ${flatStep.endsOnBarline ? 'barline-right' : ''} ${isHit ? 'tab-col-hit bg-emerald-100/85' : ''}`;

            const playhead = document.createElement('div');
            playhead.className = 'note-playhead-bar hidden';
            colWrapper.appendChild(playhead);

            STRINGS.forEach(strName => {
                const row = document.createElement('div');
                row.className = 'tab-string-bg h-7 flex items-center justify-start pl-2 relative z-10';
                if (step.notes[strName] !== undefined) {
                    const num = document.createElement('span');
                    num.className = `tab-num relative z-10 font-mono text-xs sm:text-sm font-bold px-1.5 py-0.5 rounded leading-none ${isHit ? 'bg-emerald-600 text-white' : 'text-stone-800 bg-parchment/95'}`;
                    num.textContent = step.notes[strName];
                    row.appendChild(num);
                }
                colWrapper.appendChild(row);
            });

            if (state.showLyrics) {
                const lyricEl = document.createElement('div');
                lyricEl.className = `tab-lyric relative z-10 h-6 flex items-center justify-start pl-1.5 pr-1 mt-1 text-xs whitespace-nowrap truncate ${isHit ? 'text-emerald-800 font-semibold' : 'font-medium text-stone-600'}`;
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
        const elIdx = Number(el.dataset.globalIndex);
        const wasHit = micState.hitIndices.has(elIdx);
        el.classList.remove('tab-col-active', 'ring-2', 'ring-crimson-500/80', 'bg-crimson-50/40');
        if (wasHit) el.classList.add('tab-col-hit', 'bg-emerald-100/85');
        el.querySelectorAll('.tab-num').forEach(n => {
            n.classList.remove('bg-crimson-600', 'text-white', 'bg-emerald-600', 'bg-parchment/95', 'text-stone-800');
            n.classList.add(...(wasHit ? ['bg-emerald-600', 'text-white'] : ['bg-parchment/95', 'text-stone-800']));
        });
        const lyric = el.querySelector('.tab-lyric');
        if (lyric) {
            lyric.classList.remove('text-crimson-700', 'font-bold', 'text-emerald-800');
            lyric.classList.add(...(wasHit ? ['text-emerald-800', 'font-semibold'] : ['text-stone-600', 'font-medium']));
        }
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
        activeCol.classList.remove('bg-emerald-100/85');
        activeCol.classList.add('tab-col-active', 'ring-2', 'ring-crimson-500/80', 'bg-crimson-50/40');
        activeCol.querySelectorAll('.tab-num').forEach(n => {
            n.classList.remove('bg-parchment/95', 'text-stone-800', 'bg-emerald-600');
            n.classList.add('bg-crimson-600', 'text-white');
        });
        const lyric = activeCol.querySelector('.tab-lyric');
        if (lyric) {
            lyric.classList.remove('text-stone-600', 'font-medium', 'text-emerald-800');
            lyric.classList.add('text-crimson-700', 'font-bold');
        }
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
 * 8. REAL-TIME MICROPHONE PITCH DETECTION (HIGH SENSITIVITY + PERSISTENT HITS)
 * =====================================================================
 */
function updateMicTargetDisplay() {
    const step = FLAT_STEPS[state.currentIndex];
    if (!step) return;
    const sorted = [...getStepTargetMidis(step.notes)].sort((a, b) => b.midi - a.midi);
    micTargetNote.textContent = sorted.length === 1 ? sorted[0].label : `${sorted[0].label} + chord`;
}

function detectPitch(buf, sampleRate) {
    const size = buf.length;
    let rms = 0;
    for (let i = 0; i < size; i++) rms += buf[i] * buf[i];
    rms = Math.sqrt(rms / size);
    if (rms < 0.004) return { freq: -1, rms };

    const minLag = Math.floor(sampleRate / 1450);
    const maxLag = Math.min(Math.floor(sampleRate / 210), Math.floor(size / 2));
    let bestLag = -1;
    let bestCorr = 0;
    const correlations = new Float32Array(maxLag + 2);

    for (let lag = minLag; lag <= maxLag; lag++) {
        let num = 0, denomA = 0, denomB = 0;
        for (let i = 0; i < size - lag; i++) {
            const a = buf[i], b = buf[i + lag];
            num += a * b;
            denomA += a * a;
            denomB += b * b;
        }
        const denom = Math.sqrt(denomA * denomB);
        const corr = denom > 0 ? num / denom : 0;
        correlations[lag] = corr;
        if (corr > bestCorr) {
            bestCorr = corr;
            bestLag = lag;
        }
    }

    if (bestCorr < 0.56 || bestLag <= minLag || bestLag >= maxLag) return { freq: -1, rms };
    const y1 = correlations[bestLag - 1], y2 = correlations[bestLag], y3 = correlations[bestLag + 1];
    const denom = (2 * y2 - y1 - y3);
    const shift = denom !== 0 ? (y3 - y1) / (2 * denom) : 0;
    return { freq: sampleRate / (bestLag + Math.max(-0.5, Math.min(0.5, shift))), rms };
}

function markStepAsHit(globalIdx) {
    micState.hitIndices.add(globalIdx);
    micHitBadge.textContent = `Hits: ${micState.hitIndices.size} / ${FLAT_STEPS.length}`;
    micFeedbackBadge.textContent = 'Hit!';
    micFeedbackBadge.className = 'normal-case font-sans text-xs font-bold text-emerald-600';

    const col = document.querySelector(`.tab-col[data-global-index="${globalIdx}"]`);
    if (col) {
        col.classList.add('tab-col-hit', 'bg-emerald-100/85');
        col.querySelectorAll('.tab-num').forEach(n => {
            n.classList.remove('bg-parchment/95', 'text-stone-800', 'bg-crimson-600');
            n.classList.add('bg-emerald-600', 'text-white');
        });
    }
}

function runMicLoop() {
    if (!micState.active || !micState.analyser) return;
    micState.analyser.getFloatTimeDomainData(micState.buffer);
    const { freq, rms } = detectPitch(micState.buffer, audioCtx.sampleRate);
    micLevelBar.style.width = `${Math.min(100, Math.round(rms * 650))}%`;

    const now = performance.now();
    const step = FLAT_STEPS[state.currentIndex];
    const targets = getStepTargetMidis(step.notes);

    if (freq > 0) {
        const midiFloat = 69 + 12 * Math.log2(freq / 440);
        const nearestMidi = Math.round(midiFloat);
        const cents = Math.round((midiFloat - nearestMidi) * 100);
        micHeardNote.textContent = midiToNoteName(nearestMidi);
        micCentsDisplay.textContent = `${cents >= 0 ? '+' : ''}${cents}¢`;

        const matchedTarget = targets.find(t => Math.abs(midiFloat - t.midi) <= 0.48);
        if (matchedTarget) {
            micHeardNote.className = 'font-mono text-base sm:text-lg font-bold text-emerald-600';
            if (now >= micState.cooldownUntil) {
                micState.matchFrames++;
                if (micState.matchFrames >= 2) {
                    micState.matchFrames = 0;
                    markStepAsHit(state.currentIndex);
                    if (micState.waitMode) {
                        const { start, end } = getActiveRange();
                        const nextIdx = state.currentIndex < end ? state.currentIndex + 1 : (state.loop ? start : state.currentIndex);
                        const repeats = getStepTargetMidis(FLAT_STEPS[nextIdx].notes).some(t => t.midi === matchedTarget.midi);
                        micState.cooldownUntil = now + (repeats ? 460 : 240);
                        if (nextIdx !== state.currentIndex) {
                            jumpToStep(nextIdx, false);
                            updateMicTargetDisplay();
                        }
                    } else {
                        micState.cooldownUntil = now + 300;
                    }
                }
            }
        } else {
            micState.matchFrames = 0;
            micHeardNote.className = 'font-mono text-base sm:text-lg font-bold text-amber-700';
            if (now >= micState.cooldownUntil) {
                micFeedbackBadge.textContent = 'Keep trying...';
                micFeedbackBadge.className = 'normal-case font-sans text-xs font-bold text-amber-600';
            }
        }
    } else {
        micState.matchFrames = 0;
        if (now >= micState.cooldownUntil) {
            micHeardNote.textContent = 'Listening...';
            micHeardNote.className = 'font-mono text-base sm:text-lg font-bold text-stone-400';
            micCentsDisplay.textContent = '';
            micFeedbackBadge.textContent = 'Ready';
            micFeedbackBadge.className = 'normal-case font-sans text-xs font-bold text-stone-500';
        }
    }
    micState.rafId = requestAnimationFrame(runMicLoop);
}

async function startMicPractice() {
    try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            throw new Error('Microphone API unavailable.');
        }
        ensureAudioContext();
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        });
        const source = audioCtx.createMediaStreamSource(stream);
        const gainNode = audioCtx.createGain();
        gainNode.gain.value = micState.sensitivity;
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 4096;
        source.connect(gainNode);
        gainNode.connect(analyser);

        micState.stream = stream;
        micState.source = source;
        micState.gainNode = gainNode;
        micState.analyser = analyser;
        micState.buffer = new Float32Array(analyser.fftSize);
        micState.active = true;
        micState.matchFrames = 0;
        micState.cooldownUntil = performance.now() + 250;

        if (micState.waitMode && state.isPlaying) stopPlayback();
        micPanel.classList.remove('hidden');
        micStateText.textContent = 'On';
        micPracticeBtn.className = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition bg-emerald-50 text-emerald-800 border-emerald-300';
        updateMicTargetDisplay();
        runMicLoop();
    } catch (err) {
        micPanel.classList.remove('hidden');
        micStatusMsg.textContent = `Microphone error: ${err.message}`;
        micStatusMsg.className = 'text-xs text-crimson-700 font-medium';
    }
}

function stopMicPractice() {
    micState.active = false;
    if (micState.rafId) cancelAnimationFrame(micState.rafId);
    if (micState.source) try { micState.source.disconnect(); } catch (_) {}
    if (micState.gainNode) try { micState.gainNode.disconnect(); } catch (_) {}
    if (micState.stream) micState.stream.getTracks().forEach(t => t.stop());
    micPanel.classList.add('hidden');
    micStateText.textContent = 'Off';
    micPracticeBtn.className = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition bg-stone-100 text-stone-700 border-stone-200 hover:bg-emerald-50 hover:text-emerald-800';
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
    if (!state.metronome) return;
    const secPerBeat = getSecondsPerBeat();
    for (let b = Math.ceil(step.startBeat - 0.0001); b < step.endBeat - 0.0001; b++) {
        playMetronomeClick((b % 4) === 0, Math.max(0, (b - step.startBeat) * secPerBeat));
    }
}

function triggerCurrentStep() {
    const step = FLAT_STEPS[state.currentIndex];
    updateVisualSelection(state.currentIndex, state.isPlaying);
    if (micState.active) updateMicTargetDisplay();
    playStepNotes(step.notes, getStepDurationSec(step));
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
    clearTimeout(state.timerId);
    updatePlayButtonUI();
    updateVisualSelection(state.currentIndex, false);
}

function jumpToStep(index, shouldPlayNote = true) {
    state.currentIndex = Math.max(0, Math.min(FLAT_STEPS.length - 1, index));
    const step = FLAT_STEPS[state.currentIndex];
    updateVisualSelection(state.currentIndex, state.isPlaying);
    if (micState.active) updateMicTargetDisplay();
    if (shouldPlayNote) playStepNotes(step.notes, getStepDurationSec(step));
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

// Mic Practice controls
micPracticeBtn.addEventListener('click', () => (micState.active ? stopMicPractice() : startMicPractice()));
micWaitModeBtn.addEventListener('click', () => {
    micState.waitMode = true;
    if (state.isPlaying) stopPlayback();
    micWaitModeBtn.className = 'px-2.5 py-1 rounded-lg text-xs font-semibold bg-white text-emerald-700 shadow-sm';
    micFreeModeBtn.className = 'px-2.5 py-1 rounded-lg text-xs font-semibold text-stone-600';
});
micFreeModeBtn.addEventListener('click', () => {
    micState.waitMode = false;
    micFreeModeBtn.className = 'px-2.5 py-1 rounded-lg text-xs font-semibold bg-white text-emerald-700 shadow-sm';
    micWaitModeBtn.className = 'px-2.5 py-1 rounded-lg text-xs font-semibold text-stone-600';
});
micSkipBtn.addEventListener('click', () => {
    const { start, end } = getActiveRange();
    jumpToStep(state.currentIndex < end ? state.currentIndex + 1 : start, false);
});
micClearHitsBtn.addEventListener('click', () => {
    micState.hitIndices.clear();
    micHitBadge.textContent = `Hits: 0 / ${FLAT_STEPS.length}`;
    renderTabSheet();
    updateVisualSelection(state.currentIndex, state.isPlaying);
});
micSensSlider.addEventListener('input', (e) => {
    micState.sensitivity = Number(e.target.value);
    micSensValue.textContent = `${micState.sensitivity.toFixed(1)}x`;
    if (micState.gainNode) micState.gainNode.gain.value = micState.sensitivity;
});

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
