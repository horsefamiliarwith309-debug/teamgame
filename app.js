const {
  BOARD_COLUMNS,
  BOARD_ROWS,
  ROUND_SECONDS,
  READY_MS,
  clearSelection,
  createSolvableBoard,
  findAvailableMove,
  hasAvailableMove,
  findCertifiedMove,
  nextCombo,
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
const overlayAction = document.querySelector("#overlay-action");
const practiceSummary = document.querySelector("#practice-summary");
const practiceResultRecords = document.querySelector("#practice-result-records");
const practiceCueAccount = document.querySelector("#practice-cue-account");
const lobbyPracticeAccount = document.querySelector("#lobby-practice-account");
const recordsPracticeAccount = document.querySelector("#practice-records-account");
const practiceSaveStatus = document.querySelector("#practice-save-status");
const practiceSaveRetry = document.querySelector("#practice-save-retry");
const practiceRecordsPanel = document.querySelector("#practice-records-panel");
const practiceRecordsContent = document.querySelector("#practice-records-content");
const practiceLoginEntry = document.querySelector("#practice-login-entry");
const practiceLoginDialog = document.querySelector("#practice-login");
const practiceLoginBody = document.querySelector("#practice-login-body");
const practiceLoginStatus = document.querySelector("#practice-login-status");
const practiceRecordsLogin = document.querySelector("#practice-records-login");
const resultStats = document.querySelector("#result-stats");
const roundCue = document.querySelector("#round-cue");
const cueLabel = document.querySelector("#cue-label");
let cueTimeout;
const roundView = document.querySelector("#round-view");
const lobby = document.querySelector("#lobby");
const lobbyBest = document.querySelector("#lobby-best");
const lobbyGlobal = document.querySelector("#lobby-global");
const scoreElement = document.querySelector("#score");
const timerElement = document.querySelector("#timer");
const scoreLabel = document.querySelector("#score-label");
let comboTimeout;
let clockTimeout;
const timerBar = document.querySelector("#timer-bar");
const bestElement = document.querySelector("#best");
const bestLabel = document.querySelector("#best-label");
const feedback = document.querySelector("#feedback");
const gameShell = document.querySelector(".game-shell");
const hintButton = document.querySelector("#hint");
const resetButton = document.querySelector("#reset");
const paleButton = document.querySelector("#pale");
const vibrationButton = document.querySelector("#vibration");
const soundButton = document.querySelector("#sound");
const musicButton = document.querySelector("#music");
const settings = document.querySelector("#settings");
const dailyEntry = document.querySelector("#daily-entry");
const dailyPanel = document.querySelector("#daily-panel");
const dailyDate = document.querySelector("#daily-date");
const dailyStatus = document.querySelector("#daily-status");
const dailyCountdown = document.querySelector("#daily-countdown");
const dailyNext = document.querySelector("#daily-next");
const dailyRoundPicker = document.querySelector("#daily-round-picker");
const dailyRoundSelect = document.querySelector("#daily-round-select");
const accountForm = document.querySelector("#account-form");
const usernameInput = document.querySelector("#username");
const passwordInput = document.querySelector("#password");
const avatarInput = document.querySelector("#avatar");
const accountSubmit = document.querySelector("#account-submit");
const accountToggle = document.querySelector("#account-toggle");
const accountLogout = document.querySelector("#account-logout");
const dailyAnonymous = document.querySelector("#daily-anonymous");
const dailyStart = document.querySelector("#daily-start");
const dailyResume = document.querySelector("#daily-resume");
const dailyRefresh = document.querySelector("#daily-refresh");
const dailyAccount = document.querySelector("#daily-account");
const managePlayers = document.querySelector("#manage-players");
const dailySummary = document.querySelector("#daily-summary");
const dailyResultTitle = document.querySelector("#daily-result-title");
const dailySummaryContent = document.querySelector("#daily-summary-content");
const rankButtons = [...document.querySelectorAll("[data-board]")];
const rankTitle = document.querySelector("#rank-title");
const rankMeta = document.querySelector("#rank-meta");
const podium = document.querySelector("#podium");
const dailyRanks = document.querySelector("#daily-ranks");
const rankEmpty = document.querySelector("#rank-empty");
const bestScoreKey = `fruitbox-best-score-${BOARD_COLUMNS}x${BOARD_ROWS}`;
const todayScoreKey = `${bestScoreKey}-today`;

gameShell.style.setProperty("--columns", BOARD_COLUMNS);
gameShell.style.setProperty("--rows", BOARD_ROWS);
gameShell.style.setProperty("--board-ratio", BOARD_COLUMNS / BOARD_ROWS);
boardElement.setAttribute("aria-label", `${BOARD_COLUMNS} 列 ${BOARD_ROWS} 行数字棋盘`);

let game = null;
let status = "intro";
let mode = "practice";
let dailyData = null;
let dailyClockOffset = 0;
let honors = null;
let honorsRequest = null;
let rankBoard = "today";
let dailyAttempt = null;
let pendingDailyMoves = [];
let dailySave = null;
let panelRequest = 0;
let registering = false;
let score = 0;
let practiceClears = 0;
let combo = 0;
let maxCombo = 0;
let lastClearAt = null;
let practiceRun = null;
let practiceRecords = null;
let practiceRecordsRequest = null;
let remainingMs = ROUND_MS;
let deadline = 0;
let drag = null;
let keyboardRange = null;
let hint = null;
let hintTimer = null;
const vibrationLevels = ["强", "轻", "关"];
let vibrationLevel = readLocal("fruitbox-vibration");
if (!vibrationLevels.includes(vibrationLevel)) vibrationLevel = "强";
let soundOn = readLocal("fruitbox-sound") !== "off";
let musicOn = readLocal("fruitbox-music") !== "off";
let musicActivated = false;
const clearAudio = new Audio("assets/clear.m4a?v=2");
clearAudio.preload = "none";
const cueSounds = {
  ready: new Audio("assets/ready.m4a"),
  start: new Audio("assets/start.m4a")
};
for (const clip of Object.values(cueSounds)) clip.preload = "none";
let cueVersion = 0;
const backgroundMusic = new Audio("assets/background.m4a");
backgroundMusic.loop = true;
backgroundMusic.preload = "none";
backgroundMusic.volume = .65;
let soundContext;
let clearBuffer;

function readLocal(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function writeLocal(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return true;
  } catch { return false; }
}

const savedBest = Number(readLocal(bestScoreKey) || 0);
let localHistoryBest = Number.isFinite(savedBest) ? savedBest : 0;

function practiceDay() {
  return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function localTodayBest() {
  const [day, score] = (readLocal(todayScoreKey) || "").split(":");
  return day === practiceDay() ? Number(score) || 0 : 0;
}

function guestPracticeDays() {
  let days;
  try { days = JSON.parse(readLocal("practice-days")); } catch {}
  if (!days || typeof days !== "object" || Array.isArray(days)) days = {};
  if (localTodayBest()) days[practiceDay()] = localTodayBest();
  return days;
}

function myTodayBest() {
  if (!practiceRecords?.account) return localTodayBest();
  return practiceRecords.day === practiceDay() ? practiceRecords.today.personal : 0;
}

const localPracticeMessage = "未登录 · 成绩只记在本机，不会上榜";

function practiceAccountMessage(username) {
  if (username) return `当前账号 · ${username}`;
  return username === null ? localPracticeMessage : "正在确认登录状态…";
}

function updatePracticeCue(run) {
  if (run !== practiceRun || mode !== "practice") return;
  practiceCueAccount.textContent = run.startError
    ? "登录状态或本局记录未确认，结算时可重试同步"
    : practiceAccountMessage(run.account);
}

function updatePracticeBest() {
  const account = practiceRecords ? practiceRecords.account?.username ?? null : undefined;
  const message = practiceAccountMessage(account);
  practiceLoginEntry.hidden = account !== null;
  recordsPracticeAccount.textContent = message;
  lobbyPracticeAccount.textContent = account === null ? "游客 · 仅本机记录" : message;
  updateTitleNotice(account);
  lobbyBest.textContent = `今日 ${myTodayBest()} 分`;
  const top = practiceRecords?.day === practiceDay() ? practiceRecords.today.global : null;
  lobbyGlobal.hidden = !top;
  lobbyGlobal.textContent = top ? `榜首 ${top.score} 分` : "";
}

const lobbyWeek = document.querySelector("#lobby-week");
const lobbyTitle = dailyEntry.querySelector("strong");
const lobbyDetail = dailyEntry.querySelector("small");
let lobbyData = null;
let lobbyRequest = 0;
let lobbyNextFetch = 0;

function goalText(goal) {
  if (!goal) return "";
  if (goal.rank) return `本场 ${goal.points} 分可冲本周第 ${goal.rank} 名`;
  return goal.points === 2 ? "本场得分即可增加周积分" : `本场 ${goal.points} 分起可提高周积分`;
}

function drawLobby(clockOnly = false) {
  const data = lobbyData;
  if (!clockOnly) {
    const special = data?.special;
    document.querySelector("#special-summary").textContent = special
      ? "最高 " + (special.optimum ?? "计算中") + " · 我的 " + (special.best ?? "—") : "";
    lobbyWeek.hidden = !data?.week && !data?.participants;
    lobbyTitle.textContent = "每日挑战";
  }
  if (!data) {
    lobbyDetail.textContent = "每天两场 · 每场一局";
    return;
  }
  const now = Date.now() + data.offset;
  const period = data.roundId.endsWith("T00") ? "上午场" : "下午场";
  const done = data.status === "finished";
  if (data.status === "playing") {
    if (!clockOnly) lobbyTitle.textContent = "继续挑战";
    const seconds = Math.max(0, Math.ceil((data.expiresAt - now) / 1000));
    lobbyDetail.textContent = `${period} · 已得 ${data.score} 分 · 剩 ${seconds} 秒`;
  } else if (done) {
    if (!clockOnly) lobbyTitle.textContent = data.rank ? `${period}第 ${data.rank} 名` : `${period}已完赛`;
    const left = Math.max(0, Math.ceil((data.nextAt - now) / 1000));
    const clock = [Math.floor(left / 3600), Math.floor(left / 60) % 60, left % 60]
      .map(n => String(n).padStart(2, "0")).join(":");
    lobbyDetail.textContent = `${data.score} 分 · 下场倒计时 ${clock}`;
  } else {
    lobbyDetail.textContent = `${period} · ${data.rankedCount} 人完赛 · 限一次`;
  }
  if (clockOnly || lobbyWeek.hidden) return;
  const mine = data.week;
  lobbyWeek.firstElementChild.textContent = mine ? `本周累计第 ${mine.rank} 名 · ${mine.score} 分` : `本周 ${data.participants} 人上榜`;
  const message = mine && !done ? goalText(mine.goal) : "";
  lobbyWeek.lastElementChild.textContent = message || (mine
    ? `已计 ${Object.keys(mine.picks).length}/5 天` : `榜首 ${data.leader} 分`);
}

async function refreshLobby(force = false) {
  if (status !== "intro" || document.hidden) return;
  if (!force && (lobbyNextFetch === Infinity || Date.now() < Math.min(lobbyNextFetch, lobbyFetchedAt + lobbyInterval()))) {
    if (lobbyData && lobbyData.status !== "available") drawLobby(true);
    return;
  }
  const id = ++lobbyRequest;
  lobbyNextFetch = Infinity;
  try {
    const data = await apiRequest("/api/daily/lobby");
    if (id !== lobbyRequest || status !== "intro") return;
    const offset = dailyClockOffset;
    if (lobbyData && lobbyData.roundId !== data.roundId) loadPracticeRecords();
    lobbyData = { ...data, offset };
    const refreshAt = data.status === "playing" ? Math.min(data.expiresAt, data.nextAt) : data.nextAt;
    lobbyFetchedAt = Date.now();
    lobbyNextFetch = refreshAt - offset;
  } catch {
    if (id !== lobbyRequest || status !== "intro") return;
    lobbyData = null;
    lobbyFetchedAt = Date.now();
    lobbyNextFetch = lobbyFetchedAt + 15000;
  }
  showLastRound(lobbyData?.lastResult);
  drawLobby();
}

function setFeedback(message) { feedback.textContent = message; }

function prepareSound() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!soundOn || !AudioContext) return;
  if (!soundContext) {
    soundContext = new AudioContext();
    for (const clip of Object.values(cueSounds)) {
      clip.decoded = fetch(clip.src)
        .then(response => response.arrayBuffer())
        .then(audio => soundContext.decodeAudioData(audio))
        .catch(() => null);
    }
    fetch(clearAudio.src)
      .then(response => response.arrayBuffer())
      .then(audio => soundContext.decodeAudioData(audio))
      .then(buffer => { clearBuffer = buffer; })
      .catch(() => {});
  }
  if (soundContext.state !== "running") soundContext.resume().catch(() => {});
}

function syncMusic() {
  if (musicOn && musicActivated && !document.hidden) {
    backgroundMusic.play().catch(() => {});
  } else {
    backgroundMusic.pause();
  }
}

function playClearSound() {
  if (!soundOn) return;
  if (clearBuffer && soundContext.state === "running") {
    const source = soundContext.createBufferSource();
    source.buffer = clearBuffer;
    source.connect(soundContext.destination);
    source.start();
  } else {
    clearAudio.currentTime = 0;
    clearAudio.play().catch(() => {});
  }
}

function renderBoard(changed = game.board) {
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
  for (const { id } of changed) {
    const apple = game.board[id];
    const tile = boardCells[id];
    if (tile.apple === apple) continue;
    tile.apple = apple;
    const { cell, value } = tile;
    cell.classList.toggle("cleared", !apple.active);
    cell.dataset.active = String(apple.active);
    cell.dataset.value = apple.value;
    const label = apple.active ? String(apple.value) : "";
    if (value.textContent !== label) value.textContent = label;
  }
  renderSelection();
  scoreElement.firstChild.nodeValue = String(score);
  const maximum = scoreElement.querySelector("small");
  maximum.hidden = mode === "endless";
  const limit = "/" + (mode === "special" && weeklyGame.optimum || TOTAL_APPLES);
  if (maximum.textContent !== limit) maximum.textContent = limit;
  if (mode === "training") {
    bestLabel.textContent = "不计榜";
    bestElement.textContent = "+" + (score - trainingStart.points);
    return;
  }
  if (mode === "daily" && dailyData?.target) {
    const target = dailyData.target;
    bestLabel.textContent = target.label;
    bestElement.textContent = target.score;
    return;
  }
  if (extraModes[mode]) {
    bestLabel.textContent = mode === "special" ? (weeklyGame.past ? "往期最佳" : "本周最佳") : "本机最佳";
    bestElement.textContent = mode === "special" ? weeklyGame.myRank?.score ?? "—" : Math.max(score, localModeBest(mode));
    return;
  }
  bestLabel.textContent = { practice: "今日最高", daily: "本轮榜首", replay: "正式得分" }[mode];
  bestElement.textContent = mode === "practice" ? Math.max(myTodayBest(), score)
    : mode === "replay" ? dailyData.attempt.score : dailyAttempt?.leaderScore ?? "—";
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
  const selection = drag && !drag.moved ? null : activeSelection();
  const inspected = selection ? inspectSelection(game.board, selection) : { apples: [], sum: 0, count: 0 };
  const selected = new Set(inspected.apples.map(apple => apple.id));
  for (const id of highlightedCells) {
    if (!selected.has(id)) boardCells[id].cell.classList.remove("selected");
  }
  for (const id of selected) {
    if (!highlightedCells.has(id)) boardCells[id].cell.classList.add("selected");
  }
  highlightedCells = selected;

  selectionBox.hidden = !selection || (!drag && !selected.size);
  if (!selectionBox.hidden) {
    const { top, right, bottom, left } = selection;
    selectionBox.classList.toggle("hint", Boolean(hint));
    selectionBox.style.left = `${left / BOARD_COLUMNS * 100}%`;
    selectionBox.style.top = `${top / BOARD_ROWS * 100}%`;
    selectionBox.style.width = `${(right - left) / BOARD_COLUMNS * 100}%`;
    selectionBox.style.height = `${(bottom - top) / BOARD_ROWS * 100}%`;
  }
  return inspected;
}

function stopWhistle() {
  cueVersion++;
  for (const clip of Object.values(cueSounds)) {
    clip.pause();
    clip.source?.stop();
    clip.source = null;
  }
}

async function whistle(clip) {
  if (!soundOn || document.hidden) return;
  stopWhistle();
  const version = cueVersion;
  const buffer = await clip.decoded;
  if (version !== cueVersion || !soundOn || document.hidden || status !== "ready") return;
  if (buffer && soundContext.state === "running") {
    clip.source = soundContext.createBufferSource();
    clip.source.buffer = buffer;
    clip.source.connect(soundContext.destination);
    clip.source.start();
  } else {
    clip.currentTime = 0;
    await clip.play().catch(() => {});
  }
}

function prepareRound(delayMs) {
  if (!delayMs) {
    remainingMs = Math.max(0, deadline - Date.now());
    setStatus("playing");
    return;
  }
  settings.open = false;
  setStatus("ready");
  roundCue.hidden = false;
  cueLabel.textContent = "准备";
  practiceCueAccount.hidden = mode !== "practice";
  if (mode === "practice") updatePracticeCue(practiceRun);
  if (delayMs > 550) whistle(cueSounds.ready);
  const readyUntil = Date.now() + delayMs;
  function start() {
    const left = readyUntil - Date.now();
    if (left > 0) {
      if (cueLabel.textContent !== "开始") {
        cueLabel.textContent = "开始";
        whistle(cueSounds.start);
      }
      cueTimeout = setTimeout(start, left);
      return;
    }
    remainingMs = Math.max(0, deadline - Date.now());
    setStatus("playing");
  }
  cueTimeout = setTimeout(start, Math.max(0, delayMs - 400));
}

function isResult(state) {
  return ["complete", "blocked", "timeup", "steps"].includes(state);
}

function setStatus(nextStatus) {
  clearTimeout(cueTimeout);
  roundCue.hidden = true;
  if (status === "ready" && nextStatus !== "playing") stopWhistle();
  status = nextStatus;
  if (status !== "playing") bonus.hidden = true;
  clearTimeout(clockTimeout);
  if (status === "playing" && Number.isFinite(remainingMs)) clockTimeout = setTimeout(tickRound, Math.min(250, remainingMs));
  else resetScoreLabel();
  lobby.hidden = status !== "intro";
  dailyPanel.hidden = status !== "daily-menu";
  practiceRecordsPanel.hidden = status !== "practice-records";
  roundView.hidden = !lobby.hidden || !dailyPanel.hidden || !practiceRecordsPanel.hidden;
  const playing = status === "playing";
  undoButton.hidden = mode !== "clean" || !playing;
  undoButton.disabled = undoButton.hidden || !practiceClears;
  // Expose the result controls before any work on the game grid.
  const finished = isResult(status);
  overlayAction.hidden = false;
  const details = document.querySelector("#practice-details");
  details.hidden = document.querySelector("#practice-share").hidden = !finished;
  practiceSummary.hidden = practiceResultRecords.hidden = !finished;
  const replay = mode === "replay";
  document.querySelector("#replay-back").hidden = !finished || !replay;
  document.querySelector("#practice-repeat").hidden = !finished || mode !== "practice";
  document.querySelector("#local-review").hidden = !finished || !localFrames.length;
  if (finished) {
    settings.open = false;
    overlay.hidden = false;
    overlayAction.textContent = replay ? "再挑战本图" : "再来一局";
    overlayTitle.textContent = status === "complete" ? "全部清除！"
      : status === "blocked" ? "已无可消除组合" : replay ? "同图再挑战" : "本局结算";
    if (extraModes[mode]) finishExtra();
    else if (replay) finishReplay();
    else finishPractice();
    details.scrollTop = 0;
  }
  if (!playing) {
    drag = null;
    keyboardRange = null;
    hint = null;
    clearTimeout(hintTimer);
    renderSelection();
  }
  hintButton.disabled = !playing || mode !== "practice";
  resetButton.disabled = mode === "daily";
  if (!finished) practiceSaveStatus.hidden = practiceSaveRetry.hidden = true;
  if (finished) {
    overlayTitle.focus({ preventScroll: true });
  } else {
    overlay.hidden = true;
  }
  boardElement.tabIndex = playing ? 0 : -1;
  if (status === "intro") {
    updateArcadeEntry();
    showLastRound(null);
    updatePracticeBest();
    lobbyData = null;
    lobbyNextFetch = 0;
    drawLobby();
    refreshLobby(true);
  }
  if (playing) requestAnimationFrame(() => boardElement.focus({ preventScroll: true }));
  syncMusic();
}

const sprint = document.querySelector("#sprint");
function sprintTone(seconds) {
  if (!soundOn || document.hidden || soundContext?.state !== "running") return;
  const at = soundContext.currentTime;
  const tone = soundContext.createOscillator();
  const volume = soundContext.createGain();
  tone.frequency.value = seconds ? 700 + (5 - seconds) * 65 : 1220;
  const duration = seconds ? 0.075 : 0.28;
  volume.gain.setValueAtTime(0, at);
  volume.gain.linearRampToValueAtTime(0.08, at + 0.008);
  volume.gain.exponentialRampToValueAtTime(0.0001, at + duration);
  tone.connect(volume).connect(soundContext.destination);
  tone.start(at);
  tone.stop(at + duration);
}

function renderTimer() {
  const untimed = !Number.isFinite(remainingMs);
  const info = document.querySelector("#mode-info");
  renderPace();

  info.hidden = !untimed && mode !== "endless";
  if (mode === "endless") {
    const label = "第" + (stageFor(score) + 1) + "阶 · 存活 " + Math.floor(playedMs() / 1000) + "秒";
    if (info.textContent !== label) info.textContent = label;
  }
  timerElement.hidden = untimed;
  if (untimed) {
    if (mode === "clean") undoButton.disabled = !practiceClears;
    info.textContent = mode === "special" ? strategyText() : "已用 " + practiceClears + " 步 · 剩余 " + (TOTAL_APPLES - score) + " 格";
    sprint.hidden = true;
    delete timerElement.dataset.seconds;
    return;
  }
  const durationMs = dailyAttempt?.durationMs || extraModes[mode]?.ms || ROUND_MS;
  const percentage = Math.min(100, remainingMs / durationMs * 100);
  timerBar.style.transform = `translateX(${percentage - 100}%)`;
  const seconds = Math.ceil(remainingMs / 1000);
  if (timerElement.dataset.seconds === String(seconds)) return;
  timerElement.dataset.seconds = seconds;
  timerElement.classList.toggle("warning", seconds <= 30 && durationMs > 30000);
  timerElement.classList.toggle("urgent", seconds <= 10);
  sprint.hidden = (seconds > 10 && !extraModes[mode]) || seconds === 0;
  sprint.classList.toggle("calm", seconds > 10);
  sprint.textContent = seconds + "秒";
  if (status === "playing" && seconds <= 5) sprintTone(seconds);
  timerElement.setAttribute("aria-valuenow", String(Math.round(percentage)));
  timerElement.setAttribute("aria-valuetext", `剩余 ${seconds} 秒`);
}

function decodeCells(board) {
  return Array.from(board, (digit, id) => ({
    id, row: Math.floor(id / BOARD_COLUMNS), column: id % BOARD_COLUMNS,
    value: Number(digit), active: digit !== "0"
  }));
}

function replayKey() {
  const { roundId, nickname, startedAt } = dailyData.attempt;
  return `replay-best:${roundId}:${startedAt}:${nickname}`;
}

function finishReplay() {
  const official = dailyData.attempt.score;
  const best = Math.max(score, Number(readLocal(replayKey())) || 0);
  writeLocal(replayKey(), String(best));
  const delta = score - official;
  renderSummary(practiceSummary, {
    score, clears: practiceClears, peak: maxCombo,
    highlight: delta > 0 ? `比正式成绩多 ${delta} 分` : delta < 0 ? `比正式成绩少 ${-delta} 分` : "追平正式成绩"
  });
  practiceResultRecords.replaceChildren(
    rankText("p", "rank-goal", `正式 ${official} 分 · 本机重玩最佳 ${best} 分`),
    rankText("p", "", "同图再挑战仅供练习，不计入任何排行。")
  );
}

function restartLocal() {
  beginRound(mode === "replay", extraModes[mode] ? mode : null);
}

function beginRound(replay = false, variant = null, resume = null) {
  if (replay && (!dailyData?.replayBoard || dailyData.attempt?.status !== "finished")) return;
  prepareSound();
  if (mode === "daily" && !replay) history.replaceState(null, "", location.pathname);
  syncNotice();
  mode = variant || (replay ? "replay" : "practice");
  localFrames = [];
  dailyAttempt = null;
  if (variant) {
    practiceRun = null;
    extraMoves = [];
    if (variant === "special") game = { board: decodeCells(weeklyGame.board) };
    else if (variant === "clean") game = cleanBoard ??= createSolvableBoard();
    else if (variant === "training") game = { board: decodeCells(trainingStart.board) };
    else game = createSolvableBoard();
  } else if (replay) {
    practiceRun = null;
    game = { board: decodeCells(dailyData.replayBoard) };
  } else {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0] || 1;
    game = createSolvableBoard(seed);
    practiceRun = { seed, moves: [], steps: [], account: practiceRecords?.account?.username };
    startPracticeRecording(practiceRun);
  }
  bonusMs = 0;
  score = variant === "training" ? trainingStart.points : 0;
  practiceClears = 0;
  combo = maxCombo = 0;
  lastClearAt = null;
  if (variant === "clean") {
    if (resume) restoreCleanMoves(resume);
    saveClean();
  }
  remainingMs = extraModes[mode]?.ms ?? ROUND_MS;
  delete timerElement.dataset.seconds;
  deadline = Date.now() + READY_MS + remainingMs;
  setPace(practiceRun?.account);
  drag = null;
  keyboardRange = null;
  hint = null;
  clearTimeout(hintTimer);
  renderBoard();
  renderTimer();
  setFeedback("拖动框选数字，凑成 10 就能消除。");
  if (variant === "clean" && resume && !hasAvailableMove(game.board)) setStatus(score === TOTAL_APPLES ? "complete" : "blocked");
  else prepareRound(Number.isFinite(deadline) ? Math.max(0, deadline - remainingMs - Date.now()) : READY_MS);
  window.scrollTo(0, 0);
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
  if (Date.now() >= deadline) return tickRound();
  if (inspected.count < 2) {
    renderSelection();
    return;
  }
  const result = clearSelection(game.board, selection, inspected);
  logSelection(inspected);
  if (!result.cleared) {
    setFeedback(`当前合计 ${inspected.sum}，凑成 10 即可消除。`);
    renderSelection();
    return;
  }
  if (mode === "daily") {
    submitDailyMove(selection, result, inspected.apples);
    return;
  }
  game = { ...game, board: result.board };
  score += result.cleared;
  practiceClears++;
  const rows = inspected.apples.map(apple => apple.row);
  const columns = inspected.apples.map(apple => apple.column);
  const move = [Math.min(...rows), Math.max(...columns) + 1, Math.max(...rows) + 1, Math.min(...columns)];
  practiceRun?.moves.push(move);
  if (mode === "special" || mode === "clean") extraMoves.push(move);
  if (mode === "endless") refill(inspected.apples);
  if (extraModes[mode]) renderTimer();
  setFeedback(`消除 ${result.cleared} 个数字，得分 +${result.cleared}！`);
  renderBoard(inspected.apples);
  celebrateClear();
  if (practiceRun) {
    const elapsed = Math.min(ROUND_MS, ROUND_MS - (deadline - Date.now()));
    practiceRun.steps.push([Math.max(practiceRun.steps.at(-1)?.[0] || 0, elapsed), score]);
    renderPace();
  }
  if (mode === "clean") {
    extraMoves.at(-1).push(maxCombo);
    saveClean();
  }
  if (mode === "endless") return;
  if (mode === "special" && practiceClears >= weeklyGame.limit) return setStatus("steps");
  if (score === TOTAL_APPLES || !hasAvailableMove(game.board)) {
    remainingMs = Math.max(0, deadline - Date.now());
    renderTimer();
    setStatus(score === TOTAL_APPLES ? "complete" : "blocked");
  }
}

function resetScoreLabel() {
  clearTimeout(comboTimeout);
  scoreLabel.textContent = extraModes[mode]?.name || (mode === "replay" ? "同图练习" : "当前得分");
  scoreLabel.style.removeProperty("color");
}

function vibrateClear(chain) {
  if (document.hidden || vibrationLevel === "关" || typeof navigator.vibrate !== "function") return;
  // The web API controls pulse length and spacing in milliseconds.
  const strong = chain >= 6 ? [650, 70, 420, 60, 300] : chain >= 2 ? [550, 65, 320] : 550;
  navigator.vibrate(vibrationLevel === "轻" ? 22 : strong);
}

function celebrateClear() {
  const now = performance.now();
  combo = nextCombo(combo, lastClearAt === null ? Infinity : now - lastClearAt);
  lastClearAt = now;
  maxCombo = Math.max(maxCombo, combo);
  vibrateClear(combo);
  playClearSound();
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    scoreElement.animate?.([
      { transform: "scale(1)" },
      { transform: "scale(1.12)", color: "#bb4800", offset: 0.3 },
      { transform: "scale(1)" }
    ], { duration: 155, easing: "ease-out" });
  }
  if (combo === 1) {
    resetScoreLabel();
    return;
  }
  clearTimeout(comboTimeout);
  scoreLabel.textContent = `${combo} 连击`;
  scoreLabel.style.color = combo >= 6 ? "#b23b04" : combo >= 4 ? "#ba5600" : "#936012";
  comboTimeout = setTimeout(resetScoreLabel, 3000);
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

async function apiRequest(path, body) {
  const sent = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), path === "/api/daily/move" ? 2400 : 7000);
  const options = { cache: "no-store", signal: controller.signal };
  if (body) {
    options.method = "POST";
    if (path === "/api/practice/finish" || path === "/api/daily/move" || path === "/api/daily/special") options.keepalive = true;
    options.headers = { "content-type": "application/json" };
    options.body = JSON.stringify(body);
  }
  try {
    const response = await fetch(path, options);
    if (!response.headers.get("content-type")?.includes("application/json")) {
      throw new Error("网络响应异常，请重新连接。");
    }
    const data = await response.json();
    if (!response.ok) {
      throw Object.assign(new Error(data.error || "暂时无法连接，请重试。"), { status: response.status });
    }
    if (data.serverNow) sampleClock(sent, data.serverNow);
    return data;
  } finally { clearTimeout(timeout); }
}

function countActivity(kind) {
  // Best effort only. Reporting must never block gameplay or score recovery.
  apiRequest("/api/daily/activity", { kind }).catch(() => {});
}

function loadPracticeRecords(full = false) {
  if (practiceRecordsRequest) {
    if (!full) return practiceRecordsRequest;
    // The player may open the leaderboard before the lobby summary arrives.
    return practiceRecordsRequest.then(data => data && !data.today.leaderboard && status === "practice-records"
      ? loadPracticeRecords(true) : data);
  }
  const request = apiRequest(full ? "/api/practice" : "/api/practice?view=summary")
    .then(data => {
      if (request !== practiceRecordsRequest) return null;
      practiceRecords = data;
      updatePracticeBest();
      retryWeekly();
      return data;
    })
    .catch(() => {
      if (request === practiceRecordsRequest && !practiceRecords) {
        practiceLoginEntry.hidden = false;
        lobbyPracticeAccount.textContent = recordsPracticeAccount.textContent = "暂时无法确认登录状态";
      }
      return null;
    })
    .finally(() => { if (practiceRecordsRequest === request) practiceRecordsRequest = null; });
  practiceRecordsRequest = request;
  return request;
}

function renderPracticeRecords(container) {
  const data = practiceRecords;
  const personalHistory = data?.account ? data.history.personal : localHistoryBest;
  const personalToday = myTodayBest();
  const dayLeaderboard = data?.day === practiceDay() ? data.today.global : null;
  const entries = [
    ["今日最高", personalToday, dayLeaderboard],
    ["历史最高", personalHistory, data?.history.global]
  ];
  container.replaceChildren();
  for (const [label, personal, worldwide] of entries) {
    const row = document.createElement("section");
    row.className = "practice-record-row";
    const grid = document.createElement("div");
    grid.className = "practice-record-pair";
    const mine = document.createElement("div");
    mine.append(rankText("span", "", data?.account ? "本人" : "本机"), rankText("strong", "", `${personal} 分`));
    const global = document.createElement("div");
    const leaderText = worldwide ? `${worldwide.avatar} ${worldwide.username} · ${worldwide.score} 分` : data ? "暂无纪录" : "暂不可用";
    global.append(rankText("span", "", "所有玩家"), rankText("strong", "practice-world-record", leaderText));
    global.title = leaderText;
    grid.append(mine, global);
    row.append(rankText("h3", "", label), grid);
    container.append(row);
  }
  const today = data?.day === practiceDay() ? data.today : null;
  if (container === practiceResultRecords) {
    if (today?.myRank && practiceRun?.priorRank && practiceRun.saved) container.append(caption(rankChange(practiceRun.priorRank, today.myRank.rank, "开局前")));
    if (today?.myRank) container.append(rankText("p", "rank-goal", `今日练习最佳 · 第 ${today.myRank.rank} 名`));
    return;
  }
  if (practiceRecordsRequest && !today?.leaderboard) {
    container.append(caption("正在加载排行…"));
    return;
  }
  renderPracticeBoard(today, data?.history);
}

function renderPracticeBoard(today, history) {
  const switcher = document.createElement("div");
  switcher.className = "rank-switcher practice-switcher";
  switcher.setAttribute("role", "group");
  switcher.setAttribute("aria-label", "练习排行");
  const info = rankText("p", "pinned-rank", "");
  info.setAttribute("aria-live", "polite");
  const list = document.createElement("ol");
  list.className = "rank-list practice-ranks";
  function selectBoard(button, board) {
    for (const option of switcher.children) option.setAttribute("aria-pressed", String(option === button));
    const labels = [];
    if (board?.myRank) labels.push(rankLabel(board.myRank));
    if (board?.total > 50) labels.push(`展示前 50 名 · 共 ${board.total} 人`);
    info.textContent = labels.join(" · ");
    info.hidden = !labels.length;
    list.replaceChildren();
    list.scrollTop = 0;
    if (!board?.leaderboard) {
      list.append(rankText("li", "", "排行暂不可用"));
    } else if (!board.total) {
      list.append(rankText("li", "", "暂无上榜成绩"));
    } else {
      for (const entry of board.leaderboard) {
        list.append(rankEntry({ ...entry, nickname: entry.username }, false, true));
      }
    }
  }
  for (const [label, board] of [["今日榜", today], ["历史总榜", history]]) {
    const button = rankText("button", "", label);
    button.type = "button";
    button.addEventListener("click", () => selectBoard(button, board));
    switcher.append(button);
  }
  practiceRecordsContent.append(switcher, info, list);
  selectBoard(switcher.firstElementChild, today);
}

async function openPracticeRecords() {
  setStatus("practice-records");
  const loading = loadPracticeRecords(true);
  renderPracticeRecords(practiceRecordsContent);
  await loading;
  if (status === "practice-records") {
    practiceRecordsLogin.hidden = Boolean(practiceRecords?.account);
    renderPracticeRecords(practiceRecordsContent);
  }
}

function startPracticeRecording(run) {
  run.startError = false;
  // Refresh the session at the start of each run, including after a password reset.
  run.start = loadPracticeRecords().then(async data => {
    if (!data) throw new Error("无法确认登录状态，请检查网络。");
    const username = data.account?.username ?? null;
    if (run.account && run.account !== username) {
      throw new Error(`请重新登录 ${run.account} 后重试。`);
    }
    run.account = username;
    run.priorRank = data.today.myRank?.rank;
    if (run === practiceRun && mode === "practice") setPace(username);
    updatePracticeCue(run);
    if (!username) return null;
    const attempt = await apiRequest("/api/practice/start", { seed: run.seed, username });
    run.id = attempt.id;
    return attempt;
  });
  run.start.catch(() => {
    run.start = null;
    run.startError = true;
    updatePracticeCue(run);
  });
}

function showPracticeSync(state, message, retry = false) {
  practiceSaveStatus.hidden = false;
  practiceSaveStatus.dataset.state = state;
  practiceSaveStatus.textContent = message;
  practiceSaveRetry.hidden = !retry;
}

function showPracticeSynced(data) {
  if (data.today.personal === data.result.score) {
    noticeAccount = null;
    updateTitleNotice(data.account.username);
  }
  const message = `同步成功 · ${data.account.username}`;
  const context = !data.today.myRank ? "本局成绩未上榜"
    : data.today.personal > data.result.score ? `今日榜保留 ${data.today.personal} 分`
    : "";
  showPracticeSync("saved", context ? `${message}（${context}）` : message);
}

function saveGuestPractice(points) {
  if (points <= 0) return;
  const days = guestPracticeDays();
  const day = practiceDay();
  days[day] = Math.max(days[day] || 0, points);
  writeLocal("practice-days", JSON.stringify(Object.fromEntries(Object.entries(days).sort().slice(-14))));
  if (points > localTodayBest()) writeLocal(todayScoreKey, `${day}:${points}`);
  localHistoryBest = Math.max(localHistoryBest, points);
  writeLocal(bestScoreKey, String(localHistoryBest));
}

function finishPractice() {
  const run = practiceRun;
  run.points = score;
  const previous = run.account === null ? localHistoryBest : run.account ? practiceRecords?.history.personal : undefined;
  if (previous != null && score > previous) celebrateBest(practiceSummary);
  renderSummary(practiceSummary, {
    score, clears: practiceClears, peak: maxCombo,
    highlight: previous != null && score > previous ? "✦ 刷新个人练习纪录" : previous != null && score > myTodayBest() ? "刷新今日纪录" : ""
  });
  renderPracticeRecords(practiceResultRecords);
  syncPracticeResult(run);
}

async function syncPracticeResult(run) {
  if (!run || run.saving || run.saved) return;
  if (!run.start) startPracticeRecording(run);
  run.saving = true;
  showPracticeSync("pending", run.account ? `正在同步至 ${run.account}…` : "正在确认本局成绩去向…");
  const stillViewing = () => run === practiceRun && mode === "practice" && isResult(status);
  try {
    const attempt = run.id ? run : await run.start;
    if (!attempt) {
      saveGuestPractice(run.points);
      rememberPace(run);
      updatePracticeBest();
      if (stillViewing()) {
        showPracticeSync("local", "本局成绩只记在本机，不会上榜。");
        renderPracticeRecords(practiceResultRecords);
      }
      return;
    }
    if (!run.points) {
      if (stillViewing()) showPracticeSync("local", "本局 0 分，未计入练习榜。");
      return;
    }
    const data = await apiRequest("/api/practice/finish", { id: run.id, moves: run.moves, view: "summary" });
    if (data.result?.id !== run.id || data.result.score !== run.points) {
      throw new Error("服务器未确认本局成绩，请重试。");
    }
    rememberPace(run);
    run.saved = true;
    if (practiceRecords?.account?.username !== data.account?.username) return;
    practiceRecords = data;
    updatePracticeBest();
    if (stillViewing()) {
      showPracticeSynced(data);
      renderPracticeRecords(practiceResultRecords);
    }
  } catch (error) {
    if (stillViewing()) {
      const message = error.status === 401
        ? `成绩暂未同步，请重新登录${run.account ? " " + run.account : ""}后重试。`
        : `成绩暂未同步。${error.message || "请检查网络后重试。"}`;
      showPracticeSync("error", message, true);
    }
  } finally { run.saving = false; }
}

function rankText(tag, className, value) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = value;
  return element;
}

function renderSummary(container, { score, clears, peak, metric, highlight }) {
  const content = resultStats.content.cloneNode(true);
  const feature = content.querySelector(".result-highlight");
  feature.hidden = !highlight;
  feature.textContent = highlight;
  content.querySelector(".summary-score strong").textContent = score;
  const optimum = mode === "special" && weeklyGame.optimum;
  content.querySelector(".summary-score span").textContent = "/ " + (optimum || TOTAL_APPLES);
  const progress = content.querySelector("progress");
  progress.max = optimum || TOTAL_APPLES;
  progress.value = score;
  content.querySelector(".summary-progress span").textContent = optimum ? "达成 " + percentOfOptimum(score, optimum) : `已清除 ${Math.round(score / TOTAL_APPLES * 100)}%`;
  const stats = content.querySelector(".summary-stats");
  const metrics = [["成功消除", `${clears} 次`], ["最高连击", peak == null ? "—" : `${peak} 连击`]];
  if (metric) metrics.push(metric);
  for (const [label, value] of metrics) {
    const stat = document.createElement("div");
    stat.append(rankText("dt", "summary-label", label), rankText("dd", "summary-value", value));
    stats.append(stat);
  }
  container.replaceChildren(content);
}

function rankEntry(entry, onPodium, daily = rankBoard === "today") {
  const row = document.createElement("li");
  row.className = onPodium ? "podium-place" : "rank-row";
  if (entry.isMe) row.classList.add("is-me");
  if (onPodium) row.dataset.place = entry.rank;
  row.append(
    rankText("span", "rank-place", onPodium ? ["", "🥇", "🥈", "🥉"][entry.rank] : String(entry.rank)),
    rankText("span", "rank-avatar", entry.avatar),
    rankText("strong", "rank-name", entry.nickname),
    rankText("strong", "rank-score", daily ? `${entry.score} 分` : `${entry.count} 次`)
  );
  if (entry.seasonTitle || entry.title) row.querySelector(".rank-name").append(rankText("small", "rank-title-badge", entry.seasonTitle || entry.title));
  if (!entry.anonymous) attachPlayerCard(row, entry.nickname);
  if (onPodium) row.setAttribute("aria-label", `第 ${entry.rank} 名 ${entry.nickname}`);
  return row;
}

function rankLabel(row) {
  return "我的排名 · 第 " + row.rank + " 名　" + row.score + " 分";
}

function renderRanks(error) {
  const daily = rankBoard === "today";
  const pinned = document.querySelector("#my-daily-rank");
  pinned.hidden = !daily || !dailyData?.myRank;
  if (!pinned.hidden) pinned.textContent = rankLabel(dailyData.myRank);
  document.querySelector("#champion-review").hidden = !daily || !dailyData?.canWatch;
  const entries = (daily ? dailyData?.leaderboard : honors?.[rankBoard]) ?? [];
  const roundHeading = selectedPastRound() ? "往期排行" : "本轮排行";
  rankTitle.textContent = { today: roundHeading, crowns: "累计夺冠王", tails: "累计吊车尾", regulars: "累计出勤王" }[rankBoard];
  rankMeta.textContent = daily
    ? dailyData ? `${dailyData.rankedCount} 人完赛` : ""
    : rankBoard === "regulars" ? "已结算的得分天数" : "按场结算 · 至少 2 人得分";
  for (const button of rankButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.board === rankBoard));
  }

  ranksMore.hidden = !daily || !entries.length || entries.length >= dailyData.rankedCount;
  podium.hidden = !daily || !entries.length;
  podium.replaceChildren(...(daily ? entries.slice(0, 3).map(entry => rankEntry(entry, true)) : []));
  const listed = daily ? entries.slice(3) : entries;
  dailyRanks.hidden = !listed.length;
  dailyRanks.start = daily ? 4 : 1;
  dailyRanks.replaceChildren(...listed.map(entry => rankEntry(entry, false)));
  rankEmpty.hidden = Boolean(entries.length);
  rankEmpty.textContent = error || (daily
    ? dailyData ? "本轮还没有完赛成绩" : "正在加载排行…"
    : honors ? "还没有累计记录" : "正在加载荣誉榜…");
}

async function showRank(board) {
  rankBoard = board;
  renderRanks();
  if (board === "today" || honors) return;
  const request = honorsRequest ??= apiRequest("/api/daily/honors");
  try {
    const data = await request;
    if (honorsRequest !== request) return;
    honors = data;
    if (rankBoard !== "today") renderRanks();
  } catch {
    if (honorsRequest === request && rankBoard !== "today") renderRanks("荣誉榜暂不可用，请刷新");
  } finally {
    if (honorsRequest === request) honorsRequest = null;
  }
}

function selectedPastRound() {
  if (dailyData && dailyData.roundId !== dailyData.currentRoundId) return dailyData.roundId;
  return undefined;
}

function roundLabel(roundId, reset) {
  const [day, hour] = roundId.split("T");
  const name = reset ? "重置前" : { "00": "上午场", "12": "下午场" }[hour] ?? "整日场";
  return `${day} · ${name}`;
}

function renderDailyPrivacy() {
  document.querySelector("#privacy-note").hidden = !dailyAnonymous.checked;
  dailyStart.textContent = dailyAnonymous.checked ? "匿名开始本轮挑战" : "开始本轮挑战";
}

dailyAnonymous.addEventListener("change", () => {
  if (!dailyData?.account || dailyStart.hidden) return;
  const stored = writeLocal("daily-anonymous:" + dailyData.account.username, dailyAnonymous.checked ? "1" : null);
  document.querySelector("#daily-privacy small").textContent = stored ? "本机记住选择" : "本机无法保存选择";
  renderDailyPrivacy();
});

function renderDailyPanel(data) {
  const { day, account, attempt, myRank, roundId, currentRoundId, pastRounds } = data;
  const past = pastRounds.find(round => round.roundId === roundId);
  dailyRoundPicker.hidden = !pastRounds.length;
  archiveMore.hidden = !data.before;
  dailyRoundSelect.replaceChildren(
    new Option(`本轮 · ${roundLabel(currentRoundId)}`, currentRoundId),
    ...pastRounds.map(round => new Option(roundLabel(round.roundId, round.reset), round.roundId))
  );
  dailyRoundSelect.value = roundId;
  dailyDate.textContent = roundLabel(roundId, past?.reset);
  dailyDate.dateTime = day;
  accountForm.hidden = Boolean(account);
  managePlayers.hidden = !account?.isAdmin;
  document.querySelector("#daily-center").hidden = !account || attempt?.status === "finished";
  dailyAccount.hidden = !!account && attempt?.status === "finished" && !account.isAdmin;
  dailyStart.hidden = Boolean(past) || !account || Boolean(attempt);
  document.querySelector("#daily-privacy").hidden = dailyStart.hidden;
  if (!dailyStart.hidden) {
    dailyAnonymous.checked = readLocal("daily-anonymous:" + account.username) === "1";
    renderDailyPrivacy();
  }
  dailyResume.hidden = attempt?.status !== "playing" || roundId.length === 10;
  dailySummary.hidden = attempt?.status !== "finished";
  document.querySelector("#my-review").hidden = !data.canReview && !dailyErrors(attempt).length;
  document.querySelector("#compare-review").hidden = !data.canReview || !data.canWatch || myRank?.rank === 1;
  document.querySelector("#replay-start").hidden = !data.replayBoard;
  const goal = document.querySelector("#daily-goal");
  goal.hidden = dailyStart.hidden || !data.goal;
  goal.textContent = goalText(data.goal);
  renderTargets(data);
  dailyNext.hidden = !past;
  if (!dailySummary.hidden) {
    dailyStatus.textContent = data.excluded ? "本场成绩已从排行榜中移除" : past ? "往期战绩" : myRank ? "成绩已计入本轮排行" : "本轮已完赛";
    dailyResultTitle.textContent = attempt.score === TOTAL_APPLES ? "全部清除！" : attempt.blocked ? "已无可消除组合" : "本局结算";
    renderSummary(dailySummaryContent, {
      score: attempt.score, clears: attempt.revision, peak: attempt.maxCombo || (attempt.revision ? null : 0)
    });
    const details = document.querySelector("#daily-detail-body");
    document.querySelector("#daily-details").open = false;
    details.replaceChildren(dailySummaryContent.querySelector(".summary-progress"), dailySummaryContent.querySelector(".summary-stats"));
    const rank = myRank ? "第 " + myRank.rank + " 名" : data.excluded || past ? "未上榜" : "更新中";
    dailySummaryContent.querySelector(".summary-score").append(rankText("b", "summary-place", (myRank?.rank === 1 ? "🏆 " : "") + rank));
    appendComparison(data, details);
    if (myRank && data.priorRank) details.append(caption(rankChange(data.priorRank, myRank.rank, "上场")));
    if (myRank?.rank > 1 && myRank.aheadScore != null) {
      const gap = myRank.aheadScore - myRank.score;
      const target = `第 ${myRank.rank - 1} 名`;
      const message = gap > 0 ? `距${target}还差 ${gap} 分`
        : myRank.aheadMs < myRank.elapsedMs ? `与${target}同分，对方更早达成该分数`
        : `与${target}同分且同速，按开局顺序和账号排序`;
      details.append(rankText("p", "rank-goal", message));
    }
  } else if (attempt) {
    dailyStatus.textContent = "本局进行中，倒计时仍在继续。";
  } else if (past) {
    dailyStatus.textContent = account ? "你未参加这场挑战" : "登录后可查看自己的往期成绩";
  } else if (account) {
    dailyStatus.textContent = `${account.avatar} ${account.username} · 本轮可挑战一次，开局后计时 ${ROUND_SECONDS} 秒。`;
  } else {
    dailyStatus.textContent = "上午场 00:00 · 下午场 12:00（北京时间）";
  }
  if (attempt?.anonymous) dailyStatus.textContent = "匿名参赛 · " + dailyStatus.textContent;
  renderRanks();
  updateDailyCountdown();
}

function updateDailyCountdown() {
  const data = dailyData;
  if (status !== "daily-menu" || !data || selectedPastRound() || adminPanel.open) return;
  const left = Math.ceil((data.nextAt - Date.now() - dailyClockOffset) / 1000);
  if (left <= 0) {
    openDaily();
    return;
  }
  dailyCountdown.hidden = data.attempt?.status !== "finished";
  if (dailyCountdown.hidden) return;
  const clock = [Math.floor(left / 3600), Math.floor(left % 3600 / 60), left % 60]
    .map(value => String(value).padStart(2, "0")).join(":");
  const label = dailyCountdown.querySelector("strong");
  if (label.textContent !== clock) label.textContent = clock;
}

async function openDaily({ roundId, syncError, resume } = {}) {
  const fromRound = status === "playing";
  const preview = fromRound && dailyAttempt ? dailyPreviewText() : "";
  settings.open = false;
  mode = "daily";
  dailyAttempt = null;
  pendingDailyMoves = [];
  dailySave = null;
  dailyData = honors = honorsRequest = null;
  setStatus("daily-menu");
  const params = new URLSearchParams({ daily: "1" });
  if (roundId) params.set("round", roundId);
  history.replaceState(null, "", `?${params}`);
  const requestId = ++panelRequest;
  dailyStatus.textContent = preview || "正在加载今日挑战…";
  dailyAccount.hidden = dailySummary.hidden = true;
  dailyCountdown.hidden = true;
  dailyRoundSelect.disabled = true;
  dailyRefresh.disabled = true;
  showRank(rankBoard);
  try {
    const query = dailyQuery(roundId);
    let data = await apiRequest("/api/daily" + query);
    // The local timer can reach zero just ahead of the server clock.
    if (requestId === panelRequest && fromRound && !syncError && data.attempt?.status === "playing" &&
        data.attempt.remainingMs <= 1500) {
      await new Promise(resolve => setTimeout(resolve, data.attempt.remainingMs + 75));
      if (requestId !== panelRequest) return;
      data = await apiRequest("/api/daily" + query);
    }
    if (requestId !== panelRequest) return;
    dailyData = data;
    selectTarget(data);
    if (!selectedPastRound()) history.replaceState(null, "", "?daily=1");

    const saved = data.attempt && savedDaily(data.attempt);
    if ((saved || resume) && !syncError && data.attempt?.status === "playing") {
      playDaily(data.attempt);
      return;
    }
    renderDailyPanel(data);
    if (!dailySummary.hidden && !selectedPastRound()) highlightDaily(data);
    if (syncError) {
      dailyStatus.textContent = syncError;
    } else if (saved) {
      if (saved.score > data.attempt.score) {
        countActivity("gap");
        dailyStatus.textContent = `截止前服务器确认了 ${data.attempt.score} 分，另有 ${saved.score - data.attempt.score} 分未同步。`;
      }
      writeLocal(queueKey(data.attempt), null);
    }
    if (fromRound && !dailySummary.hidden) {
      dailyResultTitle.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  } catch {
    if (requestId !== panelRequest) return;
    dailyStatus.textContent = (preview ? preview + " " : "") + "暂时无法连接，请联网后刷新。";
    dailyDate.textContent = "";
    if (rankBoard === "today") renderRanks("排行榜暂不可用");
  } finally {
    if (requestId === panelRequest) dailyRefresh.disabled = dailyRoundSelect.disabled = false;
  }
}

function restoreDaily(attempt) {
  dailyAttempt = attempt;
  combo = attempt.combo ?? 0;
  maxCombo = attempt.maxCombo ?? 0;
  lastClearAt = attempt.sinceClearMs == null ? null : performance.now() - attempt.sinceClearMs;
  score = attempt.score;
  game = { board: decodeCells(attempt.board) };
  deadline = attempt.startedAt + attempt.durationMs - dailyClockOffset;
  remainingMs = Math.max(0, Math.min(attempt.durationMs, deadline - Date.now()));
  renderBoard();
  renderTimer();
}

function playDaily(attempt) {
  if (attempt.status !== "playing") {
    openDaily();
    return;
  }
  panelRequest++;
  history.replaceState(null, "", "?daily=1&round=" + encodeURIComponent(attempt.roundId));
  attempt.leaderScore = dailyData?.leaderboard[0]?.score ?? null;
  syncNotice();
  setPace(dailyData?.account?.username);
  restoreDaily(attempt);
  recoverDaily(attempt, savedDaily(attempt));
  prepareRound(Math.max(0, attempt.startedAt - dailyClockOffset - Date.now()));
  window.scrollTo(0, 0);
}

const dailySync = document.querySelector("#daily-sync");
function syncNotice(message = "") {
  clearTimeout(syncFlash);
  dailySync.hidden = !message;
  dailySync.textContent = message;
}
function queueKey(attempt) {
  return `daily-pending:${attempt.roundId}:${attempt.startedAt}:${attempt.nickname}`;
}
function offlineNotice() {
  return !pendingDailyMoves.length ? "网络已断开" : savedDaily(dailyAttempt)?.score === score
    ? "离线 · 已暂存" : "离线 · 请勿关闭";
}
function persistDaily(base = dailyAttempt) {
  const key = queueKey(base);
  const value = pendingDailyMoves.length ? {
    revision: base.revision, board: base.board, moves: pendingDailyMoves,
    score: pendingDailyMoves.at(-1).score
  } : null;
  const stored = writeLocal(key, value && JSON.stringify(value));
  if (value && !stored && dailyAttempt) syncNotice("无法暂存 · 请勿关闭");
}
function savedDaily(attempt) {
  try {
    const saved = JSON.parse(readLocal(queueKey(attempt)));
    if (Array.isArray(saved?.moves) && saved.moves.length <= TOTAL_APPLES / 2) return saved;
  } catch { /* Ignore malformed local data. */ }
  return null;
}

// A lost response may already have committed some moves. Only replay the
// suffix if the confirmed board matches the corresponding local snapshot.
function matchesPrefix(attempt, base, moves) {
  const n = attempt.revision - base.revision;
  return n >= 0 && n <= moves.length && (n ? moves[n - 1]?.after : base.board) === attempt.board;
}
function recoverDaily(attempt, saved) {
  if (!saved) return;
  try {
    if (!matchesPrefix(attempt, saved, saved.moves)) throw new Error();
    const suffix = saved.moves.slice(attempt.revision - saved.revision);
    let board = game.board;
    for (const item of suffix) {
      const result = clearSelection(board, item.selection);
      if (!result.cleared || encodeBoard(result.board) !== item.after) throw new Error();
      board = result.board;
    }
    game = { board };
    score = TOTAL_APPLES - board.filter(cell => cell.active).length;
    pendingDailyMoves = suffix;
    renderBoard();
    persistDaily();
    if (suffix.length) dailySave = saveDailyMoves(suffix);
  } catch {
    writeLocal(queueKey(attempt), null);
    syncNotice("对局有变化，已恢复服务器进度");
  }
}
function encodeBoard(board) {
  return board.map(cell => cell.active ? cell.value : 0).join("");
}
function submitDailyMove(selection, result, changed) {
  const breakCombo = lastClearAt === null || nextCombo(combo, performance.now() - lastClearAt) === 1;
  pendingDailyMoves.push({
    selection: { ...selection, breakCombo }, after: encodeBoard(result.board), score: score + result.cleared
  });
  game = { board: result.board };
  score += result.cleared;
  persistDaily();
  setFeedback(`消除 ${result.cleared} 个数字，得分 +${result.cleared}！`);
  renderBoard(changed);
  renderPace();
  if (!dailySave) dailySave = saveDailyMoves(pendingDailyMoves);
  celebrateClear();
  if (!hasAvailableMove(game.board)) previewDaily();
}

function waitForConnection(delay) {
  return new Promise(resolve => {
    function done() {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      resolve();
    }
    const timer = setTimeout(done, delay);
    window.addEventListener("online", done, { once: true });
  });
}

async function saveDailyMoves(queue) {
  // Keep syncing this attempt in the background if the player returns home.
  let base = dailyAttempt;
  const until = deadline;
  const active = () => queue === pendingDailyMoves && dailyAttempt !== null;
  let failures = 0;
  const warning = setTimeout(() => {
    if (active() && !failures && queue.length) syncNotice(navigator.onLine ? "成绩同步中…" : offlineNotice());
  }, 650);
  try {
    while (queue.length && queue === pendingDailyMoves) {
      const { roundId, startedAt, revision, leaderScore } = base;
      let response;
      try {
        response = await apiRequest("/api/daily/move", {
          roundId, startedAt, revision, selections: queue.slice(0, 12).map(item => item.selection)
        });
      } catch (error) {
        if (queue !== pendingDailyMoves) return;
        const rejected = error.status >= 400 && error.status < 500 && error.status !== 429;
        if (rejected || Date.now() >= until) {
          if (active()) openDaily({ roundId, syncError: rejected ? error.message : null });
          return;
        }
        if (active()) syncNotice(!navigator.onLine ? offlineNotice() : `网络不稳，已确认 ${base.score} 分 · 正在重试`);
        const delay = 250 * 2 ** Math.min(failures++, 3);
        const left = until - Date.now();
        await waitForConnection(Math.min(delay, left < 3000 ? 300 : 2000, Math.max(0, left)));
        continue;
      }
      if (queue !== pendingDailyMoves) return;
      if (failures) countActivity("retry");
      const { attempt } = response;
      if (attempt.status === "finished") {
        if (!active()) { refreshLobby(true); return; }
        dailyAttempt = attempt;
        rankBoard = "today";
        openDaily({ roundId });
        return;
      }
      if (attempt.revision <= revision || !matchesPrefix(attempt, base, queue)) {
        if (!active()) return;
        queue.length = 0;
        drag = keyboardRange = null;
        overlay.hidden = true;
        restoreDaily({ ...attempt, leaderScore });
        persistDaily();
        syncNotice("对局有变化，已恢复服务器进度");
        return;
      }
      queue.splice(0, attempt.revision - revision);
      base = { ...attempt, leaderScore };
      if (active()) {
        dailyAttempt = base;
        if (!overlay.hidden) previewDaily();
      }
      persistDaily(base);
      failures = 0;
    }
    if (active()) syncedNotice();
    else if (queue === pendingDailyMoves) refreshLobby(true);
  } finally {
    clearTimeout(warning);
    if (queue === pendingDailyMoves) dailySave = null;
  }
}

function goHome() {
  settings.open = false;
  syncNotice();
  panelRequest++;
  dailyAttempt = null;
  mode = "practice";
  rankBoard = "today";
  history.replaceState(null, "", location.pathname);
  setStatus("intro");
}

const boardFrame = boardElement.parentElement;
boardFrame.addEventListener("pointerdown", (event) => {
  if (!overlay.hidden || status !== "playing" || drag || !event.isPrimary || event.button !== 0 || Date.now() >= deadline) return;
  const rect = boardElement.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const point = pointFromEvent(event, rect);
  settings.open = false;
  boardElement.setPointerCapture(event.pointerId);
  hint = null;
  keyboardRange = null;
  const snapToCells = event.pointerType !== "mouse";
  const start = snapToCells ? gridCell(point) : point;
  drag = { pointerId: event.pointerId, start, end: start, snapToCells, rect, moved: false, x: event.clientX, y: event.clientY };
  renderSelection();
});
boardElement.addEventListener("pointermove", (event) => {
  if (!drag || drag.pointerId !== event.pointerId) return;
  if (!updateDrag(event)) return;
  if (!selectionFrame) selectionFrame = requestAnimationFrame(renderSelection);
});
boardElement.addEventListener("pointerup", (event) => {
  if (status !== "playing" || !drag || drag.pointerId !== event.pointerId) return;
  updateDrag(event);
  if (drag.moved) applySelection(activeSelection());
  else cancelDrag(event);
});
function updateDrag(event) {
  if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return false;
  const point = pointFromEvent(event, drag.rect);
  const end = drag.snapToCells ? gridCell(point) : point;
  if (drag.snapToCells && drag.moved && event.type === "pointermove") {
    // Ignore sub-cell jitter while dragging. Release always uses the actual endpoint.
    for (const axis of ["x", "y"]) {
      if (Math.abs(point[axis] - drag.end[axis] - .5) < .57) end[axis] = drag.end[axis];
    }
  }
  const changed = !drag.moved || end.x !== drag.end.x || end.y !== drag.end.y;
  drag.moved = true;
  drag.end = end;
  return changed;
}
function cancelDrag(event) {
  if (!drag || (event && drag.pointerId !== event.pointerId)) return;
  drag = null;
  renderSelection();
}
boardElement.addEventListener("pointercancel", cancelDrag);
boardElement.addEventListener("lostpointercapture", cancelDrag);
window.addEventListener("resize", () => {
  if (!drag) return;
  const rect = boardElement.getBoundingClientRect();
  if (Math.abs(rect.width - drag.rect.width) > 12) cancelDrag();
  else drag.rect = rect;
});
window.addEventListener("blur", () => cancelDrag());
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    cancelDrag();
    stopWhistle();
    checkExpiry();
  }
  syncMusic();
  if (!document.hidden) {
    retryWeekly();
    lobbyActive();
    refreshLobby();
    updateDailyCountdown();
    clearTimeout(clockTimeout);
    tickRound();
  }
});
boardElement.addEventListener("keydown", (event) => {
  if (!overlay.hidden || status !== "playing" || drag || Date.now() >= deadline) return;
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
    setFeedback(`已选择 ${inspected.count} 个数字，${inspected.apples.map(cell => cell.value).join("、")}。按 Enter 消除。`);
  } else if (event.key === "Enter" && keyboardRange) {
    event.preventDefault();
    applySelection(activeSelection());
  } else if (event.key === "Escape") {
    keyboardRange = null; hint = null; renderSelection(); setFeedback("已取消选择。");
  }
});

overlayAction.addEventListener("click", () => { settings.open = false; restartLocal(); });
document.querySelector("#practice-entry").addEventListener("click", () => beginRound());
document.querySelector("#practice-records-entry").addEventListener("click", openPracticeRecords);
document.querySelector("#practice-records-play").addEventListener("click", () => beginRound());
document.querySelector("#practice-records-back").addEventListener("click", goHome);
practiceRecordsLogin.addEventListener("click", openPracticeLogin);
practiceLoginEntry.addEventListener("click", openPracticeLogin);
practiceSaveRetry.addEventListener("click", () => syncPracticeResult(practiceRun));
dailyEntry.addEventListener("click", () => {
  prepareSound();
  const resume = lobbyData?.status === "playing";
  openDaily({ resume, roundId: resume ? lobbyData.roundId : undefined });
});
dailyRefresh.addEventListener("click", () => openDaily({ roundId: new URLSearchParams(location.search).get("round") }));
dailyRoundSelect.addEventListener("change", () => {
  rankBoard = "today";
  openDaily({ roundId: dailyRoundSelect.value });
});
dailyNext.addEventListener("click", openDaily);
rankButtons.forEach(button => button.addEventListener("click", () => showRank(button.dataset.board)));
dailyResume.addEventListener("click", async () => {
  prepareSound();
  const requestId = ++panelRequest;
  dailyResume.disabled = true;
  const roundId = selectedPastRound();
  try {
    const query = roundId ? `?round=${encodeURIComponent(roundId)}` : "";
    const { attempt } = await apiRequest(`/api/daily${query}`);
    if (requestId !== panelRequest) return;
    if (attempt?.status === "playing") playDaily(attempt);
    else openDaily({ roundId });
  } catch {
    if (requestId === panelRequest) dailyStatus.textContent = "暂时无法继续本局，请重试。";
  } finally { dailyResume.disabled = false; }
});
const changePasswordFields = document.querySelector("#change-password-fields");
const { newPassword, confirmPassword } = accountForm.elements;

function accountStatus() {
  return practiceLoginDialog.open ? practiceLoginStatus : dailyStatus;
}

function showPasswordChange(active) {
  changePasswordFields.hidden = !active;
  newPassword.required = confirmPassword.required = active;
  newPassword.value = confirmPassword.value = "";
  const action = practiceLoginDialog.open && !loginForCenter ? (loginForWeekly ? "参加每周挑战" : "开始练习") : "登录";
  accountSubmit.textContent = active ? "设置新密码并" + action
    : registering ? "注册并" + action : practiceLoginDialog.open && !loginForCenter ? "登录并" + action : "登录";
}

function showRegistration(active) {
  registering = active;
  showPasswordChange(false);
  document.querySelector("#avatar-field").hidden = !registering;
  passwordInput.minLength = registering ? MIN_PASSWORD_LENGTH : 1;
  passwordInput.autocomplete = registering ? "new-password" : "current-password";
  accountToggle.textContent = registering ? "返回登录" : "注册账号";
}

let loginForWeekly = false, loginForCenter = false;
function openPracticeLogin(destination) {
  if (accountSubmit.disabled || practiceLoginDialog.open) return;
  loginForWeekly = destination === true;
  loginForCenter = destination === "personal";
  document.querySelector("#practice-login-title").textContent = loginForCenter ? "登录个人中心" : loginForWeekly ? "登录参加每周挑战" : "登录后开始练习";
  practiceLoginStatus.textContent = "";
  practiceLoginBody.append(accountForm);
  accountForm.hidden = false;
  practiceLoginDialog.showModal();
  showRegistration(false);
  usernameInput.focus();
}

practiceLoginDialog.addEventListener("close", () => {
  if (practiceLoginDialog.open) return;
  accountForm.reset();
  showRegistration(false);
  dailyAccount.prepend(accountForm);
});

usernameInput.addEventListener("input", () => {
  if (!changePasswordFields.hidden) showPasswordChange(false);
});
accountToggle.addEventListener("click", () => {
  showRegistration(!registering);
  accountStatus().textContent = registering
    ? `用户名会显示在排行榜，密码至少 ${MIN_PASSWORD_LENGTH} 个字符。`
    : practiceLoginDialog.open ? "" : "上午场 00:00 · 下午场 12:00（北京时间）";
});
accountForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (accountSubmit.disabled) return;
  const fromPractice = practiceLoginDialog.open;
  const message = accountStatus();
  if (!changePasswordFields.hidden && newPassword.value !== confirmPassword.value) {
    message.textContent = "两次输入的新密码不一致。";
    return;
  }
  if (fromPractice) prepareSound();
  const requestId = ++panelRequest;
  const isCurrent = () => requestId === panelRequest && (!fromPractice || practiceLoginDialog.open);
  accountSubmit.disabled = accountToggle.disabled = true;
  try {
    const result = await apiRequest(registering ? "/api/account/register" : "/api/account/login", {
      username: usernameInput.value, password: passwordInput.value, avatar: avatarInput.value,
      newPassword: changePasswordFields.hidden ? undefined : newPassword.value
    });
    if (result.requiresNewPassword) {
      if (!isCurrent()) return;
      showPasswordChange(true);
      message.textContent = "请设置自己的新密码，至少 8 个字符。";
      newPassword.focus();
      return;
    }
    if (!changePasswordFields.hidden) showPasswordChange(false);
    passwordInput.value = "";
    practiceRecords = null;
    practiceRecordsRequest = null;
    updatePracticeBest();
    loadPracticeRecords();
    if (!isCurrent()) return;
    if (fromPractice) {
      practiceLoginDialog.close();
      if (loginForCenter) {
        if (status === "daily-menu") openDaily({ roundId: selectedPastRound() });
        else refreshLobby(true);
        document.querySelector("#personal-open").click();
      } else if (loginForWeekly) openSpecial();
      else beginRound();
    } else {
      openDaily({ roundId: selectedPastRound() });
    }
  } catch (error) {
    if (isCurrent()) message.textContent = error.name === "AbortError" ? "连接超时，请重试。" : error.message;
  } finally { accountSubmit.disabled = accountToggle.disabled = false; }
});
accountLogout.addEventListener("click", async () => {
  const requestId = ++panelRequest;
  accountLogout.disabled = true;
  const dialog = document.querySelector("#records-dialog");
  const message = document.querySelector("#center-tools span");
  message.textContent = "";
  try {
    await apiRequest("/api/account/logout", {});
    practiceRecords = null;
    practiceRecordsRequest = null;
    updatePracticeBest();
    loadPracticeRecords();
    if (requestId !== panelRequest) return;
    dialog.close();
    if (status === "daily-menu") openDaily({ roundId: selectedPastRound() });
    else goHome();
  } catch {
    if (requestId === panelRequest) message.textContent = "暂时无法退出，请重试。";
  } finally { accountLogout.disabled = false; }
});
dailyStart.addEventListener("click", async () => {
  if (!dailyData || dailyStart.disabled) return;
  prepareSound();
  const requestId = ++panelRequest;
  dailyAnonymous.disabled = dailyStart.disabled = true;
  try {
    const { attempt } = await apiRequest("/api/daily/start", {
      roundId: dailyData.roundId, anonymous: dailyAnonymous.checked, username: dailyData.account.username
    });
    if (requestId !== panelRequest) return;
    if (Boolean(attempt.anonymous) !== dailyAnonymous.checked) {
      await openDaily();
      return;
    }
    playDaily(attempt);
  } catch (error) {
    if (requestId === panelRequest) dailyStatus.textContent = error.name === "AbortError" ? "连接超时，请刷新查看本局。" : error.message;
  } finally { dailyAnonymous.disabled = dailyStart.disabled = false; }
});
document.querySelector("#daily-back").addEventListener("click", goHome);
const adminPanel = document.querySelector("#admin-panel");
const playerSearch = document.querySelector("#player-search");
const playerChoice = document.querySelector("#player-choice");
const playerEditor = document.querySelector("#player-editor");
const playerProfile = document.querySelector("#edit-player");
const playerRanking = document.querySelector("#player-ranking");
const playerRecords = document.querySelector("#player-records");
const adminNote = document.querySelector("#admin-note");
playerProfile.elements.avatar.replaceChildren(...Array.from(avatarInput.options, option => option.cloneNode(true)));
let adminPlayers = [];
let adminRequest = 0;
let adminBusy = false;

function currentPlayer() {
  return adminPlayers.find(player => player.id === playerChoice.value);
}

async function loadPlayers(keepId) {
  const request = ++adminRequest;
  playerChoice.disabled = playerEditor.hidden = true;
  adminNote.textContent = "正在查找玩家…";
  const q = playerSearch.querySelector("input").value;
  try {
    const { players } = await apiRequest(`/api/admin/players?q=${encodeURIComponent(q)}`);
    if (request !== adminRequest) return;
    adminPlayers = players;
    playerChoice.replaceChildren(...players.map(player =>
      new Option(`${player.avatar} ${player.username}${player.admin ? " · 管理员" : player.unranked ? " · 已停榜" : ""}`, player.id)
    ));
    if (players.some(player => player.id === keepId)) playerChoice.value = keepId;
    playerChoice.disabled = !players.length;
    await showPlayer();
  } catch (error) {
    if (request === adminRequest) adminNote.textContent = error.message;
  }
}

async function showPlayer() {
  const player = currentPlayer();
  const request = ++adminRequest;
  playerEditor.hidden = true;
  playerRecords.replaceChildren();
  if (!player || player.admin) {
    adminNote.textContent = player ? "管理员账号受保护。" : "没有找到玩家。";
    return;
  }
  adminNote.textContent = "正在加载成绩…";
  try {
    const { records } = await apiRequest(`/api/admin/records?id=${encodeURIComponent(player.id)}`);
    if (request !== adminRequest) return;
    adminNote.textContent = `参加挑战 ${player.attempts} 场 · ${player.unranked ? "全部榜单已停用" : "正常参与排名"}`;
    playerProfile.elements.username.value = player.username;
    playerProfile.elements.avatar.value = player.avatar;
    playerRanking.textContent = player.unranked ? "恢复玩家上榜资格" : "从全部榜单剔除该玩家";
    playerEditor.hidden = false;
    if (!records.length) playerRecords.textContent = "暂无成绩";
    for (const record of records) {
      const name = record.kind === "daily"
        ? roundLabel(record.day, dailyData.pastRounds.find(round => round.roundId === record.day)?.reset)
        : `${record.day} · 练习最高`;
      const row = document.createElement("div");
      const toggle = rankText("button", "text-button", record.excluded ? "恢复" : "剔除");
      toggle.type = "button";
      toggle.addEventListener("click", () => moderate({
        action: record.kind, day: record.day, exclude: !record.excluded
      }, `${toggle.textContent}「${player.username}」在 ${name} 的 ${record.score} 分成绩？`));
      row.append(rankText("span", "", name), rankText("strong", "", `${record.score} 分`), toggle);
      playerRecords.append(row);
    }
  } catch (error) {
    if (request === adminRequest) adminNote.textContent = error.message;
  }
}

async function moderate(change, confirmation) {
  const player = currentPlayer();
  if (adminBusy || !player || player.admin || !window.confirm(confirmation)) return;
  adminBusy = true;
  playerEditor.inert = playerSearch.inert = playerChoice.disabled = true;
  adminNote.textContent = "正在保存…";
  try {
    await apiRequest("/api/admin/update", { id: player.id, ...change });
    if (change.action === "reset-password") {
      if (!adminPanel.open || currentPlayer()?.id !== player.id) return;
      adminNote.textContent = `已重置「${player.username}」的密码，成绩已保留。初始密码为 abc00000，首次登录需改密。`;
      return;
    }
    loadPracticeRecords();
    await openDaily({ roundId: selectedPastRound() });
    if (change.username) playerSearch.querySelector("input").value = change.username;
    if (adminPanel.open) await loadPlayers(player.id);
  } catch (error) {
    adminNote.textContent = error.message;
    playerChoice.disabled = false;
  } finally {
    adminBusy = playerEditor.inert = playerSearch.inert = false;
    if (adminPanel.open && adminPlayers.length) playerChoice.disabled = false;
  }
}

managePlayers.addEventListener("click", () => {
  adminPanel.showModal();
  loadPlayers();
});
document.querySelector("#admin-close").addEventListener("click", () => adminPanel.close());
adminPanel.addEventListener("close", () => {
  adminRequest++;
  adminPlayers = [];
  playerChoice.replaceChildren();
  playerRecords.replaceChildren();
  playerProfile.reset();
  playerSearch.reset();
  playerEditor.hidden = true;
});
playerSearch.addEventListener("submit", event => { event.preventDefault(); loadPlayers(); });
playerChoice.addEventListener("change", showPlayer);
playerProfile.addEventListener("submit", event => {
  event.preventDefault();
  const username = playerProfile.elements.username.value.trim();
  moderate({ action: "profile", username, avatar: playerProfile.elements.avatar.value },
    `确认更新「${currentPlayer().username}」的资料？之后请用「${username}」登录，历史榜单也会同步更新。`);
});
document.querySelector("#reset-password").addEventListener("click", () => {
  const player = currentPlayer();
  if (!player || player.admin) return;
  moderate({ action: "reset-password", username: player.username },
    `确认将「${player.username}」的密码重置为 abc00000？所有设备都会退出，成绩和排名保留。首次登录需改密。`);
});
playerRanking.addEventListener("click", () => {
  const player = currentPlayer();
  moderate({ action: "player", exclude: !player.unranked }, player.unranked
    ? `恢复「${player.username}」的上榜资格？已单独剔除的记录仍会隐藏。`
    : `将「${player.username}」的历史和今后成绩从全部排行中移除？该玩家仍能正常游戏。`);
});
document.querySelector("#result-rank").addEventListener("click", () => {
  showRank("today");
  rankTitle.focus({ preventScroll: true });
  rankTitle.scrollIntoView({ block: "start" });
});
document.querySelector("#replay-start").addEventListener("click", () => beginRound(true));
document.querySelector("#replay-back").addEventListener("click", () => openDaily({ roundId: dailyData.roundId }));
document.querySelector("#result-practice").addEventListener("click", () => beginRound());
document.querySelector("#round-back").addEventListener("click", goHome);
document.querySelector("#home").addEventListener("click", goHome);
hintButton.addEventListener("click", () => { settings.open = false; showHint(); });
resetButton.addEventListener("click", () => { settings.open = false; restartLocal(); });
function setPale(active) {
  paleButton.setAttribute("aria-pressed", String(active));
  gameShell.classList.toggle("pale", active);
}
setPale(readLocal("fruitbox-pale") === "on");
paleButton.addEventListener("click", () => {
  const active = !gameShell.classList.contains("pale");
  setPale(active);
  writeLocal("fruitbox-pale", active ? "on" : "off");
  settings.open = false;
});
vibrationButton.addEventListener("click", () => {
  const index = vibrationLevels.indexOf(vibrationLevel);
  vibrationLevel = vibrationLevels[(index + 1) % vibrationLevels.length];
  writeLocal("fruitbox-vibration", vibrationLevel);
  renderSoundSetting();
  if (vibrationLevel === "关") navigator.vibrate(0);
  else vibrateClear(1);
});

function renderSoundSetting() {
  vibrationButton.disabled = typeof navigator.vibrate !== "function";
  vibrationButton.textContent = vibrationButton.disabled ? "震动 · 不支持" : `震动 · ${vibrationLevel}`;
  vibrationButton.setAttribute("aria-pressed", String(!vibrationButton.disabled && vibrationLevel !== "关"));
  soundButton.setAttribute("aria-pressed", String(soundOn));
  soundButton.textContent = soundOn ? "音效 · 开" : "音效 · 关";
  musicButton.setAttribute("aria-pressed", String(musicOn));
  musicButton.textContent = musicOn ? "音乐 · 开" : "音乐 · 关";
}
soundButton.addEventListener("click", () => {
  soundOn = !soundOn;
  if (soundOn) prepareSound();
  else { clearAudio.pause(); stopWhistle(); }
  writeLocal("fruitbox-sound", soundOn ? "on" : "off");
  renderSoundSetting();
});
musicButton.addEventListener("click", () => {
  musicOn = !musicOn;
  writeLocal("fruitbox-music", musicOn ? "on" : "off");
  syncMusic();
  renderSoundSetting();
});
document.addEventListener("click", () => {
  musicActivated = true;
  syncMusic();
}, { once: true });

function tickRound() {
  if (status !== "playing" || !Number.isFinite(remainingMs)) return;
  clearTimeout(clockTimeout);
  remainingMs = Math.max(0, deadline - Date.now());
  if (!document.hidden || !remainingMs) renderTimer();
  if (!remainingMs && mode === "daily" && overlay.hidden) previewDaily();
  if (remainingMs > 0 || (mode === "daily" && dailySave)) {
    const delay = document.hidden ? 1000 : 250;
    clockTimeout = setTimeout(tickRound, remainingMs > 0 ? Math.min(delay, remainingMs) : delay);
    return;
  }
  if (mode === "daily") {
    rankBoard = "today";
    openDaily({ roundId: dailyAttempt?.roundId });
  } else {
    setStatus("timeup");
    setFeedback(`时间到，本局消除 ${score} 个数字。`);
  }
}

function checkExpiry() {
  if (status === "playing" && Date.now() >= deadline) tickRound();
}

window.addEventListener("offline", () => {
  if (mode === "daily" && status === "playing") syncNotice(offlineNotice());
});
window.addEventListener("online", () => {
  if (mode === "daily" && status === "playing" && !pendingDailyMoves.length) syncNotice();
  if (practiceRecords) retryWeekly();
  else loadPracticeRecords();
  refreshLobby(true);
  if (status === "daily-menu" && !dailyData && !dailyRefresh.disabled) dailyRefresh.click();
});
window.addEventListener("pageshow", checkExpiry);
window.addEventListener("pagehide", checkExpiry);
setInterval(() => {
  if (status === "playing") checkExpiry();
  else if (status === "intro" && !document.hidden) {
    refreshLobby();
  }
  else if (status === "daily-menu" && !document.hidden) updateDailyCountdown();
}, 1000);
updatePracticeBest();
loadPracticeRecords();
renderSoundSetting();
renderTimer();
setStatus("intro");
const initialPage = new URLSearchParams(location.search);
if (initialPage.has("daily")) openDaily({ roundId: initialPage.get("round") });
