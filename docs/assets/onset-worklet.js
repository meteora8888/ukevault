/* UkeVault listening engine: pure analysis code, no DOM.
 * Runs in three places: the page (window.UkeListen), the onset AudioWorklet
 * (the build prepends this file to src/onset-worklet.js) and the Node tests
 * (scripts/test-listen.mjs).
 *
 *  - OnsetDetector: finds the moment a string is struck, sample-accurate.
 *  - matchNotes():  checks a spectrum taken just after a strike against the
 *                   notes the tab expects (single notes and chords).
 *  - detectPitch(): McLeod pitch method, for the tuner.
 *  - gradeTiming(): turns a strike-vs-beat offset into perfect/good/late/early.
 */

const UKE_MIN_HZ = 240;   // just under C4 (261.6 Hz), the lowest open string
const UKE_MAX_HZ = 1050;  // above C6, the highest fret the site shows

function midiToHz(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
}

function hzToMidi(hz) {
    return 69 + 12 * Math.log2(hz / 440);
}

/**
 * Strike (onset) detector. Feed it consecutive blocks of samples; it returns
 * the sample index of each strike.
 *
 * Strings ringing together beat against each other (two partials 60 Hz apart
 * make the energy pulse 60 times a second), so short energy hops alone fire
 * all the time. Instead it compares the energy of the last ~21 ms with the
 * loudest ~21 ms window just before it; a strike is a clear jump. The exact
 * strike time is then the first short hop in the new window that rose above
 * the earlier level. Energy is treble-weighted, which makes a new strike
 * stand out from strings that are still ringing.
 */
class OnsetDetector {
    constructor(sampleRate, opts = {}) {
        this.sampleRate = sampleRate;
        this.hop = 128;
        this.win = 8;                               // hops per window (~21 ms at 48 kHz)
        this.rise = opts.rise || 1.6;               // energy ratio new window / earlier windows
        this.gateDb = opts.gateDb ?? -60;           // absolute floor (dBFS, treble-weighted energy)
        this.refractory = Math.round((opts.refractoryMs || 80) * sampleRate / 1000);
        this.ring = new Float64Array(64);           // short hop energies
        this.ringStart = new Float64Array(64);      // their first sample
        this.n = 0;                                 // hops seen
        this.lastOnset = -Infinity;
        this.sampleCount = 0;
        this.acc = 0;
        this.accN = 0;
        this.hpPrevIn = 0;
        this.hpPrevOut = 0;
        // one-pole high-pass at ~120 Hz: drops rumble and handling thumps
        this.hpA = Math.exp(-2 * Math.PI * 120 / sampleRate);
        this.level = 0;
    }

    setGateDb(db) { this.gateDb = db; }

    /** Process a block; returns an array of { sample, strength } for strikes in it. */
    process(block) {
        const out = [];
        for (let i = 0; i < block.length; i++) {
            const x = block[i];
            const y = this.hpA * (this.hpPrevOut + x - this.hpPrevIn);
            this.hpPrevIn = x;
            // treble weighting (+6 dB/octave): a fresh strike brings bright
            // overtones, while strings that are still ringing are mostly fundamental
            const d = y - this.hpPrevOut;
            this.hpPrevOut = y;
            this.acc += d * d;
            this.accN++;
            if (this.accN === this.hop) {
                const energy = this.acc / this.hop;
                const hopStart = this.sampleCount + i + 1 - this.hop;
                this.acc = 0;
                this.accN = 0;
                const onset = this._onHop(energy, hopStart);
                if (onset) out.push(onset);
            }
        }
        this.sampleCount += block.length;
        return out;
    }

    _at(back) { // hop energy `back` hops ago (0 = newest)
        return this.ring[(this.n - 1 - back + 6400) % 64];
    }

    _onHop(energy, hopStart) {
        this.ring[this.n % 64] = energy;
        this.ringStart[this.n % 64] = hopStart;
        this.n++;
        this.level = energy;
        const W = this.win;
        if (this.n < 3 * W) return null;

        let now = 0;
        for (let k = 0; k < W; k++) now += this._at(k);
        now /= W;
        // loudest of the two windows before the current one (sliding by 2 hops)
        let before = 0;
        for (let off = W; off <= 2 * W; off += 2) {
            let e = 0;
            for (let k = 0; k < W; k++) e += this._at(off + k);
            before = Math.max(before, e / W);
        }

        if (10 * Math.log10(now + 1e-12) < this.gateDb) return null;
        const ratio = now / (before + 1e-12);
        if (ratio < this.rise) return null;

        // strike = first hop of the current window that clearly rose above `before`
        let back = W - 1;
        while (back > 0 && this._at(back) < before * 1.5) back--;
        const sample = this.ringStart[(this.n - 1 - back + 6400) % 64];
        if (sample - this.lastOnset < this.refractory) return null;
        this.lastOnset = sample;
        return { sample, strength: ratio };
    }
}

/** Magnitude (linear) at frequency hz, the largest bin within +/- cents. */
function peakNear(mag, binHz, hz, cents) {
    const lo = Math.max(1, Math.floor(hz * Math.pow(2, -cents / 1200) / binHz));
    const hi = Math.min(mag.length - 2, Math.ceil(hz * Math.pow(2, cents / 1200) / binHz));
    let best = 0;
    for (let b = lo; b <= hi; b++) if (mag[b] > best) best = mag[b];
    return best;
}

/**
 * Compare a spectrum with the notes a tab step expects.
 *
 * @param {Float32Array} spectrumDb  AnalyserNode.getFloatFrequencyData output
 * @param {number} sampleRate
 * @param {number[]} targetMidis     MIDI notes of the step (duplicates allowed)
 * @param {object} [opts]
 * @param {number[]} [opts.ringingMidis] notes of the previous step, still allowed to ring
 * @returns {{verdict: 'match'|'wrong'|'silent', present: number[], missing: number[], extra: number[]}}
 */
function matchNotes(spectrumDb, sampleRate, targetMidis, opts = {}) {
    const fftSize = spectrumDb.length * 2;
    const binHz = sampleRate / fftSize;
    const mag = new Float32Array(spectrumDb.length);
    for (let i = 0; i < mag.length; i++) mag[i] = Math.pow(10, spectrumDb[i] / 20);

    const loBin = Math.floor(UKE_MIN_HZ / binHz);
    const hiBin = Math.min(mag.length - 2, Math.ceil(UKE_MAX_HZ / binHz));
    let maxMag = 0;
    for (let b = loBin; b <= hiBin; b++) if (mag[b] > maxMag) maxMag = mag[b];
    const maxDb = 20 * Math.log10(maxMag + 1e-12);

    const targets = [...new Set(targetMidis)];
    const result = { verdict: 'silent', present: [], missing: [], extra: [] };
    if (maxDb < (opts.silenceDb ?? -85)) {
        result.missing = targets;
        return result;
    }

    const presentRel = Math.pow(10, -(opts.presentDb ?? 20) / 20);
    const extraRel = Math.pow(10, -(opts.extraDb ?? 8) / 20);

    let strongestPresent = 0;
    for (const m of targets) {
        const a = peakNear(mag, binHz, midiToHz(m), 45);
        if (a >= maxMag * presentRel) {
            result.present.push(m);
            strongestPresent = Math.max(strongestPresent, a);
        } else {
            result.missing.push(m);
        }
    }

    // Frequencies that may legitimately be loud: the target notes and their
    // harmonics, plus notes of the previous step that can still be ringing.
    const allowed = [];
    for (const m of [...targets, ...(opts.ringingMidis || [])]) {
        const f = midiToHz(m);
        for (let h = 1; h <= 4; h++) allowed.push(f * h);
    }
    let strongestExtra = 0;
    for (let b = loBin + 1; b < hiBin; b++) {
        const a = mag[b];
        if (a < maxMag * extraRel || a < mag[b - 1] || a < mag[b + 1]) continue;
        const f = b * binHz;
        const near = allowed.some(af => Math.abs(1200 * Math.log2(f / af)) < 60);
        if (near) continue;
        const m = Math.round(hzToMidi(f));
        if (!result.extra.includes(m)) result.extra.push(m);
        strongestExtra = Math.max(strongestExtra, a);
    }

    // Strummed chords often lose one string (muted or quiet), so 3-4 note
    // chords need all but one note; single notes and dyads need every note.
    const need = targets.length <= 2 ? targets.length : targets.length - 1;
    const enough = result.present.length >= need;
    const drowned = strongestExtra > 0 && strongestExtra >= strongestPresent * Math.pow(10, -3 / 20);
    result.verdict = enough && !drowned ? 'match' : 'wrong';
    return result;
}

/**
 * McLeod pitch method (normalised square difference). Good for one plucked
 * string, which is what the tuner needs. Returns { freq, clarity } or freq -1.
 */
function detectPitch(buf, sampleRate) {
    const n = buf.length;
    let rms = 0;
    for (let i = 0; i < n; i++) rms += buf[i] * buf[i];
    rms = Math.sqrt(rms / n);
    if (rms < 0.003) return { freq: -1, clarity: 0, rms };

    const maxLag = Math.min(n >> 1, Math.floor(sampleRate / 150));
    const nsdf = new Float32Array(maxLag);
    for (let tau = 0; tau < maxLag; tau++) {
        let acf = 0, m = 0;
        for (let i = 0; i < n - tau; i++) {
            acf += buf[i] * buf[i + tau];
            m += buf[i] * buf[i] + buf[i + tau] * buf[i + tau];
        }
        nsdf[tau] = m > 0 ? 2 * acf / m : 0;
    }

    // key maxima: highest point between each positive-going and negative-going zero crossing
    const maxima = [];
    let tau = 1;
    while (tau < maxLag && nsdf[tau] > 0) tau++;          // skip the zero-lag lobe
    while (tau < maxLag) {
        while (tau < maxLag && nsdf[tau] <= 0) tau++;
        let best = -1;
        while (tau < maxLag && nsdf[tau] > 0) {
            if (best < 0 || nsdf[tau] > nsdf[best]) best = tau;
            tau++;
        }
        if (best > 0) maxima.push(best);
    }
    if (!maxima.length) return { freq: -1, clarity: 0, rms };
    const top = Math.max(...maxima.map(t => nsdf[t]));
    const pick = maxima.find(t => nsdf[t] >= 0.9 * top);
    if (nsdf[pick] < 0.6 || pick < 1 || pick >= maxLag - 1) return { freq: -1, clarity: nsdf[pick] || 0, rms };

    const y1 = nsdf[pick - 1], y2 = nsdf[pick], y3 = nsdf[pick + 1];
    const d = 2 * y2 - y1 - y3;
    const shift = d !== 0 ? (y3 - y1) / (2 * d) : 0;
    return { freq: sampleRate / (pick + shift), clarity: y2, rms };
}

/** Timing grade for a correct strike, from its offset to the step start. */
const TIMING = { perfectMs: 45, goodMs: 110 };
function gradeTiming(offsetMs) {
    const a = Math.abs(offsetMs);
    if (a <= TIMING.perfectMs) return 'perfect';
    if (a <= TIMING.goodMs) return 'good';
    return offsetMs > 0 ? 'late' : 'early';
}

const UkeListen = { OnsetDetector, matchNotes, detectPitch, gradeTiming, midiToHz, hzToMidi, TIMING };
if (typeof window !== 'undefined') window.UkeListen = UkeListen;
if (typeof module !== 'undefined' && module.exports) module.exports = UkeListen;

/* AudioWorklet: sample-accurate strike detection on the microphone signal.
 * The build prepends src/listen.js (OnsetDetector) to this file. Strike times
 * are posted in AudioContext seconds, so they compare directly with the
 * audioCtx.currentTime the page records when a tab step starts. */
class OnsetProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this.detector = new OnsetDetector(sampleRate);
        this.levelEvery = Math.round(sampleRate / 40); // level meter at ~40 Hz
        this.sinceLevel = 0;
        this.peak = 0;
        this.port.onmessage = (e) => {
            if (e.data && typeof e.data.gateDb === 'number') this.detector.setGateDb(e.data.gateDb);
        };
    }

    process(inputs) {
        const ch = inputs[0] && inputs[0][0];
        if (!ch) return true;
        const blockStartSample = this.detector.sampleCount;
        const blockStartTime = currentTime;
        for (const onset of this.detector.process(ch)) {
            this.port.postMessage({
                type: 'onset',
                time: blockStartTime + (onset.sample - blockStartSample) / sampleRate,
                strength: onset.strength,
            });
        }
        for (let i = 0; i < ch.length; i++) this.peak = Math.max(this.peak, Math.abs(ch[i]));
        this.sinceLevel += ch.length;
        if (this.sinceLevel >= this.levelEvery) {
            this.port.postMessage({ type: 'level', peak: this.peak });
            this.peak = 0;
            this.sinceLevel = 0;
        }
        return true;
    }
}

registerProcessor('uke-onset', OnsetProcessor);
