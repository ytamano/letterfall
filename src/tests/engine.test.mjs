import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  COLS,
  DRAG_HIT_RADIUS,
  LETTER_WEIGHTS,
  MIN_FINDABLE_WORDS,
  MIN_LONG_WORDS,
  ROWS,
  START_ROWS,
  applyWord,
  assessBoard,
  cellFromPoint,
  comboMultiplier,
  countsAsMove,
  dealBoard,
  DROP_PACE,
  dropIntervalMs,
  dropRow,
  isAdjacent,
  isVowel,
  levelConfig,
  mulberry32,
  randomLetter,
  reshuffle,
  scoreRelaxed,
  scoreWord,
  spell,
  topIsFull,
} from "../js/engine.js";

const words = readFileSync(new URL("../words.txt", import.meta.url), "utf8")
  .trim()
  .split("\n");
const dictionary = new Set(words);

function ids() {
  let n = 1;
  return () => `t${n++}`;
}

function tile(id, letter, kind = "normal", hits = 0) {
  return { id, letter, kind, hits };
}

function grid(fill = "Z") {
  const board = [];
  let n = 0;
  for (let r = 0; r < ROWS; r++) {
    const row = [];
    for (let c = 0; c < COLS; c++) row.push(tile(`z${n++}`, fill));
    board.push(row);
  }
  return board;
}

function lettersOf(board) {
  return board.map((row) => row.map((cell) => cell && cell.letter));
}

test("bundled dictionary is a real word list", () => {
  assert.ok(words.length > 100000);
  for (const word of ["CAT", "THE", "QUART", "QUARTZ", "HELLO", "STONE", "LETTER"]) {
    assert.ok(dictionary.has(word), word);
  }
  assert.equal(words.some((word) => word.length < 3 || !/^[A-Z]+$/.test(word)), false);
});

test("Qu spells as two letters and scores like Q", () => {
  const tiles = [tile("a", "Qu"), tile("b", "A"), tile("c", "R"), tile("d", "T")];
  assert.equal(spell(tiles), "QUART");
  assert.ok(scoreWord(tiles) > scoreWord([tile("c", "C"), tile("a", "A"), tile("t", "T")]));
});

test("longer words score much more than short ones", () => {
  const cat = [tile("1", "C"), tile("2", "A"), tile("3", "T")];
  const hello = [tile("1", "H"), tile("2", "E"), tile("3", "L"), tile("4", "L"), tile("5", "O")];
  const quartz = [tile("1", "Qu"), tile("2", "A"), tile("3", "R"), tile("4", "T"), tile("5", "Z")];
  assert.equal(scoreWord(cat), 15);
  assert.equal(scoreWord(hello), 120);
  assert.ok(scoreWord(quartz) > scoreWord(hello) * 3);
  assert.equal(scoreWord(cat, 1), Math.round(15 * comboMultiplier(1)));
});

test("multiplier tiles double the word", () => {
  const tiles = [tile("1", "C", "mult"), tile("2", "A"), tile("3", "T")];
  assert.equal(scoreWord(tiles), 30);
  const both = [tile("1", "C", "mult"), tile("2", "A", "mult"), tile("3", "T")];
  assert.equal(scoreWord(both), 60);
});

test("adjacency includes diagonals and rejects leaps", () => {
  assert.equal(isAdjacent({ r: 1, c: 1 }, { r: 2, c: 2 }), true);
  assert.equal(isAdjacent({ r: 1, c: 1 }, { r: 1, c: 2 }), true);
  assert.equal(isAdjacent({ r: 1, c: 1 }, { r: 1, c: 1 }), false);
  assert.equal(isAdjacent({ r: 1, c: 1 }, { r: 3, c: 2 }), false);
});

test("invalid and short words leave the board alone", () => {
  const board = grid();
  board[3][0] = tile("c", "C");
  board[3][1] = tile("a", "A");
  board[3][2] = tile("t", "T");
  const before = JSON.stringify(board);
  const dict = new Set(["DOG"]);
  const invalid = applyWord(board, [{ r: 3, c: 0 }, { r: 3, c: 1 }, { r: 3, c: 2 }], dict, 2, 1, Math.random, ids());
  assert.equal(invalid.status, "invalid");
  assert.equal(invalid.combo, 2);
  assert.equal(invalid.board, board);
  assert.equal(JSON.stringify(board), before);

  const short = applyWord(board, [{ r: 3, c: 0 }, { r: 3, c: 1 }], dict, 2, 1, Math.random, ids());
  assert.equal(short.status, "short");
  assert.equal(short.word, "CA");
  assert.equal(JSON.stringify(board), before);
});

test("a valid word clears tiles and compacts the column without extra refill", () => {
  const board = grid("X");
  const above0 = board[0][0].id;
  const above1 = board[1][0].id;
  const below = board[4][0].id;
  board[2][0] = tile("c", "C");
  board[2][1] = tile("a", "A");
  board[2][2] = tile("t", "T");
  const dict = new Set(["CAT"]);
  const outcome = applyWord(
    board,
    [{ r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }],
    dict,
    0,
    1,
    mulberry32(5),
    ids(),
  );
  assert.equal(outcome.status, "ok");
  assert.equal(outcome.word, "CAT");
  assert.equal(outcome.score, 15);
  assert.equal(outcome.combo, 1);
  assert.equal(outcome.removed.length, 3);
  assert.equal(board[2][0].letter, "C");
  assert.equal(outcome.board[0][0], null);
  assert.equal(outcome.board[2][0].id, above1);
  assert.equal(outcome.board[1][0].id, above0);
  assert.equal(outcome.board[4][0].id, below);
  assert.equal(outcome.board[4][1].id, board[4][1].id);
  assert.equal(outcome.board[3][1].id, board[3][1].id);
  assert.equal(outcome.board[2][1].id, board[1][1].id);
});

test("bricks take two hits and bombs clear neighbors", () => {
  const board = grid("X");
  board[6][0] = tile("c", "C", "brick");
  board[6][1] = tile("a", "A", "brick");
  board[6][2] = tile("t", "T", "brick");
  const dict = new Set(["CAT"]);
  const path = [{ r: 6, c: 0 }, { r: 6, c: 1 }, { r: 6, c: 2 }];
  const first = applyWord(board, path, dict, 0, 2, mulberry32(1), ids());
  assert.equal(first.status, "ok");
  assert.equal(first.removed.length, 0);
  assert.equal(first.board[6][0].hits, 1);
  assert.equal(first.board[6][0].letter, "C");
  assert.equal(board[6][0].hits, 0);

  const second = applyWord(first.board, path, dict, first.combo, 2, mulberry32(2), ids());
  assert.equal(second.removed.map((tile) => tile.id).sort().join(","), "a,c,t");
  assert.equal(second.board.flat().some((cell) => cell && cell.id === "c"), false);

  const blasted = grid("X");
  const neighbor = blasted[5][0].id;
  blasted[6][0] = tile("c", "C", "bomb");
  blasted[6][1] = tile("a", "A");
  blasted[6][2] = tile("t", "T");
  const boom = applyWord(blasted, path, dict, 0, 3, mulberry32(3), ids());
  const gone = new Set(boom.removed.map((tile) => tile.id));
  assert.ok(gone.has("c") && gone.has("a") && gone.has("t") && gone.has(neighbor));
  assert.equal(boom.board.flat().some((cell) => cell && cell.id === neighbor), false);
});

test("a bomb smashes a fresh neighboring brick", () => {
  const board = grid("X");
  board[6][0] = tile("c", "C", "bomb");
  board[6][1] = tile("a", "A");
  board[6][2] = tile("t", "T");
  board[5][1] = tile("wall", "M", "brick");
  const outcome = applyWord(
    board,
    [{ r: 6, c: 0 }, { r: 6, c: 1 }, { r: 6, c: 2 }],
    new Set(["CAT"]),
    0,
    3,
    mulberry32(4),
    ids(),
  );
  assert.ok(outcome.removed.some((tile) => tile.id === "wall"));
});

test("paths cannot reuse a tile or skip a square", () => {
  const board = grid("X");
  board[0][0] = tile("c", "C");
  board[0][1] = tile("a", "A");
  board[0][2] = tile("t", "T");
  const dict = new Set(["CAT"]);
  const reused = applyWord(
    board,
    [{ r: 0, c: 0 }, { r: 0, c: 1 }, { r: 0, c: 0 }],
    dict,
    0,
    1,
    Math.random,
    ids(),
  );
  assert.equal(reused.status, "badpath");
  const leap = applyWord(
    board,
    [{ r: 0, c: 0 }, { r: 0, c: 2 }],
    dict,
    0,
    1,
    Math.random,
    ids(),
  );
  assert.equal(leap.status, "badpath");
});

test("a new game fills the bottom half with ordinary letters", () => {
  const board = dealBoard(mulberry32(9), 1, ids(), dictionary);
  assert.equal(board.length, ROWS);
  assert.equal(board[0].length, COLS);
  for (let r = 0; r < ROWS - START_ROWS; r++) {
    for (let c = 0; c < COLS; c++) assert.equal(board[r][c], null);
  }
  for (let r = ROWS - START_ROWS; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      assert.equal(board[r][c].kind, "normal");
    }
  }
  const report = assessBoard(board, dictionary);
  assert.ok(report.words >= MIN_FINDABLE_WORDS, `words ${report.words}`);
  assert.ok(report.longWords >= MIN_LONG_WORDS, `long ${report.longWords}`);
  assert.equal(report.rareClump, false);
  assert.equal(report.vowelDesert, false);
  const next = reshuffle(board, mulberry32(10), dictionary);
  assert.equal(next.flat().filter(Boolean).length, board.flat().filter(Boolean).length);
  assert.ok(next.flat().filter(Boolean).every((tile) => tile.kind === "normal"));
  assert.equal(levelConfig(1).brick, 0);
  assert.ok(levelConfig(8).target > levelConfig(5).target);
});

test("letters are drawn from English frequencies", () => {
  const rng = mulberry32(1);
  const samples = 200000;
  const counts = Object.create(null);
  for (let i = 0; i < samples; i++) {
    const letter = randomLetter(rng);
    counts[letter] = (counts[letter] || 0) + 1;
  }
  const total = LETTER_WEIGHTS.reduce((sum, [, weight]) => sum + weight, 0);
  const vowelWeight = LETTER_WEIGHTS
    .filter(([letter]) => isVowel(letter))
    .reduce((sum, [, weight]) => sum + weight, 0);
  assert.ok(vowelWeight / total > 0.35 && vowelWeight / total < 0.42);
  for (const [letter, weight] of LETTER_WEIGHTS) {
    const expected = weight / total;
    const actual = (counts[letter] || 0) / samples;
    const tolerance = Math.max(0.003, expected * 0.2);
    assert.ok(Math.abs(actual - expected) <= tolerance, `${letter} ${(actual * 100).toFixed(2)}% vs ${(expected * 100).toFixed(2)}%`);
  }
  assert.ok(counts.E / samples > 0.11 && counts.E / samples < 0.145);
  assert.ok(counts.T / samples > 0.08 && counts.T / samples < 0.10);
  assert.ok((counts.Qu || 0) / samples < 0.003);
  assert.ok((counts.Z || 0) / samples < 0.002);
});

test("drop interval eases from 11s to 3s over four minutes", () => {
  assert.equal(DROP_PACE.startMs, 11_000);
  assert.equal(DROP_PACE.minMs, 3_000);
  assert.equal(DROP_PACE.rampMs, 4 * 60 * 1000);
  assert.equal(dropIntervalMs(0), 11_000);
  assert.equal(dropIntervalMs(60_000), 9828);
  assert.equal(dropIntervalMs(DROP_PACE.rampMs / 2), 7000);
  assert.equal(dropIntervalMs(180_000), 4172);
  assert.equal(dropIntervalMs(DROP_PACE.rampMs), 3000);
  assert.equal(dropIntervalMs(DROP_PACE.rampMs + 60_000), 3000);
  let prev = dropIntervalMs(0);
  for (let t = 1000; t <= DROP_PACE.rampMs; t += 1000) {
    const next = dropIntervalMs(t);
    assert.ok(next <= prev, `${next} rose above ${prev} at ${t}ms`);
    prev = next;
  }
});

test("dropRow adds one row, and filling the top row ends the well", () => {
  assert.equal(countsAsMove("ok"), true);
  assert.equal(countsAsMove("invalid"), true);
  assert.equal(countsAsMove("short"), false);
  const board = dealBoard(mulberry32(4), 1, ids(), null);
  const before = board.flat().filter(Boolean).length;
  let nextId = 1000;
  const dropped = dropRow(board, mulberry32(5), () => `n${nextId++}`, null);
  assert.equal(dropped.flat().filter(Boolean).length, before + COLS);
  for (let c = 0; c < COLS; c++) {
    assert.equal(dropped[ROWS - START_ROWS - 1][c].enterFrom, -1);
    assert.equal(dropped[ROWS - START_ROWS - 1][c].kind, "normal");
  }
  assert.equal(topIsFull(dropped), false);
  let stack = board;
  let serial = 1;
  for (let step = 0; step < 4; step++) {
    stack = dropRow(stack, mulberry32(20 + step), () => `g${serial++}`, null);
  }
  assert.equal(stack.flat().filter(Boolean).length, ROWS * COLS);
  assert.equal(topIsFull(stack), true);
  const packed = grid("E");
  assert.equal(topIsFull(packed), true);
  const almost = grid("E");
  almost[0][0] = null;
  const landed = dropRow(almost, mulberry32(6), () => `f${nextId++}`, null);
  assert.equal(topIsFull(landed), true);
});

test("starting boards offer more words after the frequency and playability pass", { timeout: 180000 }, () => {
  const oldWeights = [
    ["E", 1270], ["T", 906], ["A", 817], ["O", 751], ["I", 697],
    ["N", 675], ["S", 633], ["H", 609], ["R", 599], ["D", 425],
    ["L", 403], ["C", 278], ["U", 276], ["M", 241], ["W", 236],
    ["F", 223], ["G", 202], ["Y", 197], ["P", 193], ["B", 149],
    ["V", 98], ["K", 77], ["J", 22], ["X", 22], ["Qu", 160], ["Z", 14],
  ];
  const oldTotal = oldWeights.reduce((sum, [, weight]) => sum + weight, 0);
  let oldCum = 0;
  const oldTable = oldWeights.map(([letter, weight]) => {
    oldCum += weight;
    return [letter, oldCum];
  });
  const oldLetter = (rng) => {
    const roll = rng() * oldTotal;
    for (const [letter, cumulative] of oldTable) if (roll < cumulative) return letter;
    return "E";
  };
  const boards = 80;
  let before = 0;
  let after = 0;
  let playable = 0;
  const started = Date.now();
  for (let seed = 1; seed <= boards; seed++) {
    const raw = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
    const rng = mulberry32(seed);
    let n = 1;
    for (let r = ROWS - START_ROWS; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        raw[r][c] = { id: `o${n++}`, letter: oldLetter(rng), kind: "normal", hits: 0 };
      }
    }
    before += assessBoard(raw, dictionary).words;
    const dealt = dealBoard(mulberry32(1000 + seed), 1, ids(), dictionary);
    const report = assessBoard(dealt, dictionary);
    after += report.words;
    if (report.playable) playable += 1;
  }
  const beforeAvg = before / boards;
  const afterAvg = after / boards;
  console.log(`findable words over ${boards} starts: before ${beforeAvg.toFixed(1)}, after ${afterAvg.toFixed(1)}, playable ${playable}/${boards}, ${Date.now() - started}ms`);
  assert.ok(afterAvg > beforeAvg);
  assert.ok(afterAvg >= MIN_FINDABLE_WORDS);
  assert.equal(playable, boards);
});

const HIT_TILE = 100;
const HIT_GAP = 8;

function hitCenter(col, row) {
  const stride = HIT_TILE + HIT_GAP;
  return [col * stride + HIT_TILE / 2, row * stride + HIT_TILE / 2];
}

test("the first tile can be touched anywhere on its square", () => {
  assert.deepEqual(cellFromPoint(1, 1, HIT_TILE, HIT_GAP), { r: 0, c: 0 });
  assert.deepEqual(cellFromPoint(HIT_TILE - 0.5, HIT_TILE - 0.5, HIT_TILE, HIT_GAP), { r: 0, c: 0 });
  const gapPoint = HIT_TILE + HIT_GAP / 2;
  assert.equal(cellFromPoint(gapPoint, HIT_TILE / 2, HIT_TILE, HIT_GAP), null);
});

test("a diagonal drag skips orthogonal corners and picks up the diagonal tile", () => {
  const last = { r: 2, c: 2 };
  const drag = { last, previous: null };
  const [sx, sy] = hitCenter(2, 2);
  const [dx, dy] = hitCenter(3, 3);
  const seen = new Set();
  for (let i = 1; i <= 48; i++) {
    const x = sx + ((dx - sx) * i) / 48;
    const y = sy + ((dy - sy) * i) / 48;
    const cell = cellFromPoint(x, y, HIT_TILE, HIT_GAP, drag);
    if (cell) seen.add(`${cell.r},${cell.c}`);
  }
  assert.deepEqual([...seen], ["3,3"]);

  const stride = HIT_TILE + HIT_GAP;
  const orthoCorner = [3 * stride, 2 * stride + HIT_TILE];
  assert.equal(cellFromPoint(orthoCorner[0], orthoCorner[1], HIT_TILE, HIT_GAP, drag), null);

  const [ox, oy] = hitCenter(3, 2);
  const radius = HIT_TILE * DRAG_HIT_RADIUS;
  const clip = [ox - 4, oy + 32];
  const clipDist = Math.hypot(clip[0] - ox, clip[1] - oy);
  assert.ok(clipDist < radius);
  const fromLastX = clip[0] - sx;
  const fromLastY = clip[1] - sy;
  assert.ok(Math.min(Math.abs(fromLastX), Math.abs(fromLastY)) > Math.max(Math.abs(fromLastX), Math.abs(fromLastY)) * 0.3);
  assert.equal(cellFromPoint(clip[0], clip[1], HIT_TILE, HIT_GAP, drag), null);
  assert.deepEqual(cellFromPoint(ox, oy, HIT_TILE, HIT_GAP, drag), { r: 2, c: 3 });
  assert.deepEqual(cellFromPoint(dx, dy, HIT_TILE, HIT_GAP, drag), { r: 3, c: 3 });
});

test("a straight drag still selects the orthogonal neighbour", () => {
  const last = { r: 2, c: 2 };
  const [x, y] = hitCenter(3, 2);
  assert.deepEqual(cellFromPoint(x, y, HIT_TILE, HIT_GAP, { last, previous: null }), { r: 2, c: 3 });
});

test("dragging back onto the previous tile undoes even from its corner", () => {
  const previous = { r: 2, c: 2 };
  const last = { r: 2, c: 3 };
  const stride = HIT_TILE + HIT_GAP;
  const cornerX = 2 * stride + 1;
  const cornerY = 2 * stride + HIT_TILE - 1;
  const center = hitCenter(2, 2);
  assert.ok(Math.hypot(cornerX - center[0], cornerY - center[1]) > HIT_TILE * DRAG_HIT_RADIUS);
  assert.deepEqual(
    cellFromPoint(cornerX, cornerY, HIT_TILE, HIT_GAP, { last, previous }),
    previous,
  );
});

test("relaxed deals a full playable board and keeps tiles when a word scores", () => {
  const board = dealBoard(mulberry32(21), 1, ids(), dictionary, 8, ROWS);
  assert.equal(board.flat().filter(Boolean).length, ROWS * COLS);
  const report = assessBoard(board, dictionary, false, 8);
  assert.ok(report.words >= MIN_FINDABLE_WORDS, `words ${report.words}`);
  assert.ok(report.longWords >= MIN_LONG_WORDS);
  assert.equal(report.playable, true);
  const path = [
    { r: 4, c: 0 },
    { r: 4, c: 1 },
    { r: 4, c: 2 },
  ];
  board[4][0] = tile("c", "C");
  board[4][1] = tile("a", "A");
  board[4][2] = tile("t", "T");
  const before = board.map((row) => row.map((cell) => cell && cell.id));
  const scored = scoreRelaxed(board, path, new Set(["CAT"]), false);
  assert.equal(scored.status, "ok");
  assert.equal(scored.word, "CAT");
  assert.equal(scored.score, 15);
  assert.equal(scored.board, board);
  assert.deepEqual(board.map((row) => row.map((cell) => cell && cell.id)), before);
  const again = scoreRelaxed(board, path, new Set(["CAT"]), true);
  assert.equal(again.status, "repeat");
  assert.equal(again.score, 0);
  assert.equal(again.board, board);
});
