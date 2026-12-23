// Notes are MIDI numbers: 60 is C4, 69 is A4 (440 Hz), one per semitone.
// A pitch between two notes is a fraction; 0.01 is one cent.

const SHARPS = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLATS = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
const FLAT_MAJOR_KEYS = [1, 3, 5, 8, 10];

// `major` is how far up the major key with the same key signature is.
export const SCALES = {
  all: { name: 'All 12 notes', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  major: { name: 'Major', steps: [0, 2, 4, 5, 7, 9, 11], major: 0 },
  minor: { name: 'Natural minor', steps: [0, 2, 3, 5, 7, 8, 10], major: 3 },
  harmonicMinor: { name: 'Harmonic minor', steps: [0, 2, 3, 5, 7, 8, 11], major: 3 },
  majorPentatonic: { name: 'Major pentatonic', steps: [0, 2, 4, 7, 9], major: 0 },
  minorPentatonic: { name: 'Minor pentatonic', steps: [0, 3, 5, 7, 10], major: 3 },
  blues: { name: 'Blues', steps: [0, 3, 5, 6, 7, 10], major: 3 },
  dorian: { name: 'Dorian', steps: [0, 2, 3, 5, 7, 9, 10], major: 10 },
  mixolydian: { name: 'Mixolydian', steps: [0, 2, 4, 5, 7, 9, 10], major: 5 },
};

export const hzToMidi = (hz) => 69 + 12 * Math.log2(hz / 440);
export const midiToHz = (midi) => 440 * 2 ** ((midi - 69) / 12);

// The notes of a scale as a set of 0 (C) to 11 (B).
export const scaleNotes = (key, scale) => new Set(SCALES[scale].steps.map((step) => (key + step) % 12));

// The 12 note names, spelled with flats in keys that are written with flats.
export function noteNames(key, scale) {
  const { major } = SCALES[scale] ?? {};
  return major !== undefined && FLAT_MAJOR_KEYS.includes((key + major) % 12) ? FLATS : SHARPS;
}

export const octaveOf = (midi) => Math.floor(midi / 12) - 1;
