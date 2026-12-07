import {
  COLS,
  MOVE_BONUS,
  ROWS,
  SHUFFLE_COST,
  SPECIALS,
  applyWord,
  assessBoard,
  comboMultiplier,
  dealBoard,
  dropIntervalMs,
  dropRow,
  isAdjacent,
  levelConfig,
  mulberry32,
  reshuffle,
  scoreWord,
  spell,
  topIsFull,
} from "./engine.js";

if (!SPECIALS) document.body.classList.add("simple");

const HIGH_KEY = "letterfall.highScore";
const MUTE_KEY = "letterfall.muted";
const HOW_KEY = "letterfall.howToSeen.v2";

const CLEAR_HOLD_MS = 90;
const CLEAR_MS = 280;
const FALL_MS = 400;
const DROP_MS = 460;
const DROP_STAGGER_MS = 32;

const boardEl = document.getElementById("board");
const tilesEl = document.getElementById("tiles");
const frameEl = document.getElementById("frame");
const columnEl = document.getElementById("boardColumn");
const previewEl = document.getElementById("preview");
const pathGlow = document.getElementById("pathGlow");
const pathLine = document.getElementById("pathLine");
const modalEl = document.getElementById("modal");
const loaderEl = document.getElementById("loader");

const tileEls = new Map();
const state = {
  board: null,
  dict: new Set(),
  level: 1,
  levelScore: 0,
  banked: 0,
  moves: 0,
  combo: 0,
  found: [],
  high: 0,
  locked: false,
  nextSerial: 1,
  rng: Math.random,
  muted: false,
  clockMs: 0,
  clockStamp: 0,
  running: false,
  pausedByUser: false,
  pausedByHide: false,
  over: false,
  dropSpan: dropIntervalMs(0),
  nextDropAt: dropIntervalMs(0),
};

let dropQueued = false;
let dropBusy = false;

let path = [];
let dragging = false;
let lastX = 0;
let lastY = 0;
let lastStride = 0;
let audioCtx = null;
let toastTimer = 0;
let gesture = 0;

function storageGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function storageSet(key, value) {
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
}

function nextId() {
  return `t${state.nextSerial++}`;
}

function totalScore() {
  return state.banked + state.levelScore;
}

function noteHighScore() {
  const total = totalScore();
  if (total > state.high) {
    state.high = total;
    storageSet(HIGH_KEY, String(total));
  }
  return total;
}

function metrics() {
  const tile = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--tile"));
  const gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--gap"));
  return { tile, gap, stride: tile + gap };
}

function fit() {
  const dropBar = document.getElementById("dropBar");
  const side = parseFloat(getComputedStyle(frameEl).paddingLeft) || 12;
  const bottom = parseFloat(getComputedStyle(frameEl).paddingBottom) || side;
  const barStyle = dropBar ? getComputedStyle(dropBar) : null;
  const barH = dropBar
    ? dropBar.offsetHeight + parseFloat(barStyle.marginTop) + parseFloat(barStyle.marginBottom)
    : 0;
  const width = columnEl.clientWidth;
  const height = columnEl.clientHeight - barH;
  if (width < 40 || height < 40) return;
  const gap = width < 700 ? 6 : 8;
  const tileW = (width - side * 2 - gap * (COLS - 1)) / COLS;
  const tileH = (height - bottom - gap * ROWS) / (ROWS + 1);
  const tile = Math.max(34, Math.min(160, Math.floor(Math.min(tileW, tileH))));
  const stride = tile + gap;
  document.documentElement.style.setProperty("--tile", `${tile}px`);
  document.documentElement.style.setProperty("--gap", `${gap}px`);
  boardEl.style.width = `${COLS * tile + (COLS - 1) * gap}px`;
  boardEl.style.height = `${ROWS * tile + (ROWS - 1) * gap}px`;
  if (dropBar) dropBar.style.width = `${frameEl.offsetWidth}px`;
  const changed = stride !== lastStride;
  lastStride = stride;
  if (changed && state.board) reposition(true);
  if (path.length) drawLine();
}

function place(el, row, col, instant) {
  const { stride } = metrics();
  if (instant) el.classList.add("no-move");
  else el.classList.remove("no-move");
  el.dataset.row = String(row);
  el.dataset.col = String(col);
  el.style.transform = `translate3d(${col * stride}px, ${row * stride}px, 0)`;
}

function reposition(instant) {
  if (!state.board) return;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const tile = state.board[r][c];
      const el = tile && tileEls.get(tile.id);
      if (el) place(el, r, c, instant);
    }
  }
  if (instant) {
    requestAnimationFrame(() => {
      for (const el of tileEls.values()) el.classList.remove("no-move");
    });
  }
}

function updateTileFace(el, tile) {
  el.dataset.kind = tile.kind;
  el.dataset.hits = String(tile.hits);
  el.dataset.letter = tile.letter;
  el.classList.toggle("kind-mult", tile.kind === "mult");
  el.classList.toggle("kind-bomb", tile.kind === "bomb");
  el.classList.toggle("kind-brick", tile.kind === "brick");
  el.classList.toggle("kind-qu", tile.letter === "Qu");
  el.classList.toggle("cracked", tile.kind === "brick" && tile.hits > 0);
  el.querySelector(".glyph").textContent = tile.letter === "Qu" ? "Qu" : tile.letter;
  const kindName = tile.kind === "mult" ? " times two" : tile.kind === "bomb" ? " bomb" : tile.kind === "brick" ? " brick" : "";
  el.setAttribute("aria-label", `${tile.letter === "Qu" ? "Qu" : tile.letter}${kindName}`);
}

function makeTileEl(tile) {
  const el = document.createElement("div");
  el.className = "tile";
  el.dataset.id = tile.id;
  const face = document.createElement("div");
  face.className = "face";
  const glyph = document.createElement("span");
  glyph.className = "glyph";
  const badge = document.createElement("span");
  badge.className = "badge";
  face.append(glyph, badge);
  el.append(face);
  updateTileFace(el, tile);
  return el;
}

function drawBoard(fromAbove) {
  tilesEl.replaceChildren();
  tileEls.clear();
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const tile = state.board[r][c];
      if (!tile) continue;
      const el = makeTileEl(tile);
      tilesEl.append(el);
      tileEls.set(tile.id, el);
      place(el, fromAbove ? r - ROWS : r, c, true);
    }
  }
  if (fromAbove) {
    tilesEl.getBoundingClientRect();
    requestAnimationFrame(() => {
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const tile = state.board[r][c];
        if (!tile) continue;
        const el = tileEls.get(tile.id);
          if (!el) continue;
          el.classList.remove("no-move");
          el.classList.add("falling");
          place(el, r, c, false);
          window.setTimeout(() => el.classList.remove("falling"), FALL_MS);
        }
      }
    });
  }
}

function updateHud() {
  const cfg = levelConfig(state.level);
  document.getElementById("level").textContent = String(state.level);
  const levelName = document.getElementById("levelName");
  if (levelName) levelName.textContent = SPECIALS ? cfg.name : "Don't fill the top";
  document.getElementById("score").textContent = String(totalScore());
  document.getElementById("moves").textContent = String(state.moves);
  document.getElementById("best").textContent = String(state.high);
  document.getElementById("moves").parentElement.classList.toggle("danger", state.moves <= 3);
  const ratio = Math.max(0, Math.min(1, state.levelScore / cfg.target));
  document.getElementById("barFill").style.width = `${ratio * 100}%`;
  document.getElementById("barLabel").textContent = `${state.levelScore} / ${cfg.target}`;
  const bar = document.getElementById("bar");
  bar.setAttribute("aria-valuemax", String(cfg.target));
  bar.setAttribute("aria-valuenow", String(state.levelScore));
  bar.setAttribute("aria-label", `${state.levelScore} of ${cfg.target} points this level`);
  const available = document.getElementById("available");
  if (available && state.board && state.dict.size > 1000) {
    available.textContent = String(assessBoard(state.board, state.dict).words);
  }
  const comboEl = document.getElementById("combo");
  if (!SPECIALS) comboEl.hidden = true;
  else if (state.combo > 0) {
    comboEl.hidden = false;
    const mult = comboMultiplier(state.combo);
    comboEl.textContent = `Combo ×${Number.isInteger(mult) ? mult : mult.toFixed(1)}`;
  } else {
    comboEl.hidden = true;
  }
  document.getElementById("shuffle").disabled = state.locked || state.pausedByUser || state.over || state.moves <= 0 || !modalEl.hidden;
  const wordsBtn = document.getElementById("wordsToggle");
  if (wordsBtn) wordsBtn.textContent = state.found.length ? `Found ${state.found.length}` : "Found";
  const list = document.getElementById("found");
  list.replaceChildren();
  for (const entry of state.found) {
    const li = document.createElement("li");
    const word = document.createElement("b");
    word.textContent = entry.word;
    const score = document.createElement("span");
    score.textContent = `+${entry.score}`;
    li.append(word, score);
    list.append(li);
  }
}

function feedback(text, kind) {
  const toast = document.getElementById("toast");
  toast.textContent = text;
  toast.dataset.kind = kind || "";
  toast.classList.remove("show");
  void toast.offsetWidth;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 1100);
}

function shake() {
  frameEl.classList.remove("shake");
  void frameEl.offsetWidth;
  frameEl.classList.add("shake");
}

function flash() {
  frameEl.classList.add("flash");
  setTimeout(() => frameEl.classList.remove("flash"), 280);
}

function cellAt(x, y) {
  const rect = boardEl.getBoundingClientRect();
  const { tile, stride } = metrics();
  const localX = x - rect.left;
  const localY = y - rect.top;
  const col = Math.floor(localX / stride);
  const row = Math.floor(localY / stride);
  if (row < 0 || col < 0 || row >= ROWS || col >= COLS) return null;
  const insideX = localX - col * stride;
  const insideY = localY - row * stride;
  if (insideX > tile || insideY > tile) return null;
  return { r: row, c: col };
}

function centerOf(col, row) {
  const { tile, stride } = metrics();
  return [col * stride + tile / 2, row * stride + tile / 2];
}

function drawLine() {
  if (path.length < 2) {
    pathGlow.setAttribute("points", "");
    pathLine.setAttribute("points", "");
    return;
  }
  const points = path.map((cell) => centerOf(cell.c, cell.r).join(",")).join(" ");
  pathGlow.setAttribute("points", points);
  pathLine.setAttribute("points", points);
}

function renderPath(mood) {
  for (const el of tileEls.values()) {
    el.classList.remove("on-path");
    el.querySelector(".step")?.remove();
  }
  const tiles = [];
  path.forEach((cell, index) => {
    const tile = state.board[cell.r][cell.c];
    tiles.push(tile);
    const el = tileEls.get(tile.id);
    if (!el) return;
    el.classList.add("on-path");
    const step = document.createElement("i");
    step.className = "step";
    step.textContent = String(index + 1);
    el.append(step);
  });
  previewEl.className = "preview";
  previewEl.replaceChildren();
  if (!tiles.length) {
    const hint = document.createElement("span");
    hint.className = "placeholder";
    const last = state.found[0];
    hint.textContent = last ? `Last: ${last.word}  +${last.score}` : "Swipe adjacent letters";
    previewEl.append(hint);
  } else {
    const word = spell(tiles);
    const good = word.length >= 3 && state.dict.has(word);
    if (mood === "bad") previewEl.classList.add("bad");
    else if (good) previewEl.classList.add("good");
    for (const tile of tiles) {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = tile.letter === "Qu" ? "Qu" : tile.letter;
      previewEl.append(chip);
    }
    if (good && mood !== "bad") {
      const tag = document.createElement("em");
      tag.textContent = `+${scoreWord(tiles, state.combo)}`;
      previewEl.append(tag);
    }
  }
  drawLine();
}

function clearPath() {
  path = [];
  renderPath();
}

function sample(x0, y0, x1, y1) {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const step = Math.max(8, metrics().tile / 3);
  const count = Math.max(1, Math.ceil(dist / step));
  const cells = [];
  let prev = "";
  for (let i = 1; i <= count; i++) {
    const cell = cellAt(x0 + ((x1 - x0) * i) / count, y0 + ((y1 - y0) * i) / count);
    if (!cell) continue;
    const key = `${cell.r},${cell.c}`;
    if (key === prev) continue;
    prev = key;
    cells.push(cell);
  }
  return cells;
}

function extendPath(cell) {
  if (!state.board[cell.r]?.[cell.c]) return false;
  const last = path[path.length - 1];
  if (last && last.r === cell.r && last.c === cell.c) return false;
  if (path.length >= 2) {
    const prev = path[path.length - 2];
    if (prev.r === cell.r && prev.c === cell.c) {
      path.pop();
      return true;
    }
  }
  if (path.some((item) => item.r === cell.r && item.c === cell.c)) return false;
  if (last && !isAdjacent(last, cell)) return false;
  path.push(cell);
  return true;
}

function inputBlocked() {
  return state.locked || state.pausedByUser || state.over || !modalEl.hidden || !state.board;
}

function onDown(event) {
  if (event.button !== undefined && event.button !== 0) return;
  if (inputBlocked()) return;
  const cell = cellAt(event.clientX, event.clientY);
  if (!cell || !state.board[cell.r][cell.c]) return;
  event.preventDefault();
  gesture += 1;
  try { boardEl.setPointerCapture(event.pointerId); } catch { /* synthetic tests */ }
  dragging = true;
  path = [];
  lastX = event.clientX;
  lastY = event.clientY;
  extendPath(cell);
  renderPath();
  playSelect(0);
}

function onMove(event) {
  if (!dragging) return;
  event.preventDefault();
  const cells = sample(lastX, lastY, event.clientX, event.clientY);
  lastX = event.clientX;
  lastY = event.clientY;
  let changed = false;
  for (const cell of cells) changed = extendPath(cell) || changed;
  if (changed) {
    renderPath();
    playSelect(path.length);
  }
}

function onUp(event) {
  if (!dragging) return;
  dragging = false;
  try { boardEl.releasePointerCapture(event.pointerId); } catch { /* already released */ }
  finishPath();
}

function onCancel() {
  if (!dragging) return;
  dragging = false;
  clearPath();
  flushDrop();
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function burst(col, row, kind) {
  const [x, y] = centerOf(col, row);
  const color = kind === "bomb" ? "#ff7a52" : kind === "brick" ? "#d5dbe3" : kind === "mult" ? "#ffd56a" : "#fff4df";
  for (let i = 0; i < 8; i++) {
    const spark = document.createElement("i");
    spark.className = "spark";
    spark.style.left = `${x}px`;
    spark.style.top = `${y}px`;
    spark.style.background = color;
    const angle = (Math.PI * 2 * i) / 8 + Math.random() * 0.4;
    const dist = 26 + Math.random() * 34;
    spark.style.setProperty("--dx", `${Math.cos(angle) * dist}px`);
    spark.style.setProperty("--dy", `${Math.sin(angle) * dist}px`);
    boardEl.append(spark);
    setTimeout(() => spark.remove(), 520);
  }
}

function floatScore(text, col, row) {
  const el = document.createElement("div");
  el.className = "floater";
  el.textContent = text;
  const [x, y] = centerOf(col, row);
  el.style.left = `${x}px`;
  el.style.top = `${y - 10}px`;
  boardEl.append(el);
  setTimeout(() => el.remove(), 900);
}

function motionMs(ms) {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms;
}

// Three separate beats: used tiles vanish, the stack drops, then the new row falls in.
async function playClear(nextBoard, removed) {
  document.documentElement.style.setProperty("--fall-ms", `${FALL_MS}ms`);
  document.documentElement.style.setProperty("--drop-ms", `${DROP_MS}ms`);

  if (removed.length) {
    for (const info of removed) {
      const el = tileEls.get(info.id);
      if (!el) continue;
      el.classList.add("clearing");
    }
    await wait(motionMs(CLEAR_HOLD_MS));
    clearPath();
    for (const info of removed) {
      const el = tileEls.get(info.id);
      if (!el) continue;
      el.classList.add("breaking");
      el.classList.remove("on-path");
      burst(info.c, info.r, info.kind);
    }
    await wait(motionMs(CLEAR_MS));
    for (const info of removed) {
      tileEls.get(info.id)?.remove();
      tileEls.delete(info.id);
    }
  }

  const falling = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const tile = nextBoard[r][c];
      if (!tile) continue;
      const el = tileEls.get(tile.id);
      if (!el) continue;
      if (Number(el.dataset.row) === r && Number(el.dataset.col) === c) continue;
      falling.push({ el, r, c });
    }
  }
  if (falling.length) {
    for (const item of falling) {
      item.el.classList.add("falling");
      item.el.classList.remove("no-move");
      item.el.style.transitionDelay = "0ms";
    }
    falling[0].el.getBoundingClientRect();
    for (const item of falling) place(item.el, item.r, item.c, false);
    await wait(motionMs(FALL_MS));
    for (const item of falling) item.el.classList.remove("falling");
  }

  const newcomers = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const tile = nextBoard[r][c];
      if (!tile || tileEls.has(tile.id)) continue;
      const el = makeTileEl(tile);
      el.classList.add("no-move");
      tilesEl.append(el);
      tileEls.set(tile.id, el);
      place(el, tile.enterFrom ?? -1, c, true);
      newcomers.push({ el, r, c });
    }
  }
  if (!newcomers.length) return;
  newcomers[0].el.getBoundingClientRect();
  for (const item of newcomers) {
    item.el.style.transitionDelay = `${item.c * DROP_STAGGER_MS}ms`;
    item.el.classList.remove("no-move");
    item.el.classList.add("dropping");
    place(item.el, item.r, item.c, false);
  }
  await wait(motionMs(DROP_MS + (COLS - 1) * DROP_STAGGER_MS));
  for (const item of newcomers) {
    item.el.style.transitionDelay = "";
    item.el.classList.remove("dropping");
  }
}

function renderLast(word, score) {
  document.getElementById("lastWord").textContent = word || "—";
  document.getElementById("lastScore").textContent = score ? `+${score}` : "";
}

async function finishPath() {
  const taken = path.slice();
  const gestureAtRelease = gesture;
  if (!taken.length) {
    clearPath();
    flushDrop();
    return;
  }
  const outcome = applyWord(
    state.board,
    taken,
    state.dict,
    state.combo,
    state.level,
    state.rng,
    nextId,
  );
  if (outcome.status === "empty" || outcome.status === "badpath") {
    clearPath();
    flushDrop();
    return;
  }
  if (outcome.status === "short") {
    state.locked = true;
    renderPath("bad");
    feedback("Need 3 letters");
    shake();
    playBad();
    updateHud();
    await wait(280);
    if (gesture === gestureAtRelease) clearPath();
    state.locked = false;
    updateHud();
    flushDrop();
    return;
  }
  if (outcome.status === "invalid") {
    state.locked = true;
    renderPath("bad");
    feedback("Not a word");
    shake();
    playBad();
    state.combo = 0;
    if (SPECIALS) state.moves -= 1;
    noteHighScore();
    updateHud();
    await wait(320);
    if (gesture === gestureAtRelease) clearPath();
    state.locked = false;
    updateHud();
    if (SPECIALS && state.moves <= 0) gameOver();
    else flushDrop();
    return;
  }

  state.locked = true;
  updateHud();
  if (SPECIALS) state.moves -= 1;
  state.combo = SPECIALS ? outcome.combo : 0;
  state.levelScore += outcome.score;
  state.found.unshift({ word: outcome.word, score: outcome.score });
  renderLast(outcome.word, outcome.score);
  noteHighScore();
  updateHud();
  flash();
  floatScore(`+${outcome.score}`, taken[0].c, taken[0].r);
  if (outcome.removed.some((tile) => tile.kind === "bomb")) playBomb();
  else playClearSound(outcome.word.length);
  state.board = outcome.board;
  try {
    await playClear(state.board, outcome.removed);
  } finally {
    state.locked = false;
    updateHud();
  }
  if (topIsFull(state.board)) gameOver();
  else if (SPECIALS && state.levelScore >= levelConfig(state.level).target) levelComplete();
  else if (SPECIALS && state.moves <= 0) gameOver();
  else flushDrop();
}

function shuffle() {
  if (inputBlocked() || state.moves <= 0) return;
  state.moves -= 1;
  state.levelScore = Math.max(0, state.levelScore - SHUFFLE_COST);
  state.combo = 0;
  state.board = reshuffle(state.board, state.rng, state.dict);
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const tile = state.board[r][c];
      const el = tileEls.get(tile.id);
      if (!el) continue;
      updateTileFace(el, tile);
      el.classList.add("spin");
      setTimeout(() => el.classList.remove("spin"), 400);
    }
  }
  feedback(`Shuffled −${SHUFFLE_COST}`);
  playBad();
  clearPath();
  noteHighScore();
  updateHud();
  if (state.moves <= 0 && state.levelScore < levelConfig(state.level).target) gameOver();
}

function startLevel(level, fresh) {
  if (fresh) state.banked = 0;
  state.level = level;
  state.levelScore = 0;
  state.combo = 0;
  state.found = [];
  state.moves = levelConfig(level).moves;
  state.locked = false;
  state.over = false;
  state.pausedByUser = false;
  dropQueued = false;
  dropBusy = false;
  state.clockMs = 0;
  state.clockStamp = performance.now();
  state.running = false;
  state.dropSpan = dropIntervalMs(0);
  state.nextDropAt = state.dropSpan;
  state.board = dealBoard(state.rng, level, nextId, state.dict);
  renderLast("", 0);
  clearPath();
  drawBoard(true);
  noteHighScore();
  syncClock();
  updatePauseUi();
  paintDropBar();
  updateHud();
}

function openModal({ title, body, buttons }) {
  document.getElementById("modalTitle").textContent = title;
  const host = document.getElementById("modalBody");
  host.replaceChildren();
  host.append(body);
  const actions = document.getElementById("modalActions");
  actions.replaceChildren();
  for (const spec of buttons) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = spec.label;
    if (spec.primary) button.className = "primary";
    button.addEventListener("click", () => {
      modalEl.hidden = true;
      syncClock();
      updateHud();
      spec.onClick?.();
      flushDrop();
    });
    actions.append(button);
  }
  modalEl.hidden = false;
  syncClock();
  updateHud();
  actions.querySelector(".primary")?.focus();
}

function howToBody() {
  const wrap = document.createElement("div");
  wrap.innerHTML = `
    <ul class="rules">
      <li>Drag through neighboring letters, diagonals included. A tile can be used once. Drag back onto the previous tile to undo.</li>
      <li>Release on a real word of 3 or more letters. Those tiles shatter, then the tiles above fall into the gaps.</li>
      <li>A new row drops on a timer. The bar above the board drains until it falls. The gap starts at 11 seconds and tightens to 3 seconds over 4 minutes.</li>
      <li>Submitting a word does not drop a row. If a row comes due while you are still swiping, it waits until you let go.</li>
      <li>Pause freezes the timer. Leaving the page pauses too. When the top row fills up, the game ends.</li>
    </ul>
    <p>Letters follow English frequency, and Qu is one tile. Longer words score much more. Your best score stays on this device.</p>
  `;
  return wrap;
}

function showHowTo(markSeen) {
  openModal({
    title: "How to play",
    body: howToBody(),
    buttons: [{
      label: "Play",
      primary: true,
      onClick: () => { if (markSeen) storageSet(HOW_KEY, "1"); },
    }],
  });
}

function levelComplete() {
  const cfg = levelConfig(state.level);
  const words = state.levelScore;
  const bonus = state.moves * MOVE_BONUS;
  state.banked += words + bonus;
  state.levelScore = 0;
  const total = noteHighScore();
  updateHud();
  playWin();
  const body = document.createElement("div");
  const lead = document.createElement("p");
  lead.textContent = `${cfg.name} is clear. Leftover moves pay a bonus.`;
  const table = document.createElement("table");
  table.className = "score-table";
  const rows = [
    ["Words", words],
    [`Move bonus × ${bonus / MOVE_BONUS || 0}`, bonus],
    ["Total", total],
    ["Best", state.high],
  ];
  for (const [label, value] of rows) {
    const tr = document.createElement("tr");
    const td1 = document.createElement("td");
    const td2 = document.createElement("td");
    td1.textContent = label;
    td2.textContent = String(value);
    tr.append(td1, td2);
    table.append(tr);
  }
  body.append(lead, table);
  const next = state.level + 1;
  openModal({
    title: `Level ${state.level} clear`,
    body,
    buttons: [{
      label: `Level ${next}`,
      primary: true,
      onClick: () => startLevel(next, false),
    }],
  });
}

function gameOver() {
  state.over = true;
  state.pausedByUser = false;
  dropQueued = false;
  syncClock();
  updatePauseUi();
  const cfg = levelConfig(state.level);
  const total = noteHighScore();
  playBad();
  const body = document.createElement("div");
  const lead = document.createElement("p");
  lead.textContent = SPECIALS
    ? `Out of moves on ${cfg.name}. You reached ${state.levelScore} of ${cfg.target} this level.`
    : "The top row filled up.";
  const table = document.createElement("table");
  table.className = "score-table";
  for (const [label, value] of [["Score", total], ["Best", state.high]]) {
    const tr = document.createElement("tr");
    const td1 = document.createElement("td");
    const td2 = document.createElement("td");
    td1.textContent = label;
    td2.textContent = String(value);
    tr.append(td1, td2);
    table.append(tr);
  }
  body.append(lead, table);
  openModal({
    title: "Game over",
    body,
    buttons: [{ label: "Play again", primary: true, onClick: () => startLevel(1, true) }],
  });
}

function restart() {
  if (state.locked || !modalEl.hidden) return;
  if (totalScore() <= 0) {
    startLevel(1, true);
    return;
  }
  const body = document.createElement("p");
  body.textContent = "This run ends. Your best score on this device is already saved.";
  openModal({
    title: "Restart?",
    body,
    buttons: [
      { label: "Keep playing" },
      { label: "Restart", primary: true, onClick: () => startLevel(1, true) },
    ],
  });
}

function audio() {
  if (state.muted) return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === "suspended") audioCtx.resume();
  return audioCtx;
}

function tone(freq, when, duration, type, gainValue) {
  const ctx = audio();
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  const start = ctx.currentTime + when;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(gainValue, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

function playSelect(index) {
  tone(480 + index * 36, 0, 0.07, "triangle", 0.035);
}

function playBad() {
  tone(196, 0, 0.16, "sawtooth", 0.03);
  tone(146, 0.06, 0.18, "triangle", 0.025);
}

function playClearSound(length) {
  [523, 659, 784, 1046].slice(0, Math.min(4, Math.max(2, length - 2))).forEach((freq, i) => {
    tone(freq, i * 0.06, 0.14, "triangle", 0.045);
  });
}

function playBomb() {
  tone(220, 0, 0.18, "sawtooth", 0.04);
  tone(90, 0.05, 0.24, "square", 0.03);
}

function playWin() {
  [523, 659, 784, 1046].forEach((freq, i) => tone(freq, i * 0.08, 0.18, "triangle", 0.05));
}

function syncSoundButton() {
  const button = document.getElementById("sound");
  button.textContent = state.muted ? "Sound off" : "Sound on";
  button.setAttribute("aria-pressed", state.muted ? "false" : "true");
}

function clockNow() {
  if (!state.running) return state.clockMs;
  return state.clockMs + (performance.now() - state.clockStamp);
}

function clockShouldRun() {
  return Boolean(state.board) && !state.over && !state.pausedByUser && !state.pausedByHide && modalEl.hidden;
}

function syncClock() {
  const on = clockShouldRun();
  if (on === state.running) return;
  if (on) state.clockStamp = performance.now();
  else state.clockMs = clockNow();
  state.running = on;
}

function paintDropBar() {
  const span = Math.max(1, state.dropSpan || dropIntervalMs(0));
  const remain = Math.max(0, state.nextDropAt - clockNow());
  const ratio = Math.max(0, Math.min(1, remain / span));
  const fill = document.getElementById("dropFill");
  const bar = document.getElementById("dropBar");
  if (!fill || !bar) return;
  fill.style.transform = `scaleX(${ratio})`;
  const secs = remain / 1000;
  const label = dropQueued && remain <= 0 ? "Now" : (secs >= 10 ? `${Math.ceil(secs)}s` : `${secs.toFixed(1)}s`);
  document.getElementById("dropLabel").textContent = label;
  bar.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
  bar.setAttribute("aria-valuetext", remain <= 0 ? "Next row is ready" : `${label} seconds until the next row`);
  bar.classList.toggle("urgent", ratio > 0 && ratio < 0.28);
  bar.classList.toggle("due", remain <= 0);
}

function dropBlocked() {
  return dragging || state.locked || dropBusy || state.pausedByUser || state.over || !modalEl.hidden || !state.board;
}

function requestDrop() {
  if (state.over || dropBusy) return;
  if (dropBlocked()) {
    dropQueued = true;
    paintDropBar();
    return;
  }
  void runDrop();
}

function flushDrop() {
  if (!dropQueued || dropBlocked()) return;
  dropQueued = false;
  void runDrop();
}

async function runDrop() {
  if (dropBusy || state.over || !state.board) return;
  dropBusy = true;
  dropQueued = false;
  state.locked = true;
  updateHud();
  state.board = dropRow(state.board, state.rng, nextId, state.dict);
  try {
    await playClear(state.board, []);
  } finally {
    const elapsed = clockNow();
    state.dropSpan = dropIntervalMs(elapsed);
    state.nextDropAt = elapsed + state.dropSpan;
    dropBusy = false;
    state.locked = false;
    updateHud();
    paintDropBar();
  }
  if (topIsFull(state.board)) {
    gameOver();
    return;
  }
  flushDrop();
}

function updatePauseUi() {
  const button = document.getElementById("pause");
  const overlay = document.getElementById("pauseOverlay");
  if (!button || !overlay) return;
  button.textContent = state.pausedByUser ? "Resume" : "Pause";
  button.setAttribute("aria-pressed", state.pausedByUser ? "true" : "false");
  overlay.hidden = !state.pausedByUser;
}

function togglePause() {
  if (state.over || !modalEl.hidden || !state.board) return;
  state.pausedByUser = !state.pausedByUser;
  if (state.pausedByUser && dragging) {
    dragging = false;
    clearPath();
  }
  syncClock();
  updatePauseUi();
  paintDropBar();
  if (!state.pausedByUser) flushDrop();
}

function toggleFound(force) {
  const panel = document.getElementById("foundPanel");
  const open = typeof force === "boolean" ? force : panel.hidden;
  panel.hidden = !open;
  document.getElementById("wordsToggle").setAttribute("aria-expanded", open ? "true" : "false");
}

function tick() {
  requestAnimationFrame(tick);
  syncClock();
  paintDropBar();
  if (dropBusy || state.over) return;
  if (state.running && clockNow() >= state.nextDropAt) requestDrop();
}

document.getElementById("shuffle").addEventListener("click", shuffle);
document.getElementById("pause").addEventListener("click", togglePause);
document.getElementById("resume").addEventListener("click", togglePause);
document.getElementById("wordsToggle").addEventListener("click", () => toggleFound());
document.getElementById("foundPanel").addEventListener("click", (event) => {
  if (event.target.id === "foundPanel") toggleFound(false);
});
document.getElementById("restart").addEventListener("click", restart);
document.getElementById("how").addEventListener("click", () => showHowTo(false));
document.getElementById("sound").addEventListener("click", () => {
  state.muted = !state.muted;
  storageSet(MUTE_KEY, state.muted ? "1" : "0");
  syncSoundButton();
  if (!state.muted) playSelect(2);
});

boardEl.addEventListener("pointerdown", onDown);
boardEl.addEventListener("pointermove", onMove);
boardEl.addEventListener("pointerup", onUp);
boardEl.addEventListener("pointercancel", onCancel);
boardEl.addEventListener("contextmenu", (event) => event.preventDefault());
boardEl.addEventListener("touchmove", (event) => {
  if (dragging) event.preventDefault();
}, { passive: false });

window.addEventListener("resize", fit);
new ResizeObserver(() => fit()).observe(columnEl);
document.addEventListener("visibilitychange", () => {
  state.pausedByHide = document.hidden;
  syncClock();
  paintDropBar();
  if (!document.hidden) flushDrop();
});

const params = new URLSearchParams(location.search);
if (params.get("seed")) state.rng = mulberry32(Number(params.get("seed")) || 1);
state.high = Number(storageGet(HIGH_KEY) || 0) || 0;
state.muted = storageGet(MUTE_KEY) === "1";
syncSoundButton();
requestAnimationFrame(tick);

if (params.get("debug") === "1") {
  window.__letterfall = {
    advance(ms) {
      state.clockMs += ms;
      if (state.running) state.clockStamp = performance.now();
    },
    now: () => clockNow(),
    queued: () => dropQueued,
    busy: () => dropBusy,
    over: () => state.over,
    paused: () => state.pausedByUser,
  };
}

async function boot() {
  const response = await fetch("words.txt");
  if (!response.ok) throw new Error(`Dictionary failed (${response.status})`);
  const text = await response.text();
  state.dict = new Set(text.split("\n").filter(Boolean));
  fit();
  startLevel(1, true);
  loaderEl.hidden = true;
  if (storageGet(HOW_KEY) !== "1") showHowTo(true);
}

boot().catch((error) => {
  loaderEl.hidden = false;
  loaderEl.querySelector("p").textContent = "The dictionary didn't load. Serve this folder over http, then reload.";
  console.error(error);
});
