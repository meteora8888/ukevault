#!/usr/bin/env node
// Tests the listening engine (src/listen.js) on synthesized ukulele audio:
// plucked-string tones with harmonics, decay, detuning and noise. It checks
// note/chord matching for every step of every song, wrong-chord rejection,
// strike timing and the tuner. Exit code 1 on any failure.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const L = require(join(root, 'src/listen.js'));
const songs = JSON.parse(readFileSync(join(root, 'src/songs.json'), 'utf8'));

const SR = 48000;
const FFT = 4096;                       // same as the page's analyser
const BASE_MIDI = { G: 67, C: 60, E: 64, A: 69 };
let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

// --- synth: one plucked string --------------------------------------------
function pluck(out, startSample, midi, { gain = 0.25, cents = 0, decay = 1.6 } = {}) {
    const f = L.midiToHz(midi) * Math.pow(2, cents / 1200);
    const harmonics = [1, 0.45, 0.22, 0.12, 0.06];
    for (let i = startSample; i < out.length; i++) {
        const t = (i - startSample) / SR;
        const env = Math.min(1, t / 0.004) * Math.exp(-t * decay);
        let s = 0;
        harmonics.forEach((a, k) => {
            const h = k + 1;
            s += a * Math.exp(-t * decay * h * 0.6) * Math.sin(2 * Math.PI * f * h * (1 + 0.0004 * h * h) * t);
        });
        out[i] += gain * env * s;
    }
}
function strum(out, startSample, midis, opts = {}) {
    midis.forEach((m, i) => pluck(out, startSample + i * Math.round(0.012 * SR), m, {
        gain: (opts.gain || 0.22) * (0.8 + 0.4 * rand()), cents: (rand() - 0.5) * 16,
    }));
}
function addNoise(out, level) { for (let i = 0; i < out.length; i++) out[i] += (rand() * 2 - 1) * level; }

// --- analyser stand-in: Blackman window + FFT -> dB, like AnalyserNode ----
function fftMag(frame) {
    const n = frame.length;
    const re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / n) + 0.08 * Math.cos(4 * Math.PI * i / n);
        re[i] = frame[i] * w;
    }
    for (let i = 1, j = 0; i < n; i++) {
        let bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
    }
    for (let len = 2; len <= n; len <<= 1) {
        const ang = -2 * Math.PI / len;
        for (let i = 0; i < n; i += len) {
            for (let k = 0; k < len / 2; k++) {
                const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
                const a = i + k, b = i + k + len / 2;
                const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
                re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
            }
        }
    }
    const db = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) db[i] = 20 * Math.log10(Math.hypot(re[i], im[i]) / n + 1e-12);
    return db;
}
// spectrum of the FFT-sized window that ends `afterMs` after the strike
const spectrumAt = (buf, strikeSample, afterMs) => {
    const end = strikeSample + Math.round(afterMs * SR / 1000);
    return fftMag(buf.subarray(end - FFT, end));
};
const ANALYSE_AFTER_MS = 100; // keep in sync with LISTEN.analyseAfterMs in app.js

const midisOf = (notes) => Object.entries(notes).map(([s, f]) => BASE_MIDI[s] + f);
let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; console.log('  FAIL', msg); } };

// 1. every step of every song is recognised, with the previous step ringing
for (const song of songs) {
    const steps = song.parts.flatMap(p => p.steps);
    let ok = 0;
    steps.forEach((step, i) => {
        const buf = new Float32Array(SR);
        const prev = i > 0 ? midisOf(steps[i - 1].notes) : [];
        if (prev.length) strum(buf, 0, prev, { gain: 0.12 });        // still ringing
        const at = Math.round(0.5 * SR);
        strum(buf, at, midisOf(step.notes));
        addNoise(buf, 0.002);
        const r = L.matchNotes(spectrumAt(buf, at, ANALYSE_AFTER_MS), SR, midisOf(step.notes), { ringingMidis: prev });
        if (r.verdict === 'match') ok++;
        else check(false, `${song.slug} step ${i + 1} ${JSON.stringify(step.notes)} -> ${r.verdict} missing=${r.missing} extra=${r.extra}`);
    });
    console.log(`${song.slug}: ${ok}/${steps.length} steps recognised`);
}

// 2. wrong notes / chords are rejected
const wrongCases = [
    ['C chord, played Am', [67, 60, 64, 72], [69, 60, 64, 72]],   // G-C-E-C vs A-C-E-C (G string)
    ['single A4, played B4', [69], [71]],
    ['single C5, played C#5', [72], [73]],
    ['G chord, played C chord', [67, 62, 67, 71], [67, 60, 64, 72]],
    ['E4, played F4', [64], [65]],
];
for (const [name, target, played] of wrongCases) {
    const buf = new Float32Array(SR);
    strum(buf, Math.round(0.5 * SR), played);
    addNoise(buf, 0.002);
    const r = L.matchNotes(spectrumAt(buf, Math.round(0.5 * SR), ANALYSE_AFTER_MS), SR, target);
    check(r.verdict === 'wrong', `${name}: expected wrong, got ${r.verdict} (present=${r.present} extra=${r.extra})`);
}
console.log(`wrong-note rejection: ${wrongCases.length} cases`);

// silence is silence
{
    const buf = new Float32Array(SR); addNoise(buf, 0.0003);
    const r = L.matchNotes(spectrumAt(buf, Math.round(0.5 * SR), ANALYSE_AFTER_MS), SR, [69]);
    check(r.verdict !== 'match', `silence matched a note`);
}

// 3. strike detection: timing accuracy, repeated strums of a ringing chord, no false strikes
{
    const buf = new Float32Array(SR * 6);
    const strikes = [0.4, 0.9, 1.3, 1.55, 2.2, 2.6, 3.0, 3.25, 4.1, 5.0];  // seconds
    strikes.forEach((t, i) => strum(buf, Math.round(t * SR), i % 2 ? [67, 60, 64, 72] : [69], { gain: i === 3 ? 0.12 : 0.22 }));
    addNoise(buf, 0.0015);
    const det = new L.OnsetDetector(SR);
    const found = [];
    for (let i = 0; i < buf.length; i += 128) det.process(buf.subarray(i, i + 128)).forEach(o => found.push(o.sample / SR));
    const errs = strikes.map(t => Math.min(...found.map(f => Math.abs(f - t))) * 1000);
    check(found.length === strikes.length, `strikes: expected ${strikes.length}, found ${found.length} at ${found.map(f => f.toFixed(3))}`);
    check(Math.max(...errs) <= 12, `strike time error up to ${Math.max(...errs).toFixed(1)} ms`);
    console.log(`strike detection: ${found.length}/${strikes.length} found, worst error ${Math.max(...errs).toFixed(1)} ms`);
}

// a long-ringing G chord (two detuned G strings beating) is one strike, not many;
// a loud room hum below the gate is none
{
    const buf = new Float32Array(SR * 5);
    strum(buf, Math.round(0.5 * SR), [67, 62, 67, 71]);
    for (let i = 0; i < buf.length; i++) buf[i] += 0.01 * Math.sin(2 * Math.PI * 50 * i / SR);
    addNoise(buf, 0.0015);
    const det = new L.OnsetDetector(SR);
    let n = 0;
    for (let i = 0; i < buf.length; i += 128) n += det.process(buf.subarray(i, i + 128)).length;
    check(n === 1, `ringing G chord: expected 1 strike, found ${n}`);
    console.log(`ringing chord: ${n} strike(s)`);
}

// 4. tuner: open strings slightly out of tune
for (const [name, midi] of Object.entries(BASE_MIDI)) {
    for (const cents of [-30, -7, 0, 12, 40]) {
        const buf = new Float32Array(SR);
        pluck(buf, 0, midi, { cents });
        const frame = buf.subarray(Math.round(0.2 * SR), Math.round(0.2 * SR) + 2048);
        const { freq } = L.detectPitch(frame, SR);
        const got = 1200 * Math.log2(freq / L.midiToHz(midi));
        check(freq > 0 && Math.abs(got - cents) < 3, `tuner ${name} ${cents}c -> ${freq > 0 ? got.toFixed(1) + 'c' : 'no pitch'}`);
    }
}
console.log('tuner: 4 strings x 5 detunings');

// 5. timing grades
check(L.gradeTiming(20) === 'perfect' && L.gradeTiming(-80) === 'good' && L.gradeTiming(200) === 'late' && L.gradeTiming(-200) === 'early', 'gradeTiming thresholds');

console.log(failures ? `\n${failures} failure(s)` : '\nall listening tests passed');
process.exit(failures ? 1 : 0);
