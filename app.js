const {
  BOARD_COLUMNS,
  BOARD_ROWS,
  ROUND_SECONDS,
  clearSelection,
  createSolvableBoard,
  findAvailableMove,
  findCertifiedMove,
  formatTime,
  inspectSelection,
  normalizeSelection
} = window.FruitBoxEngine;

const TOTAL_APPLES = BOARD_COLUMNS * BOARD_ROWS;
const ROUND_MS = ROUND_SECONDS * 1000;
const MIN_PASSWORD_LENGTH = 8;
const boardElement = document.querySelector("#board");
const selectionBox = document.createElement("div");
selectionBox.className = "selection";
selectionBox.hidden = true;
selectionBox.setAttribute("aria-hidden", "true");
const boardCells = [];
let highlightedCells = new Set();
let selectionFrame = 0;
const overlay = document.querySelector("#overlay");
const overlayTitle = document.querySelector("#overlay-title");
const overlayCopy = document.querySelector("#overlay-copy");
const overlayAction = document.querySelector("#overlay-action");
const scoreElement = document.querySelector("#score");
const timerElement = document.querySelector("#timer");
const timerBar = document.querySelector("#timer-bar");
const bestElement = document.querySelector("#best");
const feedback = document.querySelector("#feedback");
const gameShell = document.querySelector(".game-shell");
const hintButton = document.querySelector("#hint");
const pauseButton = document.querySelector("#pause");
const resetButton = document.querySelector("#reset");
const paleButton = document.querySelector("#pale");
const soundButton = document.querySelector("#sound");
const settings = document.querySelector("#settings");
const dailyEntry = document.querySelector("#daily-entry");
const dailyPanel = document.querySelector("#daily-panel");
const dailyDate = document.querySelector("#daily-date");
const dailyStatus = document.querySelector("#daily-status");
const accountForm = document.querySelector("#account-form");
const usernameInput = document.querySelector("#username");
const passwordInput = document.querySelector("#password");
const avatarInput = document.querySelector("#avatar");
const accountSubmit = document.querySelector("#account-submit");
const accountToggle = document.querySelector("#account-toggle");
const accountLogout = document.querySelector("#account-logout");
const dailyStart = document.querySelector("#daily-start");
const dailyResume = document.querySelector("#daily-resume");
const dailyRefresh = document.querySelector("#daily-refresh");
const dailyRanks = document.querySelector("#daily-ranks");
const rankEmpty = document.querySelector("#rank-empty");
const rankScroll = document.querySelector("#rank-scroll");
const bestScoreKey = `fruitbox-best-score-${BOARD_COLUMNS}x${BOARD_ROWS}`;

gameShell.style.setProperty("--columns", BOARD_COLUMNS);
gameShell.style.setProperty("--rows", BOARD_ROWS);
gameShell.style.setProperty("--board-ratio", BOARD_COLUMNS / BOARD_ROWS);
boardElement.setAttribute("aria-label", `${BOARD_COLUMNS} 列 ${BOARD_ROWS} 行数字棋盘`);

let game = createSolvableBoard();
let status = "intro";
let mode = "practice";
let dailyData = null;
let dailyAttempt = null;
let pendingDailyMoves = [];
let dailySave = null;
let panelRequest = 0;
let registering = false;
let score = 0;
let remainingMs = ROUND_MS;
let deadline = 0;
let drag = null;
let keyboardRange = null;
let hint = null;
let hintTimer = null;
let soundOn = true;

const savedBest = Number(localStorage.getItem(bestScoreKey) || 0);
let bestScore = Number.isFinite(savedBest) ? savedBest : 0;
bestElement.textContent = String(bestScore);

function setFeedback(message) { feedback.textContent = message; }

function tone(kind) {
  if (!soundOn || !(window.AudioContext || window.webkitAudioContext)) return;
  const Context = window.AudioContext || window.webkitAudioContext;
  const context = new Context();
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = "sine";
  oscillator.frequency.value = kind === "clear" ? 620 : kind === "complete" ? 820 : 180;
  gain.gain.setValueAtTime(.055, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(.001, context.currentTime + .12);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start();
  oscillator.stop(context.currentTime + .13);
  oscillator.addEventListener("ended", () => context.close());
}

function renderBoard() {
  if (!boardCells.length) {
    for (const apple of game.board) {
      const cell = document.createElement("span");
      cell.className = "cell";
      cell.dataset.row = apple.row;
      cell.dataset.column = apple.column;
      const value = document.createElement("b");
      cell.append(value);
      boardCells.push({ cell, value });
      boardElement.append(cell);
    }
    boardElement.append(selectionBox);
  }
  for (const apple of game.board) {
    const { cell, value } = boardCells[apple.id];
    cell.classList.toggle("cleared", !apple.active);
    cell.dataset.active = String(apple.active);
    cell.dataset.value = apple.value;
    const label = apple.active ? String(apple.value) : "";
    if (value.textContent !== label) value.textContent = label;
  }
  renderSelection();
  scoreElement.innerHTML = `${score}<small>/${TOTAL_APPLES}</small>`;
  bestElement.textContent = String(Math.max(bestScore, score));
}

function activeSelection() {
  if (drag) {
    if (!drag.snapToCells) return normalizeSelection(drag.start, drag.end);
    return cellSelection(drag.start, drag.end);
  }
  if (keyboardRange) {
    return cellSelection(keyboardRange.anchor, keyboardRange.focus);
  }
  return hint;
}

function cellSelection(start, end) {
  return {
    top: Math.min(start.y, end.y),
    right: Math.max(start.x, end.x) + 1,
    bottom: Math.max(start.y, end.y) + 1,
    left: Math.min(start.x, end.x)
  };
}

function renderSelection() {
  if (selectionFrame) cancelAnimationFrame(selectionFrame);
  selectionFrame = 0;
  const selection = activeSelection();
  const inspected = selection ? inspectSelection(game.board, selection) : { apples: [], sum: 0, count: 0 };
  const selected = new Set(inspected.apples.map(apple => apple.id));
  for (const id of highlightedCells) {
    if (!selected.has(id)) boardCells[id].cell.classList.remove("selected");
  }
  for (const id of selected) {
    if (!highlightedCells.has(id)) boardCells[id].cell.classList.add("selected");
  }
  highlightedCells = selected;

  selectionBox.hidden = !selected.size;
  if (selected.size) {
    const columns = inspected.apples.map(apple => apple.column);
    const rows = inspected.apples.map(apple => apple.row);
    const left = Math.min(...columns);
    const top = Math.min(...rows);
    selectionBox.classList.toggle("valid", inspected.sum === 10);
    selectionBox.classList.toggle("hint", Boolean(hint));
    selectionBox.style.left = `${left / BOARD_COLUMNS * 100}%`;
    selectionBox.style.top = `${top / BOARD_ROWS * 100}%`;
    selectionBox.style.width = `${(Math.max(...columns) - left + 1) / BOARD_COLUMNS * 100}%`;
    selectionBox.style.height = `${(Math.max(...rows) - top + 1) / BOARD_ROWS * 100}%`;
  }
  return inspected;
}

function setStatus(nextStatus) {
  status = nextStatus;
  overlay.dataset.status = status;
  dailyPanel.hidden = status !== "daily-menu";
  dailyEntry.hidden = status !== "intro";
  const playing = status === "playing";
  if (!playing) {
    drag = null;
    keyboardRange = null;
    hint = null;
    clearTimeout(hintTimer);
    renderSelection();
  }
  hintButton.disabled = !playing || mode === "daily";
  pauseButton.disabled = mode === "daily" || (status !== "playing" && status !== "paused");
  resetButton.disabled = mode === "daily";
  pauseButton.innerHTML = status === "paused" ? "<span aria-hidden=\"true\">▶</span> 继续" : "<span aria-hidden=\"true\">Ⅱ</span> 暂停";
  if (status === "intro") {
    overlay.classList.remove("is-hidden");
    overlayTitle.textContent = "准备好了吗？";
    overlayCopy.textContent = "框选数字，和为 10 即可消除。";
    overlayAction.textContent = "自由练习";
  } else if (status === "paused") {
    overlay.classList.remove("is-hidden");
    overlayTitle.textContent = "游戏暂停";
    overlayCopy.textContent = "倒计时已暂停，随时可以继续。";
    overlayAction.textContent = "继续挑战";
  } else if (status === "complete" || status === "timeup") {
    overlay.classList.remove("is-hidden");
    overlayTitle.textContent = status === "complete" ? "全部消除！" : "时间到！";
    overlayCopy.textContent = status === "complete" ? `成功消除全部 ${TOTAL_APPLES} 个数字，用时 ${formatTime(ROUND_MS - remainingMs)}。` : `本局消除了 ${score} / ${TOTAL_APPLES} 个数字。`;
    overlayAction.textContent = "再来一局";
  } else {
    overlay.classList.add("is-hidden");
  }
  boardElement.tabIndex = playing ? 0 : -1;
  if (playing) requestAnimationFrame(() => boardElement.focus({ preventScroll: true }));
}

function renderTimer() {
  const durationMs = dailyAttempt?.durationMs || ROUND_MS;
  const percentage = Math.min(100, remainingMs / durationMs * 100);
  timerBar.style.width = `${percentage}%`;
  timerElement.setAttribute("aria-valuenow", String(Math.round(percentage)));
  timerElement.setAttribute("aria-valuetext", `剩余 ${Math.ceil(remainingMs / 1000)} 秒`);
}

function beginRound() {
  mode = "practice";
  game = createSolvableBoard();
  score = 0;
  remainingMs = ROUND_MS;
  deadline = Date.now() + remainingMs;
  drag = null;
  keyboardRange = null;
  hint = null;
  clearTimeout(hintTimer);
  renderBoard();
  renderTimer();
  setFeedback("拖动框选数字，凑成 10 就能消除。");
  setStatus("playing");
}

function pointFromEvent(event, rect) {
  return {
    x: Math.max(0, Math.min(BOARD_COLUMNS, (event.clientX - rect.left) / rect.width * BOARD_COLUMNS)),
    y: Math.max(0, Math.min(BOARD_ROWS, (event.clientY - rect.top) / rect.height * BOARD_ROWS))
  };
}

function gridCell(point) {
  return { x: Math.min(BOARD_COLUMNS - 1, Math.floor(point.x)), y: Math.min(BOARD_ROWS - 1, Math.floor(point.y)) };
}

function applySelection(selection) {
  if (status !== "playing") return;
  const inspected = inspectSelection(game.board, selection);
  drag = null;
  keyboardRange = null;
  hint = null;
  if (Date.now() >= deadline || inspected.count < 2) {
    renderSelection();
    return;
  }
  const result = clearSelection(game.board, selection);
  if (!result.cleared) {
    setFeedback(`当前合计 ${inspected.sum}，凑成 10 即可消除。`);
    tone("miss");
    renderSelection();
    return;
  }
  if (mode === "daily") {
    submitDailyMove(selection, result);
    return;
  }
  game = { ...game, board: result.board };
  score += result.cleared;
  setFeedback(`消除 ${result.cleared} 个数字，得分 +${result.cleared}！`);
  renderBoard();
  if (score === TOTAL_APPLES) {
    remainingMs = Math.max(0, deadline - Date.now());
    renderTimer();
    setStatus("complete");
    tone("complete");
    saveBest();
  } else tone("clear");
}

function saveBest() {
  if (score > bestScore) {
    bestScore = score;
    localStorage.setItem(bestScoreKey, String(bestScore));
  }
}

function showHint() {
  if (status !== "playing") return;
  hint = findCertifiedMove(game.board, game.solution) || findAvailableMove(game.board);
  keyboardRange = null;
  clearTimeout(hintTimer);
  if (hint) {
    setFeedback("试试高亮的数字组合。");
    renderSelection();
    hintTimer = setTimeout(() => { hint = null; renderSelection(); }, 1400);
  } else setFeedback("目前没有可以消除的组合。");
}

function togglePause() {
  if (mode === "daily") return;
  if (status === "playing") {
    remainingMs = Math.max(0, deadline - Date.now());
    renderTimer();
    setStatus("paused");
    setFeedback("已暂停，倒计时停止。");
  } else if (status === "paused") {
    deadline = Date.now() + remainingMs;
    setStatus("playing");
    setFeedback("挑战继续！");
  }
}

async function apiRequest(path, body) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  const options = { cache: "no-store", signal: controller.signal };
  if (body) {
    options.method = "POST";
    options.headers = { "content-type": "application/json" };
    options.body = JSON.stringify(body);
  }
  try {
    const response = await fetch(path, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "暂时无法连接，请重试。");
    return data;
  } finally { clearTimeout(timeout); }
}

function renderRanks(entries) {
  dailyRanks.replaceChildren();
  rankScroll.hidden = !entries.length;
  rankEmpty.hidden = Boolean(entries.length);
  rankEmpty.textContent = "今天还没有成绩";
  entries.forEach(({ nickname, avatar, score, elapsedMs }, index) => {
    const row = dailyRanks.insertRow();
    for (const value of [index + 1, `${avatar} ${nickname}`, score, formatTime(elapsedMs)]) {
      const cell = row.insertCell();
      cell.textContent = value;
    }
  });
}

function renderDailyPanel(data) {
  const { day, account, attempt, leaderboard } = data;
  dailyDate.textContent = day;
  dailyDate.dateTime = day;
  accountForm.hidden = Boolean(account);
  accountLogout.hidden = !account;
  dailyStart.hidden = !account || Boolean(attempt);
  dailyResume.hidden = attempt?.status !== "playing";
  if (attempt?.status === "finished") {
    dailyStatus.textContent = `今日已挑战 · ${attempt.score} 分`;
  } else if (attempt) {
    dailyStatus.textContent = "本局进行中，倒计时仍在继续。";
  } else if (account) {
    dailyStatus.textContent = `${account.avatar} ${account.username} · 今日可挑战一次，开局后计时 ${ROUND_SECONDS} 秒。`;
  } else {
    dailyStatus.textContent = "所有玩家同一棋盘，每天一次。";
  }
  renderRanks(leaderboard);
}

async function openDaily() {
  settings.open = false;
  mode = "daily";
  dailyAttempt = null;
  pendingDailyMoves = [];
  dailySave = null;
  setStatus("daily-menu");
  history.replaceState(null, "", "?daily=1");
  const requestId = ++panelRequest;
  dailyStatus.textContent = "正在加载今日挑战…";
  accountForm.hidden = accountLogout.hidden = dailyStart.hidden = dailyResume.hidden = true;
  dailyRefresh.disabled = true;
  try {
    const data = await apiRequest("/api/daily");
    if (requestId !== panelRequest) return;
    dailyData = data;
    renderDailyPanel(data);
  } catch {
    if (requestId !== panelRequest) return;
    dailyStatus.textContent = "每日挑战暂时无法连接，请刷新重试。";
    dailyDate.textContent = "";
    rankScroll.hidden = true;
    rankEmpty.hidden = false;
    rankEmpty.textContent = "排行榜暂不可用";
  } finally {
    if (requestId === panelRequest) dailyRefresh.disabled = false;
  }
}

function restoreDaily(attempt) {
  dailyAttempt = attempt;
  score = attempt.score;
  game = { board: Array.from(attempt.board, (digit, id) => ({
    id, row: Math.floor(id / BOARD_COLUMNS), column: id % BOARD_COLUMNS,
    value: Number(digit), active: digit !== "0"
  })) };
  remainingMs = attempt.remainingMs;
  deadline = Date.now() + remainingMs;
  renderBoard();
  renderTimer();
}

function playDaily(attempt) {
  if (attempt.status !== "playing") {
    openDaily();
    return;
  }
  panelRequest++;
  restoreDaily(attempt);
  setStatus("playing");
}

function submitDailyMove(selection, result) {
  pendingDailyMoves.push(selection);
  game = { board: result.board };
  score += result.cleared;
  setFeedback(`消除 ${result.cleared} 个数字，得分 +${result.cleared}！`);
  renderBoard();
  if (!dailySave) dailySave = saveDailyMoves(pendingDailyMoves);
  tone("clear");
}

async function saveDailyMoves(queue) {
  try {
    while (queue.length) {
      const { day, revision } = dailyAttempt;
      const { attempt, accepted } = await apiRequest("/api/daily/move", {
        day, revision, selection: queue[0]
      });
      if (queue !== pendingDailyMoves) return;
      if (attempt.status === "finished") {
        openDaily();
        return;
      }
      if (!accepted) {
        queue.length = 0;
        drag = null;
        keyboardRange = null;
        restoreDaily(attempt);
        return;
      }
      dailyAttempt = attempt;
      queue.shift();
    }
  } catch {
    if (queue === pendingDailyMoves) openDaily();
  } finally {
    if (queue === pendingDailyMoves) dailySave = null;
  }
}

async function goHome() {
  settings.open = false;
  if (dailySave) {
    setStatus("leaving");
    await dailySave;
  }
  panelRequest++;
  dailyAttempt = null;
  mode = "practice";
  history.replaceState(null, "", location.pathname);
  game = createSolvableBoard();
  score = 0;
  remainingMs = ROUND_MS;
  renderBoard();
  renderTimer();
  setStatus("intro");
}

boardElement.addEventListener("pointerdown", (event) => {
  if (status !== "playing" || drag || !event.isPrimary || event.button !== 0 || Date.now() >= deadline) return;
  const rect = boardElement.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const point = pointFromEvent(event, rect);
  const cell = gridCell(point);
  if (!game.board[cell.y * BOARD_COLUMNS + cell.x].active) return;
  settings.open = false;
  boardElement.setPointerCapture(event.pointerId);
  hint = null;
  keyboardRange = null;
  const snapToCells = event.pointerType !== "mouse";
  const start = snapToCells ? cell : point;
  drag = { pointerId: event.pointerId, start, end: start, snapToCells, rect };
  renderSelection();
});
boardElement.addEventListener("pointermove", (event) => {
  if (!drag || drag.pointerId !== event.pointerId) return;
  const point = pointFromEvent(event, drag.rect);
  const end = drag.snapToCells ? gridCell(point) : point;
  if (end.x === drag.end.x && end.y === drag.end.y) return;
  drag.end = end;
  if (!selectionFrame) selectionFrame = requestAnimationFrame(renderSelection);
});
boardElement.addEventListener("pointerup", (event) => {
  if (status !== "playing" || !drag || drag.pointerId !== event.pointerId) return;
  const point = pointFromEvent(event, drag.rect);
  drag.end = drag.snapToCells ? gridCell(point) : point;
  applySelection(activeSelection());
});
function cancelDrag(event) {
  if (!drag || (event && drag.pointerId !== event.pointerId)) return;
  drag = null;
  renderSelection();
}
boardElement.addEventListener("pointercancel", cancelDrag);
boardElement.addEventListener("lostpointercapture", cancelDrag);
window.addEventListener("resize", () => cancelDrag());
window.addEventListener("blur", () => cancelDrag());
document.addEventListener("visibilitychange", () => {
  if (document.hidden) cancelDrag();
});
boardElement.addEventListener("keydown", (event) => {
  if (status !== "playing" || drag || Date.now() >= deadline) return;
  const directions = { ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 }, ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 } };
  const direction = directions[event.key];
  if (direction) {
    event.preventDefault();
    const first = game.board.find((apple) => apple.active) || game.board[0];
    const current = keyboardRange?.focus || { x: first.column, y: first.row };
    const focus = { x: Math.max(0, Math.min(BOARD_COLUMNS - 1, current.x + direction.x)), y: Math.max(0, Math.min(BOARD_ROWS - 1, current.y + direction.y)) };
    keyboardRange = { anchor: event.shiftKey ? keyboardRange?.anchor || current : focus, focus };
    hint = null;
    const inspected = renderSelection();
    setFeedback(`已选择 ${inspected.count} 个，合计 ${inspected.sum}。按 Enter 消除。`);
  } else if (event.key === "Enter" && keyboardRange) {
    event.preventDefault();
    applySelection(activeSelection());
  } else if (event.key === "Escape") {
    keyboardRange = null; hint = null; renderSelection(); setFeedback("已取消选择。");
  }
});

overlayAction.addEventListener("click", () => { settings.open = false; status === "paused" ? togglePause() : beginRound(); });
dailyEntry.addEventListener("click", openDaily);
dailyRefresh.addEventListener("click", openDaily);
dailyResume.addEventListener("click", async () => {
  const requestId = ++panelRequest;
  dailyResume.disabled = true;
  try {
    const { attempt } = await apiRequest("/api/daily");
    if (requestId !== panelRequest) return;
    if (attempt?.status === "playing") playDaily(attempt);
    else openDaily();
  } catch {
    if (requestId === panelRequest) dailyStatus.textContent = "暂时无法继续本局，请重试。";
  } finally { dailyResume.disabled = false; }
});
accountToggle.addEventListener("click", () => {
  registering = !registering;
  document.querySelector("#avatar-field").hidden = !registering;
  passwordInput.minLength = registering ? MIN_PASSWORD_LENGTH : 1;
  passwordInput.autocomplete = registering ? "new-password" : "current-password";
  accountSubmit.textContent = registering ? "注册并登录" : "登录";
  accountToggle.textContent = registering ? "返回登录" : "注册账号";
  dailyStatus.textContent = registering ? `用户名会显示在排行榜，密码至少 ${MIN_PASSWORD_LENGTH} 个字符。` : "所有玩家同一棋盘，每天一次。";
});
accountForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (accountSubmit.disabled) return;
  const requestId = ++panelRequest;
  accountSubmit.disabled = accountToggle.disabled = true;
  try {
    await apiRequest(registering ? "/api/account/register" : "/api/account/login", {
      username: usernameInput.value, password: passwordInput.value, avatar: avatarInput.value
    });
    passwordInput.value = "";
    if (requestId === panelRequest) openDaily();
  } catch (error) {
    if (requestId === panelRequest) dailyStatus.textContent = error.name === "AbortError" ? "连接超时，请重试。" : error.message;
  } finally { accountSubmit.disabled = accountToggle.disabled = false; }
});
accountLogout.addEventListener("click", async () => {
  const requestId = ++panelRequest;
  accountLogout.disabled = true;
  try {
    await apiRequest("/api/account/logout", {});
    if (requestId === panelRequest) openDaily();
  } catch {
    if (requestId === panelRequest) dailyStatus.textContent = "暂时无法退出，请重试。";
  } finally { accountLogout.disabled = false; }
});
dailyStart.addEventListener("click", async () => {
  if (!dailyData || dailyStart.disabled) return;
  const requestId = ++panelRequest;
  dailyStart.disabled = true;
  try {
    const { attempt } = await apiRequest("/api/daily/start", { day: dailyData.day });
    if (requestId === panelRequest) playDaily(attempt);
  } catch (error) {
    if (requestId === panelRequest) dailyStatus.textContent = error.name === "AbortError" ? "连接超时，请刷新查看本局。" : error.message;
  } finally { dailyStart.disabled = false; }
});
document.querySelector("#daily-back").addEventListener("click", goHome);
document.querySelector("#home").addEventListener("click", goHome);
hintButton.addEventListener("click", () => { settings.open = false; showHint(); });
pauseButton.addEventListener("click", () => { settings.open = false; togglePause(); });
resetButton.addEventListener("click", () => { settings.open = false; beginRound(); });
paleButton.addEventListener("click", () => { const active = paleButton.getAttribute("aria-pressed") === "true"; paleButton.setAttribute("aria-pressed", String(!active)); gameShell.classList.toggle("pale", !active); });
soundButton.addEventListener("click", () => { soundOn = !soundOn; soundButton.setAttribute("aria-pressed", String(soundOn)); soundButton.innerHTML = soundOn ? "<span aria-hidden=\"true\">◖</span> 声音" : "<span aria-hidden=\"true\">◌</span> 静音"; });

setInterval(() => {
  if (status === "playing") {
    remainingMs = Math.max(0, deadline - Date.now());
    renderTimer();
    if (remainingMs <= 0) {
      if (mode === "daily") {
        if (!dailySave) openDaily();
      } else {
        saveBest();
        setStatus("timeup");
        setFeedback(`时间到，本局消除 ${score} 个数字。`);
      }
    }
  }
}, 100);

renderBoard();
renderTimer();
setStatus("intro");
if (new URLSearchParams(location.search).has("daily")) openDaily();
