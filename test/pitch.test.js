import test from 'node:test';
import assert from 'node:assert/strict';
import { WINDOW as SIZE, createPitchReader } from '../public/pitch.js';
import { hzToMidi, midiToHz } from '../public/notes.js';

// Harmonic strengths of some voice-like sounds; in "ah" the 2nd and 3rd are louder than the note itself.
const SOUNDS = { sine: [1], oo: [1, 0.3, 0.1], ah: [0.4, 0.8, 1, 0.6, 0.3, 0.2], weakRoot: [0.1, 1, 0.5, 0.4] };

function sing(hz, harmonics, rate, noise = 0) {
  let seed = 1;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  return Float32Array.from({ length: SIZE }, (_, i) => harmonics.reduce((sum, strength, h) => {
    const f = hz * (h + 1);
    return f < rate / 2 ? sum + 0.1 * strength * Math.sin((2 * Math.PI * f * i) / rate + h * 1.3) : sum;
  }, noise * random()));
}

// A new reader each time, so that the long window gets its turn on every call.
const firstReading = (rate) => (samples) => createPitchReader(rate)(samples);

for (const rate of [44100, 48000]) {
  for (const [name, harmonics] of Object.entries(SOUNDS)) {
    test(`${name} from C1 to C7 at ${rate} Hz is right to within 3 cents`, () => {
      const detect = firstReading(rate);
      for (let midi = 24; midi <= 96; midi += 0.37) {
        const hz = detect(sing(midiToHz(midi), harmonics, rate));
        assert.ok(hz !== null, `nothing heard at ${midi}`);
        const cents = (hzToMidi(hz) - midi) * 100;
        assert.ok(Math.abs(cents) < 3, `${cents.toFixed(1)} cents off at ${midi}`);
      }
    });
  }
}

test('a breathy voice is still heard, from C2 to C6', () => {
  const detect = firstReading(48000);
  for (let midi = 36; midi <= 84; midi += 0.37) {
    const hz = detect(sing(midiToHz(midi), SOUNDS.ah, 48000, 0.03));
    assert.ok(hz !== null && Math.abs(hzToMidi(hz) - midi) < 0.1, `heard ${hz} at ${midi}`);
  }
});

test('silence and noise are not notes', () => {
  const detect = firstReading(48000);
  assert.equal(detect(new Float32Array(SIZE)), null);
  assert.equal(detect(sing(1, [0], 48000, 0.2)), null);
});

test('a leap from C3 to G3 shows within 40 ms', () => {
  const read = createPitchReader(48000);
  const [low, high] = [48, 55].map((midi) => sing(midiToHz(midi), SOUNDS.ah, 48000));
  for (let after = 0; ; after += 256) {
    assert.ok(after / 48 <= 40, 'too slow');
    const samples = new Float32Array(SIZE);
    samples.set(low.subarray(after));
    samples.set(high.subarray(0, after), SIZE - after);
    const hz = read(samples);
    if (hz !== null && Math.abs(hzToMidi(hz) - 55) < 0.2) break;
  }
});
