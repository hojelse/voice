// Pitch detection with the McLeod method: find the lag at which the signal best
// matches itself. The search runs on a signal reduced 2x or 4x, and only the winning
// lag is measured at full rate, so a frame costs well under a millisecond.

const MIN_HZ = 30; // just below C1
const MAX_HZ = 2200; // just above C7
const MIN_LEVEL = 0.001; // quieter than this is silence
const SHORT_MIN_HZ = 90; // lower notes need the long window to be sure
const SHORT_SECONDS = 0.021; // least sound to measure a pitch on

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

// The best lag close to a guess, and how well it matches, both read between the samples.
function refine(x, from, guess, reach, shortest) {
  let lag = guess;
  let top = -1;
  for (let l = Math.max(shortest, guess - reach); l <= guess + reach; l++) {
    const s = match(x, from, l);
    if (s > top) { top = s; lag = l; }
  }
  if (top < 0) return [lag, top];
  const left = match(x, from, lag - 1);
  const right = match(x, from, lag + 1);
  const offset = peakOffset(left, top, right);
  if (Math.abs(offset) > 1) return [lag, top]; // a slope, not a peak
  return [lag + offset, top - ((left - right) * offset) / 4];
}

// `clarity` is how well a period must repeat to count as a note, up to 1.
function createDetector(sampleRate, size, reduce, clarity) {
  const reduced = new Float32Array(Math.floor(size / reduce));
  const minLag = Math.max(2, Math.floor(sampleRate / reduce / MAX_HZ));
  const maxLag = Math.min(Math.ceil(sampleRate / reduce / MIN_HZ), Math.floor(reduced.length * 0.8));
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
      for (let j = 0; j < reduce; j++) {
        const s = samples[i * reduce + j] - mean;
        sum += s;
        power += s * s;
      }
      reduced[i] = sum / reduce;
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
    const guess = Math.round(coarse * reduce);
    const from = Math.max(0, size - Math.max(Math.round(sampleRate * SHORT_SECONDS), guess * 4));
    let [lag, top] = refine(samples, from, guess, reduce, shortest);
    // Strong overtones can hide a high note in the reduced signal, which then reads
    // at a half, a third or less of its pitch. At full rate the true lag is just as good.
    if (lag < sampleRate / 240) {
      for (const divisor of [6, 5, 4, 3, 2]) {
        const [shorter, height] = refine(samples, from, Math.round(lag / divisor), reduce, shortest);
        if (height >= top * (reduce === 2 ? 0.9 : 0.95)) {
          [lag, top] = [shorter, height];
          break;
        }
      }
    }
    if (top < clarity) return null;
    const hz = sampleRate / lag;
    return hz >= MIN_HZ && hz <= MAX_HZ ? hz : null;
  };
}

// Call the result once for every new `hop` samples, with the last `window` samples.
// Both are set in time, not samples: Bluetooth microphones often run at 16 or 24 kHz.
// The short window answers most notes, and follows changes quickly. The long one is for
// low or unclear notes; it is slower to run, so it only gets every second turn.
export function createPitchReader(sampleRate) {
  const reduce = sampleRate < 32000 ? 2 : 4;
  const hop = Math.round(sampleRate / 187.5); // about 5 ms
  const half = Math.round((sampleRate * 0.0427) / reduce) * reduce;
  const window = half * 2;
  const short = createDetector(sampleRate, half, reduce, 0.93);
  const long = createDetector(sampleRate, window, reduce, 0.8);
  let turn = 0;
  function read(samples) {
    const hz = short(samples.subarray(half));
    if (hz !== null && hz >= SHORT_MIN_HZ) return hz;
    return turn++ % 2 === 0 ? long(samples) : null;
  }
  return { read, hop, window };
}
