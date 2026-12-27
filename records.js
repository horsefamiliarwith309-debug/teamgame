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

  function chart(start, days, accent, scale = TOTAL_APPLES) {
    const bars = rankText("div", "trend", "");
    for (let i = 0; i < 7; i++) {
      const day = dateAt(start, i);
      const value = days[day];
      const column = document.createElement("div");
      const bar = document.createElement("i");
      bar.style.height = value ? Math.ceil(value * 80 / scale) + "px" : "2px";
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

  function showOverview({ today, accounts, daily, scores, active, returning, trend, events }) {
    const week = dateAt(today, -6);
    const days = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [dateAt(week, i), 0]));
    const rate = (count, total) => total ? Math.round(count / total * 100) + "%" : "—";
    content.append(note(today + " · 北京时间 · 仅管理员可见"),
      metrics([["注册总数", accounts.total], ["今日新注册", accounts.joined], ["今日活跃", trend[today] || 0],
        ["七日活跃", active], ["多日活跃", returning], ["多日占比", rate(returning, active)]]),
      rankText("h3", "", "近七天 · 每日活跃人数"),
      chart(week, { ...days, ...trend }, today, Math.max(1, ...Object.values(trend))),
      note("按账号去重，参加挑战或有练习成绩即计入活跃。多日活跃指近七天参与至少两天。"),
      rankText("h3", "", "今日挑战"),
      metrics([["参与人数", daily.players], ["上午场人数", daily.morning], ["下午场人数", daily.afternoon],
        ["完赛 / 开局", daily.finished + " / " + daily.attempts], ["场均得分", scores.average], ["最高得分", scores.best]]),
      note("完赛含到时结算，剔除已排除的场次。"),
      rankText("h3", "", "完赛分布 · 场次"));
    for (const [label, count] of [["0–59 分", scores.low], ["60–99 分", scores.middle],
        ["100–119 分", scores.high], ["120 分以上", scores.expert]]) {
      const row = rankText("div", "record-line", "");
      const bar = document.createElement("progress");
      bar.value = count;
      bar.max = daily.finished || 1;
      row.append(rankText("span", "", label), bar, rankText("strong", "", count));
      content.append(row);
    }
    content.append(rankText("h3", "", "今日战报与弱网同步"),
      metrics([["战报预览", events.card || 0], ["周报预览", events.report || 0], ["重试恢复", events.retry || 0]]),
      note("结算仍有未同步分数 " + (events.gap || 0) + " 次。仅统计登录后成功上报的事件。预览不代表已转发。新增注册和事件从本版上线起记录。"));
  }

  function showPersonal({ account, today, daily, practice, achievements }) {
    const tabs = rankText("div", "rank-switcher personal-tabs", "");
    const panel = document.createElement("div");
    const player = rankText("h3", "player-name", "");
    function updateName() {
      player.textContent = account ? [account.avatar, account.username, account.title].filter(Boolean).join("  ") : "本机练习纪录";
    }
    updateName();
    content.append(player, tabs, panel);
    if (!account) {
      const recent = Object.entries(guestPracticeDays()).sort().reverse().map(([day, score]) => ({ day, score }));
      const values = recent.filter(row => row.day >= dateAt(today, -6));
      practice = { best: localHistoryBest, recent, days: recent.length,
        average: values.length ? Math.round(values.reduce((sum, r) => sum + r.score, 0) * 10 / values.length) / 10 : null };
    }
    function showTitles() {
      markTitlesRead(account.username, achievements);
      const unlocked = achievements.filter(a => a.earned).length;
      const message = note("已解锁 " + unlocked + " / " + achievements.length + " · 点已佩戴的称号可卸下");
      const list = rankText("div", "achievements", "");
      panel.append(message, list, note("除练习天数外，均按已完赛的每日挑战统计。夺冠需至少两人得分，换场后结算。"));
      for (const item of achievements) {
        const wearing = account.title === item.name;
        const row = rankText("button", "achievement", "");
        row.setAttribute("aria-pressed", wearing);
        row.disabled = !item.earned && !wearing;
        const info = document.createElement("span");
        info.append(rankText("strong", "", item.name),
          rankText("small", "", item.label + " · " + item.progress + "/" + item.target));
        row.append(rankText("span", "", item.icon), info,
          rankText("b", "", wearing ? "已佩戴" : item.earned ? "佩戴" : "未解锁"));
        row.onclick = async () => {
          list.inert = tabs.inert = true;
          try {
            const result = await apiRequest("/api/daily/title", { title: wearing ? null : item.name });
            account.title = result.title;
            updateName();
            if (practiceRecords?.account) practiceRecords.account.title = result.title;
            if (dailyData?.account) {
              dailyData.account.title = result.title;
              for (const entry of dailyData.leaderboard) if (entry.isMe && !entry.anonymous) entry.title = result.title;
              honors = honorsRequest = null;
              if (status === "daily-menu") showRank(rankBoard);
            }
            const offset = dialog.scrollTop;
            panel.replaceChildren();
            showTitles();
            dialog.scrollTop = offset;
          } catch (error) {
            message.textContent = error.status ? error.message : "称号保存失败，请重试。";
            message.scrollIntoView({ block: "center" });
          } finally { list.inert = tabs.inert = false; }
        };
        list.append(row);
      }
    }
    function select(button, challenge) {
      for (const tab of tabs.children) tab.setAttribute("aria-pressed", tab === button);
      panel.replaceChildren();
      const titles = button === tabs.lastChild;
      if (titles && account) return showTitles();
      const data = challenge || titles ? daily : practice;
      if (!data) {
        panel.append(note(titles ? "登录后可解锁成就，佩戴称号上榜。" : "登录后可查看每日挑战成绩和累计夺冠次数。"));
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
        line.append(rankText("span", "", challenge ? roundLabel(row.roundId, row.roundId.length === 10) + (row.anonymous ? " · 匿名" : "") : row.day));
        if (challenge) line.append(rankText("small", "", row.combo ? row.combo + " 连击" : "—"));
        line.append(rankText("strong", "", row.score + " 分"));
        panel.append(line);
      }
    }
    for (const name of ["每日挑战", "自由练习", "成就称号"]) {
      const button = rankText("button", "", name);
      button.onclick = () => select(button, button === tabs.firstChild);
      tabs.append(button);
    }
    tabs.children[account ? 0 : 1].click();
  }

  function showWeekly(data) {
    const { week, weeks, settled, leaderboard, total, mine } = data;
    const picker = document.createElement("select");
    picker.setAttribute("aria-label", "选择周次");
    for (const start of weeks) {
      picker.add(new Option((start === weeks[0] ? "本周 · " : "") + start + " 至 " + dateAt(start, 6), start));
    }
    picker.value = week;
    picker.onchange = () => open("weekly", picker.value);
    content.append(picker, note("北京时间周一开赛。每日挑战取当天最高分，累计最好的 5 天。同分比较单日最高，仍相同则并列。"));
    if (total) {
      const report = rankText("button", "daily-action weekly-report", "查看团队周报");
      report.onclick = () => showTeamReport(data, dateAt(week, 6));
      content.append(report);
    }
    if (mine) {
      const hero = rankText("section", "week-me", "");
      hero.append(rankText("strong", "", `我排第 ${mine.rank} 名 · ${mine.score} 分`),
        rankText("span", "", `已计 ${Object.keys(mine.picks).length}/5 天`), chart(week, mine.picks));
      content.append(hero);
      if (mine.goal) content.append(note(goalText(mine.goal) + "，按当前排名估算。"));
    }
    content.append(rankText("h3", "", (settled ? "最终排名" : "实时排名") + " · " + total + " 人"));
    const list = rankText("ol", "rank-list", "");
    function addRow(row) {
      const entry = rankEntry(row, false, true);
      if (row.rank === 1) entry.querySelector(".rank-place").textContent = "🥇";
      entry.insertBefore(rankText("small", "", row.days + " 天"), entry.lastChild);
      entry.classList.add("weekly-row");
      list.append(entry);
    }
    leaderboard.forEach(addRow);
    content.append(leaderboard.length ? list : note("本周还没有得分，完成每日挑战即可上榜。"));
    if (total > leaderboard.length) {
      const more = action("加载更多名次", async () => {
        more.disabled = true;
        try {
          const page = await apiRequest("/api/daily/weekly?week=" + week + "&offset=" + list.childElementCount);
          if (page.week !== week || !list.isConnected) return;
          page.leaderboard.forEach(addRow);
          more.hidden = list.childElementCount >= page.total || !page.leaderboard.length;
          more.textContent = "加载更多名次";
        } catch { more.textContent = "重试加载"; }
        finally { more.disabled = false; }
      }, "text-button");
      content.append(more);
    }
  }

  async function open(view, week, titles = false) {
    const id = ++generation;
    title.textContent = { weekly: "本周累计", personal: "我的战绩", overview: "运营数据概览" }[view];
    content.replaceChildren(note("正在加载…"));
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    try {
      const result = await apiRequest(view === "overview" ? "/api/admin/overview" : "/api/daily/" + view + (week ? "?week=" + week : ""));
      if (id !== generation) return;
      content.replaceChildren();
      if (view === "overview") showOverview(result);
      else if (view === "weekly") showWeekly(result);
      else {
        showPersonal(result);
        if (titles) content.querySelector(".personal-tabs").lastChild.click();
      }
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
  document.querySelector("#titles-open").onclick = () => open("personal", null, true);
  const week = initialPage.get("week");
  if (!initialPage.has("daily") && /^\d{4}-\d{2}-\d{2}$/.test(week)) open("weekly", week);
})();
