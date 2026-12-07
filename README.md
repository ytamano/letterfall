# Letterfall

A small word game that plays like Boggle crossed with a brick breaker. Swipe a word, smash those tiles, and let the letters fall.

Everything runs in the browser. The dictionary is the public-domain ENABLE word list, bundled in `src/words.txt`, so a word check never leaves the device.

Play: https://ytamano.github.io/letterfall/

## Develop

Game source lives in `src/` (`js/engine.js`, `js/ui.js`, `css/styles.css`, `fonts/`, `words.txt`). The dev page loads those files separately, so it needs a local server:

```bash
python3 -m http.server 8080 --directory src
```

Open http://localhost:8080

`file://` will not load the dev page's dictionary. The built file does.

## Test

```bash
npm test
```

That runs `node --test` on `src/tests/engine.test.mjs`.

## Build

```bash
npm run build
```

`scripts/build.mjs` inlines the CSS, the fonts (base64), the engine, the UI, and `words.txt` into one HTML file and writes it to the repo root `index.html`. That file is the whole game. It does not fetch anything, and it opens from `file://` or any static host.

`npm run build -- --check` exits with an error when root `index.html` is not the current build. GitHub Actions runs the tests and that check on pull requests. It does not deploy.

## Publish

GitHub Pages serves the `main` branch from `/`. Merging to `main` publishes the root `index.html` to https://ytamano.github.io/letterfall/

## How to play

- The well is 8 rows by 6 columns and starts with only the bottom 4 rows filled. The board fills the screen. Score, best, and the found-word list sit in a compact header; the list opens as a panel.
- Drag through neighboring letters, including diagonals. A tile can be used once. Drag back onto the previous tile to undo.
- Release on a real word of at least 3 letters. Those tiles shatter, and tiles above fall down to fill the gaps. Submitting a word, valid or not, does not drop a row.
- A new row falls on a timer. The bar above the board drains toward the next drop. The gap starts at 11 seconds and eases to 3 seconds over 4 minutes of play (`DROP_PACE` in `src/js/engine.js`).
- If a row is due while a swipe or a clear animation is still going, it waits until both have finished.
- **Pause** freezes the timer. Hiding the page pauses too. The game ends when the top row is full. Longer words score much more. Letters follow English frequency, and Q is a Qu tile.
- **Restart** begins again. Your best score is kept in `localStorage` on this device.

Touch and mouse both use pointer events. The board does not scroll or zoom the page while you drag, including on an iPad.

## Fonts

Fredoka and Nunito are bundled under the SIL Open Font License. See `src/fonts/Fredoka-OFL.txt` and `src/fonts/Nunito-OFL.txt`.
