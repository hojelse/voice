import { createPitchReader } from './pitch.js';
import { SCALES, hzToMidi, midiToHz, noteNames, octaveOf, scaleNotes } from './notes.js';

const $ = (id) => document.getElementById(id);
const SECONDS = 6; // what fits across the chart
const MAX_GAP = 0.05; // seconds without a reading before the line breaks
const IN_TUNE = 0.2; // semitones from the closest note that still count as in tune
const STEADY = 0.18; // seconds of voice behind a block's color: one swing of vibrato
const SHORTEST_BLOCK = 0.1; // seconds; anything briefer is a slide between notes
const LOWEST = 24; // C1
const HIGHEST = 96; // C7

let notes; // the notes with a line on the chart, 0 (C) to 11 (B)
let names;
let mic = null; // { context, stream } while listening
let starting = false;
let center = 60; // the pitch halfway up the chart; C4 until you drag it

const pitchClass = (note) => ((note % 12) + 12) % 12;

// --- Recording ---
// Each hop leaves one pitch and the reach of the sound wave. The whole recording is
// kept until the next one starts; an hour takes about 14 MB.

let hopSeconds = 1 / 187.5; // time between readings
let pitches; // MIDI numbers, NaN where there is no pitch
let blocks; // the closest note to each pitch, NaN where there is no pitch
let offs; // semitones from that note, averaged so that vibrato evens out
let highs; // highest and lowest sample, -1 to 1
let lows;
let count = 0; // hops recorded so far
let scrolledTo = 0; // the hop at the right edge, when looking back

function longer(array, length) {
  const copy = new Float32Array(length);
  copy.set(array);
  return copy;
}

function newRecording(sampleRate) {
  const { read, hop, window } = createPitchReader(sampleRate);
  hopSeconds = hop / sampleRate;
  pitches = new Float32Array(8192);
  blocks = new Float32Array(8192);
  offs = new Float32Array(8192);
  highs = new Float32Array(8192);
  lows = new Float32Array(8192);
  count = scrolledTo = glide = 0;
  const samples = new Float32Array(window);
  let note = NaN;
  const record = (block) => {
    samples.copyWithin(0, hop);
    samples.set(block, window - hop);
    const hz = read(samples);
    if (count === pitches.length) {
      [pitches, blocks, offs, highs, lows] = [pitches, blocks, offs, highs, lows].map((array) => longer(array, count * 2));
    }
    pitches[count] = hz === null ? NaN : hzToMidi(hz);
    // Stay on a note until the pitch is clearly past halfway, or the blocks would flicker there.
    if (!Number.isNaN(pitches[count]) && !(Math.abs(pitches[count] - note) < 0.6)) note = Math.round(pitches[count]);
    blocks[count] = hz === null ? NaN : note;
    offs[count] = averageOff(count);
    highs[count] = Math.max(...block);
    lows[count] = Math.min(...block);
    count++;
  };
  return { hop, record };
}

function averageOff(hop) {
  let sum = 0;
  let readings = 0;
  for (let i = hop; i >= 0 && (hop - i) * hopSeconds < STEADY; i--) {
    if (Number.isNaN(blocks[i])) continue;
    if (blocks[i] !== blocks[hop]) break;
    sum += pitches[i] - blocks[i];
    readings++;
  }
  return readings ? sum / readings : NaN;
}

// The middle one of the readings in the 60 ms before a hop, or null without a voice.
function pitchBefore(end) {
  const from = Math.max(0, Math.round(end - 0.06 / hopSeconds));
  const recent = [];
  for (let hop = from; hop < end; hop++) if (!Number.isNaN(pitches[hop])) recent.push(pitches[hop]);
  return recent.length < 2 ? null : recent.sort((a, b) => a - b)[recent.length >> 1];
}

// --- Microphone ---

const MIC_ERRORS = {
  NotAllowedError: 'The microphone is blocked. Allow it for this site in your browser, then press start again.',
  NotFoundError: 'No microphone found. Connect one, then press start again.',
  NotReadableError: 'The microphone could not be opened. Close other apps that use it, then press start again.',
};

async function start() {
  if (starting) return;
  starting = true;
  $('error').textContent = '';
  reading = null;
  let context;
  let stream;
  try {
    // Made before waiting for permission, while the browser still counts this as a click.
    context = new AudioContext({ latencyHint: 'interactive' });
    // Call clean-up features bend and mute singing, so ask for the plain signal.
    await Promise.all([
      navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      }).then((granted) => (stream = granted)),
      context.audioWorklet.addModule('recorder.js'),
    ]);
    await context.resume();
    const { hop, record } = newRecording(context.sampleRate);
    const recorder = new AudioWorkletNode(context, 'recorder', { processorOptions: { hop } });
    recorder.port.onmessage = ({ data }) => { if (mic?.context === context) record(data); };
    const source = context.createMediaStreamSource(stream);
    // The recorder's output is silent; browsers only run what leads to the speakers.
    source.connect(recorder).connect(context.destination);
    mic = { context, stream, source, recorder };
    stream.getAudioTracks()[0].addEventListener('ended', () => {
      stop();
      $('error').textContent = 'The microphone was disconnected.';
    });
    $('mic').textContent = 'Stop';
    requestAnimationFrame(frame);
  } catch (error) {
    stream?.getTracks().forEach((track) => track.stop());
    context?.close();
    $('error').textContent = navigator.mediaDevices
      ? MIC_ERRORS[error.name] ?? `The microphone could not be started: ${error.message}`
      : 'This browser only allows the microphone on a secure (https) page.';
  } finally {
    starting = false;
  }
}

function stop() {
  if (!mic) return;
  mic.stream.getTracks().forEach((track) => track.stop());
  mic.context.close();
  mic = null;
  $('mic').textContent = 'Start';
  scrollTo(count); // the recording stays, to look back at
}

function frame(time) {
  if (!mic) return;
  // The browser can pause audio, for example during a phone call.
  if (mic.context.state !== 'running') mic.context.resume().catch(() => {});
  // Digits that change every frame can't be read. The line is what is live.
  if (time - readingTime > 100) {
    readingTime = time;
    reading = pitchBefore(count);
  }
  draw();
  requestAnimationFrame(frame);
}

// --- Chart ---

const canvas = $('chart');
const pen = canvas.getContext('2d');
const RULER = 60; // px for the ruler on the right
const HEADER = 56; // px for the figures at the top
const FONT = 'ui-monospace, Menlo, Consolas, monospace';
let width = 0;
let height = 0;
let waveHeight = 0; // px for the sound wave at the bottom
let span = 18; // semitones on screen
let ink = '';
let blockColors = []; // from in tune to halfway to the next note
let reading = null; // the pitch shown in figures
let readingTime = 0;

// The colors of a tuner: green in tune, through amber, to red halfway to the next note.
function mixBlockColors() {
  const style = getComputedStyle(canvas);
  const [good, near, off] = [style.borderTopColor, style.borderRightColor, style.borderBottomColor]
    .map((color) => color.match(/[\d.]+/g).map(Number));
  const mix = (a, b, part) => `rgb(${[0, 1, 2].map((c) => Math.round(a[c] + (b[c] - a[c]) * part)).join(', ')})`;
  blockColors = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (i < 4 ? mix(good, near, i / 4) : mix(near, off, (i - 4) / 4)));
}
function blockColor(off) {
  const part = (Math.abs(off) - IN_TUNE) / (0.5 - IN_TUNE);
  return blockColors[Math.round(Math.max(0, Math.min(1, part)) * 8)];
}

const semitoneHeight = () => (height - waveHeight - HEADER) / span;

function draw() {
  const bottom = height - waveHeight; // of the pitch chart
  const step = semitoneHeight();
  const y = (pitch) => (HEADER + bottom) / 2 - (pitch - center) * step;
  const right = width - RULER;
  const speed = right / SECONDS;
  const end = mic ? count : scrolledTo;
  const x = (hop) => right - (end - 1 - hop) * hopSeconds * speed;
  const line = (x1, y1, x2, y2) => { pen.moveTo(x1, y1); pen.lineTo(x2, y2); };
  const first = Math.max(0, Math.floor(end - SECONDS / hopSeconds) - 1);

  pen.clearRect(0, 0, width, height);
  pen.strokeStyle = pen.fillStyle = ink;
  pen.lineWidth = 1;

  // Paper: a line per second, moving along with the recording.
  pen.globalAlpha = 0.1;
  pen.beginPath();
  const elapsed = end * hopSeconds;
  for (let second = Math.ceil(elapsed - SECONDS); second <= elapsed; second++) {
    const at = right - (elapsed - second) * speed;
    line(at, HEADER, at, height);
  }
  pen.stroke();
  if (!mic && count > 0) {
    pen.globalAlpha = 0.75;
    pen.font = `11px ${FONT}`;
    pen.textAlign = 'left';
    pen.textBaseline = 'alphabetic';
    for (let second = Math.max(0, Math.ceil(elapsed - SECONDS)); second <= elapsed; second++) {
      const at = right - (elapsed - second) * speed;
      if (second % 2 === 0) pen.fillText(`${Math.floor(second / 60)}:${String(second % 60).padStart(2, '0')}`, at + 3, bottom + 12);
    }
  }

  pen.save();
  pen.beginPath();
  pen.rect(0, HEADER, width, bottom - HEADER);
  pen.clip();

  // A line per note, and a ruler with marks every 10 or 20 cents.
  pen.textBaseline = 'middle';
  pen.textAlign = 'right';
  // Fewer marks and smaller names as more notes share the height.
  const marks = step >= 40 ? [-4, -3, -2, -1, 0, 1, 2, 3, 4, 5] : step >= 20 ? [-4, -2, 0, 2, 4] : [0];
  const nameSize = Math.min(13, step * 0.95);
  for (let note = Math.floor(center - span / 2 - 1); note <= Math.ceil(center + span / 2 + 1); note++) {
    const chosen = notes.has(pitchClass(note));
    pen.globalAlpha = 0.35;
    pen.beginPath();
    for (const tenth of marks) {
      const at = y(note + tenth / 10);
      line(right, at, right + (tenth === 0 ? 14 : tenth === 5 ? 9 : 5), at);
    }
    pen.stroke();
    if (!chosen) continue;
    pen.globalAlpha = pitchClass(note) === 0 ? 0.45 : 0.18;
    pen.beginPath();
    line(0, y(note), right, y(note));
    pen.stroke();
    if (nameSize < 9 && pitchClass(note) !== 0) continue;
    pen.globalAlpha = 0.75;
    pen.font = `${Math.max(9, nameSize)}px ${FONT}`;
    pen.fillText(names[pitchClass(note)] + octaveOf(note), width - 8, y(note));
  }

  // Under the line, a block for the closest note, as in a MIDI editor. It is as tall as
  // "in tune" is wide, and its color follows how close the voice is.
  pen.save();
  const shapes = new Path2D();
  let from = -1; // where the current block starts
  let until = -1; // its latest reading
  const closeBlock = (to) => {
    if ((to - from) * hopSeconds < SHORTEST_BLOCK) return;
    const tall = step * IN_TUNE * 2;
    shapes.roundRect(x(from), y(blocks[from]) - tall / 2, x(to) - x(from), tall, Math.min(5, tall / 2));
  };
  // Start a second early, so that a block's left end is not redrawn at the edge.
  const early = Math.max(0, first - Math.round(1 / hopSeconds));
  for (let hop = early; hop < end; hop++) {
    if (Number.isNaN(blocks[hop])) continue;
    const joined = from >= 0 && (hop - until) * hopSeconds <= MAX_GAP;
    if (!joined || blocks[hop] !== blocks[from]) {
      if (from >= 0) closeBlock(joined ? hop - 1 : until);
      from = hop;
    }
    until = hop;
  }
  if (from >= 0) closeBlock(until);
  pen.clip(shapes);
  pen.globalAlpha = 1;
  for (let hop = first; hop < end; hop++) {
    if (Number.isNaN(blocks[hop])) continue;
    // Wide enough to reach the next reading; the next one paints over the rest.
    pen.fillStyle = blockColor(offs[hop]);
    pen.fillRect(x(hop), y(blocks[hop]) - step / 2, MAX_GAP * speed, step);
  }
  pen.restore();

  // The pen line, exactly as measured: every reading, joined to the one before it.
  pen.globalAlpha = 1;
  pen.lineWidth = 1.75;
  pen.lineJoin = pen.lineCap = 'round';
  pen.beginPath();
  let last = -Infinity;
  let lastPitch = 0;
  for (let hop = first; hop < end; hop++) {
    const pitch = pitches[hop];
    if (Number.isNaN(pitch)) continue;
    // No line through a pause or a leap: nothing was measured in between.
    // A reading on its own still leaves a dot.
    if ((hop - last) * hopSeconds > MAX_GAP || Math.abs(pitch - lastPitch) > 1) pen.moveTo(x(hop), y(pitch));
    pen.lineTo(x(hop), y(pitch));
    last = hop;
    lastPitch = pitch;
  }
  pen.stroke();
  // The needle, from the pen to the ruler.
  if (mic && (count - last) * hopSeconds < MAX_GAP) {
    pen.beginPath();
    line(right, y(lastPitch), right + 20, y(lastPitch));
    pen.lineWidth = 3;
    pen.stroke();
  }

  // Where the pitch is off the chart, a bar along that edge takes the line's place.
  const highest = center + span / 2;
  const lowest = center - span / 2;
  const barWidth = Math.max(1, hopSeconds * speed * 2);
  for (let hop = first; hop < end; hop++) {
    const pitch = pitches[hop];
    if (pitch > highest) pen.fillRect(x(hop) - barWidth, HEADER, barWidth, 4);
    if (pitch < lowest) pen.fillRect(x(hop) - barWidth, bottom - 4, barWidth, 4);
  }
  // On the ruler, an arrow and the note say which way to drag, and how far.
  if (reading !== null && (reading > highest || reading < lowest)) {
    const up = reading > highest;
    const note = Math.round(reading);
    pen.font = `600 16px ${FONT}`;
    pen.clearRect(right + 1, up ? HEADER : bottom - 32, RULER, 32);
    pen.fillText(`${up ? '↑' : '↓'}${names[pitchClass(note)]}${octaveOf(note)}`, width - 8, up ? HEADER + 16 : bottom - 16);
  }
  pen.restore();

  // The sound wave. The square root keeps quiet sounds visible.
  const middle = height - waveHeight / 2;
  const reach = (sample) => middle - Math.sign(sample) * Math.sqrt(Math.min(1, Math.abs(sample))) * (waveHeight / 2 - 6);
  pen.beginPath();
  line(0, middle, right, middle);
  for (let hop = first; hop < end; hop++) {
    line(x(hop), reach(highs[hop]), x(hop), reach(lows[hop]));
  }
  pen.globalAlpha = 0.6;
  pen.lineWidth = 0.5;
  pen.stroke();
  pen.globalAlpha = 0.45;
  pen.lineWidth = 1;
  pen.beginPath();
  line(0, bottom, width, bottom);
  line(right, HEADER, right, height);
  pen.stroke();

  // Figures.
  pen.globalAlpha = 1;
  pen.textBaseline = 'middle';
  pen.font = `20px ${FONT}`;
  if (reading !== null) {
    const note = Math.round(reading);
    const cents = Math.round((reading - note) * 100);
    const sign = cents < 0 ? '−' : '+';
    pen.textAlign = 'left';
    pen.fillText(`${names[pitchClass(note)]}${octaveOf(note)} ${sign}${Math.abs(cents)} cents`, 16, HEADER / 2);
    pen.textAlign = 'right';
    pen.fillText(`${midiToHz(reading).toFixed(1)} Hz`, width - 16, HEADER / 2);
  }
}

function resize() {
  const ratio = devicePixelRatio;
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  waveHeight = Math.max(48, Math.min(110, height * 0.16));
  ink = getComputedStyle(canvas).color;
  mixBlockColors();
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  draw();
}
new ResizeObserver(resize).observe(canvas);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', resize);

// --- Dragging ---

// Up and down moves through the notes. Once stopped, sideways moves through the recording.

let drag = null; // { pointer, axis, x, y, time } while a finger or the mouse holds the chart
let glide = 0; // px per ms the recording still moves after a swipe

function scrollTo(hop) {
  scrolledTo = Math.max(Math.min(count, SECONDS / hopSeconds), Math.min(count, hop));
  reading = pitchBefore(scrolledTo);
  draw();
}

const hopsPerPixel = () => SECONDS / hopSeconds / (width - RULER);

function keepGliding(before) {
  requestAnimationFrame((time) => {
    if (mic || drag || Math.abs(glide) < 0.02) return;
    const passed = Math.min(50, Math.max(0, time - before));
    scrollTo(scrolledTo - glide * passed * hopsPerPixel());
    glide *= 0.997 ** passed;
    keepGliding(time);
  });
}

canvas.addEventListener('pointerdown', (event) => {
  if (drag || event.button !== 0) return;
  glide = 0;
  drag = { pointer: event.pointerId, axis: null, x: event.clientX, y: event.clientY, time: event.timeStamp };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', (event) => {
  if (event.pointerId !== drag?.pointer) return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  // One direction per drag, so that looking back doesn't shift the notes.
  if (mic) drag.axis = 'y';
  else if (!drag.axis) {
    if (Math.hypot(dx, dy) < 6) return;
    drag.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
  }
  if (drag.axis === 'y') {
    center = Math.max(LOWEST, Math.min(HIGHEST, center + dy / semitoneHeight()));
    if (!mic) draw(); // while listening, every frame is drawn anyway
  } else {
    glide = glide * 0.5 + (dx / Math.max(1, event.timeStamp - drag.time)) * 0.5;
    scrollTo(scrolledTo - dx * hopsPerPixel());
  }
  drag.x = event.clientX;
  drag.y = event.clientY;
  drag.time = event.timeStamp;
});
for (const type of ['pointerup', 'pointercancel']) {
  canvas.addEventListener(type, (event) => {
    if (event.pointerId !== drag?.pointer) return;
    const { axis, time } = drag;
    drag = null;
    if (axis === 'y') save('center', center);
    // A finger that rested before letting go leaves the recording where it is.
    if (axis === 'x' && event.timeStamp - time < 60) keepGliding(performance.now());
  });
}

// --- Controls ---

// Settings stay in this browser. Storage can be unavailable, for example in private mode.
function save(name, value) {
  try { localStorage.setItem(name, value); } catch { /* not remembered */ }
}
function load(name) {
  try { return localStorage.getItem(name); } catch { return null; }
}

function pickScale() {
  const scale = $('scale').value;
  const key = Number($('key').value);
  notes = scaleNotes(key, scale);
  names = noteNames(key, scale);
  for (const option of $('key').options) option.text = noteNames(option.index, scale)[option.index];
  $('key').hidden = scale === 'all'; // every key has the same 12 notes
  draw();
}

for (const [id, { name }] of Object.entries(SCALES)) $('scale').add(new Option(name, id));
for (let key = 0; key < 12; key++) $('key').add(new Option('', key));

function pickRange() {
  span = Number($('range').value);
  save('range', span);
  draw();
}

for (const [semitones, name] of [[6, '½ octave'], [12, '1 octave'], [18, '1½ octaves'], [24, '2 octaves'], [36, '3 octaves']]) {
  $('range').add(new Option(name, semitones));
}
$('range').value = load('range') ?? '18';
if (!$('range').value) $('range').value = '18';
const savedCenter = Number(load('center'));
if (savedCenter >= LOWEST && savedCenter <= HIGHEST) center = savedCenter;

$('mic').addEventListener('click', () => (mic ? stop() : start()));
$('scale').addEventListener('change', pickScale);
$('key').addEventListener('change', pickScale);
$('range').addEventListener('change', pickRange);

pickScale();
pickRange();
