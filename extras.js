// The local modes reuse the normal pointer, scoring and animation paths.
const extraModes = {
  rush: { name: "极速模式", icon: "⚡", ms: 30000, rule: "30 秒冲刺，尽量多消除。" },
  endless: { name: "无尽模式", icon: "∞", ms: 30000, rule: "消除补数，每满 100 分加时从 2 秒逐阶降至 1 秒，上限 30 秒。" },
  clean: { name: "全清挑战", icon: "◆", ms: Infinity, rule: "不限时清空 160 格，可撤销，自动保存进度。" },
  training: { name: "重练", ms: window.FruitBoxEngine.ROUND_SECONDS * 1000 },
  special: { name: "每周挑战", icon: "🏅", ms: Infinity, rule: "全员同图，25 次消除比总分。" }
};
let weeklyGame, extraMoves = [], localFrames = [], cleanBoard;
const extraDialog = document.querySelector("#extra-dialog");
const extraBody = document.querySelector("#extra-body");
let extraRequest = 0;
let filmTimer;
function panel(title) {
  clearTimeout(filmTimer);
  filmTimer = null;
  document.querySelector("#extra-title").textContent = title;
  extraBody.replaceChildren();
  if (!extraDialog.open) extraDialog.showModal();
  extraDialog.scrollTop = 0;
  return ++extraRequest;
}
extraDialog.addEventListener("close", () => {
  if (!extraDialog.open) {
    clearTimeout(filmTimer);
    extraRequest++;
    extraBody.replaceChildren();
  }
});
function action(label, handle, style = "daily-action") {
  const btn = rankText("button", style, label);
  btn.type = "button";
  btn.onclick = handle;
  return btn;
}
function caption(text) { return rankText("p", "record-note", text); }
function localModeBest(key) { return Number(readLocal("arcade-best:" + key)) || 0; }

document.querySelector("#arcade-open").onclick = () => {
  panel("更多玩法");
  for (const [key, item] of Object.entries(extraModes)) {
    if (!item.icon) continue;
    const btn = action("", () => {
      if (key === "special") return openSpecial();
      if (key === "clean") return openClean();
      extraDialog.close();
      cleanBoard = null;
      beginRound(false, key);
    }, "arcade-mode");
    const best = localModeBest(key);
    const body = document.createElement("span");
    body.append(rankText("strong", "", item.name), rankText("small", "", item.rule));
    if (key === "clean" && readLocal(cleanKey)) body.append(rankText("b", "", "有未完成的挑战 · 继续 ›"));
    if (key === "clean" && cleanStats().count) body.append(rankText("b", "", cleanRecord(cleanStats())));
    else if (best && key !== "special") body.append(rankText("b", "", "本机最佳 " + best + " 分"));
    if (key === "endless" && localModeBest("survival")) body.append(rankText("b", "", "最长存活 " + (localModeBest("survival") / 1000).toFixed(1) + " 秒"));
    btn.append(rankText("span", "arcade-icon", item.icon), body, rankText("span", "", "›"));
    extraBody.append(btn);
  }
  if (rushRows().length) extraBody.append(action("极速历史纪录", rushHistory, "text-button"));
  extraBody.append(caption("前三种玩法只在本机记分。每周挑战有独立排行。"));
};
document.querySelector("#special-open").onclick = openSpecial;
function percentOfOptimum(points, optimum) {
  return (points * 100 / optimum).toFixed(1).replace(/\.0$/, "") + "%";
}
function weeklyGrade(points, optimum) {
  const ratio = points / optimum;
  return ratio >= .95 ? "S" : ratio >= .85 ? "A" : ratio >= .70 ? "B" : "C";
}
function startSpecial(data) {
  extraDialog.close();
  weeklyGame = data;
  beginRound(false, "special");
}
async function openSpecial(week) {
  const query = typeof week === "string" ? "?play=1&week=" + encodeURIComponent(week) : "";
  const request = panel("每周挑战");
  extraBody.append(caption("正在加载每周挑战…"));
  try {
    const data = await apiRequest("/api/daily/special" + query);
    if (request !== extraRequest) return;
    const past = data.currentWeek !== data.week;
    const picker = document.createElement("select");
    picker.setAttribute("aria-label", "选择每周挑战期次");
    picker.add(new Option("本周 · " + data.currentWeek, data.currentWeek));
    for (const id of data.weeks) picker.add(new Option("往期 · " + id, id));
    picker.value = data.week;
    picker.onchange = () => openSpecial(picker.value);
    data.past = past;
    const start = action(past ? "试玩本期 · 不计榜" : data.username ? "开始挑战" : "游客试玩 · 不上榜", () => startSpecial(data));
    const end = new Date(Date.parse(data.week) + 6 * 86400000).toISOString().slice(5, 10);
    extraBody.replaceChildren();
    if (data.weeks.length) extraBody.append(picker);
    function more(label, load) {
      const button = action(label, async () => {
        button.disabled = true;
        try {
          const again = await load();
          button.hidden = !again;
          button.textContent = label;
        } catch { button.textContent = "加载失败，点此重试"; }
        finally { button.disabled = false; }
      }, "text-button");
      extraBody.append(button);
    }
    if (data.before) more("更早期次", async () => {
      const page = await apiRequest("/api/daily/special?before=" + encodeURIComponent(data.before));
      if (request !== extraRequest) return;
      for (const id of page.weeks) {
        if (id !== data.week) picker.add(new Option("往期 · " + id, id));
      }
      data.before = page.before;
      picker.focus();
      return data.before;
    });
    extraBody.append(rankText("strong", "", "🏅 " + data.week + " 至 " + end));
    const goal = rankText("div", "special-optimum", "");
    goal.append(rankText("span", "", past ? "本期最高可得" : "本周最高可得"),
      rankText("strong", "", data.optimum == null ? "计算中…" : data.optimum + " 分"));
    if (data.myRank && data.optimum != null) {
      const gap = data.optimum - data.myRank.score;
      goal.append(rankText("span", "special-gap", gap === 0 ? "已达最高分" : percentOfOptimum(data.myRank.score, data.optimum) + " · 差 " + gap + " 分"));
    }
    extraBody.append(goal);
    if (data.myRank && data.optimum) {
      const meter = document.createElement("progress");
      meter.className = "special-meter";
      meter.setAttribute("aria-label", "个人最佳达成率");
      meter.max = data.optimum;
      meter.value = data.myRank.score;
      const grade = weeklyGrade(data.myRank.score, data.optimum);
      const line = rankText("details", "weekly-grade", "");
      const summary = rankText("summary", "", "");
      summary.append(rankText("strong", "", grade + " 级"), meter, rankText("span", "", "等级规则"));
      line.append(summary, caption("个人最佳达成率达到 95% 为 S，85% 为 A，70% 为 B，其余为 C。等级不影响排行。"));
      extraBody.append(line);
    }
    if (past) {
      extraBody.append(start);
      if (data.optimum != null) extraBody.append(action("最优解复盘", () => reviewSpecial(data.week), "text-button special-review"));
      extraBody.append(caption("本期已结束，以下为最终排行。"));
    }
    else extraBody.append(caption("北京时间周一零点换图并开放上期最优解。不限时，最多成功消除 " + data.limit + " 次，每格 1 分。每次重试从原图开始，登录后保存最佳解法，同分并列。"), start);
    if (!past && !data.username) extraBody.append(action("先登录再挑战", () => {
      extraDialog.close();
      openPracticeLogin(true);
    }, "text-button"));
    if (data.bestMoves && data.myRank) {
      extraBody.append(action("复盘我的最佳", () => {
        const film = { board: data.board, moves: data.bestMoves, score: data.myRank.score };
        showFilm(filmFrames(film), "我的最佳 · " + film.score + " 分", film.score, data.week);
      }, "text-button special-review"));
    } else if (data.myRank && !past) {
      extraBody.append(caption("旧成绩没有录像，追平或超过最佳即可保存解法。"));
    }
    extraBody.append(rankText("h3", "", "每周挑战排行 · " + data.total + " 人"));
    if (data.myRank) extraBody.append(rankText("div", "pinned-rank", rankLabel(data.myRank)));
    const list = rankText("ol", "rank-list", "");
    for (const row of data.leaderboard) list.append(rankEntry(row, false, true));
    extraBody.append(data.total ? list : caption(past ? "本期没有上榜成绩。" : "本周还没有成绩，来拿下第一名吧。"));
    if (data.total > data.leaderboard.length) more("加载更多名次", async () => {
      const page = await apiRequest("/api/daily/special?week=" + data.week + "&offset=" + list.childElementCount);
      if (request !== extraRequest) return;
      for (const row of page.leaderboard) list.append(rankEntry(row, false, true));
      return list.childElementCount < page.total && page.leaderboard.length;
    });
  } catch {
    if (request === extraRequest) extraBody.replaceChildren(action("网络异常，重新加载", () => openSpecial(week)));
  }
}

function refill(removed) {
  const values = new Set(removed.map(c => c.id));
  game.board = game.board.map(c => values.has(c.id) ? { ...c, active: true, value: 1 + Math.floor(Math.random() * 9) } : c);
  if (!hasAvailableMove(game.board)) {
    const { id, column } = removed[0];
    game.board[id].value = 10 - game.board[id + (column ? -1 : 1)].value;
  }
  extendEndless(removed.length);
}

function finishExtra() {
  const previous = localModeBest(mode);
  const record = !["special", "training"].includes(mode) && score > previous;
  if (record) writeLocal("arcade-best:" + mode, String(score));
  overlayTitle.textContent = status === "complete" ? "全部清除！" : extraModes[mode].name;
  overlayAction.textContent = mode === "clean" ? "再试原图" : mode === "training" ? "再练一次" : "再来一局";
  const summary = {
    score, clears: practiceClears, peak: maxCombo,
    highlight: status === "blocked" ? "已无可消除组合" : record ? "✦ 刷新本机最佳" : "",
    metric: ["本机最佳", Math.max(score, previous) + " 分"]
  };
  const results = practiceResultRecords;
  results.replaceChildren();
  if (mode === "clean") {
    const stats = cleanStats();
    if (status === "complete") {
      stats.count++;
      if (!stats.best || practiceClears < stats.best) {
        stats.best = practiceClears;
        summary.highlight = "✦ 最少步数新纪录";
      }
      writeLocal("arcade-clean-stats", JSON.stringify(stats));
    } else results.append(action("撤销上一步", undoClean, "text-button"));
    summary.metric = ["最少步数", stats.best ? stats.best + " 步" : "—"];
    results.append(caption("本局 " + practiceClears + " 步 · 累计全清 " + stats.count + " 次"),
      action("换一张新图", () => { cleanBoard = null; restartLocal(); }, "text-button"));
  } else if (mode === "endless") {
    const longest = Math.max(playedMs(), localModeBest("survival"));
    writeLocal("arcade-best:survival", String(longest));
    summary.metric = ["存活时间", (playedMs() / 1000).toFixed(1) + " 秒"];
    results.append(caption("第 " + (stageFor(score) + 1) + " 阶 · 最长存活 " + (longest / 1000).toFixed(1) + " 秒 · 最高 " + Math.max(score, previous) + " 分"));
  } else if (mode === "rush") {
    const rate = score / Math.max(.001, playedMs() / 1000);
    const rows = [{ at: Date.now(), score, rate }, ...rushRows()].slice(0, 20);
    writeLocal("arcade-rush-history", JSON.stringify(rows));
    summary.metric = ["每秒得分", rate.toFixed(2)];
    results.append(action("极速历史纪录 · 最佳 " + Math.max(score, previous) + " 分", rushHistory, "text-button"));
  } else if (mode === "training") {
    summary.metric = ["本次新增", "+" + (score - trainingStart.points)];
    results.append(caption("从 " + trainingStart.points + " 分开始练习，不计入任何排行。"));
  } else if (mode === "special") {
    if (weeklyGame.past) overlayTitle.textContent = "往期试玩 · 不计榜";
    if (weeklyGame.optimum) summary.highlight = "本局 " + weeklyGrade(score, weeklyGame.optimum) + " 级" + (summary.highlight ? " · " + summary.highlight : "");
    summary.metric = ["剩余步数", (weeklyGame.limit - practiceClears) + " 步"];
    finishWeekly();
  }
  renderSummary(practiceSummary, summary);
  if (record || status === "complete") celebrateBest(practiceSummary);
  if (mode === "endless") {
    practiceSummary.querySelector(".summary-progress").hidden = true;
    practiceSummary.querySelector(".summary-score span").textContent = " 分";
  }
}

function celebrateBest(container) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  requestAnimationFrame(() => {
    if (!container.getClientRects().length) return;
    container.querySelector(".summary-score")?.animate([
      { transform: "scale(.82)" }, { transform: "scale(1.12)" }, { transform: "scale(1)" }
    ], { duration: 460, easing: "ease-out" });
    for (let i = 0; i < 16; i++) {
      const star = rankText("i", "record-spark", i % 3 ? "✦" : "●");
      star.setAttribute("aria-hidden", true);
      star.style.color = ["#e89612", "#1378b2", "#eb6459"][i % 3];
      container.append(star);
      const angle = i * Math.PI / 8;
      const anim = star.animate([{ transform: "scale(.3)" },
        { transform: "translate(" + Math.cos(angle) * 125 + "px," + Math.sin(angle) * 75 + "px)", opacity: 0 }
      ], { duration: 850, easing: "ease-out" });
      anim.onfinish = () => star.remove();
    }
  });
}

const titleEntry = document.querySelector("#personal-open");
let noticeAccount;
function markTitlesRead(username, items) {
  writeLocal("seen-titles:" + username, JSON.stringify(items.filter(item => item.earned).map(item => item.name)));
  titleEntry.classList.remove("unread");
}
function titleNotice(data) {
  const seen = readLocal("seen-titles:" + data.account.username) || "";
  titleEntry.classList.toggle("unread", data.achievements.some(a => a.earned && !seen.includes(a.name)));
}
function updateTitleNotice(username) {
  if (noticeAccount === username) return;
  noticeAccount = username;
  titleEntry.classList.remove("unread");
  if (username) apiRequest("/api/daily/personal").then(data => {
    if (data.account && data.account.username === noticeAccount) titleNotice(data);
  }).catch(() => {});
}
async function highlightDaily(data) {
  const { attempt, account } = data;
  if (!account || data.excluded) return;
  try {
    const result = await apiRequest("/api/daily/personal");
    if (data !== dailyData || result.account?.username !== account.username) return;
    titleNotice(result);
    if (!result.daily.recent.some(r => r.roundId === attempt.roundId)) return;
    const feature = dailySummaryContent.querySelector(".result-highlight");
    const labels = [feature.textContent];
    if (data.personalBest) labels.push("刷新挑战纪录");
    if (attempt.score >= 100 && data.firstCentury) labels.push("首次破百");
    if (data.comboBest) labels.push("连击新高");
    feature.replaceChildren(...labels.filter(Boolean).map(label => rankText("span", "", label)));
    feature.hidden = !feature.textContent;
    const key = "celebrated:" + account.username;
    if (labels.length > 1 && readLocal(key) !== data.roundId) {
      writeLocal(key, data.roundId);
      celebrateBest(dailySummaryContent);
    }
  } catch { /* The settlement is independent of optional achievement information. */ }
}

function attachPlayerCard(row, name) {
  const label = row.querySelector(".rank-name");
  const button = action("", () => showPlayerCard(name), "profile-link");
  button.setAttribute("aria-label", "查看 " + name + " 的名片");
  label.replaceWith(button);
  button.append(label);
  row.onclick = e => { if (!button.contains(e.target)) button.click(); };
}
async function showPlayerCard(name) {
  const previous = extraDialog.open ? Array.from(extraBody.children) : null;
  const heading = document.querySelector("#extra-title").textContent;
  const scroll = extraDialog.scrollTop;
  const id = panel("玩家名片");
  const back = action("返回排行", () => {
    if (!previous) return extraDialog.close();
    panel(heading);
    extraBody.append(...previous);
    extraDialog.scrollTop = scroll;
  });
  extraBody.append(caption("正在读取公开战绩…"));
  try {
    const data = await apiRequest("/api/daily/profile?name=" + encodeURIComponent(name));
    if (id !== extraRequest) return;
    const hero = rankText("div", "profile-hero", "");
    hero.append(rankText("span", "", data.avatar), rankText("strong", "", data.username),
      rankText("small", "", data.title || "未佩戴称号"));
    const grid = rankText("dl", "summary-stats record-stats", "");
    for (const [title, n] of [["正式最高", data.best], ["正式场均", data.average], ["最高连击", data.combo],
        ["完赛场次", data.rounds], ["练习最高", data.practice], ["每周挑战", data.special]]) {
      const box = document.createElement("div");
      box.append(rankText("dt", "summary-label", title), rankText("dd", "summary-value", n ?? "—"));
      grid.append(box);
    }
    const v = data.versus;
    extraBody.replaceChildren(hero, grid, caption(v?.total
      ? "同场比分 · 我赢 " + v.wins + " 场，平 " + (v.total - v.wins - v.losses) + " 场，输 " + v.losses + " 场"
      : "仅展示公开成绩。每周挑战显示本周最佳。"), back);
  } catch {
    if (id === extraRequest) extraBody.replaceChildren(caption("暂时无法读取公开战绩。"), back);
  }
}

// Misses stay on this device. Only verified clears are shared in champion films.
function dailyErrors(attempt) {
  if (!attempt) return [];
  try {
    const saved = JSON.parse(readLocal("review-misses"));
    if (saved?.key === queueKey(attempt) && Array.isArray(saved.frames)) return saved.frames;
  } catch { /* Ignore damaged local data. */ }
  return [];
}
function frameFor(board, inspected, points, at) {
  return { board: encodeBoard(board), marks: inspected.apples.map(c => c.id), sum: inspected.sum, points, at };
}
function logSelection(inspected) {
  if (mode === "daily") {
    if (inspected.sum === 10) return;
    const frames = dailyErrors(dailyAttempt);
    frames.push(frameFor(game.board, inspected, score, null));
    writeLocal("review-misses", JSON.stringify({ key: queueKey(dailyAttempt), frames: frames.slice(-100) }));
  } else {
    localFrames.push(frameFor(game.board, inspected, score, null));
    if (localFrames.length > 500) localFrames.shift();
  }
}

function showFilm(frames, label, finalScore, specialWeek = null, anonymous = false) {
  panel(label);
  if (!frames.length) return extraBody.append(caption("本局没有可回看的操作。"));
  const board = rankText("div", "film-grid", "");
  const tiles = Array.from({ length: TOTAL_APPLES }, () => document.createElement("span"));
  board.append(...tiles);
  let previousFrame;
  const info = rankText("strong", "film-info", "");
  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = 0;
  slider.max = frames.length - 1;
  slider.setAttribute("aria-label", "选择回放步骤");
  const controls = rankText("div", "film-controls", "");
  let index = 0;
  const prev = action("上一步", () => seek(index - 1), "text-button");
  const next = action("下一步", () => seek(index + 1), "text-button");
  const speed = document.createElement("select");
  speed.setAttribute("aria-label", "播放倍速");
  for (const n of [.5, 1, 2, 4]) speed.add(new Option(n + "×", String(n)));
  speed.value = "1";
  function schedule() {
    clearTimeout(filmTimer);
    filmTimer = setTimeout(() => {
      index++;
      draw();
      if (index === frames.length - 1) stop();
      else schedule();
    }, 900 / Number(speed.value));
  }
  speed.onchange = () => { if (filmTimer) schedule(); };
  const play = action("播放", () => {
    if (filmTimer) return stop();
    if (index === frames.length - 1) index = 0;
    play.textContent = "暂停";
    draw();
    schedule();
  });
  const misses = frames.flatMap((f, i) => f.sum !== 10 ? [i] : []);
  const jump = action("下个失误", () => seek(misses.find(i => i > index) ?? misses[0]), "text-button");
  jump.hidden = !misses.length;
  controls.append(prev, play, next);
  const tools = rankText("div", "film-tools", "");
  tools.append(speed, jump);
  if (specialWeek) {
    tools.append(action("返回本期排行", () => openSpecial(specialWeek), "text-button"));
  } else {
    tools.append(action("从这一步重玩", () => { stop(); trainFrom(frames[index].board, anonymous); }));
  }
  extraBody.append(info, board, slider, controls, tools, caption("最终 " + finalScore + " 分" + (specialWeek ? " · 高亮格为本步消除的数字" : " · 从操作前的棋盘重练 90 秒，不计榜")));
  function stop() {
    clearTimeout(filmTimer);
    filmTimer = null;
    play.textContent = index === frames.length - 1 ? "重播" : "播放";
  }
  function seek(to) {
    index = to;
    stop();
    draw();
  }
  function draw() {
    const f = frames[index];
    const hit = f.sum === 10;
    info.textContent = (index + 1) + "/" + frames.length + "　" + (hit
      ? f.points + " → " + (f.points + f.marks.length) + " 分" : "失误 · 合计 " + f.sum)
      + (f.at != null ? "　" + (f.at / 1000).toFixed(1) + " 秒" : "");
    for (let i = 0; i < tiles.length; i++) {
      const digit = f.board[i];
      if (digit !== previousFrame?.board[i]) tiles[i].textContent = digit === "0" ? "" : digit;
    }
    if (previousFrame) for (const i of previousFrame.marks) tiles[i].className = "";
    for (const i of f.marks) tiles[i].className = hit ? "film-hit" : "film-miss";
    previousFrame = f;
    slider.value = index;
    prev.disabled = !index;
    next.disabled = index === frames.length - 1;
    play.disabled = frames.length < 2;
  }
  slider.oninput = () => seek(Number(slider.value));
  seek(0);
}

function filmFrames(film, errors = []) {
  let board = decodeCells(film.board);
  let points = 0;
  const frames = [];
  for (const [top, right, bottom, left, at] of film.moves) {
    const rect = { top, right, bottom, left };
    const inspected = inspectSelection(board, rect);
    const f = frameFor(board, inspected, points, at);
    frames.push(...errors.filter(e => e.board === f.board), f);
    const step = clearSelection(board, rect, inspected);
    if (!step.cleared) throw new Error();
    points += step.cleared;
    board = step.board;
  }
  frames.push(...errors.filter(e => e.board === encodeBoard(board)));
  if (points !== film.score) throw new Error();
  return frames;
}

async function reviewSpecial(week) {
  const id = panel("最优解复盘");
  extraBody.append(caption("正在加载最优解…"));
  try {
    const film = await apiRequest("/api/daily/special/replay?week=" + encodeURIComponent(week));
    if (id !== extraRequest) return;
    showFilm(filmFrames(film), "最优解 · " + film.score + " 分", film.score, week);
  } catch (error) {
    if (id === extraRequest) extraBody.replaceChildren(
      caption(error.status ? error.message : "暂时无法加载最优解。"),
      action("返回本期排行", () => openSpecial(week), "text-button"));
  }
}

async function compareDaily() {
  const data = dailyData;
  if (!data?.canWatch || !data.canReview || data.myRank?.rank === 1) return;
  const id = panel("冠军对比复盘");
  extraBody.append(caption("正在读取两份录像…"));
  const url = "/api/daily/playback?round=" + encodeURIComponent(data.roundId);
  try {
    const [mine, champion] = await Promise.all([apiRequest(url), apiRequest(url + "&view=champion")]);
    if (id !== extraRequest || !extraDialog.open) return;
    if (mine.board !== champion.board || !mine.moves.length || !champion.moves.length) throw new Error();
    const timeline = FruitBoxEngine.comparisonTimeline(filmFrames(mine), filmFrames(champion));
    showComparison(timeline);
  } catch (error) {
    if (id === extraRequest) extraBody.replaceChildren(
      caption(error.status ? error.message : "对比录像暂时不可用，请稍后重试。"),
      action("重新加载", compareDaily));
  }
}
document.querySelector("#compare-review").onclick = compareDaily;

function showComparison(timeline) {
  const layout = rankText("div", "comparison", "");
  const boards = rankText("div", "comparison-boards", "");
  function side(label) {
    const section = document.createElement("section");
    const heading = rankText("div", "comparison-head", "");
    const points = document.createElement("strong");
    heading.append(label, points);
    const grid = rankText("div", "film-grid", "");
    grid.setAttribute("aria-hidden", "true");
    const tiles = Array.from({ length: TOTAL_APPLES }, () => document.createElement("span"));
    grid.append(...tiles);
    section.append(heading, grid);
    boards.append(section);
    let last, digits;
    return (state, highlight) => {
      const next = highlight ? state.board : state.after;
      if (last === state && digits === next) return;
      points.textContent = state.score + " 分";
      if (last) for (const i of last.marks) tiles[i].className = "";
      for (let i = 0; i < tiles.length; i++) {
        if (digits?.[i] !== next[i]) tiles[i].textContent = next[i] === "0" ? "" : next[i];
      }
      if (highlight) for (const i of state.marks) tiles[i].className = "film-hit";
      last = state;
      digits = next;
    };
  }
  const drawMine = side("我"), drawChampion = side("冠军");
  const header = rankText("div", "comparison-time", "");
  const clock = document.createElement("span");
  const gap = document.createElement("strong");
  header.append(clock, gap);
  const duration = timeline.at(-1).at;
  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = 0;
  slider.max = duration;
  slider.setAttribute("aria-label", "选择对比时间");
  const controls = rankText("div", "film-controls", "");
  const speed = document.createElement("select");
  speed.setAttribute("aria-label", "播放倍速");
  for (const n of [.5, 1, 2, 4]) speed.add(new Option(n + "×", String(n)));
  speed.value = "2";
  let time = 0, lastTick, index = 0;
  const prev = action("上一手", () => seek(timeline[time > timeline[index].at ? index : index - 1].at), "text-button");
  const next = action("下一手", () => seek(timeline[index + 1].at), "text-button");
  const play = action("播放", () => {
    if (filmTimer) return stop();
    if (time >= duration) draw(0);
    lastTick = performance.now();
    play.textContent = "暂停";
    tick();
  });
  controls.append(prev, play, next, speed);
  const markers = rankText("div", "comparison-markers", "");
  for (const seconds of [30, 60, 90]) {
    const at = seconds * 1000;
    const frame = timeline.findLast(item => item.at <= at);
    const button = action("", () => seek(at), "");
    button.append(rankText("span", "", seconds === 90 ? "终局" : seconds + " 秒"),
      rankText("strong", "", frame.mine.score + " : " + frame.champion.score));
    markers.append(button);
  }
  function stop() {
    clearTimeout(filmTimer);
    filmTimer = null;
    play.textContent = time >= duration ? "重播" : "播放";
  }
  function seek(at) {
    draw(at);
    stop();
  }
  function tick() {
    const now = performance.now();
    draw(Math.min(duration, time + (now - lastTick) * Number(speed.value)));
    lastTick = now;
    if (time >= duration) return stop();
    filmTimer = setTimeout(tick, 40);
  }
  function draw(at) {
    time = at;
    while (index && timeline[index].at > time) index--;
    while (index + 1 < timeline.length && timeline[index + 1].at <= time) index++;
    const frame = timeline[index];
    const highlight = time - frame.at < 450 && time < duration;
    drawMine(frame.mine, highlight);
    drawChampion(frame.champion, highlight);
    const diff = frame.mine.score - frame.champion.score;
    gap.textContent = diff === 0 ? "平分" : (diff > 0 ? "领先 " : "落后 ") + Math.abs(diff) + " 分";
    clock.textContent = (time / 1000).toFixed(1) + " / 90 秒";
    slider.value = Math.round(time);
    slider.setAttribute("aria-valuetext", clock.textContent + "，" + gap.textContent);
    prev.disabled = !time;
    next.disabled = time >= duration;
  }
  slider.oninput = () => seek(Number(slider.value));
  layout.append(header, boards, slider, controls, markers,
    caption("按服务器确认时间同步，点击比分跳转。"));
  extraBody.replaceChildren(layout);
  draw(0);
}

async function reviewDaily(champion) {
  const data = dailyData;
  const title = champion ? "冠军录像" : "个人复盘";
  const id = panel(title);
  extraBody.append(caption("正在读取本场录像…"));
  const errors = champion ? [] : dailyErrors(data.attempt);
  if (!champion && !data.canReview) return showFilm(errors, title, data.attempt.score, null, data.attempt.anonymous);
  try {
    const film = await apiRequest("/api/daily/playback?round=" + encodeURIComponent(data.roundId) + (champion ? "&view=champion" : ""));
    if (id !== extraRequest) return;
    const frames = filmFrames(film, errors);
    showFilm(frames, champion ? "冠军 · " + film.name : title, film.score, null, data.attempt?.anonymous);
  } catch (error) {
    if (id === extraRequest) extraBody.replaceChildren(caption(error.status ? error.message : "录像暂时不可用，请稍后再试。"));
  }
}
document.querySelector("#my-review").onclick = () => reviewDaily(false);
document.querySelector("#champion-review").onclick = () => reviewDaily(true);
document.querySelector("#local-review").onclick = () =>
  showFilm(localFrames, "本局复盘", score, mode === "special" ? weeklyGame.week : null, isAnonymousReplay());

const learn = document.querySelector("#learn");
learn.onclick = () => {
  panel("三步学会凑个十");
  const examples = [
    ["从 4 拖到 6", "框内数字加起来正好是 10，松手就能消除。", [4, 6, 3, 1, 2, 4], [0, 1]],
    ["可以框成一个长方形", "试试从左上拖到中下，2 + 3 + 1 + 4 也能凑成 10。", [2, 3, 7, 1, 4, 2], [0, 1, 3, 4]],
    ["空格也能跨过去", "空格不计分。框住 7 和 3 就能得到 2 分，每消掉一个数字得 1 分。", [7, 0, 3, 1, 8, 4], [0, 1, 2]]
  ];
  function step(i) {
    const [label, tip, numbers, targets] = examples[i];
    const grid = rankText("div", "learn-grid", "");
    const hint = caption(tip);
    const next = action(i === 2 ? "完成教学" : "下一步", () => {
      if (i < 2) step(i + 1);
      else extraDialog.close();
    });
    const cells = numbers.map((n, j) => rankText("span", targets.includes(j) ? "example" : "", n || ""));
    grid.append(...cells);
    let first;
    function select(e) {
      const b = grid.getBoundingClientRect();
      const x = Math.max(0, Math.min(2, Math.floor(3 * (e.clientX - b.x) / b.width)));
      const y = Math.max(0, Math.min(1, Math.floor(2 * (e.clientY - b.y) / b.height)));
      if (!first) first = { x, y };
      const active = cells.map((cell, j) => {
        const inside = j % 3 >= Math.min(first.x, x) && j % 3 <= Math.max(first.x, x)
          && Math.floor(j / 3) >= Math.min(first.y, y) && Math.floor(j / 3) <= Math.max(first.y, y);
        cell.classList.toggle("picked", inside);
        return inside;
      });
      if (e.type !== "pointerup") return;
      first = null;
      const sum = numbers.reduce((total, n, j) => total + (active[j] ? n : 0), 0);
      if (sum === 10) {
        hint.textContent = "成功！消除了 " + active.filter((v, j) => v && numbers[j]).length + " 个数字。";
        cells.forEach((cell, j) => { if (active[j]) cell.textContent = ""; });
        grid.style.pointerEvents = "none";
      } else hint.textContent = "这次合计 " + sum + "，再试一次。";
    }
    grid.onpointerdown = e => { if (e.isPrimary) { grid.setPointerCapture(e.pointerId); select(e); } };
    grid.onpointermove = grid.onpointerup = e => { if (first && e.isPrimary) select(e); };
    grid.onpointercancel = () => { first = null; };
    extraBody.replaceChildren(rankText("h3", "", (i + 1) + "/3　" + label), grid, hint, next,
      action("跳过教学", () => extraDialog.close(), "text-button"));
  }
  step(0);
};

// Installation is always initiated by the player, never by opening the lobby.
function setupInstall() {
  const button = document.querySelector("#install-game");
  const standalone = matchMedia("(display-mode: standalone)");
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const mobile = apple || /Android|Mobile/i.test(navigator.userAgent) || matchMedia("(pointer: coarse)").matches;
  if (!mobile) return;

  let pending = null;
  let installed = false;
  function update() {
    button.hidden = installed || standalone.matches || navigator.standalone === true;
  }
  update();
  standalone.addEventListener("change", update);
  window.addEventListener("pageshow", update);
  window.addEventListener("beforeinstallprompt", event => {
    if (button.hidden) return;
    event.preventDefault();
    pending = event;
  });
  function onInstalled() {
    pending = null;
    installed = true;
    update();
  }
  window.addEventListener("appinstalled", onInstalled);
  button.onclick = async () => {
    if (pending) {
      const request = pending;
      pending = null;
      button.disabled = true;
      try {
        await request.prompt();
        if ((await request.userChoice).outcome === "accepted") onInstalled();
        return;
      } catch {
        // An expired prompt can still be replaced by the browser's menu.
      } finally { button.disabled = false; }
    }
    panel("添加到手机桌面");
    const intro = rankText("div", "install-intro", "");
    const icon = new Image();
    icon.src = document.querySelector('link[rel="apple-touch-icon"]').href;
    icon.alt = "";
    intro.append(icon, rankText("strong", "", "把「凑个十」放到桌面，下次点图标就能进入大厅。"));
    const steps = rankText("ol", "install-steps", "");
    const instructions = apple ? [
      "打开当前浏览器的「分享」菜单。",
      "向下滑动，选择「添加到主屏幕」。",
      "如果看到「作为网页 App 打开」，请开启它，再点「添加」。"
    ] : [
      "打开当前浏览器的菜单或「分享」。",
      "找到「添加到桌面」「添加到主屏幕」或「安装应用」。",
      "如有「安装」选项，请选它以独立窗口启动。快捷方式可能仍会打开浏览器。"
    ];
    for (const text of instructions) steps.append(rankText("li", "", text));
    const copy = action("复制游戏链接", async () => {
      const url = location.origin + "/";
      try {
        await navigator.clipboard.writeText(url);
        copy.textContent = "已复制，可粘贴到手机浏览器";
      } catch {
        const field = document.createElement("input");
        field.type = "url";
        field.readOnly = true;
        field.value = url;
        field.setAttribute("aria-label", "游戏链接，长按复制");
        field.className = "daily-action";
        copy.replaceWith(field);
        field.focus();
        field.select();
      }
    });
    extraBody.append(intro, steps, caption("找不到添加选项时，可复制链接到其他手机浏览器。游戏仍需联网。"), copy);
  };
}
setupInstall();
