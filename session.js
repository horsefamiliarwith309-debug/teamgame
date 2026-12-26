// Prefer the shortest recent round trip. A slow start response must not add
// its download time to the server's absolute deadline.
let clockSample;
function sampleClock(sent, serverNow) {
  const received = Date.now();
  const rtt = received - sent;
  if (rtt < 0) return;
  if (!clockSample || received - clockSample.at > 180000 || rtt <= clockSample.rtt ||
      Math.abs(serverNow - (sent + received) / 2 - dailyClockOffset) > rtt + 1500) {
    clockSample = { rtt, at: received };
    dailyClockOffset = Math.round(serverNow - (sent + received) / 2);
  }
}
let syncFlash;
function syncedNotice() {
  if (dailySync.hidden) return;
  syncNotice("已同步 ✓");
  syncFlash = setTimeout(() => syncNotice(), 1400);
}
function dailyPreviewText() {
  const confirmed = dailyAttempt.score;
  return "本局 " + score + " 分 · 已确认 " + confirmed + " 分" +
    (score > confirmed ? " · 待核对 " + (score - confirmed) + " 分" : " · 正在获取排名");
}
function previewDaily() {
  if (!dailyAttempt || status !== "playing") return;
  cancelDrag();
  settings.open = false;
  overlay.hidden = false;
  overlayTitle.textContent = score + " 分";
  overlayAction.hidden = true;
  document.querySelector("#practice-details").hidden = false;
  practiceSummary.hidden = practiceResultRecords.hidden = true;
  showPracticeSync("pending", dailyPreviewText());
}

let lobbyActiveAt = Date.now();
let lobbyFetchedAt = 0;
function lobbyInterval() {
  return Date.now() - lobbyActiveAt > 60000 ? 180000 : 60000;
}
function lobbyActive() {
  if (status === "intro") lobbyActiveAt = Date.now();
}
document.addEventListener("pointerdown", lobbyActive, { passive: true });
document.addEventListener("keydown", lobbyActive);

const archiveMore = document.querySelector("#archive-more");
const ranksMore = document.querySelector("#ranks-more");
function dailyQuery(round) {
  const params = new URLSearchParams();
  if (round) params.set("round", round);
  const user = practiceRecords?.account?.username;
  const pinned = user && readLocal("opponent:" + user);
  if (pinned) params.set("target", pinned);
  return "?" + params;
}
archiveMore.onclick = async () => {
  const data = dailyData;
  if (!data?.before) return;
  archiveMore.disabled = true;
  try {
    const page = await apiRequest("/api/daily/archive?before=" + encodeURIComponent(data.before));
    if (dailyData !== data) return;
    for (const row of page.pastRounds) {
      if (data.pastRounds.some(r => r.roundId === row.roundId)) continue;
      data.pastRounds.push(row);
      dailyRoundSelect.add(new Option(roundLabel(row.roundId, row.reset), row.roundId));
    }
    data.before = page.before;
    archiveMore.hidden = !page.before;
    archiveMore.textContent = "更早";
    dailyRoundSelect.focus();
  } catch { archiveMore.textContent = "重试"; }
  finally { archiveMore.disabled = false; }
};
ranksMore.onclick = async () => {
  const data = dailyData;
  ranksMore.disabled = true;
  try {
    const page = await apiRequest("/api/daily/ranks?round=" + encodeURIComponent(data.roundId) + "&offset=" + data.leaderboard.length);
    if (dailyData !== data) return;
    data.leaderboard.push(...page.leaderboard);
    renderRanks();
    if (!page.leaderboard.length) ranksMore.hidden = true;
    ranksMore.textContent = "加载更多名次";
  } catch { ranksMore.textContent = "重试加载"; }
  finally { ranksMore.disabled = false; }
};

function rankChange(before, after, label) {
  const delta = before - after;
  return delta ? "较" + label + (delta > 0 ? "上升 " : "下降 ") + Math.abs(delta) + " 名" : "与" + label + "排名持平";
}
const paceElement = document.querySelector("#pace");
let pace = [];
function paceKey(account) { return "practice-pace:" + (account || ""); }
function setPace(account) {
  pace = mode === "daily" ? dailyData?.pace : mode === "practice" ? localJSON(paceKey(account))?.steps : [];
  if (!Array.isArray(pace) || !pace.every(step => Array.isArray(step) && step.every(Number.isFinite))) pace = [];
  paceElement.hidden = !pace.length;
}
function renderPace() {
  if (!pace.length || !["daily", "practice"].includes(mode)) return;
  const elapsed = ROUND_MS - Math.max(0, deadline - Date.now());
  let target = 0;
  for (const [time, points] of pace) {
    if (time > elapsed) break;
    target = points;
  }
  const label = (mode === "practice" ? "本机最佳" : "历史最佳") + "同期 " + target + " · " +
    (score === target ? "持平" : score > target ? "领先 " + (score - target) : "落后 " + (target - score));
  if (paceElement.firstChild.textContent === label) return;
  paceElement.firstChild.textContent = label;
  paceElement.querySelector("i").style.width = score / TOTAL_APPLES * 100 + "%";
  paceElement.querySelector("em").style.left = target / TOTAL_APPLES * 100 + "%";
}

function rememberPace(run) {
  const key = paceKey(run.account);
  if (run.points > (localJSON(key)?.score || 0)) {
    writeLocal(key, JSON.stringify({ score: run.points, steps: run.steps }));
  }
}
