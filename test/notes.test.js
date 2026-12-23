import test from 'node:test';
import assert from 'node:assert/strict';
import { hzToMidi, midiToHz, noteNames, octaveOf, scaleNotes } from '../public/notes.js';

test('pitches have the right number and octave', () => {
  assert.equal(hzToMidi(440), 69);
  assert.equal(midiToHz(81), 880);
  assert.equal(octaveOf(24), 1); // C1
  assert.equal(octaveOf(59), 3); // B3
  assert.equal(octaveOf(60), 4); // C4
});

test('scales start on their key', () => {
  assert.deepEqual([...scaleNotes(7, 'major')].sort((a, b) => a - b), [0, 2, 4, 6, 7, 9, 11]);
  assert.equal(scaleNotes(0, 'all').size, 12);
});

test('flat keys are spelled with flats', () => {
  assert.equal(noteNames(5, 'major')[10], 'B♭'); // F major
  assert.equal(noteNames(0, 'minor')[3], 'E♭'); // C minor
  assert.equal(noteNames(2, 'major')[6], 'F♯'); // D major
  assert.equal(noteNames(5, 'all')[10], 'A♯');
});
