// Pitch detection with the McLeod method: find the lag at which the signal best
// matches itself. The search runs on a signal reduced 4x, and only the winning
// lag is measured at full rate, so a frame costs well under a millisecond.

const MIN_HZ = 30; // just below C1
const MAX_HZ = 2200; // just above C7
const MIN_LEVEL = 0.002; // quieter than this is silence
const REDUCE = 4;

// How well x[from..] matches itself `lag` samples later: 1 is perfect.
function match(x, from, lag) {
  let product = 0;
  let energy = 0;
  for (let i = from, end = x.length - lag; i < end; i++) {
    const a = x[i];
    const b = x[i + lag];
    product += a * b;
    energy += a * a + b * b;
  }
  return energy > 0 ? (2 * product) / energy : 0;
}

// Top of the parabola through three neighbouring values, as an offset from the middle one.
function peakOffset(left, middle, right) {
  const curve = left - 2 * middle + right;
  return curve < 0 ? (left - right) / (2 * curve) : 0;
}

// The best lag close to a guess, and how well it matches.
function refine(x, from, guess, shortest) {
  let lag = guess;
  let top = -1;
  for (let l = Math.max(shortest, guess - REDUCE); l <= guess + REDUCE; l++) {
    const s = match(x, from, l);
    if (s > top) { top = s; lag = l; }
  }
  return [lag, top];
}

// `clarity` is how well a period must repeat to count as a note, up to 1.
function createDetector(sampleRate, size, clarity) {
  const reduced = new Float32Array(Math.floor(size / REDUCE));
  const minLag = Math.max(2, Math.floor(sampleRate / REDUCE / MAX_HZ));
  const maxLag = Math.min(Math.ceil(sampleRate / REDUCE / MIN_HZ), Math.floor(reduced.length * 0.8));
  const shortest = Math.floor(sampleRate / MAX_HZ);
  const scores = new Float32Array(maxLag + 2);

  // Frequency in Hz of the note in `samples` (length `size`), or null if there is none.
  return function detect(samples) {
    let mean = 0;
    for (let i = 0; i < size; i++) mean += samples[i];
    mean /= size;
    let power = 0;
    for (let i = 0; i < reduced.length; i++) {
      let sum = 0;
      for (let j = 0; j < REDUCE; j++) {
        const s = samples[i * REDUCE + j] - mean;
        sum += s;
        power += s * s;
      }
      reduced[i] = sum / REDUCE;
    }
    if (Math.sqrt(power / size) < MIN_LEVEL) return null;

    for (let lag = 1; lag < scores.length; lag++) scores[lag] = match(reduced, 0, lag);

    // Skip the slope down from lag 0, then take the first peak that is nearly as
    // good as the best one: later peaks are multiples of the same period.
    let start = 1;
    while (start <= maxLag && scores[start] > 0) start++;
    start = Math.max(start, minLag);
    // Heights are read between the samples, or the short lags of high notes miss their peak.
    const peaks = [];
    let best = 0;
    for (let lag = start; lag <= maxLag; lag++) {
      const s = scores[lag];
      const left = scores[lag - 1];
      const right = scores[lag + 1];
      if (s <= 0 || s < left || s < right) continue;
      const offset = peakOffset(left, s, right);
      const height = s - ((left - right) * offset) / 4;
      peaks.push({ lag: lag + offset, height });
      best = Math.max(best, height);
    }
    const coarse = peaks.find((peak) => peak.height >= best * 0.9)?.lag;
    if (!coarse) return null;

    // Measure at full rate, on the most recent samples only so quick changes show.
    const guess = Math.round(coarse * REDUCE);
    const from = Math.max(0, size - Math.max(1024, guess * 4));
    let [lag, top] = refine(samples, from, guess, shortest);
    // Strong overtones can hide a high note in the reduced signal, which then reads
    // at a half, a third or less of its pitch. At full rate the true lag is just as good.
    if (lag < 200) {
      for (const divisor of [6, 5, 4, 3, 2]) {
        const [shorter, height] = refine(samples, from, Math.round(lag / divisor), shortest);
        if (height >= top * 0.95) {
          [lag, top] = [shorter, height];
          break;
        }
      }
    }
    if (top < clarity) return null;
    const hz = sampleRate / (lag + peakOffset(match(samples, from, lag - 1), top, match(samples, from, lag + 1)));
    return hz >= MIN_HZ && hz <= MAX_HZ ? hz : null;
  };
}

export const WINDOW = 4096; // samples a reading needs
const SHORT = 2048;
const SHORT_MIN_HZ = 90; // lower notes need the long window to be sure

// Call the result once for every new bit of sound, with the last WINDOW samples.
// The short window answers most notes, and follows changes quickly. The long one is for
// low or unclear notes; it is slower to run, so it only gets every fourth turn.
export function createPitchReader(sampleRate) {
  const short = createDetector(sampleRate, SHORT, 0.93);
  const long = createDetector(sampleRate, WINDOW, 0.85);
  let turn = 0;
  return function read(samples) {
    const hz = short(samples.subarray(WINDOW - SHORT));
    if (hz !== null && hz >= SHORT_MIN_HZ) return hz;
    return turn++ % 4 === 0 ? long(samples) : null;
  };
}
