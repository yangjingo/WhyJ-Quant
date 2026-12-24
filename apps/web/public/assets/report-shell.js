// Trusted transport shell, never an application capability. No Host token is received.
(() => {
  const frame = document.getElementById("report");
  const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'";
  let blobUrl, currentId;
  const send = (status, detail) => parent.postMessage({ type: "report-preview-status", id: currentId, status, detail }, location.origin);
  window.addEventListener("securitypolicyviolation", event => {
    if (currentId && event.effectiveDirective === "frame-src") send("blocked", "报告尝试跳转到预览边界以外，已阻止。可以重新打开报告。");
  });
  window.addEventListener("message", event => {
    if (event.source !== parent || event.origin !== location.origin) return;
    const value = event.data;
    if (value?.type === "report-shell-language") {
      if ((value.language === "en" || value.language === "zh-CN") && typeof value.title === "string" &&
        typeof value.bodyTitle === "string" && value.title.length <= 160 && value.bodyTitle.length <= 160) {
        document.documentElement.lang = value.language;
        document.title = value.title;
        frame.title = value.bodyTitle;
      }
      return;
    }
    if (!value || value.type !== "render-report" || typeof value.id !== "string" || value.id.length > 160
      || typeof value.html !== "string" || value.html.length > 8 * 1024 * 1024) return;
    currentId = value.id;
    try {
      // Parse inside the shell's restrictive CSP. Parsing untrusted markup in the
      // application document can itself initiate subresource requests.
      const doc = new DOMParser().parseFromString(value.html, "text/html");
      for (const element of doc.querySelectorAll("base,link,meta[http-equiv],iframe,frame,object,embed,script[src]")) element.remove();
      const csp = doc.createElement("meta"); csp.httpEquiv = "Content-Security-Policy"; csp.content = policy;
      doc.head.prepend(csp);
      const charts = doc.createElement("script");
      charts.textContent = "(" + installReportPlots + ")()";
      csp.after(charts);
      const html = "<!doctype html>" + doc.documentElement.outerHTML;
      const next = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
      const previous = blobUrl; blobUrl = next;
      frame.onload = () => { if (frame.src === next) send("ready"); };
      frame.src = next;
      if (previous) URL.revokeObjectURL(previous);
    } catch { send("error", "报告无法在隔离视图中打开，原始下载仍可用。"); }
  });
  window.addEventListener("pagehide", () => { if (blobUrl) URL.revokeObjectURL(blobUrl); });
  parent.postMessage({ type: "report-preview-shell-ready" }, location.origin);
})();

// Runs only in the opaque report frame. Archived WhyJ templates supply their own
// calculated series and call these two entry points on load, tab and theme changes.
function installReportPlots() {
  const instances = new WeakMap();
  window.echarts = {
    getInstanceByDom: target => instances.get(target),
    init(target) {
      const chart = { setOption(option) {
        try { chart.resize = mount(target, option); chart.resize(); }
        catch { target.textContent = "图表无法预览，请查看原始记录。"; chart.resize = () => {}; }
      } };
      instances.set(target, chart);
      return chart;
    },
  };

  function mount(target, { series, xAxis, yAxis, radar, dataZoom }) {
    const bars = yAxis?.type === "category", candle = series[0].type === "candlestick";
    // Factor bars reverse only their axis in the saved template. Keep each label with its raw value.
    const labels = radar ? radar.indicator.map(a => a.name) : bars ? yAxis.data.slice().reverse() : (xAxis?.[0] ?? xAxis)?.data;
    if (!labels?.length || !series.every(s => ["bar", "candlestick", "line", "radar"].includes(s.type))) throw Error("Unsupported report plot");
    const plots = radar ? series[0].data : series;
    const eventDate = series[0].markLine?.data?.[0]?.xAxis;
    const element = tag => document.createElement(tag);
    const canvas = element("canvas"), tip = element("output"), legend = element("div");
    target.style.cssText += ";display:flex;flex-direction:column";
    canvas.style.cssText = "flex:1;width:100%;min-height:0;cursor:crosshair;scroll-margin-top:86px";
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", target.ariaLabel || target.closest(".ec-box")?.querySelector(".ec-hdr span")?.textContent || "Chart");
    tip.style.cssText = "color:var(--ink);font:11px/1.4 monospace;overflow-wrap:anywhere;overflow:auto";
    tip.style.height = candle ? "7em" : bars ? "1.4em" : "2.8em";
    legend.style.cssText = "text-align:center;font:10px/1.6 monospace;overflow-wrap:anywhere";
    target.replaceChildren(canvas, tip, legend);
    const hidden = new Set();
    for (const plot of plots) if (plot.name) {
      const key = element("button"); key.textContent = plot.name; key.ariaPressed = "true";
      key.style.cssText = "font:inherit;border:none;background:none;cursor:pointer;color:var(--ink);padding:0 4px";
      key.style.borderBottom = "2px " + (plot.lineStyle?.type || "solid") + " " + (plot.lineStyle?.color || plot.itemStyle?.color || "var(--muted)");
      key.onclick = () => {
        if (!hidden.delete(plot)) hidden.add(plot);
        key.ariaPressed = String(!hidden.has(plot)); key.style.opacity = hidden.has(plot) ? ".4" : "1"; draw();
      };
      legend.append(key);
    }
    const value = (plot, i) => radar ? plot.value[i] : plot.data[i]?.value ?? plot.data[i];
    let first = 0, last = labels.length - 1, cursor = last;
    function inspect(index) {
      cursor = Math.max(first, Math.min(last, index));
      const date = labels[cursor];
      tip.value = [date === eventDate ? "事件 " + date : date, ...plots.filter(p => !hidden.has(p)).map(p => {
        const v = value(p, cursor);
        if (Array.isArray(v)) return "开 " + v[0] + " 高 " + v[3] + " 低 " + v[2] + " 收 " + v[1];
        return (p.name || "") + " " + (Number.isFinite(v) ? v + (bars ? "%" : "") : "—");
      })].join(" · ");
    }
    canvas.onkeydown = e => {
      const to = { Home: first, End: last, ArrowLeft: cursor <= first ? last : cursor - 1, ArrowRight: cursor >= last ? first : cursor + 1 }[e.key];
      if (Number.isInteger(to)) { e.preventDefault(); inspect(to); }
    };
    const left = 54;
    canvas.onpointermove = canvas.onpointerdown = e => {
      let ratio = (e.offsetX - left) / (canvas.clientWidth - left - 8);
      if (bars) ratio = e.offsetY / canvas.clientHeight;
      if (radar) ratio = (Math.atan2(e.offsetX - canvas.clientWidth / 2, canvas.clientHeight / 2 - e.offsetY) / (2 * Math.PI) + 1 + .5 / labels.length) % 1;
      inspect(first + Math.floor(ratio * (last - first + 1)));
    };
    if (dataZoom && last) {
      const range = element("div"); target.append(range);
      for (const start of [true, false]) {
        const input = element("input"); input.type = "range"; input.max = last; input.value = start ? first : last;
        input.style.cssText = "width:48%;margin:0 1%;accent-color:var(--gold)";
        input.setAttribute("aria-label", start ? "开始日期" : "结束日期");
        input.oninput = () => {
          if (start) first = Math.min(input.valueAsNumber, last);
          else last = Math.max(input.valueAsNumber, first);
          input.value = start ? first : last; cursor = input.valueAsNumber; draw();
        };
        range.append(input);
      }
    }
    function draw() {
      inspect(cursor);
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      const ctx = canvas.getContext("2d"), scale = Math.min(devicePixelRatio, 2);
      canvas.width = w * scale; canvas.height = h * scale; ctx.scale(scale, scale);
      const css = getComputedStyle(target), ink = css.getPropertyValue("--ink"), grid = css.getPropertyValue("--line");
      function text(label, x, y, max, align = "left") {
        ctx.fillStyle = ink; ctx.textAlign = align; ctx.fillText(label, x, y, max);
      }
      const visible = plots.filter(p => !hidden.has(p));
      if (bars) {
        const step = h / labels.length;
        labels.forEach((name, i) => {
          const bar = plots[0].data[i], mid = (i + .5) * step;
          text(name, 0, mid + 3, w * .32); ctx.fillStyle = bar.itemStyle.color;
          ctx.fillRect(w * .34, mid - 7, (w * .66 - 48) * bar.value / 100, 14);
          text(bar.value + "%", w, mid + 3, 45, "right");
        });
        return;
      }
      if (radar) {
        const radius = Math.min(w * .32, h * .4);
        const polygon = plot => {
          ctx.beginPath();
          labels.forEach((label, i) => {
            const a = 2 * Math.PI * i / labels.length, x = Math.sin(a), y = -Math.cos(a);
            const r = plot ? radius * plot.value[i] / radar.indicator[i].max : radius;
            ctx.lineTo(w/2 + x*r, h/2 + y*r);
            if (!plot) text(label, w/2 + x*(r+10), h/2 + y*(r+10)+3, w*.24, "center");
          });
          ctx.closePath(); ctx.strokeStyle = plot?.lineStyle.color ?? grid; ctx.stroke();
          if (plot) { ctx.fillStyle = plot.areaStyle.color; ctx.fill(); }
        };
        polygon(); visible.forEach(polygon);
        return;
      }
      const step = (w - left - 8) / (last - first + 1), x = i => left + (i - first + .5) * step;
      text(labels[first], left, h - 3, w * .34);
      if (last !== first) text(labels[last], w - 8, h - 3, w * .34, "right");
      const panes = candle ? [0, 1, 2] : [0];
      for (const pane of panes) {
        const lines = visible.filter(s => (s.yAxisIndex ?? 0) === pane);
        const top = candle ? [20, h * .57, h * .81][pane] : 12;
        const bottom = candle ? [h * .52, h * .76, h - 20][pane] : h - 20;
        let low = pane ? 0 : Infinity, high = pane ? 0 : -Infinity;
        for (const s of lines) for (let i = first; i <= last; i++) {
          const v = value(s, i);
          if (Array.isArray(v)) { low = Math.min(low, v[2]); high = Math.max(high, v[3]); }
          else if (Number.isFinite(v)) { low = Math.min(low, v); high = Math.max(high, v); }
        }
        if (!Number.isFinite(low) || !lines.length) continue;
        const y = n => top + (bottom - top) * (low === high ? .5 : (high - n) / (high - low));
        for (const tick of new Set([high, low])) {
          text(tick, left - 5, y(tick)+3, left - 6, "right"); ctx.fillStyle = grid; ctx.fillRect(left, y(tick), w-left-8, 1);
        }
        for (const s of lines) {
          ctx.setLineDash(s.lineStyle?.type === "dashed" ? [5, 3] : s.lineStyle?.type === "dotted" ? [1, 2] : []);
          ctx.beginPath(); let gap = true;
          for (let i = first; i <= last; i++) {
            const v = value(s, i), color = s.data[i]?.itemStyle?.color;
            if (Array.isArray(v)) {
              ctx.fillStyle = color ?? (v[1] > v[0] ? s.itemStyle.color : s.itemStyle.color0);
              ctx.fillRect(x(i), y(v[3]), 1, y(v[2]) - y(v[3]));
              ctx.fillRect(x(i) - step*.32, Math.min(y(v[0]), y(v[1])), step*.64, Math.max(1, Math.abs(y(v[0]) - y(v[1]))));
            } else if (!Number.isFinite(v)) gap = true;
            else if (s.type === "bar") { ctx.fillStyle = color; ctx.fillRect(x(i)-step*.32, y(0), step*.64, y(v)-y(0)); }
            else {
              ctx.strokeStyle = ctx.fillStyle = s.lineStyle.color;
              if (gap) { ctx.moveTo(x(i), y(v)); ctx.fillRect(x(i)-1, y(v)-1, 2, 2); } else ctx.lineTo(x(i), y(v));
              gap = false;
            }
          }
          ctx.stroke();
        }
      }
      const event = labels.indexOf(eventDate);
      if (event >= first && event <= last) {
        ctx.fillStyle = css.getPropertyValue("--gold"); ctx.fillRect(x(event), 16, 1, h-36);
        text("事件 " + eventDate, Math.min(x(event), w - 100), 11, 99);
      }
    }
    return draw;
  }
}
