(() => {
  const dialog = document.querySelector("#share-dialog");
  const image = document.querySelector("#share-image");
  const note = document.querySelector("#share-note");
  const text = document.querySelector("#share-text");
  const send = document.querySelector("#send-report");
  const save = document.querySelector("#save-report");
  let file;

  function makeCard({ label, points, clears, peak, rank }) {
    const canvas = document.createElement("canvas");
    canvas.width = 840;
    canvas.height = 960;
    const ctx = canvas.getContext("2d");
    const blue = "#15496c";
    const bg = ctx.createLinearGradient(0, 0, 0, 960);
    bg.addColorStop(0, "#e1f6ff");
    bg.addColorStop(1, "#80c5e8");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 840, 960);
    function box(x, y, w, h, color, radius = 28) {
      ctx.fillStyle = color;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, w, h, radius);
      else ctx.rect(x, y, w, h);
      ctx.fill();
    }
    function line(value, y, size, color = blue, x = 420) {
      ctx.fillStyle = color;
      ctx.font = `bold ${size}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(value, x, y, 738);
    }
    box(40, 57, 760, 802, "#3988b0", 46);
    box(40, 42, 760, 802, "#fffdf1", 46);
    for (const [i, letter] of [..."凑个十"].entries()) {
      const x = 260 + i * 112;
      box(x, 106, 96, 96, "#bb7630", 18);
      box(x, 97, 96, 96, "#ffda70", 18);
      line(letter, 144, 60, "#653b11", x + 48);
    }
    line(label, 258, 36);
    line(points + " 分", 399, 142, "#a55a0e");
    box(131, 511, 578, 22, "#d5eaf4", 11);
    if (points) box(131, 511, 578 * points / TOTAL_APPLES, 22, "#1f88bc", 11);
    const percent = Math.round(points / TOTAL_APPLES * 100);
    line("清除率 " + percent + "%", 577, 34);
    const details = `消除 ${clears} 次` + (peak != null ? `  ·  最高 ${peak} 连击` : "");
    line(details, 658, 37);
    box(110, 721, 620, 82, "#ffdf87", 41);
    line(rank || "你能超过我吗？", 761, 38, "#71440d");
    line("框选数字，凑成 10 就能消除", 905, 32);
    text.value = ["凑个十 · " + label, `${points} / ${TOTAL_APPLES} 分 · 清除率 ${percent}%`,
      details, rank, "你能超过我吗？", location.origin + location.pathname].filter(Boolean).join("\n");
    return canvas;
  }

  function preview(data) {
    const canvas = makeCard(data);
    image.src = save.href = canvas.toDataURL("image/png");
    image.alt = text.value;
    send.hidden = text.hidden = true;
    note.textContent = "长按图片可保存或转发";
    dialog.showModal();
    if (navigator.share && navigator.canShare) {
      const src = image.src;
      canvas.toBlob(blob => {
        if (!blob || src !== image.src) return;
        file = new File([blob], "凑个十战报.png", { type: blob.type });
        send.hidden = !navigator.canShare({ files: [file] });
      });
    }
  }
  document.querySelector("#daily-share").onclick = () => {
    const { attempt, myRank } = dailyData;
    preview({
      label: roundLabel(attempt.roundId, attempt.roundId.length === 10), points: attempt.score,
      clears: attempt.revision, peak: attempt.maxCombo || (attempt.revision ? null : 0),
      rank: myRank ? `${selectedPastRound() ? "本场" : "暂列"}第 ${myRank.rank} 名` : ""
    });
  };
  document.querySelector("#practice-share").onclick = () => preview({
    label: mode === "replay" ? "同图再挑战 · 不计榜" : "自由练习", points: score, clears: practiceClears, peak: maxCombo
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
})();
