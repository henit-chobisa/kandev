// Documents panel: the task's Plan and the markdown files of its card folder in
// one list. A document can start with a legend comment and mark lines with {tag};
// the panel colours those lines and filters by them. Light mode only.
const PLUGIN_ID = "kandev-plugin-documents";

const COLORS = {
  green: { bg: "#e4f3e8", ink: "#1e6b3a", dot: "#2e8b4e" },
  amber: { bg: "#fcefd4", ink: "#7a5000", dot: "#c98a12" },
  red: { bg: "#fbe3e0", ink: "#a1281d", dot: "#c9473a" },
  blue: { bg: "#e4ecfb", ink: "#1f4fa8", dot: "#2f5fd0" },
  grey: { bg: "#efefec", ink: "#55554f", dot: "#8a8a84" },
};

// ---- pure helpers (tested through definition.internals) ----

// The legend is an HTML comment on the first lines:
//   <!-- legend
//   yay: green | You answered
//   read-by: Spec, Build
//   -->
function parseLegend(text) {
  const m = /^\s*<!--\s*legend[ \t]*\r?\n([\s\S]*?)-->[ \t]*\r?\n?/.exec(text);
  if (!m) return { legend: [], readBy: [], body: text };
  const legend = [];
  let readBy = [];
  for (const raw of m[1].split(/\r?\n/)) {
    const line = raw.trim();
    const i = line.indexOf(":");
    if (!line || i < 1) continue;
    const key = line.slice(0, i).trim();
    const rest = line.slice(i + 1).trim();
    if (key === "read-by") {
      readBy = rest.split(",").map((s) => s.trim()).filter(Boolean);
      continue;
    }
    const bar = rest.indexOf("|");
    const color = (bar < 0 ? rest : rest.slice(0, bar)).trim().toLowerCase();
    const label = bar < 0 ? key : rest.slice(bar + 1).trim() || key;
    legend.push({ tag: key, color: COLORS[color] ? color : "grey", label });
  }
  return { legend, readBy, body: text.slice(m[0].length) };
}

// The three kinds of figure a document can hold, and what the footer calls them.
const FIGURES = { "vega-lite": "Chart", mermaid: "Diagram", excalidraw: "Canvas" };

// A whole line `![alt](path)` is an image or a video from the card folder.
const MEDIA_RE = /^\s*!\[([^\]]*)\]\(([^)\s]+)\)\s*$/;
const MEDIA_KINDS = { png: "img", jpg: "img", jpeg: "img", webm: "video", mp4: "video" };
function mediaKind(src) {
  const m = /\.([a-z0-9]+)$/i.exec(src);
  return (m && MEDIA_KINDS[m[1].toLowerCase()]) || null;
}

const MARK_RE = /^(\s*(?:[-*+]|\d+[.)])\s+)?\{([^{}\s]+)\}[ \t]*/;

// Splits markdown into blocks, one per line for headings, list items and marked
// lines. Consecutive plain lines join into one paragraph.
function parseBlocks(body, legend) {
  const known = new Map(legend.map((l) => [l.tag, l]));
  const blocks = [];
  const lines = body.split(/\r?\n/);
  let para = null;
  const flush = () => { para = null; };
  let quoteLine = -2;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const openAt = i;
    const fence = /^\s*```\s*([\w-]*)/.exec(line);
    if (fence) {
      const code = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
      if (FIGURES[fence[1]]) {
        // A `> ` line right before the fence is the figure's caption.
        const prev = blocks[blocks.length - 1];
        const caption = quoteLine === openAt - 1 && prev && prev.k === "quote" ? blocks.pop().text : "";
        blocks.push({ k: "fig", lang: fence[1], code: code.join("\n"), caption });
      } else blocks.push({ k: "code", text: code.join("\n") });
      flush();
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    const mark = MARK_RE.exec(line);
    if (mark && known.has(mark[2])) {
      const l = known.get(mark[2]);
      blocks.push({ k: "m", tag: l.tag, color: l.color, label: l.label, text: line.slice(mark[0].length) });
      flush();
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { blocks.push({ k: "h", level: h[1].length, text: h[2] }); flush(); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { blocks.push({ k: "hr" }); flush(); continue; }
    if (/^\s*\|/.test(line)) {
      const rows = [];
      for (; i < lines.length && /^\s*\|/.test(lines[i]); i++) {
        if (!/^\s*\|[\s:|-]+\|?\s*$/.test(lines[i])) rows.push(lines[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
      }
      i--;
      blocks.push({ k: "table", rows });
      flush();
      continue;
    }
    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (li) { blocks.push({ k: "li", depth: Math.floor(li[1].length / 2), bullet: /\d/.test(li[2]) ? li[2] : "•", text: li[3] }); para = blocks[blocks.length - 1]; continue; }
    const q = /^\s*>\s?(.*)$/.exec(line);
    if (q) { blocks.push({ k: "quote", text: q[1] }); quoteLine = i; flush(); continue; }
    const media = MEDIA_RE.exec(line);
    if (media && mediaKind(media[2])) {
      blocks.push({ k: "media", alt: media[1], src: media[2], kind: mediaKind(media[2]), raw: line.trim() });
      flush();
      continue;
    }
    if (para) para.text += " " + line.trim();
    else { para = { k: "p", text: line.trim() }; blocks.push(para); }
  }
  return blocks;
}

const estimateTokens = (text) => Math.ceil(text.length / 4);
function formatTokens(n) {
  return n >= 1000 ? "~" + (n / 1000).toFixed(1).replace(/\.0$/, "") + "K tokens" : "~" + n + " tokens";
}

function titleFromName(name) {
  const base = name.replace(/\.md$/, "").replace(/[-_]+/g, " ").trim();
  return base ? base[0].toUpperCase() + base.slice(1) : name;
}

// One document from raw text. Its title is the file's first heading (shown in the header
// and the list, so it is dropped from the body); `title` is the fallback. Media paths are
// relative to the card folder, so a document with no file shows media lines as text.
function buildDoc({ id, title, by, text, file, modified }) {
  const { legend, readBy, body } = parseLegend(text);
  const blocks = parseBlocks(body, legend).map((b) => (b.k === "media" && !file ? { k: "p", text: b.raw } : b));
  const first = blocks.find((b) => b.k !== "quote");
  let heading = title;
  if (first && first.k === "h" && first.level === 1) { heading = first.text.trim() || title; blocks.splice(blocks.indexOf(first), 1); }
  const counts = legend.map((l) => ({ ...l, n: blocks.filter((b) => b.k === "m" && b.tag === l.tag).length }));
  return { id, title: heading, by, file: file || "", modified: modified || "", readBy, legend: counts, blocks, text, figures: blocks.filter((b) => b.k === "fig").length, tokens: formatTokens(estimateTokens(text)) };
}

// ---- figures ----

const FONT_STACK = "Geist, Figtree, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";

// A figure is never drawn larger than its natural size and never below 80% of it;
// below that it scrolls sideways inside its frame.
function figureSize(natural) {
  const n = Math.round(natural) || 600;
  return { width: n + "px", maxWidth: "100%", minWidth: Math.round(n * 0.8) + "px", height: "auto" };
}

function contentHash(text) {
  let hsh = 5381;
  for (let i = 0; i < text.length; i++) hsh = ((hsh * 33) ^ text.charCodeAt(i)) >>> 0;
  return hsh.toString(36) + ":" + text.length;
}

function reasonOf(e) {
  const m = String((e && e.message) || e || "unknown error").split("\n").find((l) => l.trim()) || "unknown error";
  return m.trim().slice(0, 200);
}

// Vega-Lite: the shared theme. The legend has 2 columns below 520px of width, 4 above.
function vegaSetup(code, width, labelLimit = 220) {
  const user = JSON.parse(code);
  if (!user || typeof user !== "object" || Array.isArray(user)) throw new Error("the spec must be a JSON object");
  const spec = Object.assign({ $schema: "https://vega.github.io/schema/vega-lite/v5.json", width: "container", height: { step: 28 }, autosize: { type: "fit-x", contains: "padding" } }, user);
  const config = {
    font: FONT_STACK, background: null, padding: 4,
    axis: { labelColor: "#55554f", titleColor: "#6b6b66", labelFontSize: 13, titleFontSize: 12.5, titleFontWeight: 500, domain: false, tickColor: "#e4e4df", gridColor: "#ecece7", labelPadding: 6 },
    axisY: { ticks: false, grid: false, labelLimit },
    legend: { orient: "bottom", labelLimit: 260, labelColor: "#55554f", labelFontSize: 13, symbolType: "square", symbolSize: 120, columnPadding: 16, direction: "horizontal", columns: width < 520 ? 2 : 4 },
    view: { stroke: null }, bar: { color: "#2f5fd0" },
  };
  return { spec, config };
}

const MERMAID_CONFIG = { startOnLoad: false, theme: "base", securityLevel: "strict", fontFamily: FONT_STACK,
  themeVariables: { fontFamily: FONT_STACK, fontSize: "14px", primaryColor: "#ffffff", primaryBorderColor: "#c9c9c2", primaryTextColor: "#1d1d1b", lineColor: "#8a8a84", textColor: "#33332f", edgeLabelBackground: "#ffffff", labelBackgroundColor: "#ffffff" } };

// Excalidraw: element skeletons with the shared hand-drawn look as defaults.
function excalidrawSkeleton(code) {
  const src = JSON.parse(code);
  if (!src || !Array.isArray(src.elements)) throw new Error('the canvas needs {"elements":[...]}');
  return src.elements.map((e) => Object.assign({ strokeColor: "#1d1d1b", roughness: 1, strokeWidth: 1.5, fillStyle: "solid", roundness: e.type === "rectangle" ? { type: 3 } : null }, e, e.label ? { label: Object.assign({ fontSize: 18, fontFamily: 1 }, e.label) } : {}));
}

// The exported SVG points its fonts at ".../dist//dist/..."; collapse the doubled folder.
const fixFontPath = (css) => css.split("/dist//dist/").join("/dist/");

// The vendored libraries sit beside this file in the package; none loads until a
// document has a figure. The bundle URL is .../api/plugins/<id>/bundle, so the
// package's ui/ folder is at "ui/".
let VENDOR_BASE = "";
try { VENDOR_BASE = new URL("ui/ui/vendor/", import.meta.url).href; } catch {}

const scripts = new Map();
function loadScript(file) {
  if (!scripts.has(file)) {
    scripts.set(file, new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = VENDOR_BASE + file;
      s.onload = () => resolve();
      s.onerror = () => { scripts.delete(file); reject(new Error("could not load " + file)); };
      document.head.appendChild(s);
    }));
  }
  return scripts.get(file);
}
async function loadSeries(files) { for (const f of files) await loadScript(f); }

const libs = new Map();
function ensureLib(kind) {
  if (!libs.has(kind)) {
    let p;
    if (kind === "vega-lite") p = loadSeries(["vega.min.js", "vega-lite.min.js", "vega-embed.min.js"]);
    else if (kind === "mermaid") p = loadScript("mermaid.min.js").then(() => window.mermaid.initialize(MERMAID_CONFIG));
    else p = (async () => {
      // Excalidraw's build wants its own React 18.2 on window; put the host's back after.
      const prev = { React: window.React, ReactDOM: window.ReactDOM };
      window.EXCALIDRAW_ASSET_PATH = VENDOR_BASE;
      try { await loadSeries(["react.production.min.js", "react-dom.production.min.js", "excalidraw.production.min.js"]); }
      finally { for (const k of Object.keys(prev)) { if (prev[k] === undefined) delete window[k]; else window[k] = prev[k]; } }
    })();
    p = p.catch((e) => { libs.delete(kind); throw e; });
    libs.set(kind, p);
  }
  return libs.get(kind);
}

// Draws one figure into `el`. `width` is the frame's width in px.
async function drawFigure(lang, code, el, width) {
  if (!FIGURES[lang]) throw new Error("unknown kind");
  if (lang === "mermaid") {
    // A statechart draws as a metro line; anything else (or text we cannot read) goes to Mermaid.
    const model = parseStatechart(code);
    if (model) { el.innerHTML = metroSvg(model, el.clientWidth || width); return; }
  }
  await ensureLib(lang);
  if (lang === "vega-lite") {
    // A bottom legend starts at the plot's left edge, so long axis labels can push it
    // past the frame. Draw once; if the legend sticks out, shorten the labels by that much.
    let limit = 220;
    for (let attempt = 0; attempt < 2; attempt++) {
      const { spec, config } = vegaSetup(code, width, limit);
      if (el.__finalize) { try { el.__finalize(); } catch {} }
      el.innerHTML = "";
      // vega-embed makes its target an inline-block; give it a block box to fill the frame.
      const box = document.createElement("div");
      box.style.cssText = "display:block;width:100%";
      el.appendChild(box);
      el.__finalize = (await window.vegaEmbed(box, spec, { actions: false, renderer: "svg", config })).finalize;
      const edge = box.getBoundingClientRect().right;
      const legend = box.querySelector(".role-legend");
      const over = legend ? legend.getBoundingClientRect().right - edge : 0;
      if (over <= 0.5) break;
      const labels = [...box.querySelectorAll(".role-axis .role-axis-label text")].map((t) => t.getBoundingClientRect().width);
      const widest = labels.length ? Math.max(...labels) : limit;
      limit = Math.max(80, Math.floor(Math.min(limit, widest) - over - 6));
    }
    return;
  }
  let svg;
  if (lang === "mermaid") {
    const id = "m" + Math.random().toString(36).slice(2);
    try { svg = (await window.mermaid.render(id, code)).svg; }
    catch (e) { const stray = document.getElementById("d" + id); if (stray) stray.remove(); throw e; }
    const box = document.createElement("div");
    box.innerHTML = svg;
    svg = box.querySelector("svg");
    const vb = (svg.getAttribute("viewBox") || "").split(/[\s,]+/).map(Number);
    svg.removeAttribute("width"); svg.removeAttribute("height");
    Object.assign(svg.style, figureSize(vb[2]), { margin: "0 auto" });
  } else {
    const X = window.ExcalidrawLib;
    const elements = X.convertToExcalidrawElements(excalidrawSkeleton(code));
    svg = await X.exportToSvg({ elements, appState: { exportBackground: false, viewBackgroundColor: "#ffffff" }, files: null, exportPadding: 16 });
    svg.querySelectorAll("style").forEach((st) => { st.textContent = fixFontPath(st.textContent); });
    const natural = parseFloat(svg.getAttribute("width"));
    svg.removeAttribute("width"); svg.removeAttribute("height");
    Object.assign(svg.style, figureSize(natural), { margin: "0 auto" });
  }
  el.innerHTML = "";
  el.appendChild(svg);
}

// ---- statechart as a metro line ----

// Reads a Mermaid stateDiagram-v2 as a route: the spine runs from [*] through states that
// are not failures (first way out of each state, stopping before a revisit); failures are
// the states given `class <State> bad`. Returns null when the text cannot be read so.
function parseStatechart(code) {
  const lines = String(code).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("%%"));
  if (!lines.length || !/^stateDiagram(-v2)?$/.test(lines[0])) return null;
  const names = new Map(), edges = [], failures = new Set();
  for (const l of lines.slice(1)) {
    let m;
    if ((m = /^state\s+"([^"]*)"\s+as\s+([\w-]+)\s*$/.exec(l))) { names.set(m[2], m[1]); continue; }
    if ((m = /^class\s+([\w\s,-]+?)\s+bad\s*;?$/.exec(l))) { m[1].split(/[\s,]+/).filter(Boolean).forEach((s) => failures.add(s)); continue; }
    if ((m = /^(\[\*\]|[\w-]+)\s*-->\s*(\[\*\]|[\w-]+)\s*(?::\s*(.*))?$/.exec(l))) edges.push({ from: m[1], to: m[2], label: (m[3] || "").trim() });
  }
  const start = edges.find((e) => e.from === "[*]");
  if (!start || failures.has(start.to)) return null;
  const nameOf = (id) => names.get(id) || id;
  const spineIds = [start.to], steps = [];
  for (;;) {
    const at = spineIds[spineIds.length - 1];
    const out = edges.find((e) => e.from === at && e.to !== at && e.to !== "[*]" && !failures.has(e.to));
    if (!out || spineIds.includes(out.to)) break;
    steps.push(out.label);
    spineIds.push(out.to);
  }
  if (spineIds.length < 2) return null;
  const split = (full) => { const i = full.indexOf(". "); return i < 0 ? { to: full, next: "" } : { to: full.slice(0, i), next: full.slice(i + 2).trim() }; };
  const spine = spineIds.map((id, i) => ({ name: nameOf(id), step: steps[i] || "" }));
  const loopEdge = edges.find((e) => e.from === e.to && spineIds.includes(e.from));
  const loop = loopEdge ? { at: spineIds.indexOf(loopEdge.from), label: loopEdge.label } : null;
  const branches = edges.filter((e) => spineIds.includes(e.from) && failures.has(e.to))
    .map((e) => ({ from: spineIds.indexOf(e.from), label: e.label, ...split(nameOf(e.to)) }));
  return { spine, loop, branches };
}

// The metro drawing as an SVG string for a frame `width` px wide. Wide: a horizontal line.
// Narrow (or when names would touch): the line runs down and each station stacks its notes.
function metroSvg(model, width) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const W = Math.max(280, Math.floor(width)), { spine, loop, branches } = model, n = spine.length;
  const blue = "#2f5fd0", red = "#c9473a", ink = "#1d1d1b", soft = "#55554f", dark = "#7a1f16";
  const est = (s, size) => s.length * size * 0.54;
  const nw = spine.map((s) => est(s.name, 14.5));
  const lastNeed = Math.max(nw[n - 1] / 2, loop ? est(loop.label, 13) / 2 : 0, ...branches.filter((b) => b.from === n - 1).map((b) => Math.max(est(b.to, 14.5), est(b.next, 13)) / 2)) + 8;
  const left = Math.max(28, nw[0] / 2 + 8), right = W - lastNeed, gap = (right - left) / (n - 1);
  const xs = spine.map((_, i) => left + i * gap);
  const namesFit = nw.every((w, i) => i === n - 1 || gap >= (w + nw[i + 1]) / 2 + 10);
  const stepsFit = spine.slice(0, -1).every((s) => est(s.step, 13) <= gap - 14);
  const branchFits = branches.every((b) => xs[b.from] - 12 - est(b.label, 13) >= 4 && est(b.to, 14.5) / 2 <= xs[b.from] && xs[b.from] + est(b.next, 13) / 2 <= W);
  const vertical = W < 560 || !namesFit || !stepsFit || !branchFits;
  const font = `font-family="${FONT_STACK.replace(/"/g, "'")}"`;
  let body, H;
  if (!vertical) {
    const y = 96;
    H = branches.length ? 300 : 150;
    body = `<line x1="${xs[0]}" y1="${y}" x2="${xs[n - 1]}" y2="${y}" stroke="${blue}" stroke-width="6" stroke-linecap="round"/>`;
    spine.forEach((s, i) => {
      if (s.step && i < n - 1) body += `<text x="${(xs[i] + xs[i + 1]) / 2}" y="${y - 18}" text-anchor="middle" font-size="13" fill="${soft}">${esc(s.step)}</text>`;
      body += `<circle cx="${xs[i]}" cy="${y}" r="11" fill="#fff" stroke="${blue}" stroke-width="4"/>`;
      body += `<text x="${xs[i]}" y="${y + 36}" text-anchor="middle" font-size="14.5" font-weight="600" fill="${ink}">${esc(s.name)}</text>`;
    });
    if (loop) {
      const lx = xs[loop.at];
      body += `<path d="M ${lx - 14} ${y - 14} C ${lx - 30} ${y - 70}, ${lx + 30} ${y - 70}, ${lx + 14} ${y - 14}" fill="none" stroke="${blue}" stroke-width="2.5" marker-end="url(#ah)"/>`;
      if (loop.label) body += `<text x="${lx}" y="${y - 62}" text-anchor="middle" font-size="13" fill="${soft}">${esc(loop.label)}</text>`;
    }
    branches.forEach((b) => {
      const x = xs[b.from], y2 = y + 150;
      body += `<line x1="${x}" y1="${y + 50}" x2="${x}" y2="${y2 - 14}" stroke="${red}" stroke-width="3" stroke-dasharray="2 6" stroke-linecap="round"/>`;
      if (b.label) body += `<text x="${x - 12}" y="${y + 100}" text-anchor="end" font-size="13" fill="${soft}">${esc(b.label)}</text>`;
      body += `<circle cx="${x}" cy="${y2}" r="9" fill="#fbe3e0" stroke="${red}" stroke-width="3"/>`;
      body += `<text x="${x}" y="${y2 + 30}" text-anchor="middle" font-size="14.5" font-weight="600" fill="${dark}">${esc(b.to)}</text>`;
      if (b.next) body += `<text x="${x}" y="${y2 + 50}" text-anchor="middle" font-size="13" fill="${soft}">${esc(b.next)}</text>`;
    });
  } else {
    const x = 30, tx = x + 24;
    let y = 30;
    const rows = [];
    spine.forEach((s, i) => {
      rows.push({ y, kind: "station", text: s.name }); y += 26;
      branches.filter((b) => b.from === i).forEach((b) => {
        if (b.label) { rows.push({ y, kind: "fail", text: b.label }); y += 20; }
        rows.push({ y, kind: "next", text: b.next ? `${b.to}: ${b.next}` : b.to }); y += 24;
      });
      if (loop && loop.at === i && loop.label) { rows.push({ y, kind: "loop", text: loop.label }); y += 22; }
      if (i < n - 1) { y += 8; if (s.step) { rows.push({ y, kind: "step", text: s.step }); y += 34; } else y += 18; }
    });
    const st = rows.filter((r) => r.kind === "station");
    body = `<line x1="${x}" y1="${st[0].y}" x2="${x}" y2="${st[st.length - 1].y}" stroke="${blue}" stroke-width="6" stroke-linecap="round"/>`;
    for (const r of rows) {
      const t = esc(r.text);
      if (r.kind === "station") body += `<circle cx="${x}" cy="${r.y}" r="10" fill="#fff" stroke="${blue}" stroke-width="4"/><text x="${tx}" y="${r.y + 5}" font-size="14.5" font-weight="600" fill="${ink}">${t}</text>`;
      else if (r.kind === "fail") body += `<text x="${tx}" y="${r.y + 5}" font-size="13" fill="${dark}">✕ ${t}</text>`;
      else if (r.kind === "next") body += `<text x="${tx + 14}" y="${r.y + 5}" font-size="13" fill="${soft}">${t}</text>`;
      else if (r.kind === "loop") body += `<text x="${tx}" y="${r.y + 5}" font-size="13" fill="${soft}">↻ ${t}</text>`;
      else body += `<text x="${tx}" y="${r.y + 5}" font-size="13" fill="${soft}">↓ ${t}</text>`;
    }
    H = y + 10;
  }
  const defs = `<defs><marker id="ah" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="${blue}"/></marker></defs>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" ${font} data-metro="${vertical ? "vertical" : "horizontal"}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="max-width:100%;height:auto" role="img" aria-label="Statechart as a metro line">${defs}${body}</svg>`;
}

// ---- data ----

function api(host, path) {
  return host.api.fetch(path, { method: "GET" }).then(async (r) => {
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || "request failed");
    return d;
  });
}

// The Plan panel reads the plan over Kandev's websocket ("task.plan.get").
function readPlan(host, taskId) {
  return new Promise((resolve) => {
    let ws;
    const done = (v) => { clearTimeout(timer); try { ws && ws.close(); } catch {} resolve(v); };
    const timer = setTimeout(() => done(null), 6000);
    try {
      const base = host.api.baseUrl || window.location.origin;
      ws = new WebSocket(base.replace(/^http/, "ws").replace(/\/$/, "") + "/ws");
    } catch { done(null); return; }
    ws.onopen = () => ws.send(JSON.stringify({ id: "documents-plan", type: "request", action: "task.plan.get", payload: { task_id: taskId } }));
    ws.onerror = () => done(null);
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.id === "documents-plan") done(m.type === "response" && m.payload && typeof m.payload.content === "string" ? m.payload : null);
    };
  });
}

// Kandev task documents. The route is not mounted on every install; any failure means none.
async function readTaskDocuments(host, taskId) {
  try {
    const r = await fetch((host.api.baseUrl || "") + "/api/v1/office/tasks/" + encodeURIComponent(taskId) + "/documents");
    if (!r.ok) return [];
    const list = ((await r.json()).documents || []);
    return await Promise.all(list.map(async (d) => {
      if (typeof d.content === "string") return d;
      const one = await fetch((host.api.baseUrl || "") + "/api/v1/office/tasks/" + encodeURIComponent(taskId) + "/documents/" + encodeURIComponent(d.key));
      return one.ok ? (await one.json()).document : d;
    }));
  } catch { return []; }
}

// The Plan and the Kandev task documents.
async function loadOthers(host, taskId) {
  const [plan, tdocs] = await Promise.all([readPlan(host, taskId), readTaskDocuments(host, taskId)]);
  const docs = [];
  if (plan) docs.push(buildDoc({ id: "plan", title: "Plan", by: plan.created_by || "Kandev Plan", text: plan.content }));
  for (const d of tdocs) {
    if (typeof d.content === "string") docs.push(buildDoc({ id: "task:" + d.key, title: d.title || titleFromName(d.key), by: d.author_name || "Kandev task document", text: d.content }));
  }
  return docs;
}

// The markdown files of the card folder, through the plugin server.
async function loadFolder(host, taskId) {
  const folder = await api(host, "webhooks/docs?task=" + encodeURIComponent(taskId)).catch((e) => ({ error: e.message }));
  const docs = (folder.files || []).map((f) => buildDoc({ id: "file:" + f.name, title: titleFromName(f.name), by: f.name + ", card folder", file: f.name, modified: f.modified, text: f.content }));
  return { docs, error: folder.error || "" };
}

async function loadDocs(host, taskId) {
  const [others, folder] = await Promise.all([loadOthers(host, taskId), loadFolder(host, taskId)]);
  return { docs: others.concat(folder.docs), error: folder.error };
}

// One string that changes when any document's text, or the folder error, changes.
const hashDocs = (docs, error) => contentHash(docs.map((d) => d.id + "\u0000" + contentHash(d.text)).join("\u0001") + "\u0002" + (error || ""));

// ---- opening a document ----

// How long an open request waits for its file to appear in the card folder.
const OPEN_WAIT_MS = 10000;

// A new open request with a file becomes pending; a handled id or a request with no
// file gives null.
function takeRequest(openRequest, lastId, now) {
  if (!openRequest || openRequest.id === lastId) return null;
  const file = openRequest.params && openRequest.params.file;
  return typeof file === "string" && file ? { file, at: now } : null;
}

// Selects the pending file once it is listed; keeps waiting for at most OPEN_WAIT_MS.
function pickOpen(docs, pending, now) {
  if (!pending) return { sel: null, keep: null };
  const d = docs.find((x) => x.file && x.file === pending.file);
  if (d) return { sel: d.id, keep: null };
  return { sel: null, keep: now - pending.at > OPEN_WAIT_MS ? null : pending };
}

// The card-folder document written last (RFC 3339 UTC, so string order is time
// order; a tie keeps list order), else the first document.
function defaultDoc(docs) {
  let best = null;
  for (const d of docs) if (d.file && (!best || d.modified > best.modified)) best = d;
  return best || docs[0];
}

// ---- view ----

// The list width and whether the list is shown are kept in localStorage.
const POLL_MS = 3000;
const LIST_MIN = 140, LIST_MAX = 520;
const clampListWidth = (w) => Math.max(LIST_MIN, Math.min(LIST_MAX, Math.round(w)));
function readPref(key, fallback) {
  try {
    const v = JSON.parse(window.localStorage.getItem(PLUGIN_ID + ":" + key));
    if (key === "listWidth") return typeof v === "number" ? clampListWidth(v) : fallback;
    return typeof v === typeof fallback ? v : fallback;
  } catch { return fallback; }
}
function writePref(key, v) {
  try { window.localStorage.setItem(PLUGIN_ID + ":" + key, JSON.stringify(v)); } catch {}
}

function makeView(host) {
  const h = host.jsx;
  const React = host.React;
  // The last open request handled; kept here so a remounted panel does not replay it.
  const handled = { id: null };
  const font = "Geist, Figtree, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";
  const mono = "'Geist Mono', ui-monospace, monospace";
  // The prototype's scale: ink for titles, #33332f for reading, #55554f and #6b6b66 for meta.
  const body = "#33332f";
  const soft = "#55554f";
  const muted = "#6b6b66";
  const strong = "#1d1d1b";

  // `code`, **bold**, *italic* and [text](https://link), nothing else.
  function inline(text) {
    const out = [];
    const re = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
    let last = 0, m, n = 0;
    while ((m = re.exec(text))) {
      if (m.index > last) out.push(text.slice(last, m.index));
      const key = n++;
      if (m[1] !== undefined) out.push(h("code", { key, style: { fontFamily: mono, fontSize: 13, background: "#f1f1ed", color: "#33332f", padding: "1px 4px", borderRadius: 4 } }, m[1]));
      else if (m[2] !== undefined) out.push(h("strong", { key, style: { color: strong, fontWeight: 600 } }, m[2]));
      else if (m[3] !== undefined) out.push(h("em", { key }, m[3]));
      else out.push(h("a", { key, href: m[5], target: "_blank", rel: "noreferrer", style: { color: "#3f63b8" } }, m[4]));
      last = re.lastIndex;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  }

  // One image or video, fetched as a blob when it scrolls near the viewport.
  function Media({ b, taskId, rev }) {
    const ref = React.useRef(null);
    const [st, setSt] = React.useState({ url: "", error: "" });
    React.useEffect(() => {
      const el = ref.current;
      if (!el) return undefined;
      const ctl = new AbortController();
      let live = true, url = "";
      setSt({ url: "", error: "" });
      const load = async () => {
        try {
          const r = await host.api.fetch("webhooks/media?task=" + encodeURIComponent(taskId) + "&file=" + encodeURIComponent(b.src), { method: "GET", signal: ctl.signal });
          if (!r.ok) {
            const d = await r.json().catch(() => ({}));
            throw new Error(d.error || "request failed");
          }
          const blob = await r.blob();
          if (!live) return;
          url = URL.createObjectURL(blob);
          setSt({ url, error: "" });
        } catch (e) {
          if (live) setSt({ url: "", error: (e && e.message) || "request failed" });
        }
      };
      const io = new IntersectionObserver((entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        load();
      }, { root: el.closest('[data-testid="viewer"]'), rootMargin: "400px" });
      io.observe(el);
      return () => { live = false; ctl.abort(); io.disconnect(); if (url) URL.revokeObjectURL(url); };
    }, [taskId, b.src, rev]);
    const video = b.kind === "video";
    const box = video
      ? { width: "100%", maxWidth: 780, aspectRatio: "16 / 9", background: "#f1f1ed" }
      : { minHeight: st.url ? 0 : 120, background: st.url ? "transparent" : "#f1f1ed" };
    const fill = { display: "block", maxWidth: "100%", width: video ? "100%" : undefined, height: video ? "100%" : "auto" };
    return h("div", { ref, "data-media": b.kind, style: { margin: "6px 0 12px", borderRadius: 8, overflow: "hidden", ...box } },
      st.error && h("div", { "data-media-error": "1", style: { padding: 12, fontSize: 13, color: "#a1281d", overflowWrap: "anywhere" } }, b.src + ": " + st.error),
      st.url && (video
        ? h("video", { src: st.url, controls: true, preload: "metadata", "aria-label": b.alt, style: fill })
        : h("img", { src: st.url, alt: b.alt, style: fill })));
  }

  function Block({ b, dim, taskId, rev }) {
    const opacity = dim ? 0.3 : 1;
    const text = { fontSize: 15, lineHeight: 1.6, color: body, opacity, margin: "0 0 10px" };
    if (b.k === "m") {
      const c = COLORS[b.color];
      return h("div", { "data-mark": b.tag, style: { display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: "2px 12px", padding: "7px 12px", borderRadius: 8, background: c.bg, opacity, margin: "0 0 6px" } },
        h("span", { style: { flex: "1 1 300px", minWidth: 0, fontSize: 15, lineHeight: 1.6, color: body, overflowWrap: "anywhere" } }, inline(b.text)),
        h("span", { style: { fontSize: 13, fontWeight: 500, color: c.ink, whiteSpace: "nowrap", paddingTop: 2 } }, b.label));
    }
    if (b.k === "h") return h("div", { role: "heading", "aria-level": b.level, style: { margin: b.level <= 2 ? "26px 0 6px" : "18px 0 4px", fontSize: b.level <= 2 ? 16 : 15, fontWeight: 600, lineHeight: 1.35, color: strong, opacity } }, inline(b.text));
    if (b.k === "li") return h("div", { style: { ...text, margin: "0 0 4px", display: "flex", alignItems: "baseline", gap: 6, paddingLeft: b.depth * 20 } },
      h("span", { style: { flex: "0 0 14px", textAlign: "right", color: muted } }, b.bullet),
      h("span", { style: { flex: "1 1 0", minWidth: 0, overflowWrap: "anywhere" } }, inline(b.text)));
    if (b.k === "code") return h("pre", { style: { margin: "0 0 10px", padding: "10px 14px", borderRadius: 8, background: "#f1f1ed", color: "#33332f", fontFamily: mono, fontSize: 12.5, lineHeight: 1.55, overflowX: "auto", opacity } }, b.text);
    if (b.k === "fig") return h("div", { style: { opacity } }, h(Figure, { b }));
    if (b.k === "media") return h("div", { style: { opacity } }, h(Media, { b, taskId, rev }));
    if (b.k === "hr") return h("hr", { style: { width: "100%", border: 0, borderTop: "1px solid #e8e8e3", margin: "14px 0", opacity } });
    if (b.k === "quote") return h("div", { style: { ...text, borderLeft: "2px solid #dcdcd6", paddingLeft: 12, color: soft } }, inline(b.text));
    if (b.k === "table") {
      return h("div", { style: { overflowX: "auto", opacity, margin: "0 0 10px" } }, h("table", { style: { borderCollapse: "collapse", fontSize: 14, color: body } }, h("tbody", null,
        b.rows.map((r, i) => h("tr", { key: i }, r.map((c, j) => h(i === 0 ? "th" : "td", { key: j, style: { border: "1px solid #e8e8e3", padding: "5px 10px", textAlign: "left", fontWeight: i === 0 ? 600 : 400, color: i === 0 ? strong : body } }, inline(c))))))));
    }
    return h("p", { style: text }, inline(b.text));
  }

  const Figure = React.memo(function Figure({ b }) {
    const ref = React.useRef(null);
    const [st, setSt] = React.useState({ status: "wait", error: "" });
    const [width, setWidth] = React.useState(0);
    const cols = width === 0 ? null : width < 520 ? 2 : 4;
    const [big, setBig] = React.useState(false);
    const [bigHtml, setBigHtml] = React.useState("");
    const kind = FIGURES[b.lang];
    // The chart's legend has 2 columns when its frame is narrower than 520px.
    React.useEffect(() => {
      const el = ref.current;
      if (!el) return undefined;
      const measure = () => setWidth(Math.max(1, Math.round(el.clientWidth)));
      measure();
      if (typeof ResizeObserver === "undefined") return undefined;
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }, []);
    React.useEffect(() => {
      const el = ref.current;
      if (!el || cols === null) return undefined;
      let live = true;
      setSt({ status: "wait", error: "" });
      drawFigure(b.lang, b.code, el, width).then(
        () => { if (live) setSt({ status: "ok", error: "" }); },
        (e) => { if (live) { el.innerHTML = ""; setSt({ status: "error", error: reasonOf(e) }); } });
      return () => { live = false; if (el.__finalize) { try { el.__finalize(); } catch {} el.__finalize = null; } };
    }, [b.lang, b.code, b.lang === "vega-lite" ? cols : b.lang === "mermaid" && parseStatechart(b.code) ? Math.round(width / 8) : 0, cols === null]);
    React.useEffect(() => {
      if (!big) return undefined;
      const onKey = (e) => { if (e.key === "Escape") setBig(false); };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [big]);
    const openLarger = () => {
      const svg = ref.current && ref.current.querySelector("svg");
      if (!svg) return;
      const copy = svg.cloneNode(true);
      Object.assign(copy.style, { width: "100%", minWidth: "0", maxWidth: "none", height: "auto" });
      setBigHtml(copy.outerHTML);
      setBig(true);
    };
    const scrolls = b.lang !== "vega-lite";
    return h("figure", { "data-figure": b.lang, style: { margin: "8px 0 10px", border: "1px solid #e4e4df", borderRadius: 12, background: "#ffffff", overflow: "hidden" } },
      b.caption && h("figcaption", { style: { padding: "12px 16px 0", fontSize: 14, fontWeight: 600, lineHeight: 1.4, color: strong } }, inline(b.caption)),
      st.status === "error" && h("div", { "data-figure-error": "1", style: { padding: "16px", fontSize: 13, color: "#a1281d", overflowWrap: "anywhere" } }, "Could not draw this " + kind.toLowerCase() + ": " + st.error),
      st.status === "wait" && h("div", { style: { padding: "16px", fontSize: 13, color: muted } }, "Drawing…"),
      h("div", { style: { padding: "0 16px", display: st.status === "error" ? "none" : "block" } },
        h("div", { ref, "data-figure-body": "1", style: { display: scrolls ? "flex" : "block", justifyContent: "flex-start", overflowX: scrolls ? "auto" : "visible", height: st.status === "wait" ? 0 : undefined, overflowY: st.status === "wait" ? "hidden" : undefined, margin: st.status === "wait" ? 0 : "10px 0 6px" } })),
      h("div", { style: { display: "flex", alignItems: "center", gap: 8, padding: "6px 16px 10px", fontSize: 12.5, color: muted } },
        h("span", null, kind + " · " + b.lang),
        h("span", { style: { flex: 1 } }),
        b.lang === "excalidraw" && st.status === "ok" && h("button", { type: "button", "data-open-larger": "1", onClick: openLarger, style: { border: "1px solid #e4e4df", background: "#ffffff", borderRadius: 6, padding: "3px 10px", fontSize: 12.5, cursor: "pointer", minHeight: 28, fontFamily: font, color: body } }, "Open larger")),
      big && h("div", { "data-testid": "canvas-modal", role: "dialog", "aria-modal": "true", "aria-label": "Canvas", onClick: () => setBig(false), style: { position: "fixed", inset: 0, background: "rgba(29,29,27,.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 50 } },
        h("div", { onClick: (e) => e.stopPropagation(), style: { background: "#ffffff", borderRadius: 14, width: "min(1200px, 100%)", maxHeight: "100%", overflow: "auto", padding: 20, boxSizing: "border-box" } },
          h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, fontWeight: 600, color: strong, fontSize: 14 } },
            h("span", null, b.caption || "Canvas"),
            h("button", { type: "button", onClick: () => setBig(false), style: { border: "1px solid #e4e4df", background: "#ffffff", borderRadius: 6, padding: "5px 12px", fontSize: 13, cursor: "pointer", fontFamily: font } }, "Close")),
          h("div", { dangerouslySetInnerHTML: { __html: bigHtml } }))));
  }, (a, c) => a.b.lang === c.b.lang && a.b.code === c.b.code && a.b.caption === c.b.caption);

  const pill = { padding: "2px 8px", borderRadius: 6, background: "#efefec", color: soft, fontSize: 13 };
  function chip(active) {
    return { fontSize: 13, minHeight: 28, padding: "2px 10px", borderRadius: 16, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6, fontFamily: font,
      color: active ? "#ffffff" : body, border: "1px solid " + (active ? "#1d1d1b" : "#dcdcd6"), background: active ? "#1d1d1b" : "#ffffff" };
  }

  // Two lines like the prototype: the title, who wrote it, then counts as dots, figures and tokens.
  function Item({ d, active, onPick }) {
    const count = { display: "inline-flex", alignItems: "center", gap: 4 };
    return h("button", { type: "button", onClick: onPick, "data-doc": d.id, title: d.title, "aria-current": active,
      style: { textAlign: "left", display: "flex", flexDirection: "column", gap: 3, padding: 10, borderRadius: 8, cursor: "pointer", width: "100%", boxSizing: "border-box", fontFamily: font, color: body,
        border: "1px solid " + (active ? "#c9d6f3" : "transparent"), background: active ? "#ffffff" : "transparent" } },
      h("span", { style: { fontSize: 14, fontWeight: 600, lineHeight: 1.35, color: strong, overflowWrap: "anywhere" } }, d.title),
      h("span", { style: { fontSize: 13, lineHeight: 1.4, color: soft, overflowWrap: "anywhere" } }, d.by),
      h("span", { style: { display: "flex", flexWrap: "wrap", gap: "4px 10px", fontSize: 12.5, color: muted } },
        d.legend.slice(0, 3).map((l) => h("span", { key: l.tag, style: count }, h("span", { style: { width: 8, height: 8, borderRadius: 4, background: COLORS[l.color].dot } }), l.n + " " + l.label.toLowerCase())),
        d.figures > 0 && h("span", null, d.figures + (d.figures === 1 ? " figure" : " figures")),
        h("span", { style: { fontFamily: mono } }, d.tokens)));
  }

  function Viewer({ d, taskId, listOpen, onToggleList }) {
    const rev = contentHash(d.text);
    const [only, setOnly] = React.useState(null);
    const [mode, setMode] = React.useState("rendered");
    React.useEffect(() => { setOnly(null); setMode("rendered"); }, [d.id]);
    return h("div", { "data-testid": "viewer", style: { flex: "1 1 0", minWidth: 0, overflow: "auto", background: "#fdfdfb", display: "flex", flexDirection: "column" } },
      h("div", { style: { position: "sticky", top: 0, zIndex: 1, background: "#fdfdfb", padding: "18px 28px 12px", borderBottom: "1px solid #ecece7", display: "flex", flexDirection: "column", gap: 8 } },
        h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "4px 12px" } },
          h("button", { type: "button", "data-testid": "toggle-list", onClick: onToggleList, title: listOpen ? "Hide the list" : "Show the list", "aria-label": listOpen ? "Hide the list" : "Show the list",
            style: { alignSelf: "center", border: "1px solid #e2e2dd", background: "#ffffff", color: muted, borderRadius: 6, width: 26, height: 26, padding: 0, cursor: "pointer", fontFamily: font, fontSize: 13.5, lineHeight: 1 } }, listOpen ? "‹" : "›"),
          h("h1", { style: { margin: 0, fontSize: 22, fontWeight: 600, lineHeight: 1.2, color: strong } }, d.title),
          h("span", { style: { fontSize: 13, color: soft } }, d.file ? d.file + ", in the card folder" : "Written by " + d.by),
          h("span", { style: { fontSize: 13, color: soft, fontFamily: mono } }, d.tokens)),
        h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, fontSize: 13 } },
          d.readBy.length > 0 && [h("span", { key: "rb", style: { color: soft } }, "Read by"), d.readBy.map((r) => h("span", { key: r, style: pill }, r))],
          d.legend.length > 0
            ? [h("span", { key: "lg", style: { color: soft, marginLeft: d.readBy.length ? 6 : 0 } }, "Legend"),
               h("button", { key: "all", type: "button", "data-filter": "all", onClick: () => setOnly(null), style: chip(!only) }, "All"),
               d.legend.map((l) => h("button", { key: l.tag, type: "button", "data-filter": l.tag, onClick: () => setOnly(only === l.tag ? null : l.tag), style: chip(only === l.tag) },
                 h("span", { style: { width: 8, height: 8, borderRadius: 4, background: COLORS[l.color].dot } }), l.label + " · " + l.n))]
            : h("span", { key: "nl", "data-testid": "no-legend", style: { ...pill, color: muted, marginLeft: d.readBy.length ? 6 : 0 } }, "No legend"),
          h("span", { style: { flex: 1 } }),
          h("span", { "data-testid": "live", title: "The panel re-reads this document when its file changes", style: { display: "inline-flex", alignItems: "center", gap: 6, color: soft } }, h("span", { style: { width: 8, height: 8, borderRadius: 4, background: "#2e8b4e" } }), "Live"),
          h("span", { role: "group", "aria-label": "View", style: { display: "inline-flex", padding: 2, borderRadius: 8, background: "#ebebe7" } },
            ["rendered", "source"].map((m) => h("button", { key: m, type: "button", "data-mode": m, "aria-pressed": mode === m, onClick: () => setMode(m),
              style: { border: 0, background: mode === m ? "#ffffff" : "transparent", boxShadow: mode === m ? "0 1px 2px rgba(0,0,0,.08)" : "none", borderRadius: 6, padding: "4px 12px", fontSize: 13, cursor: "pointer", minHeight: 28, fontFamily: font, color: strong } }, m === "rendered" ? "Rendered" : "Source"))))),
      mode === "source"
        ? h("pre", { "data-testid": "source", style: { margin: "16px 28px 28px", maxWidth: 780, padding: 16, border: "1px solid #e4e4df", borderRadius: 10, background: "#ffffff", fontFamily: mono, fontSize: 13, lineHeight: 1.55, whiteSpace: "pre-wrap", overflowWrap: "anywhere", color: "#33332f" } }, d.text)
        : h("div", { "data-testid": "doc-body", style: { padding: "8px 28px 48px", maxWidth: 836, width: "100%", boxSizing: "border-box" } },
            d.blocks.map((b, i) => h(Block, { key: i, b, taskId, rev, dim: !!only && !(b.k === "m" && b.tag === only) }))));
  }

  return function DocumentsPanel({ taskId, openRequest }) {
    const [state, setState] = React.useState({ loading: true, docs: [], error: "" });
    const [sel, setSel] = React.useState(null);
    const pending = React.useRef(null);
    const [asked, setAsked] = React.useState(0);
    // An agent asked to open a file: wait for it to be listed (see pickOpen).
    React.useEffect(() => {
      const p = takeRequest(openRequest, handled.id, Date.now());
      if (openRequest) handled.id = openRequest.id;
      if (!p) return;
      pending.current = p;
      setAsked((n) => n + 1);
    }, [openRequest && openRequest.id]);
    // An open request wins; with none, the first load picks the newest card file.
    React.useEffect(() => {
      if (state.loading) return;
      const r = pickOpen(state.docs, pending.current, Date.now());
      pending.current = r.keep;
      if (r.sel) setSel(r.sel);
      else if (state.docs.length) setSel((s) => s || defaultDoc(state.docs).id);
    }, [state, asked]);
    const [listWidth, setListWidth] = React.useState(() => readPref("listWidth", 264));
    const [listOpen, setListOpen] = React.useState(() => readPref("listOpen", true));
    React.useEffect(() => writePref("listWidth", listWidth), [listWidth]);
    React.useEffect(() => writePref("listOpen", listOpen), [listOpen]);
    // Drag the line between the list and the document to resize the list.
    const startDrag = (e) => {
      e.preventDefault();
      const x0 = e.clientX, w0 = listWidth;
      const move = (ev) => setListWidth(clampListWidth(w0 + ev.clientX - x0));
      const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    };
    // Load once, then poll the plugin server every 3 s while the panel is open. The
    // document list is replaced only when the content hash changes, so the scroll
    // position and the drawn figures stay put. The Plan and task documents are
    // re-read on every 4th tick.
    React.useEffect(() => {
      let live = true, busy = false, tick = 0, others = [], hash = "";
      const apply = (docs, error, first) => {
        const next = hashDocs(docs, error);
        if (!first && next === hash) return;
        hash = next;
        setState({ loading: false, docs, error });
      };
      setState({ loading: true, docs: [], error: "" });
      const run = async (first) => {
        if (busy) return;
        busy = true;
        try {
          if (first || tick % 4 === 0) others = await loadOthers(host, taskId);
          const folder = await loadFolder(host, taskId);
          if (live) apply(others.concat(folder.docs), folder.error, first);
        } finally { busy = false; }
      };
      run(true);
      const timer = setInterval(() => { tick++; run(false); }, POLL_MS);
      return () => { live = false; clearInterval(timer); };
    }, [taskId]);
    const cur = state.docs.find((d) => d.id === sel) || defaultDoc(state.docs);
    const note = (msg) => h("div", { style: { padding: 24, fontSize: 13.5, color: muted, fontFamily: font } }, msg);
    if (state.loading) return note("Loading documents…");
    if (!cur) return note(state.error ? "Could not read the card folder: " + state.error : "No documents on this card yet.");
    return h("div", { "data-testid": "documents-panel", style: { display: "flex", height: "100%", overflow: "hidden", fontFamily: font, color: body, background: "#fdfdfb" } },
      listOpen && h("div", { "data-testid": "doc-list", style: { flex: "0 0 " + listWidth + "px", width: listWidth, minWidth: 0, overflow: "auto", background: "#fafaf8", padding: 8, boxSizing: "border-box", display: "flex", flexDirection: "column", gap: 2 } },
        h("div", { style: { padding: "6px 10px 8px", fontSize: 13, color: muted } }, state.docs.length + (state.docs.length === 1 ? " document" : " documents") + " on this card"),
        state.docs.map((d) => h(Item, { key: d.id, d, active: d.id === cur.id, onPick: () => setSel(d.id) })),
        state.error && h("div", { style: { padding: 8, fontSize: 12.5, color: "#a1281d" } }, "Card folder: " + state.error)),
      listOpen && h("div", { "data-testid": "list-resizer", role: "separator", "aria-orientation": "vertical", title: "Drag to resize the list", onPointerDown: startDrag,
        style: { flex: "0 0 5px", cursor: "col-resize", background: "linear-gradient(to right, transparent 2px, #e8e8e3 2px, #e8e8e3 3px, transparent 3px)" } }),
      h(Viewer, { d: cur, taskId, listOpen, onToggleList: () => setListOpen(!listOpen) }));
  };
}

const definition = {
  initialize(registry, host) {
    registry.registerTaskPanel({ id: "documents", title: "Documents", icon: "book", Component: makeView(host) });
  },
  destroy() {},
  internals: { mediaKind, takeRequest, pickOpen, defaultDoc, parseStatechart, metroSvg, FIGURES, figureSize, contentHash, hashDocs, reasonOf, vegaSetup, excalidrawSkeleton, fixFontPath, loadOthers, loadFolder, clampListWidth, readPref, parseLegend, parseBlocks, buildDoc, formatTokens, estimateTokens, titleFromName, loadDocs, makeView },
};

window.registerKandevPlugin(PLUGIN_ID, definition);
