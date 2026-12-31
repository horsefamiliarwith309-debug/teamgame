// Local training always starts with a snapshot, never a ranked session.
let trainingStart;
function isAnonymousReplay() {
  return (mode === "replay" && dailyData?.attempt?.anonymous) || (mode === "training" && trainingStart?.anonymous);
}
function trainFrom(board, anonymous = false) {
  extraDialog.close();
  trainingStart = { board, anonymous, points: Array.from(board).filter(n => n === "0").length };
  beginRound(false, "training");
}
document.querySelector("#practice-repeat").onclick = () => {
  trainFrom(encodeBoard(createSolvableBoard(practiceRun.seed).board));
};

function localJSON(key) {
  try { return JSON.parse(readLocal(key)); } catch { return null; }
}
const cleanKey = "arcade-clean-save";
const undoButton = document.querySelector("#undo");
function updateArcadeEntry() {
  document.querySelector("#arcade-open").textContent = readLocal(cleanKey) ? "⚡ 更多玩法 · 续玩" : "⚡ 更多玩法";
}
function cleanStats() {
  const stats = localJSON("arcade-clean-stats");
  return Number.isInteger(stats?.count) && Number.isInteger(stats.best) ? stats : { count: 0, best: null };
}
function cleanRecord(stats) {
  return "全清 " + stats.count + " 次 · 最少 " + stats.best + " 步";
}
function saveClean() {
  writeLocal(cleanKey, score === TOTAL_APPLES ? null : JSON.stringify({
    original: encodeBoard(cleanBoard.board), moves: extraMoves
  }));
}
function openClean() {
  const save = localJSON(cleanKey);
  const valid = /^[1-9]{160}$/.test(save?.original) && Array.isArray(save.moves) && save.moves.length <= 80;
  function start(resume) {
    extraDialog.close();
    cleanBoard = resume ? { board: decodeCells(save.original) } : null;
    beginRound(false, "clean", resume ? save.moves : null);
  }
  if (!valid) return start(false);
  panel("全清挑战");
  extraBody.append(caption("上次已用 " + save.moves.length + " 步，可继续撤销。开新图会覆盖本机存档。"),
    action("继续上次挑战", () => start(true)), action("放弃进度，开新图", () => start(false), "text-button"));
}
// Rebuild snapshots from verified moves so a reload also preserves undo and replay.
function restoreCleanMoves(moves) {
  if (mode !== "clean") return;
  for (const move of moves) {
    if (!Array.isArray(move) || move.length !== 5 || !move.every(Number.isInteger)) break;
    const [top, right, bottom, left, peak] = move;
    if (top < 0 || left < 0 || bottom > BOARD_ROWS || right > BOARD_COLUMNS || top >= bottom || left >= right) break;
    const rect = { top, right, bottom, left };
    const inspected = inspectSelection(game.board, rect);
    const result = clearSelection(game.board, rect, inspected);
    if (!result.cleared || score + result.cleared >= TOTAL_APPLES) break;
    logSelection(inspected);
    extraMoves.push(move);
    game = { ...game, board: result.board };
    score += result.cleared;
    practiceClears++;
    maxCombo = Math.max(maxCombo, Math.min(peak ?? 0, practiceClears));
  }
}
function undoClean() {
  if (mode !== "clean" || !["playing", "blocked"].includes(status) || !extraMoves.length) return;
  cancelDrag();
  keyboardRange = null;
  const moves = extraMoves.slice(0, -1);
  game = cleanBoard;
  score = practiceClears = combo = maxCombo = 0;
  lastClearAt = null;
  localFrames = [];
  extraMoves = [];
  restoreCleanMoves(moves);
  saveClean();
  setStatus("playing");
  renderBoard();
  renderTimer();
  setFeedback("已撤销上一步。");
}
undoButton.onclick = undoClean;

const bonus = document.querySelector("#bonus");
const bonuses = [2000, 1800, 1500, 1200, 1000];
let bonusMs = 0;
let bonusTimeout;
function stageFor(points) { return Math.min(bonuses.length - 1, Math.floor(points / 100)); }
function playedMs() {
  // Only credit actual extensions, including time spent in the background.
  return Math.max(0, extraModes[mode].ms + bonusMs - remainingMs);
}
function extendEndless(count) {
  const now = Date.now();
  const stage = stageFor(score);
  const before = Math.max(0, deadline - now);
  remainingMs = Math.min(extraModes.endless.ms, before + bonuses[stage]);
  const gained = remainingMs - before;
  bonusMs += gained;
  deadline = now + remainingMs;
  const milestone = Math.floor(score / 100) > Math.floor((score - count) / 100);
  const prefix = milestone ? "✦ " + Math.floor(score / 100) * 100 + " 分 " : "";
  const seconds = Math.round(gained / 100) / 10;
  bonus.textContent = prefix + (seconds ? "+" + seconds + " 秒" : "时间已满");
  bonus.hidden = false;
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    bonus.getAnimations().forEach(anim => anim.cancel());
    bonus.animate([{ transform: "translateY(6px)" }, { transform: "translateY(0)" }], { duration: 180 });
  }
  clearTimeout(bonusTimeout);
  bonusTimeout = setTimeout(() => { bonus.hidden = true; }, milestone ? 1500 : 800);
}
function rushRows() {
  const rows = localJSON("arcade-rush-history");
  return Array.isArray(rows) ? rows.filter(r => Number.isFinite(r?.at) && Number.isFinite(r.rate) && Number.isInteger(r.score)) : [];
}
function rushHistory() {
  panel("极速模式 · 最近 20 局");
  extraBody.append(caption("本机最佳 " + localModeBest("rush") + " 分 · 每局限时 30 秒"));
  for (const row of rushRows()) {
    const date = new Date(row.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
    extraBody.append(rankText("p", "rush-row", date + "　" + row.score + " 分　" + row.rate.toFixed(2) + " 分/秒"));
  }
}

function showLastRound(last) {
  const notice = document.querySelector("#last-round");
  const key = "round-seen:" + last?.username;
  notice.hidden = !last || readLocal(key) === last.roundId;
  if (notice.hidden || notice.dataset.round === key + last.roundId) return;
  notice.dataset.round = key + last.roundId;
  const dismiss = () => { writeLocal(key, last.roundId); notice.hidden = true; };
  const [show, close] = notice.children;
  show.textContent = "上场 " + last.roundId.slice(5, 10) + (last.roundId.endsWith("00") ? " 上午" : " 下午") + " · " + last.score + " 分 · 第 " + last.rank + " 名 ›";
  show.onclick = () => { dismiss(); openDaily({ roundId: last.roundId }); };
  close.onclick = dismiss;
}

function selectTarget(data) {
  if (!data.account || data.roundId !== data.currentRoundId) return;
  const name = readLocal("opponent:" + data.account.username);
  const rival = data.opponents?.find(row => row.name === name);
  data.target = rival ? { ...rival, label: rival.current ? "对手本场" : "对手最佳" }
    : data.previousBest != null ? { label: "历史最佳", score: data.previousBest } : null;
}
function renderTargets(data) {
  const box = document.querySelector("#daily-target");
  box.hidden = dailyStart.hidden;
  box.replaceChildren();
  if (box.hidden) return;
  box.open = false;
  const summary = document.createElement("summary");
  function describe() {
    summary.textContent = data.target?.name ? "指定对手 · " + data.target.name + " · " + data.target.score + " 分"
      : data.previousBest != null ? "指定对手 · 我的最佳 " + data.previousBest + " 分" : "指定对手";
  }
  describe();
  const search = document.createElement("input");
  search.type = "search";
  search.maxLength = 16;
  search.placeholder = "输入昵称查找对手";
  search.setAttribute("aria-label", "搜索对手");
  const select = document.createElement("select");
  select.setAttribute("aria-label", "指定对手");
  const original = data.opponents.slice();
  const note = caption("");
  note.hidden = true;
  function populate(rows) {
    const chosen = data.target?.name;
    if (chosen && !rows.some(r => r.name === chosen)) rows = [data.target, ...rows];
    data.opponents = rows;
    select.replaceChildren(new Option("指定对手 · 暂不选择", ""));
    for (const row of rows) {
      select.add(new Option(row.name + (row.current ? " · 本场 " : " · 历史最佳 ") + row.score + " 分", row.name));
    }
    select.value = chosen || "";
  }
  populate(original);
  let timer, version = 0;
  search.oninput = () => {
    const id = ++version;
    clearTimeout(timer);
    const term = search.value.trim();
    note.hidden = !term;
    if (!term) return populate(original);
    note.textContent = "搜索中…";
    timer = setTimeout(async () => {
      if (data !== dailyData || status !== "daily-menu") return;
      try {
        const result = await apiRequest("/api/daily/opponents?q=" + encodeURIComponent(term));
        if (id !== version || data !== dailyData) return;
        populate(result.opponents);
        note.textContent = result.opponents.length ? "在下方选择对手" : "没有匹配的公开战绩";
      } catch {
        if (id === version) note.textContent = "搜索失败，请重试";
      }
    }, 300);
  };
  select.onchange = () => {
    writeLocal("opponent:" + data.account.username, select.value || null);
    selectTarget(data);
    describe();
  };
  box.append(summary, search, note, select);
}
function appendComparison(data, container) {
  if (data.excluded) return;
  const compare = (name, points) => {
    const diff = data.attempt.score - points;
    const delta = diff === 0 ? "持平" : diff > 0 ? "高 " + diff + " 分" : "低 " + -diff + " 分";
    container.append(rankText("p", "rank-goal", name + " " + points + " 分 · " + delta));
  };
  if (data.previousBest != null) compare("此前最佳", data.previousBest);
  if (data.target?.name) compare(data.target.name + (data.target.current ? " 本场" : " 历史最佳"), data.target.score);
}

function strategyText() {
  const left = weeklyGame.limit - practiceClears;
  const average = practiceClears ? (score / practiceClears).toFixed(1) : "—";
  const goal = weeklyGame.myRank?.score ?? weeklyGame.leaderboard[0]?.score;
  const need = goal != null && goal < (weeklyGame.optimum ?? TOTAL_APPLES) && goal >= score && left ? Math.ceil((goal + 1 - score) * 10 / left) / 10 : null;
  return (weeklyGame.past ? "试玩 · " : "") + "剩" + left + "步 · 均" + average +
    (need ? " · 超" + (weeklyGame.myRank ? "自己" : "榜首") + "需" + need + "/步" : "");
}

// The server validates the moves and keeps the highest score. Only the best
// unsent result per account needs to survive page reloads.
const weeklyPending = "weekly-pending:";
const weeklyFlights = new Set();
let weeklyTimer, weeklyRetry;
function retryWeekly() {
  const name = practiceRecords?.account?.username;
  if (!name) return;
  const pending = localJSON(weeklyPending + name);
  if (pending?.username === name && Array.isArray(pending.moves)) submitWeekly(pending);
}
function finishWeekly() {
  const { week, username, past, optimum } = weeklyGame;
  if (optimum) practiceResultRecords.append(caption(score === optimum ? "已达本期最高分" : "距本期最高还差 " + (optimum - score) + " 分"));
  if (past) {
    practiceResultRecords.append(action("返回本期排行", () => openSpecial(week), "text-button"));
    return showPracticeSync("local", "往期试玩，不计入排名。");
  }
  const key = weeklyPending + username;
  const prior = localJSON(key);
  const pending = prior?.week === week && prior.username === username && prior.score >= score
    ? prior : { week, username, moves: extraMoves, score };
  weeklyRetry = action("重试保存", () => submitWeekly(pending), "text-button");
  weeklyRetry.hidden = true;
  practiceResultRecords.append(caption(strategyText()), weeklyRetry, action("查看每周排行", openSpecial, "text-button"));
  if (!score || !username) return showPracticeSync("local", username ? "0 分未上榜" : "游客试玩，未计入排行。");
  writeLocal(key, JSON.stringify(pending));
  submitWeekly(pending);
}
async function submitWeekly(pending) {
  const { week, username, moves } = pending;
  const key = weeklyPending + username;
  const token = JSON.stringify(pending);
  const current = () => mode === "special" && isResult(status) && weeklyGame.username === username && weeklyGame.week === week;
  const remove = () => { if (readLocal(key) === token) writeLocal(key, null); };
  if (current()) {
    weeklyRetry.hidden = true;
    showPracticeSync("pending", "正在核对本周成绩…");
  }
  if (weeklyFlights.has(token)) return;
  weeklyFlights.add(token);
  try {
    const data = await apiRequest("/api/daily/special", { week, username, moves });
    if (readLocal(key) && readLocal(key) !== token) return;
    remove();
    if (!current() || data.myRank?.score < weeklyGame.myRank?.score) return;
    const before = weeklyGame.myRank?.rank;
    weeklyGame.myRank = data.myRank;
    weeklyGame.bestMoves = data.bestMoves;
    bestElement.textContent = data.myRank?.score ?? "—";
    showPracticeSync("saved", data.myRank ? "本周最佳 " + data.myRank.score + " 分 · 第 " + data.myRank.rank + " 名" + (before ? " · " + rankChange(before, data.myRank.rank, "开局前") : " · 首次上榜") : "已核对，未参与排名");
  } catch (error) {
    if (readLocal(key) && readLocal(key) !== token) return;
    const permanent = [400, 409, 413].includes(error.status);
    if (permanent) remove();
    const queued = readLocal(key) === token;
    if (queued && error.status !== 401 && error.status !== 403) {
      clearTimeout(weeklyTimer);
      weeklyTimer = setTimeout(retryWeekly, 30000);
    }
    if (current()) {
      showPracticeSync("error", permanent || error.status === 401 ? error.message
        : queued ? "暂未同步，本周内联网后自动补交。" : "暂未保存，请重试。");
      weeklyRetry.hidden = permanent;
    }
  } finally { weeklyFlights.delete(token); }
}
