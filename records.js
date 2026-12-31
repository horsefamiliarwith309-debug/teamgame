(() => {
  const dialog = document.querySelector("#records-dialog");
  const content = document.querySelector("#records-content");
  const title = document.querySelector("#records-title");
  const center = document.querySelector("#center-tools");
  const login = document.querySelector("#center-login");
  login.onclick = () => { dialog.close(); openPracticeLogin("personal"); };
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

  function growthChart(data) {
    const box = rankText("div", "growth-chart", "");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 310 130");
    svg.setAttribute("aria-hidden", "true");
    function add(type, attrs) {
      const node = document.createElementNS(svg.namespaceURI, type);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
      svg.append(node);
      return node;
    }
    const dates = Array.from({ length: 30 }, (_, i) => dateAt(data.from, i));
    const x = day => 30 + 9.35 * dates.indexOf(day);
    const y = points => 108 - points * 0.6;
    for (const n of [0, 100, 160]) {
      add("line", { x1: 30, x2: 301, y1: y(n), y2: y(n), stroke: "#b4d2e5", "stroke-dasharray": "3 3" });
      add("text", { x: 2, y: y(n) + 4 }).textContent = n;
    }
    const rows = data.daily.slice().reverse();
    add("polyline", { points: rows.map(r => x(r.date) + "," + y(r.best)).join(" "), fill: "none", stroke: "#217bad", "stroke-width": 2 });
    for (const row of rows) add("circle", { cx: x(row.date), cy: y(row.best), r: 3, fill: "#217bad" });
    for (const i of [0, 10, 20, 29]) {
      add("text", { x: Math.min(289, x(dates[i])), y: 126, "text-anchor": "middle" }).textContent = label(dates[i]);
    }
    const focus = add("circle", { r: 5, fill: "#f09b18", stroke: "white", "stroke-width": 1.5 });
    const output = rankText("strong", "", "");
    const range = document.createElement("input");
    range.type = "range";
    range.min = 0;
    range.max = 29;
    range.setAttribute("aria-label", "按日期查看最高分");
    range.value = rows.length ? dates.indexOf(rows.at(-1).date) : 29;
    range.oninput = () => {
      const day = dates[range.value];
      const row = rows.find(item => item.date === day);
      focus.setAttribute("cx", x(day));
      focus.setAttribute("cy", row ? y(row.best) : -10);
      output.textContent = label(day) + " · " + (row ? row.best + " 分" : "未参赛");
      range.setAttribute("aria-valuetext", output.textContent);
    };
    range.oninput();
    box.append(output, svg, range);
    return box;
  }

  async function showGrowth(panel) {
    const pending = note("正在读取成长记录…");
    panel.append(pending);
    try {
      const data = await apiRequest("/api/daily/growth");
      if (!pending.isConnected) return;
      const { games, centuries, streak, speed, bestRank, segments, samples, champion } = data;
      if (champion) panel.append(rankText("p", "season-medal", "🏆 月度冠军 · 本月有效"));
      panel.append(metrics([["连续参赛", streak + " 天"], ["历史最佳名次", bestRank ? "第 " + bestRank + " 名" : "—"],
        ["平均速度", speed == null ? "—" : speed + " 格/秒"]]),
        note(games ? "近 " + games + " 场有 " + centuries + " 场达 100 分，达标率 " + Math.round(centuries * 100 / games) + "%。名次按已结束场次统计。" : "完成每日挑战后，这里会记录你的进步。"),
        rankText("h3", "", "近 30 天 · 每日最高分"), growthChart(data),
        rankText("h3", "", "哪段时间得分最多？"));
      if (samples) {
        const peak = Math.max(...segments);
        for (const [i, n] of segments.entries()) {
          const bar = document.createElement("progress");
          bar.value = n;
          bar.max = peak || 1;
          const row = rankText("div", "record-line", "");
          row.append(rankText("span", "", ["前", "中", "后"][i] + " 30 秒"), bar, rankText("strong", "", n + " 分"));
          if (n === peak) row.classList.add("peak-segment");
          panel.append(row);
        }
        panel.append(note("分段为近 30 天 " + samples + " 场有效录像的平均得分，按服务器确认时间统计。"));
      } else panel.append(note("有完整消除录像后即可查看分段表现。"));
      panel.append(note("速度按近 30 天每日挑战总得分和总用时计算。"), rankText("h3", "", "首次达成"));
      for (const row of data.milestones) {
        const line = rankText("div", "record-line", "");
        line.append(rankText("span", "", (row.date ? "🏅 " : "") + row.score + " 分"), rankText("strong", "", row.date || "未达成"));
        panel.append(line);
      }
      pending.remove();
    } catch {
      if (pending.isConnected) pending.replaceWith(action("重新加载成长记录", () => { panel.replaceChildren(); showGrowth(panel); }));
    }
  }

  function showPersonal({ account, today, daily, practice, achievements }) {
    const tabs = rankText("div", "rank-switcher personal-tabs", "");
    const panel = document.createElement("div");
    const player = rankText("h3", "player-name", "");
    function updateName() {
      player.textContent = account ? [account.avatar, account.username, account.title].filter(Boolean).join("  ") : "本机练习纪录";
    }
    updateName();
    center.querySelector(".player-name")?.remove();
    center.prepend(player);
    center.hidden = false;
    center.querySelector("span").textContent = "";
    login.hidden = Boolean(account);
    accountLogout.hidden = !account;
    content.append(tabs, panel);
    if (!account) {
      const recent = Object.entries(guestPracticeDays()).sort().reverse().map(([day, score]) => ({ day, score }));
      const values = recent.filter(row => row.day >= dateAt(today, -6));
      practice = { best: localHistoryBest, recent, days: recent.length,
        average: values.length ? Math.round(values.reduce((sum, r) => sum + r.score, 0) * 10 / values.length) / 10 : null };
    }
    function showTitles() {
      markTitlesRead(account.username, achievements);
      tabs.lastChild.classList.remove("unread");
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
      if (account && button === tabs.children[2]) return showGrowth(panel);
      const data = challenge || titles ? daily : practice;
      if (!data) {
        panel.append(note(titles ? "登录后可解锁成就，佩戴称号上榜。" : "登录后可查看每日挑战成绩和累计夺冠次数。"));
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
        const line = rankText(challenge ? "button" : "div", "record-line", "");
        if (challenge) {
          line.type = "button";
          line.onclick = () => {
            dialog.close();
            openDaily({ roundId: row.roundId });
            window.scrollTo(0, 0);
          };
        }
        line.append(rankText("span", "", challenge ? roundLabel(row.roundId, row.roundId.length === 10) + (row.anonymous ? " · 匿名" : "") : row.day));
        if (challenge) line.append(rankText("small", "", row.combo ? row.combo + " 连击" : "—"));
        line.append(rankText("strong", "", row.score + " 分"));
        panel.append(line);
      }
    }
    for (const name of ["每日挑战", "自由练习", ...(account ? ["成长"] : []), "成就称号"]) {
      const button = rankText("button", "", name);
      button.onclick = () => select(button, button === tabs.firstChild);
      tabs.append(button);
    }
    if (account) {
      titleNotice({ account, achievements });
      tabs.lastChild.classList.toggle("unread", titleEntry.classList.contains("unread"));
    }
    tabs.children[account ? 0 : 1].click();
  }

  function showStandings(data) {
    const monthly = !!data.month;
    const { settled, leaderboard, total, mine } = data;
    const startDate = data.month || data.week;
    const periods = data.months || data.weeks;
    const view = monthly ? "season" : "weekly";
    const tabs = rankText("div", "rank-switcher period-tabs", "");
    for (const [key, label] of [["weekly", "本周累计"], ["season", "月度赛季"]]) {
      const button = action(label, () => open(key), "");
      button.setAttribute("aria-pressed", key === view);
      tabs.append(button);
    }
    content.append(tabs);
    const picker = document.createElement("select");
    picker.setAttribute("aria-label", monthly ? "选择赛季" : "选择周次");
    for (const start of periods) {
      const label = monthly ? (start === periods[0] ? "本月 · " : "") + start.slice(0, 7) + " 赛季"
        : (start === periods[0] ? "本周 · " : "") + start + " 至 " + dateAt(start, 6);
      picker.add(new Option(label, start));
    }
    picker.value = startDate;
    picker.onchange = () => open(view, picker.value);
    content.append(picker, note(monthly
      ? "北京时间每月 1 日开赛。取每日挑战最高的 " + data.limit + " 天。总分相同比单日最高，仍相同则并列。冠军下月获限时称号，匿名参赛者仅自己可见。"
      : "北京时间周一开赛。每日挑战取当天最高分，累计最好的 5 天。同分比较单日最高，仍相同则并列。"));
    if (total) {
      const report = rankText("button", "daily-action weekly-report", monthly ? (settled ? "查看赛季战报" : "预览赛季战报") : "查看团队周报");
      report.onclick = () => showTeamReport(data, data.end || dateAt(startDate, 6));
      content.append(report);
    }
    if (mine) {
      const hero = rankText("section", "week-me", "");
      hero.append(rankText("strong", "", "计分明细"),
        rankText("span", "", "已计 " + Object.keys(mine.picks).length + "/" + (data.limit || 5) + " 天"));
      if (monthly) {
        const days = rankText("details", "season-picks", "");
        days.append(rankText("summary", "", "查看计分日"));
        for (const [day, points] of Object.entries(mine.picks).sort()) days.append(rankText("span", "", label(day) + " · " + points + " 分"));
        hero.append(days);
      } else hero.append(chart(startDate, mine.picks));
      content.append(hero);
      if (mine.goal) content.append(note(goalText(mine.goal) + "，按当前排名估算。"));
    }
    content.append(rankText("h3", "", (settled ? "最终排名" : "实时排名") + " · " + total + " 人"));
    const list = rankText("ol", "rank-list", "");
    if (mine) content.append(rankText("div", "pinned-rank", rankLabel(mine)));
    function addRow(row) {
      const entry = rankEntry(row, false, true);
      if (row.rank === 1) entry.querySelector(".rank-place").textContent = "🥇";
      entry.insertBefore(rankText("small", "", row.days + " 天"), entry.lastChild);
      entry.classList.add("weekly-row");
      list.append(entry);
    }
    leaderboard.forEach(addRow);
    content.append(leaderboard.length ? list : note("本期还没有得分，完成每日挑战即可上榜。"));
    if (total > leaderboard.length) {
      const more = action("加载更多名次", async () => {
        more.disabled = true;
        try {
          const page = await apiRequest("/api/daily/" + view + (monthly ? "?month=" : "?week=") + startDate + "&offset=" + list.childElementCount);
          if ((page.month || page.week) !== startDate || !list.isConnected) return;
          page.leaderboard.forEach(addRow);
          more.hidden = list.childElementCount >= page.total || !page.leaderboard.length;
          more.textContent = "加载更多名次";
        } catch { more.textContent = "重试加载"; }
        finally { more.disabled = false; }
      }, "text-button");
      content.append(more);
    }
  }

  async function open(view, week) {
    const id = ++generation;
    center.hidden = true;
    title.textContent = { weekly: "本周累计", season: "月度赛季", personal: "个人中心", overview: "运营数据概览" }[view];
    content.replaceChildren(note("正在加载…"));
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    try {
      const result = await apiRequest(view === "overview" ? "/api/admin/overview" : "/api/daily/" + view + (week ? (view === "season" ? "?month=" : "?week=") + week : ""));
      if (id !== generation) return;
      content.replaceChildren();
      if (view === "overview") showOverview(result);
      else if (view === "weekly" || view === "season") showStandings(result);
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
  const week = initialPage.get("week");
  const month = initialPage.get("month");
  if (!initialPage.has("daily") && /^\d{4}-\d{2}-01$/.test(month)) open("season", month);
  else if (!initialPage.has("daily") && /^\d{4}-\d{2}-\d{2}$/.test(week)) open("weekly", week);
})();
