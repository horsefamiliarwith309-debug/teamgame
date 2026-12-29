const showTeamReport = (() => {
  const dialog = document.querySelector("#share-dialog");
  const image = document.querySelector("#share-image");
  const note = document.querySelector("#share-note");
  const text = document.querySelector("#share-text");
  const send = document.querySelector("#send-report");
  const save = document.querySelector("#save-report");
  const details = document.querySelector("#report-details");
  const format = document.querySelector("#report-format");
  let file;
  let previewId = 0;
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    previewId++;
    file = null;
    image.removeAttribute("src");
    save.removeAttribute("href");
  });

  function setTextMode(active) {
    image.hidden = active;
    details.hidden = !active;
    format.textContent = active ? "看图片版" : "看文字版";
    note.textContent = active ? "可复制文字或保存战报图片" : "长按图片可保存或转发";
    dialog.scrollTop = 0;
  }
  format.onclick = () => setTextMode(details.hidden);

  function makeCard({ label, points, clears, peak, rank, account, team, url, endless, optimum }) {
    const canvas = document.createElement("canvas");
    canvas.width = 840;
    canvas.height = 1280;
    const ctx = canvas.getContext("2d");
    const blue = "#15496c";
    const bg = ctx.createLinearGradient(0, 0, 0, 1280);
    bg.addColorStop(0, "#e1f6ff");
    bg.addColorStop(1, "#80c5e8");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 840, 1280);
    function box(x, y, w, h, color, radius = 28) {
      ctx.fillStyle = color;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, w, h, radius);
      else ctx.rect(x, y, w, h);
      ctx.fill();
    }
    function line(value, y, size, color = blue, x = 420, width = 700) {
      ctx.fillStyle = color;
      ctx.font = `bold ${size}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(value, x, y, width);
    }
    box(40, 57, 760, 1168, "#3988b0", 46);
    box(40, 42, 760, 1168, "#fffdf1", 46);
    for (const [i, letter] of [..."凑个十"].entries()) {
      const x = 284 + i * 94;
      box(x, 91, 84, 84, "#bb7630", 18);
      box(x, 84, 84, 84, "#ffda70", 18);
      line(letter, 125, 52, "#653b11", x + 42);
    }
    const lines = ["凑个十 · " + label];
    if (team) {
      const { report, leaderboard, total, settled } = team;
      const stats = total + " 人  ·  " + report.rounds + " 场  ·  合计 " + report.points + " 分";
      const period = label + (settled ? "  已结算" : "  进行中");
      line(period, 222, 30);
      box(87, 262, 666, 76, "#ffdf87");
      line(stats, 300, 35, "#71440d");
      lines.push(stats, settled ? "最终排名" : "实时排名");
      details.replaceChildren(rankText("p", "record-note", period), rankText("strong", "", stats));
      const rows = leaderboard.slice(0, 3).map(p => ["第 " + p.rank + " 名", p, p.score + " 分"]);
      const awards = [
        ["单场最高", "peak", " 分"], ["最高连击", "combo", " 连"],
        ["出勤最多", "days", " 天"], ["进步最大", "gain", " 分"], ["发挥最稳", "range", " 分差"]
      ];
      for (const [name, key, unit] of awards) {
        const award = report.awards[key];
        if (award) rows.push([name, award, (key === "gain" ? "+" : "") + award.value + unit]);
      }
      const gap = Math.min(88, 510 / rows.length);
      rows.forEach(([name, player, value], i) => {
        const y = 391 + i * gap;
        if (i % 2 === 0) box(78, y - 29, 684, 58, "#e5f4fb", 14);
        const who = player.avatar + " " + player.nickname + (player.tied > 1 ? " 等" + player.tied + "人" : "");
        line(name, y, 30, blue, 172, 166);
        line(who, y, 31, blue, 430, 326);
        line(value, y, 31, "#97520b", 675, 144);
        lines.push([name, who, value].join("  "));
        const row = rankText("div", "record-line", "");
        row.append(rankText("b", "", name), rankText("span", "", who), rankText("strong", "", value));
        details.append(row);
      });
      const days = team.month ? "十五" : "五";
      line("累计排名取最佳" + days + "天 · 团队总分含全部得分场次", 922, 26);
      const rules = "排名取最佳" + days + "天，团队总分含全部得分场次。进步看首末两个得分日的最高分涨幅，稳定看至少三天的日最高分差距。";
      lines.push(rules);
      details.append(rankText("p", "record-note", rules));
    } else {
      const who = account ? account.avatar + " " + account.username : "🎮 游客";
      line(label, 238, 34);
      line(who, 336, 48, blue, 420, 648);
      if (account?.title) line("✦  " + account.title + "  ✦", 402, 32, "#94510e");
      line(points + " 分", 540, 142, "#a55a0e");
      box(131, 650, 578, 22, "#d5eaf4", 11);
      const maximum = optimum || TOTAL_APPLES;
      if (points) box(131, 650, endless ? 578 : 578 * points / maximum, 22, "#1f88bc", 11);
      const ratio = optimum ? "达成率 " + percentOfOptimum(points, optimum) : "清除率 " + Math.round(points / maximum * 100) + "%";
      line(endless ? "无尽补数 · 累计消除" : ratio, 721, 34);
      const stats = "消除 " + clears + " 次" + (peak != null ? "  ·  最高 " + peak + " 连击" : "");
      line(stats, 789, 37);
      box(110, 854, 620, 82, "#ffdf87", 41);
      line(rank || "你能超过我吗？", 895, 38, "#71440d");
      lines.push(who, account?.title, endless ? points + " 分" : points + " / " + maximum + " 分 · " + ratio, stats, rank, "你能超过我吗？");
    }
    if (typeof qrcode === "function") {
      const qr = qrcode(0, "M");
      qr.addData(url);
      qr.make();
      const count = qr.getModuleCount();
      const size = Math.floor(224 / (count + 8));
      const offset = Math.floor((224 - size * count) / 2);
      ctx.fillStyle = "#fff";
      ctx.fillRect(510, 968, 224, 224);
      ctx.fillStyle = "#102b3e";
      for (let r = 0; r < count; r++) {
        for (let c = 0; c < count; c++) {
          if (qr.isDark(r, c)) ctx.fillRect(510 + offset + c * size, 968 + offset + r * size, size, size);
        }
      }
      line(team ? "扫码查看完整排名" : "扫码来挑战", 1052, 38, blue, 282, 395);
      line(team ? (team.month ? "月度赛季 · 赛季战报" : "本周累计 · 团队周报") : "框选数字，凑成 10", 1117, 30, blue, 282);
    } else {
      line(url, 1080, 27);
    }
    text.value = [...lines.filter(Boolean), url].join("\n");
    return canvas;
  }

  function preview(data) {
    const canvas = makeCard(data);
    document.querySelector("#share-title").textContent = data.team ? (data.team.month ? "赛季战报" : "团队周报") : "分享战报";
    save.download = data.team?.month ? "凑个十月赛-" + data.team.month + ".png" : data.team ? "凑个十周报-" + data.team.week + ".png" : "凑个十战报.png";
    if (data.account || (data.team && (practiceRecords?.account || dailyData?.account))) countActivity(data.team ? "report" : "card");
    const id = ++previewId;
    image.alt = text.value;
    send.hidden = text.hidden = true;
    image.hidden = details.hidden = save.hidden = format.hidden = true;
    note.textContent = "正在生成图片…";
    dialog.showModal();
    dialog.scrollTop = 0;
    const active = () => id === previewId && dialog.open;
    function ready(url) {
      if (!active()) return;
      image.src = save.href = url;
      save.hidden = false;
      format.hidden = !data.team;
      setTextMode(false);
    }
    // Encode once off the main interaction path. Keep a data URL for long-press
    // saving in embedded browsers, and reuse the PNG blob for native sharing.
    function fallback() {
      if (active()) ready(canvas.toDataURL("image/png"));
    }
    if (!canvas.toBlob) return fallback();
    canvas.toBlob(blob => {
      if (!active()) return;
      if (!blob) return fallback();
      const reader = new FileReader();
      reader.onerror = fallback;
      reader.onload = () => {
        if (!active()) return;
        ready(reader.result);
        if (navigator.share && navigator.canShare) {
          file = new File([blob], save.download, { type: blob.type });
          send.hidden = !navigator.canShare({ files: [file] });
        }
      };
      reader.readAsDataURL(blob);
    }, "image/png");
  }
  const anonymous = { username: "匿名玩家", avatar: "🎭" };
  const home = location.origin + location.pathname;
  document.querySelector("#daily-share").onclick = () => {
    const { attempt, myRank } = dailyData;
    preview({
      account: attempt.anonymous ? anonymous : dailyData.account, url: home + "?daily=1&round=" + encodeURIComponent(attempt.roundId),
      label: roundLabel(attempt.roundId, attempt.roundId.length === 10), points: attempt.score,
      clears: attempt.revision, peak: attempt.maxCombo || (attempt.revision ? null : 0),
      rank: myRank ? `${selectedPastRound() ? "本场" : "暂列"}第 ${myRank.rank} 名` : ""
    });
  };
  document.querySelector("#practice-share").onclick = () => preview({
    account: isAnonymousReplay() ? anonymous : mode === "replay" ? dailyData.account : practiceRecords?.account,
    url: home,
    endless: mode === "endless", optimum: mode === "special" && weeklyGame.optimum,
    label: mode === "special" && weeklyGame.past ? "往期试玩 · 不计榜" : extraModes[mode]?.name || (mode === "replay" ? "同图再挑战 · 不计榜" : "自由练习"), points: score, clears: practiceClears, peak: maxCombo
  });
  document.querySelector("#copy-report").onclick = async () => {
    try {
      await navigator.clipboard.writeText(text.value);
      note.textContent = "战报文字已复制";
    } catch {
      text.hidden = false;
      text.focus();
      text.select();
      note.textContent = "请长按选中的文字复制";
    }
  };
  send.onclick = async () => {
    try { await navigator.share({ files: [file] }); }
    catch (error) {
      if (error.name !== "AbortError") note.textContent = "请长按图片保存后分享";
    }
  };
  return (team, end) => preview({
    team, label: team.month ? "赛季战报 · " + team.month.slice(0, 7) : "团队周报 · " + team.week + " 至 " + end.slice(5), url: home + (team.month ? "?month=" + team.month : "?week=" + team.week)
  });
})();
