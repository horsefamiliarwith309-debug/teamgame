(() => {
  const dialog = document.querySelector("#records-dialog");
  const content = document.querySelector("#records-content");
  const title = document.querySelector("#records-title");
  let generation = 0;

  function dateAt(day, offset) {
    return new Date(Date.parse(day) + offset * 86400000).toISOString().slice(0, 10);
  }
  function label(day) { return day.slice(5).replace("-", "/"); }
  function note(message) { return rankText("p", "record-note", message); }

  function chart(start, days, accent) {
    const bars = rankText("div", "trend", "");
    for (let i = 0; i < 7; i++) {
      const day = dateAt(start, i);
      const value = days[day];
      const column = document.createElement("div");
      const bar = document.createElement("i");
      bar.style.height = value ? Math.ceil(value * 0.5) + "px" : "2px";
      if (value == null) bar.className = "missing";
      if (day === accent) column.className = "today";
      column.append(rankText("strong", "", value ?? "—"), bar, rankText("span", "", label(day)));
      bars.append(column);
    }
    return bars;
  }

  function metrics(items) {
    const grid = rankText("dl", "summary-stats record-stats", "");
    for (const [key, value] of items) {
      const box = document.createElement("div");
      box.append(rankText("dt", "summary-label", key), rankText("dd", "summary-value", value ?? "—"));
      grid.append(box);
    }
    return grid;
  }

  function showPersonal({ account, today, daily, practice }) {
    const tabs = rankText("div", "rank-switcher practice-switcher", "");
    const panel = document.createElement("div");
    content.append(rankText("h3", "player-name", account ? account.avatar + " " + account.username : "本机练习纪录"), tabs, panel);
    if (!account) {
      const recent = Object.entries(guestPracticeDays()).sort().reverse().map(([day, score]) => ({ day, score }));
      const values = recent.filter(row => row.day >= dateAt(today, -6));
      practice = { best: localHistoryBest, recent, days: recent.length,
        average: values.length ? Math.round(values.reduce((sum, r) => sum + r.score, 0) * 10 / values.length) / 10 : null };
    }
    function select(button, challenge) {
      for (const tab of tabs.children) tab.setAttribute("aria-pressed", tab === button);
      panel.replaceChildren();
      const data = challenge ? daily : practice;
      if (!data) {
        panel.append(note("登录后可查看每日挑战成绩和累计夺冠次数。"));
        const login = rankText("button", "daily-action", "前往登录");
        login.onclick = () => { dialog.close(); openDaily(); };
        panel.append(login);
        return;
      }
      const stats = [["历史最高", data.best ?? "—"], [challenge ? "近7日场均" : "7日均值", data.average],
        [challenge ? "参赛天数" : account ? "练习天数" : "已记录天数", data.days]];
      if (challenge) stats.push(["最高连击", data.combo || "—"], ["完赛场次", data.rounds], ["累计夺冠", data.wins]);
      panel.append(metrics(stats));
      const days = {};
      for (const row of data.recent) {
        const day = row.day ?? row.roundId.slice(0, 10);
        days[day] = Math.max(days[day] ?? 0, row.score);
      }
      panel.append(rankText("h3", "", "近七天 · 每日最高分"), chart(dateAt(today, -6), days, today),
        note(challenge ? "场均按近七天已完赛的挑战计算。" : "均值按近七天有成绩的每日最高分计算。" + (account ? "" : "本机保留最近 14 个练习日。")));
      if (!data.recent.length) {
        panel.append(note(challenge ? "还没有完赛记录" : "还没有练习记录"));
        return;
      }
      panel.append(rankText("h3", "", challenge ? "最近挑战" : "练习日最佳"));
      for (const row of data.recent) {
        const line = rankText("div", "record-line", "");
        line.append(rankText("span", "", challenge ? roundLabel(row.roundId, row.roundId.length === 10) : row.day));
        if (challenge) line.append(rankText("small", "", row.combo ? row.combo + " 连击" : "—"));
        line.append(rankText("strong", "", row.score + " 分"));
        panel.append(line);
      }
    }
    for (const name of ["每日挑战", "自由练习"]) {
      const button = rankText("button", "", name);
      button.onclick = () => select(button, button === tabs.firstChild);
      tabs.append(button);
    }
    (account ? tabs.firstChild : tabs.lastChild).click();
  }

  function showWeekly({ week, weeks, settled, leaderboard, total, mine }) {
    const picker = document.createElement("select");
    picker.setAttribute("aria-label", "选择周次");
    for (const start of weeks) {
      picker.add(new Option((start === weeks[0] ? "本周 · " : "") + start + " 至 " + dateAt(start, 6), start));
    }
    picker.value = week;
    picker.onchange = () => open("weekly", picker.value);
    content.append(picker, note("北京时间周一开赛。每日挑战取当天最高分，累计最好的 5 天。同分比较单日最高，仍相同则并列。"));
    if (mine) {
      const hero = rankText("section", "week-me", "");
      hero.append(rankText("strong", "", `我排第 ${mine.rank} 名 · ${mine.score} 分`),
        rankText("span", "", `已计 ${Object.keys(mine.picks).length}/5 天`), chart(week, mine.picks));
      content.append(hero);
      if (mine.goal) content.append(note(goalText(mine.goal) + "，按当前排名估算。"));
    }
    content.append(rankText("h3", "", (settled ? "最终排名" : "实时排名") + " · " + total + " 人" + (total > 50 ? "（前 50 名）" : "")));
    const list = rankText("ol", "rank-list", "");
    for (const row of leaderboard) {
      const entry = rankEntry(row, false, true);
      if (row.rank === 1) entry.querySelector(".rank-place").textContent = "🥇";
      entry.insertBefore(rankText("small", "", row.days + " 天"), entry.lastChild);
      entry.classList.add("weekly-row");
      list.append(entry);
    }
    content.append(leaderboard.length ? list : note("本周还没有得分，完成每日挑战即可上榜。"));
  }

  async function open(view, week) {
    const id = ++generation;
    title.textContent = view === "weekly" ? "团队周榜" : "我的战绩";
    content.replaceChildren(note("正在加载…"));
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    try {
      const result = await apiRequest("/api/daily/" + view + (week ? "?week=" + week : ""));
      if (id !== generation) return;
      content.replaceChildren();
      if (view === "weekly") showWeekly(result);
      else showPersonal(result);
    } catch {
      if (id !== generation) return;
      if (view === "personal" && !practiceRecords?.account) {
        content.replaceChildren(note("服务器暂时无法连接，仅展示本机练习。"));
        showPersonal({ today: practiceDay(), account: null });
        return;
      }
      const retry = rankText("button", "daily-action", "重新加载");
      retry.onclick = () => open(view, week);
      content.replaceChildren(note("暂时无法获取记录，请检查网络。"), retry);
    }
  }
  for (const button of document.querySelectorAll("[data-record]")) {
    button.onclick = () => open(button.dataset.record);
  }
})();
