// Pure rules for Letterfall. No DOM here so the board, scoring, and gravity
// can be tested without a browser.

export const COLS = 6;
export const ROWS = 8;
export const START_ROWS = 4;
// During a drag, a new tile counts only when the pointer is this close to its
// center, as a fraction of the tile size. The corners of the square stay
// outside the circle, so a diagonal swipe can pass them without grabbing the
// tile beside the path. 0.38 sits in the 35–40% range.
export const DRAG_HIT_RADIUS = 0.38;
// Special tiles, combos, levels, and shuffle stay in the code and stay off.
export const SPECIALS = false;
export const SHUFFLE_COST = 80;
export const MOVE_BONUS = 35;
// A healthy board has this many distinct dictionary words on it, including
// some of four letters or more. The check is capped so it stays cheap.
export const MIN_FINDABLE_WORDS = 70;
export const MIN_LONG_WORDS = 20;

// Timed rows. Tweak these three numbers to retune the pace.
// The gap between rows eases on a cosine from startMs down to minMs
// across rampMs of active play, then stays at minMs.
// Defaults: 11.0s, 9.8s, 7.0s, 4.2s, 3.0s at 0, 1, 2, 3, and 4 minutes.
export const DROP_PACE = {
  startMs: 11_000,
  minMs: 3_000,
  rampMs: 4 * 60 * 1000,
};

export function dropIntervalMs(elapsedMs, pace = DROP_PACE) {
  const start = pace.startMs;
  const min = pace.minMs;
  const ramp = pace.rampMs;
  if (!(ramp > 0)) return min;
  const t = Math.min(1, Math.max(0, elapsedMs / ramp));
  const ease = (1 + Math.cos(Math.PI * t)) / 2;
  return Math.round(min + (start - min) * ease);
}

export const SCRABBLE = {
  A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1, J: 8, K: 5, L: 1, M: 3,
  N: 1, O: 1, P: 3, Q: 10, R: 1, S: 1, T: 1, U: 1, V: 4, W: 4, X: 8, Y: 4, Z: 10,
};

// Standard English letter frequency, in hundredths of a percent (E = 12.70%).
// Q is a Qu tile and keeps Q's real frequency. These weights are what
// randomLetter draws from for every spawned tile.
export const LETTER_WEIGHTS = [
  ["E", 1270], ["T", 906], ["A", 817], ["O", 751], ["I", 697],
  ["N", 675], ["S", 633], ["H", 609], ["R", 599], ["D", 425],
  ["L", 403], ["C", 278], ["U", 276], ["M", 241], ["W", 236],
  ["F", 223], ["G", 202], ["Y", 197], ["P", 193], ["B", 149],
  ["V", 98], ["K", 77], ["J", 15], ["X", 15], ["Qu", 10], ["Z", 7],
];
const WEIGHTS = LETTER_WEIGHTS;

let WEIGHT_TOTAL = 0;
const WEIGHT_CUM = WEIGHTS.map(([letter, weight]) => {
  WEIGHT_TOTAL += weight;
  return [letter, WEIGHT_TOTAL];
});

export const LEVELS = [
  { name: "Warm-up", target: 300, moves: 18, brick: 0, bomb: 0.035, mult: 0.08 },
  { name: "Loose Bricks", target: 520, moves: 16, brick: 0.1, bomb: 0.045, mult: 0.09 },
  { name: "Bomb Bay", target: 800, moves: 16, brick: 0.13, bomb: 0.07, mult: 0.09 },
  { name: "Stoneworks", target: 1150, moves: 16, brick: 0.17, bomb: 0.065, mult: 0.1 },
  { name: "Letterstorm", target: 1550, moves: 16, brick: 0.2, bomb: 0.08, mult: 0.1 },
];

export function levelConfig(level) {
  const index = level - 1;
  if (index < LEVELS.length) return { ...LEVELS[index], level };
  const extra = level - LEVELS.length;
  const last = LEVELS[LEVELS.length - 1];
  return {
    name: `Endless ${extra}`,
    target: last.target + extra * 400,
    moves: 17,
    brick: 0.22,
    bomb: 0.08,
    mult: 0.1,
    level,
  };
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomLetter(rng) {
  const roll = rng() * WEIGHT_TOTAL;
  for (const [letter, cumulative] of WEIGHT_CUM) {
    if (roll < cumulative) return letter;
  }
  return "E";
}

export function rollKind(rng, level) {
  if (!SPECIALS) return "normal";
  const cfg = levelConfig(level);
  const roll = rng();
  if (roll < cfg.brick) return "brick";
  if (roll < cfg.brick + cfg.bomb) return "bomb";
  if (roll < cfg.brick + cfg.bomb + cfg.mult) return "mult";
  return "normal";
}

export function countsAsMove(status) {
  // Dormant specials bookkeeping. The live game drops rows on a timer,
  // not when a word is submitted.
  return status === "ok" || status === "invalid";
}

export function createTile(rng, level, nextId) {
  return {
    id: nextId(),
    letter: randomLetter(rng),
    kind: rollKind(rng, level),
    hits: 0,
  };
}

export function spell(tiles) {
  let word = "";
  for (const tile of tiles) word += tile.letter === "Qu" ? "QU" : tile.letter;
  return word;
}

export function tilePoints(tile) {
  if (tile.letter === "Qu") return SCRABBLE.Q;
  return SCRABBLE[tile.letter] ?? 1;
}

// combo is the streak coming *into* this word. 0 = first word, ×1.
export function comboMultiplier(combo) {
  return 1 + 0.5 * Math.min(Math.max(combo, 0), 4);
}

// Longer words scale by letters × (letters − 2), so a 6-letter word is worth
// eight times a 3-letter word with the same tiles, before specials and combo.
export function scoreWord(tiles, combo = 0) {
  const letters = spell(tiles).length;
  if (letters < 3) return 0;
  const base = tiles.reduce((sum, tile) => sum + tilePoints(tile), 0);
  const lengthFactor = letters * (letters - 2);
  let special = 1;
  for (const tile of tiles) {
    if (tile.kind === "mult") special *= 2;
  }
  return Math.max(1, Math.round(base * lengthFactor * special * comboMultiplier(combo)));
}

export function isAdjacent(a, b) {
  const dr = Math.abs(a.r - b.r);
  const dc = Math.abs(a.c - b.c);
  return dr <= 1 && dc <= 1 && dr + dc > 0;
}

function cellCenter(col, row, tile, gap) {
  const stride = tile + gap;
  return [col * stride + tile / 2, row * stride + tile / 2];
}

function squareCell(localX, localY, tile, gap) {
  const stride = tile + gap;
  if (stride <= 0 || tile <= 0) return null;
  const col = Math.floor(localX / stride);
  const row = Math.floor(localY / stride);
  if (!inBounds(row, col)) return null;
  const insideX = localX - col * stride;
  const insideY = localY - row * stride;
  if (insideX < 0 || insideY < 0 || insideX > tile || insideY > tile) return null;
  return { r: row, c: col };
}

// First contact (`drag` omitted) uses the whole square. A drag only picks a
// new tile near its center. A clearly diagonal move will not take an
// orthogonal neighbour whose circle it happens to clip. Dragging back onto
// the previous tile still uses the whole square, so undo does not require
// hitting that center again.
export function cellFromPoint(localX, localY, tile, gap, drag = null) {
  const square = squareCell(localX, localY, tile, gap);
  if (!drag) return square;
  if (drag.previous && square && square.r === drag.previous.r && square.c === drag.previous.c) {
    return { r: square.r, c: square.c };
  }
  const radius = tile * DRAG_HIT_RADIUS;
  const stride = tile + gap;
  const col = Math.floor(localX / stride);
  const row = Math.floor(localY / stride);
  const hits = [];
  for (let r = row - 1; r <= row + 1; r++) {
    for (let c = col - 1; c <= col + 1; c++) {
      if (!inBounds(r, c)) continue;
      const [cx, cy] = cellCenter(c, r, tile, gap);
      const dist = Math.hypot(localX - cx, localY - cy);
      if (dist <= radius) hits.push({ r, c, dist });
    }
  }
  const last = drag.last;
  if (!last) {
    if (!hits.length) return null;
    hits.sort((a, b) => a.dist - b.dist);
    return { r: hits[0].r, c: hits[0].c };
  }
  const selectable = hits.filter((hit) => isAdjacent(last, hit));
  if (!selectable.length) return null;
  const [lx, ly] = cellCenter(last.c, last.r, tile, gap);
  const dx = localX - lx;
  const dy = localY - ly;
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  // 0.3 is about 17° off an axis. A straight neighbour's hit circle can still
  // be clipped from a diagonal approach (the tangent is steeper than this on
  // a normal gap), and that clip should not win over the diagonal tile.
  const diagonal = adx > tile * 0.12 && ady > tile * 0.12 && Math.min(adx, ady) > Math.max(adx, ady) * 0.3;
  if (diagonal) {
    const diag = selectable.filter((hit) => hit.r !== last.r && hit.c !== last.c);
    if (!diag.length) return null;
    diag.sort((a, b) => a.dist - b.dist);
    return { r: diag[0].r, c: diag[0].c };
  }
  const ortho = selectable.filter((hit) => hit.r === last.r || hit.c === last.c);
  const pool = ortho.length ? ortho : selectable;
  pool.sort((a, b) => a.dist - b.dist);
  return { r: pool[0].r, c: pool[0].c };
}

function inBounds(r, c) {
  return r >= 0 && c >= 0 && r < ROWS && c < COLS;
}

const DIRS = [];
for (let dr = -1; dr <= 1; dr++) {
  for (let dc = -1; dc <= 1; dc++) {
    if (dr || dc) DIRS.push([dr, dc]);
  }
}

const VOWEL_WEIGHTS = [["E", 1270], ["A", 817], ["O", 751], ["I", 697], ["U", 276]];
let VOWEL_TOTAL = 0;
const VOWEL_CUM = VOWEL_WEIGHTS.map(([letter, weight]) => {
  VOWEL_TOTAL += weight;
  return [letter, VOWEL_TOTAL];
});
const VOWELS = new Set(["A", "E", "I", "O", "U", "Qu"]);
const RARE = new Set(["J", "X", "Z", "Qu"]);
const RARE_CAP = 2;
const SEARCH_TILES = 4;

export function isVowel(letter) {
  return VOWELS.has(letter);
}

function randomVowel(rng) {
  const roll = rng() * VOWEL_TOTAL;
  for (const [letter, cumulative] of VOWEL_CUM) {
    if (roll < cumulative) return letter;
  }
  return "E";
}

function emptyBoard() {
  return Array.from({ length: ROWS }, () => Array(COLS).fill(null));
}

const lexiconCache = new WeakMap();

function lexiconFor(dict) {
  let lexicon = lexiconCache.get(dict);
  if (lexicon) return lexicon;
  const root = Object.create(null);
  root.end = false;
  for (const word of dict) {
    if (word.length < 3 || word.length > 8) continue;
    let node = root;
    for (let i = 0; i < word.length; i++) {
      const ch = word[i];
      let next = node[ch];
      if (!next) {
        next = Object.create(null);
        next.end = false;
        node[ch] = next;
      }
      node = next;
    }
    node.end = true;
  }
  lexiconCache.set(dict, root);
  return root;
}

function stepNode(node, extra) {
  let cur = node;
  for (let i = 0; i < extra.length; i++) {
    cur = cur[extra[i]];
    if (!cur) return null;
  }
  return cur;
}

function tileExtra(tile) {
  return tile.letter === "Qu" ? "QU" : tile.letter;
}

// Distinct dictionary words reachable in at most SEARCH_TILES tiles.
// `early` stops once the playability floor is met.
const reportCache = new WeakMap();

export function assessBoard(board, dict, early = false, maxTiles = SEARCH_TILES) {
  if (!early && maxTiles === SEARCH_TILES) {
    const cached = reportCache.get(board);
    if (cached) return cached;
  }
  const lexicon = lexiconFor(dict);
  const found = new Set();
  let longWords = 0;
  const used = new Uint8Array(ROWS * COLS);
  const stopWords = early ? MIN_FINDABLE_WORDS : Infinity;
  const stopLong = early ? MIN_LONG_WORDS : Infinity;

  function consider(word) {
    if (word.length < 3 || found.has(word)) return;
    found.add(word);
    if (word.length >= 4) longWords += 1;
  }

  function dfs(r, c, node, tiles, word) {
    if (node.end) consider(word);
    if (found.size >= stopWords && longWords >= stopLong) return true;
    if (tiles >= maxTiles) return false;
    for (let d = 0; d < DIRS.length; d++) {
      const nr = r + DIRS[d][0];
      const nc = c + DIRS[d][1];
      if (!inBounds(nr, nc)) continue;
      const index = nr * COLS + nc;
      if (used[index]) continue;
      const tile = board[nr][nc];
      if (!tile) continue;
      const extra = tileExtra(tile);
      const next = stepNode(node, extra);
      if (!next) continue;
      used[index] = 1;
      const stop = dfs(nr, nc, next, tiles + 1, word + extra);
      used[index] = 0;
      if (stop) return true;
    }
    return false;
  }

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (found.size >= stopWords && longWords >= stopLong) break;
      const tile = board[r][c];
      if (!tile) continue;
      const extra = tileExtra(tile);
      const node = stepNode(lexicon, extra);
      if (!node) continue;
      used[r * COLS + c] = 1;
      dfs(r, c, node, 1, extra);
      used[r * COLS + c] = 0;
    }
  }

  const faults = boardFaults(board);
  const report = {
    words: found.size,
    longWords,
    rareClump: faults.rareClump,
    vowelDesert: faults.vowelDesert,
    playable: found.size >= MIN_FINDABLE_WORDS
      && longWords >= MIN_LONG_WORDS
      && !faults.rareClump
      && !faults.vowelDesert,
  };
  if (!early && maxTiles === SEARCH_TILES) reportCache.set(board, report);
  return report;
}

export function boardFaults(board) {
  const counts = Object.create(null);
  let rareClump = false;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const tile = board[r][c];
      if (!tile) continue;
      counts[tile.letter] = (counts[tile.letter] || 0) + 1;
      if (RARE.has(tile.letter) && counts[tile.letter] > RARE_CAP) rareClump = true;
    }
  }
  let vowelDesert = false;
  for (let c = 0; c < COLS; c++) {
    let occupied = false;
    let vowel = false;
    for (let r = 0; r < ROWS; r++) {
      const tile = board[r][c];
      if (!tile) continue;
      occupied = true;
      if (isVowel(tile.letter)) vowel = true;
    }
    if (occupied && !vowel) vowelDesert = true;
  }
  for (let r = 0; r < ROWS; r++) {
    let occupied = false;
    let vowel = false;
    for (let c = 0; c < COLS; c++) {
      const tile = board[r][c];
      if (!tile) continue;
      occupied = true;
      if (isVowel(tile.letter)) vowel = true;
    }
    if (occupied && !vowel) vowelDesert = true;
  }
  return { rareClump, vowelDesert };
}

function fixStructure(board, rng, editable) {
  const counts = Object.create(null);
  const tiles = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const tile = board[r][c];
      if (!tile) continue;
      tiles.push(tile);
      counts[tile.letter] = (counts[tile.letter] || 0) + 1;
    }
  }
  const canEdit = (tile) => !editable || editable.has(tile.id);
  for (const letter of RARE) {
    while ((counts[letter] || 0) > RARE_CAP) {
      const tile = tiles.find((item) => item.letter === letter && canEdit(item));
      if (!tile) break;
      let next = "E";
      for (let n = 0; n < 8; n++) {
        next = randomLetter(rng);
        if (!RARE.has(next) || (counts[next] || 0) < RARE_CAP) break;
      }
      if (RARE.has(next) && (counts[next] || 0) >= RARE_CAP) next = "E";
      counts[letter] -= 1;
      counts[next] = (counts[next] || 0) + 1;
      tile.letter = next;
    }
  }
  const lines = [];
  for (let c = 0; c < COLS; c++) {
    const cells = [];
    for (let r = 0; r < ROWS; r++) if (board[r][c]) cells.push(board[r][c]);
    lines.push(cells);
  }
  for (let r = 0; r < ROWS; r++) {
    const cells = board[r].filter(Boolean);
    lines.push(cells);
  }
  for (const cells of lines) {
    if (!cells.length || cells.some((tile) => isVowel(tile.letter))) continue;
    const tile = cells.find((item) => canEdit(item));
    if (!tile) continue;
    tile.letter = randomVowel(rng);
  }
}

function rollRow(rng) {
  const letters = [];
  for (let c = 0; c < COLS; c++) letters.push(randomLetter(rng));
  let vowels = letters.filter(isVowel).length;
  let guard = 0;
  while (vowels < 2 && guard < 10) {
    const index = Math.floor(rng() * COLS);
    if (!isVowel(letters[index])) {
      letters[index] = randomVowel(rng);
      vowels += 1;
    }
    guard += 1;
  }
  return letters;
}

export function landingRow(board, col) {
  for (let r = 0; r < ROWS; r++) {
    if (board[r][col]) return r - 1;
  }
  return ROWS - 1;
}

function withIncoming(board, letters) {
  const next = board.map((row) => row.slice());
  for (let c = 0; c < COLS; c++) {
    const land = landingRow(next, c);
    if (land < 0) continue;
    next[land][c] = { id: `p${c}`, letter: letters[c], kind: "normal", hits: 0 };
  }
  return next;
}

function chooseIncoming(board, rng, dict) {
  let best = rollRow(rng);
  let bestScore = -1;
  for (let attempt = 0; attempt < 4; attempt++) {
    const letters = attempt === 0 ? best : rollRow(rng);
    const trial = withIncoming(board, letters);
    const report = assessBoard(trial, dict, true);
    const score = report.words + report.longWords * 4
      - (report.rareClump ? 30 : 0)
      - (report.vowelDesert ? 30 : 0);
    if (score > bestScore) {
      best = letters;
      bestScore = score;
    }
    if (report.playable) return letters;
  }
  return best;
}

export function topIsFull(board) {
  for (let c = 0; c < COLS; c++) if (!board[0][c]) return false;
  return true;
}

// One new letter per column, falling from above the well onto the stack.
export function dropRow(board, rng, nextId, dict) {
  const letters = dict ? chooseIncoming(board, rng, dict) : rollRow(rng);
  const next = board.map((row) => row.slice());
  for (let c = 0; c < COLS; c++) {
    const land = landingRow(next, c);
    if (land < 0) continue;
    next[land][c] = {
      id: nextId(),
      letter: letters[c],
      kind: "normal",
      hits: 0,
      enterFrom: -1,
    };
  }
  return next;
}

// A playable deal has at least one dictionary word of two or three tiles.
export function findShortWord(board, dict) {
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const first = board[r][c];
      if (!first) continue;
      for (const [dr, dc] of DIRS) {
        const r2 = r + dr;
        const c2 = c + dc;
        if (!inBounds(r2, c2)) continue;
        const second = board[r2][c2];
        if (!second) continue;
        const pair = spell([first, second]);
        if (pair.length >= 3 && dict.has(pair)) {
          return [{ r, c }, { r: r2, c: c2 }];
        }
        for (const [dr2, dc2] of DIRS) {
          const r3 = r2 + dr2;
          const c3 = c2 + dc2;
          if (!inBounds(r3, c3)) continue;
          if ((r3 === r && c3 === c) || (r3 === r2 && c3 === c2)) continue;
          const third = board[r3][c3];
          if (!third) continue;
          const word = spell([first, second, third]);
          if (dict.has(word)) {
            return [{ r, c }, { r: r2, c: c2 }, { r: r3, c: c3 }];
          }
        }
      }
    }
  }
  return null;
}

export function fillBoard(rng, level, nextId, rows = START_ROWS) {
  const board = emptyBoard();
  const count = Math.max(0, Math.min(ROWS, rows));
  for (let r = ROWS - count; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) board[r][c] = createTile(rng, level, nextId);
  }
  return board;
}

function retile(board, rng) {
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const tile = board[r][c];
      if (tile) tile.letter = randomLetter(rng);
    }
  }
}

export function dealBoard(rng, level, nextId, dict, attempts = 6, rows = START_ROWS) {
  const board = fillBoard(rng, level, nextId, rows);
  if (!dict) return board;
  for (let i = 0; i < attempts; i++) {
    if (i > 0) retile(board, rng);
    fixStructure(board, rng, null);
    if (assessBoard(board, dict, true).playable) return board;
  }
  return board;
}

export function shuffleLetters(board, rng) {
  const letters = [];
  for (const row of board) {
    for (const tile of row) if (tile) letters.push(tile.letter);
  }
  for (let i = letters.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [letters[i], letters[j]] = [letters[j], letters[i]];
  }
  let index = 0;
  return board.map((row) => row.map((tile) => (tile ? {
    ...tile,
    letter: letters[index++],
    enterFrom: undefined,
  } : null)));
}

export function reshuffle(board, rng, dict) {
  let next = shuffleLetters(board, rng);
  if (!dict) return next;
  for (let i = 0; i < 16 && !findShortWord(next, dict); i++) {
    next = shuffleLetters(board, rng);
  }
  return next;
}

function result(status, word, board, combo, extra = {}) {
  return {
    status,
    word,
    score: 0,
    combo,
    board,
    removed: [],
    cracked: [],
    ...extra,
  };
}

// Resolve a finished swipe. The input board and its tiles are not mutated.
export function applyWord(board, path, dict, combo, level, rng, nextId) {
  if (!path || path.length === 0) return result("empty", "", board, combo);

  const seen = new Set();
  const tiles = [];
  for (let i = 0; i < path.length; i++) {
    const cell = path[i];
    if (!cell || !inBounds(cell.r, cell.c)) return result("badpath", "", board, combo);
    const key = `${cell.r},${cell.c}`;
    if (seen.has(key)) return result("badpath", "", board, combo);
    seen.add(key);
    if (i > 0 && !isAdjacent(path[i - 1], cell)) return result("badpath", "", board, combo);
    const tile = board[cell.r][cell.c];
    if (!tile) return result("badpath", "", board, combo);
    tiles.push(tile);
  }

  const word = spell(tiles);
  if (word.length < 3) return result("short", word, board, combo);
  if (!dict.has(word)) return result("invalid", word, board, combo);

  const score = scoreWord(tiles, combo);
  const nextCombo = Math.min(combo + 1, 4);

  const destroy = new Set();
  const damage = new Map();
  const harm = (tile, amount) => {
    if (!tile) return;
    if (tile.kind === "brick") damage.set(tile.id, (damage.get(tile.id) || 0) + amount);
    else destroy.add(tile.id);
  };

  for (const cell of path) {
    const tile = board[cell.r][cell.c];
    harm(tile, 1);
    if (tile.kind !== "bomb") continue;
    for (const [dr, dc] of DIRS) {
      const nr = cell.r + dr;
      const nc = cell.c + dc;
      if (!inBounds(nr, nc)) continue;
      const neighbor = board[nr][nc];
      if (!neighbor) continue;
      // A blast smashes a fresh brick outright (2 damage). Bombs do not chain.
      if (neighbor.kind === "brick") harm(neighbor, 2);
      else destroy.add(neighbor.id);
    }
  }

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const tile = board[r][c];
      if (!tile || tile.kind !== "brick") continue;
      const dealt = damage.get(tile.id) || 0;
      if (dealt && tile.hits + dealt >= 2) destroy.add(tile.id);
    }
  }

  const next = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  const removed = [];
  const cracked = [];

  for (let c = 0; c < COLS; c++) {
    const kept = [];
    for (let r = ROWS - 1; r >= 0; r--) {
      const tile = board[r][c];
      if (!tile) continue;
      if (destroy.has(tile.id)) {
        removed.push({ id: tile.id, letter: tile.letter, kind: tile.kind, r, c });
        continue;
      }
      const dealt = damage.get(tile.id) || 0;
      const copy = { ...tile, hits: tile.hits + dealt, enterFrom: undefined };
      if (dealt) cracked.push({ id: copy.id, hits: copy.hits });
      kept.push(copy);
    }
    const holes = ROWS - kept.length;
    for (let i = 0; i < kept.length; i++) {
      next[ROWS - 1 - i][c] = kept[i];
    }
    for (let r = 0; r < holes; r++) next[r][c] = null;
  }

  return {
    status: "ok",
    word,
    score,
    combo: nextCombo,
    board: next,
    removed,
    cracked,
  };
}

// Relaxed scoring leaves the board untouched. `alreadyFound` is true when
// this exact word was already counted on the current board.
export function scoreRelaxed(board, path, dict, alreadyFound) {
  const outcome = applyWord(board, path, dict, 0, 1, () => 0, () => "relaxed");
  if (outcome.status !== "ok") return { ...outcome, board };
  if (alreadyFound) {
    return { ...outcome, status: "repeat", score: 0, board, removed: [], cracked: [] };
  }
  return { ...outcome, board, removed: [], cracked: [] };
}
