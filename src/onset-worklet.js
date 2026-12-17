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
