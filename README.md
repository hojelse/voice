# voice

A web page that records the pitch of your voice live, like a seismograph. It runs entirely in the browser: no audio leaves the device.

- The pen line is your pitch as measured, about 190 times a second, over the last 6 seconds. Nothing is smoothed or snapped to a note.
- The blocks behind the line show the closest note, as in a MIDI editor. They reach 20 cents either way, so the line stays inside while you are in tune.
- A block is green in tune, and turns amber and then red towards the next note. Its color averages out vibrato.
- The ruler has marks every 10 or 20 cents (100 cents is one semitone), from C1 to C7.
- Drag the chart up or down to move it. When your voice is off the chart, a bar along that edge and an arrow with the note show where it is.
- The strip at the bottom is the sound wave itself, in step with the pitch.
- The figures at the top give the nearest note, the distance to it, and the frequency.
- Pick a scale and key to show lines for only those notes.
- Choose how much fits on the chart, from half an octave to three. It starts at 1½ octaves and remembers your choice, and where you dragged it.
- Stop, then drag sideways to look back through the whole recording. It is kept until you press Start again or leave the page.

Notes are tuned to A4 = 440 Hz.

## Set up GitHub Pages

Under **Settings → Pages**, set **Source** to **GitHub Actions**. Every push to `main` then runs the tests and publishes `public/`.

GitHub's free plan only offers Pages for public repositories.

## Run locally

Needs Node 20 or newer for the tests; there is nothing to install.

```sh
npm test
python3 -m http.server -d public
```

Open <http://localhost:8000>. Browsers only allow the microphone on `localhost` or over https.

## How it works

`public/pitch.js` finds the pitch with the McLeod method, `public/notes.js` holds the notes and scales, `public/recorder.js` collects sound on the audio thread, and `public/app.js` handles the microphone, drawing and controls. It is plain JavaScript: a reading takes well under a millisecond on a computer, so WebAssembly isn't needed.
