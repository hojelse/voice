import { WINDOW, createPitchReader } from './pitch.js';
import { SCALES, hzToMidi, midiToHz, noteNames, octaveOf, scaleNotes } from './notes.js';

const $ = (id) => document.getElementById(id);
const HOP = 256; // samples between readings, about 5 ms
const SECONDS = 6; // length of the chart
const LOWEST = 24; // C1
const HIGHEST = 96; // C7

let notes; // the notes with a line on the chart, 0 (C) to 11 (B)
let names;
let mic = null; // { context, stream } while listening
let starting = false;
let center = 60; // the pitch halfway up the chart; C4 to begin with

const pitchClass = (note) => ((note % 12) + 12) % 12;

// --- Recording ---
// Each hop leaves one pitch and the reach of the sound wave, in arrays that wrap around.

let hopSeconds = HOP / 48000;
let pitches = new Float32Array(0); // MIDI numbers, NaN where there is no pitch
let highs = new Float32Array(0); // highest and lowest sample, -1 to 1
let lows = new Float32Array(0);
let count = 0; // hops recorded so far

function newRecording(sampleRate) {
  hopSeconds = HOP / sampleRate;
  const length = Math.ceil(SECONDS / hopSeconds) + 1;
  pitches = new Float32Array(length).fill(NaN);
  highs = new Float32Array(length);
  lows = new Float32Array(length);
  count = 0;
  const samples = new Float32Array(WINDOW);
  const read = createPitchReader(sampleRate);
  return (block) => {
    samples.copyWithin(0, HOP);
    samples.set(block, WINDOW - HOP);
    const hz = read(samples);
    pitches[count % length] = hz === null ? NaN : hzToMidi(hz);
    highs[count % length] = Math.max(...block);
    lows[count % length] = Math.min(...block);
    count++;
  };
}

// The middle one of the readings in the last 60 ms, or null without a voice.
function currentPitch() {
  const recent = [];
  for (let i = count - 1; i >= Math.max(0, count - 0.06 / hopSeconds); i--) {
    const pitch = pitches[i % pitches.length];
    if (!Number.isNaN(pitch)) recent.push(pitch);
  }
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
    const recorder = new AudioWorkletNode(context, 'recorder', { processorOptions: { hop: HOP } });
    const record = newRecording(context.sampleRate);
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
  draw(); // the recording stays, to look back at
}

function frame(time) {
  if (!mic) return;
  // The browser can pause audio, for example during a phone call.
  if (mic.context.state !== 'running') mic.context.resume().catch(() => {});
  const pitch = currentPitch();
  if (pitch !== null) follow(pitch);
  // Digits that change every frame can't be read. The line is what is live.
  if (time - readingTime > 100) {
    readingTime = time;
    reading = pitch;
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
let span = 12; // semitones on screen
let ink = '';
let reading = null; // the pitch shown in figures
let readingTime = 0;

// Move the paper only when the pen nears its edge, so the lines mostly stand still.
function follow(pitch) {
  const room = span / 2 - 2;
  const goal = Math.max(pitch - room, Math.min(pitch + room, center));
  center += (Math.max(LOWEST, Math.min(HIGHEST, goal)) - center) * 0.15;
}

function draw() {
  const bottom = height - waveHeight; // of the pitch chart
  const step = (bottom - HEADER) / span; // px per semitone
  const y = (pitch) => (HEADER + bottom) / 2 - (pitch - center) * step;
  const right = width - RULER;
  const speed = right / SECONDS;
  const x = (hop) => right - (count - 1 - hop) * hopSeconds * speed;
  const line = (x1, y1, x2, y2) => { pen.moveTo(x1, y1); pen.lineTo(x2, y2); };
  const oldest = Math.max(0, count - pitches.length);

  pen.clearRect(0, 0, width, height);
  pen.strokeStyle = pen.fillStyle = ink;
  pen.lineWidth = 1;

  // Paper: a line per second, moving along with the recording.
  pen.globalAlpha = 0.1;
  pen.beginPath();
  const elapsed = count * hopSeconds;
  for (let second = Math.ceil(elapsed - SECONDS); second <= elapsed; second++) {
    const at = right - (elapsed - second) * speed;
    line(at, HEADER, at, height);
  }
  pen.stroke();

  pen.save();
  pen.beginPath();
  pen.rect(0, HEADER, width, bottom - HEADER);
  pen.clip();

  // A line per note, and a ruler with a mark every 10 cents.
  pen.textBaseline = 'middle';
  pen.textAlign = 'right';
  for (let note = Math.floor(center - span / 2 - 1); note <= Math.ceil(center + span / 2 + 1); note++) {
    const chosen = notes.has(pitchClass(note));
    pen.globalAlpha = 0.35;
    pen.beginPath();
    for (let tenth = -4; tenth <= 5; tenth++) {
      const at = y(note + tenth / 10);
      line(right, at, right + (tenth === 0 ? 14 : tenth === 5 ? 9 : 5), at);
    }
    pen.stroke();
    if (!chosen) continue;
    pen.globalAlpha = pitchClass(note) === 0 ? 0.45 : 0.18;
    pen.beginPath();
    line(0, y(note), right, y(note));
    pen.stroke();
    pen.globalAlpha = 0.75;
    pen.font = `13px ${FONT}`;
    pen.fillText(names[pitchClass(note)] + octaveOf(note), width - 8, y(note));
  }

  // The pen line, exactly as measured: every reading, joined to the one before it.
  pen.globalAlpha = 1;
  pen.lineWidth = 1.75;
  pen.lineJoin = 'round';
  pen.beginPath();
  let last = -Infinity;
  let lastPitch = 0;
  for (let hop = oldest; hop < count; hop++) {
    const pitch = pitches[hop % pitches.length];
    if (Number.isNaN(pitch)) continue;
    // No line through a pause or a leap: nothing was measured in between.
    if ((hop - last) * hopSeconds > 0.04 || Math.abs(pitch - lastPitch) > 1) pen.moveTo(x(hop), y(pitch));
    else pen.lineTo(x(hop), y(pitch));
    last = hop;
    lastPitch = pitch;
  }
  pen.stroke();
  // The needle, from the pen to the ruler.
  if (mic && (count - last) * hopSeconds < 0.04) {
    pen.beginPath();
    line(right, y(lastPitch), right + 20, y(lastPitch));
    pen.lineWidth = 3;
    pen.stroke();
  }
  pen.restore();

  // The sound wave. The square root keeps quiet sounds visible.
  const middle = height - waveHeight / 2;
  const reach = (sample) => middle - Math.sign(sample) * Math.sqrt(Math.min(1, Math.abs(sample))) * (waveHeight / 2 - 6);
  pen.beginPath();
  line(0, middle, right, middle);
  for (let hop = oldest; hop < count; hop++) {
    line(x(hop), reach(highs[hop % highs.length]), x(hop), reach(lows[hop % lows.length]));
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
  span = Math.max(6, Math.min(14, (height - waveHeight - HEADER) / 44));
  ink = getComputedStyle(canvas).color;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  draw();
}
new ResizeObserver(resize).observe(canvas);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', resize);

// --- Controls ---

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

$('mic').addEventListener('click', () => (mic ? stop() : start()));
$('scale').addEventListener('change', pickScale);
$('key').addEventListener('change', pickScale);

pickScale();
