import assert from "node:assert/strict";
import test from "node:test";

async function load() {
  let def;
  globalThis.window = { registerKandevPlugin: (_id, d) => { def = d; } };
  await import(new URL(`../ui/bundle.js?t=${Math.random()}`, import.meta.url));
  return def;
}
const { internals: I, initialize } = await load();

const LEGEND = "<!-- legend\nyay: green | You answered\ncheck: amber | Assumed: check me\nread-by: Spec, Build\n-->\n";

test("parseLegend", () => {
  const rows = [
    ["reads entries and read-by", LEGEND + "# Hi", { tags: ["yay", "check"], readBy: ["Spec", "Build"], body: "# Hi" }],
    ["no legend leaves the text alone", "# Hi\n{yay} x", { tags: [], readBy: [], body: "# Hi\n{yay} x" }],
    ["a legend that is not first is ignored", "text\n" + LEGEND, { tags: [], readBy: [], body: "text\n" + LEGEND }],
    ["unknown colour falls back to grey", "<!-- legend\nx: pink | X\n-->\nbody", { tags: ["x"], readBy: [], body: "body", colors: ["grey"] }],
  ];
  for (const [name, text, want] of rows) {
    const got = I.parseLegend(text);
    assert.deepEqual(got.legend.map((l) => l.tag), want.tags, name);
    assert.deepEqual(got.readBy, want.readBy, name);
    assert.equal(got.body, want.body, name);
    if (want.colors) assert.deepEqual(got.legend.map((l) => l.color), want.colors, name);
  }
  assert.deepEqual(I.parseLegend(LEGEND).legend[1], { tag: "check", color: "amber", label: "Assumed: check me" });
});

test("parseBlocks", () => {
  const { legend } = I.parseLegend(LEGEND);
  const rows = [
    ["tag hidden, line marked", "{yay} Claude token: OAuth", [{ k: "m", tag: "yay", color: "green", text: "Claude token: OAuth" }]],
    ["tag after a bullet", "- {check} The code template", [{ k: "m", tag: "check", text: "The code template" }]],
    ["unknown tag stays a plain line, tag text kept", "{nope} hello", [{ k: "p", text: "{nope} hello" }]],
    ["plain lines join into a paragraph", "a\nb\n\nc", [{ k: "p", text: "a b" }, { k: "p", text: "c" }]],
    ["marked line splits a paragraph", "a\n{yay} b\nc", [{ k: "p", text: "a" }, { k: "m", text: "b" }, { k: "p", text: "c" }]],
    ["heading, list, fence", "## H\n- one\n```\n{yay} not a mark\n```", [{ k: "h", level: 2, text: "H" }, { k: "li", text: "one" }, { k: "code", text: "{yay} not a mark" }]],
    ["indented line after a list item continues the item", "1. one\n   more\n2. two", [{ k: "li", text: "one more" }, { k: "li", text: "two" }]],
    ["vega-lite fence is a chart with its caption", "> Look here.\n```vega-lite\n{\"a\":1}\n```", [{ k: "fig", lang: "vega-lite", code: "{\"a\":1}", caption: "Look here." }]],
    ["caption is only a quote right before the fence", "> far\n\n```mermaid\nA-->B\n```", [{ k: "quote", text: "far" }, { k: "fig", lang: "mermaid", caption: "" }]],
    ["excalidraw fence without caption", "```excalidraw\n{}\n```", [{ k: "fig", lang: "excalidraw", caption: "" }]],
    ["only the line right before is the caption", "> one\n> two\n```mermaid\nx\n```", [{ k: "quote", text: "one" }, { k: "fig", caption: "two" }]],
    ["other fences stay code", "```js\nx\n```", [{ k: "code", text: "x" }]],
    ["table keeps rows, drops the divider", "| a | b |\n|---|---|\n| 1 | 2 |", [{ k: "table", rows: [["a", "b"], ["1", "2"]] }]],
    ["whole-line png is an image", "![a](testing/01.png)", [{ k: "media", kind: "img", alt: "a", src: "testing/01.png" }]],
    ["whole-line webm is a video", "text\n![v](testing/01-x.webm)", [{ k: "p", text: "text" }, { k: "media", kind: "video", src: "testing/01-x.webm" }]],
    ["a gif line stays a paragraph", "![g](x.gif)", [{ k: "p", text: "![g](x.gif)" }]],
    ["an image inside a sentence stays a paragraph", "see ![a](x.png) here", [{ k: "p", text: "see ![a](x.png) here" }]],
  ];
  for (const [name, text, want] of rows) {
    const got = I.parseBlocks(text, legend);
    assert.equal(got.length, want.length, name);
    want.forEach((w, i) => { for (const k of Object.keys(w)) assert.deepEqual(got[i][k], w[k], `${name}: ${k}`); });
  }
  // Media renders only in a card-folder document: with no file, the line is a paragraph.
  assert.deepEqual(I.buildDoc({ id: "plan", title: "Plan", by: "x", text: "![a](x.png)" }).blocks.map((b) => [b.k, b.text]), [["p", "![a](x.png)"]]);
  assert.equal(I.buildDoc({ id: "f", title: "T", by: "x", file: "testing.md", text: "![a](x.png)" }).blocks[0].k, "media");
  assert.deepEqual(["a.PNG", "b.jpeg", "c.mp4", "d.gif", "e"].map(I.mediaKind), ["img", "img", "video", null, null]);
  // With no legend, a tag is never a mark.
  assert.equal(I.parseBlocks("{yay} x", [])[0].k, "p");
});

test("buildDoc counts, tokens and titles", () => {
  const d = I.buildDoc({ id: "f", title: "Brief", by: "x", text: LEGEND + "{yay} a\n{yay} b\n{check} c\nplain" });
  assert.deepEqual(d.legend.map((l) => [l.tag, l.n]), [["yay", 2], ["check", 1]]);
  assert.deepEqual(d.readBy, ["Spec", "Build"]);
  const rows = [[0, "~0 tokens"], [4, "~1 tokens"], [400, "~100 tokens"], [7600, "~1.9K tokens"], [8000, "~2K tokens"]];
  for (const [chars, want] of rows) assert.equal(I.formatTokens(I.estimateTokens("x".repeat(chars))), want);
  assert.equal(I.titleFromName("spec-review.md"), "Spec review");
  assert.equal(I.titleFromName("pr-body.md"), "Pr body");
});

const CHART = `stateDiagram-v2
  [*] --> Chat
  Chat --> Asked: you type
  Asked --> Ready: it starts
  Ready --> Ready: you ask
  Asked --> Bad: it breaks
  Ready --> Lost: it is lost
  state "Task chat" as Chat
  state "Could not start. Say again" as Bad
  state "Gone. Retry" as Lost
  class Bad, Lost bad`;

test("statecharts: spine, loop, branches; anything else falls back", () => {
  const m = I.parseStatechart(CHART);
  assert.deepEqual(m.spine, [{ name: "Task chat", step: "you type" }, { name: "Asked", step: "it starts" }, { name: "Ready", step: "" }]);
  assert.deepEqual(m.loop, { at: 2, label: "you ask" });
  assert.deepEqual(m.branches, [{ from: 1, label: "it breaks", to: "Could not start", next: "Say again" }, { from: 2, label: "it is lost", to: "Gone", next: "Retry" }]);
  assert.equal(I.parseStatechart("flowchart LR\nA-->B"), null, "other kinds go to Mermaid");
  assert.equal(I.parseStatechart("stateDiagram-v2\n  A --> B"), null, "no start");
  assert.equal(I.parseStatechart("stateDiagram-v2\n  [*] --> A"), null, "one station");
  assert.deepEqual(I.parseStatechart("stateDiagram-v2\n[*] --> A\nA --> B\nB --> A").spine.map((s) => s.name), ["A", "B"], "stops before a revisit");
  const wide = I.metroSvg(m, 900), narrow = I.metroSvg(m, 400);
  assert.match(wide, /data-metro="horizontal"/);
  assert.match(narrow, /data-metro="vertical"/);
  assert.match(wide, /Could not start/);
  assert.match(I.metroSvg(I.parseStatechart(CHART.replace("Task chat", "<b>")), 900), /&lt;b&gt;/, "text is escaped");
});

test("a document is titled by its first heading", () => {
  assert.equal(I.buildDoc({ id: "f", title: "Fallback", by: "x", text: "# Real title\nbody" }).title, "Real title");
  assert.equal(I.buildDoc({ id: "f", title: "Fallback", by: "x", text: "body\n# later" }).title, "Fallback");
});

test("registers one task panel called Documents", () => {
  const panels = [];
  initialize({ registerTaskPanel: (p) => panels.push(p) }, { jsx() {}, React: { memo: (c) => c }, api: {} });
  assert.equal(panels.length, 1);
  assert.equal(panels[0].id, "documents");
  assert.equal(panels[0].title, "Documents");
  assert.equal(typeof panels[0].Component, "function");
});

test("loadDocs: plan first, then folder files; a failing folder is an error not a crash", async () => {
  const sockets = [];
  globalThis.WebSocket = class {
    constructor() { sockets.push(this); setTimeout(() => this.onopen(), 0); }
    send(m) { const r = JSON.parse(m); setTimeout(() => this.onmessage({ data: JSON.stringify({ id: r.id, type: "response", payload: { title: "Plan", content: "{x} a", created_by: "agent" } }) }), 0); }
    close() {}
  };
  globalThis.fetch = async () => ({ ok: false });
  const ok = { api: { baseUrl: "http://x", fetch: async () => ({ ok: true, json: async () => ({ files: [{ name: "brief.md", content: "hi" }] }) }) } };
  const r = await I.loadDocs(ok, "t1");
  assert.deepEqual(r.docs.map((d) => d.id), ["plan", "file:brief.md"]);
  assert.equal(r.docs[0].by, "agent");
  const bad = { api: { baseUrl: "http://x", fetch: async () => ({ ok: false, json: async () => ({ error: "boom" }) }) } };
  const r2 = await I.loadDocs(bad, "t1");
  assert.deepEqual(r2.docs.map((d) => d.id), ["plan"]);
  assert.equal(r2.error, "boom");
});

test("list width is clamped and the saved layout survives bad storage", () => {
  const store = {};
  globalThis.window.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } };
  const rows = [
    ["too narrow", 20, 140], ["too wide", 2000, 520], ["kept", 260.4, 260],
  ];
  for (const [name, w, want] of rows) assert.equal(I.clampListWidth(w), want, name);
  const key = "kandev-plugin-documents:";
  const prefs = [
    ["missing width uses the default", "listWidth", undefined, 210, 210],
    ["saved width is clamped", "listWidth", "9999", 210, 520],
    ["broken JSON uses the default", "listWidth", "{", 210, 210],
    ["saved fold is kept", "listOpen", "false", true, false],
    ["wrong type uses the default", "listOpen", "\"no\"", true, true],
  ];
  for (const [name, k, raw, fallback, want] of prefs) {
    if (raw === undefined) delete store[key + k]; else store[key + k] = raw;
    assert.equal(I.readPref(k, fallback), want, name);
  }
  delete globalThis.window.localStorage;
});

test("figures: sizing, theme, errors", () => {
  const sizes = [[600, "600px", "480px"], [1000.4, "1000px", "800px"], [0, "600px", "480px"], [NaN, "600px", "480px"]];
  for (const [n, width, minWidth] of sizes) {
    const z = I.figureSize(n);
    assert.deepEqual([z.width, z.minWidth, z.maxWidth], [width, minWidth, "100%"], String(n));
  }
  assert.equal(I.vegaSetup("{}", 400).config.legend.columns, 2);
  assert.equal(I.vegaSetup("{}", 520).config.legend.columns, 4);
  assert.equal(I.vegaSetup('{"width":300}', 800).spec.width, 300, "the document's spec wins");
  assert.equal(I.vegaSetup("{}", 800).spec.width, "container");
  assert.equal(I.vegaSetup("{}", 800).config.axisY.labelLimit, 220);
  assert.equal(I.vegaSetup("{}", 800, 140).config.axisY.labelLimit, 140);
  assert.throws(() => I.vegaSetup("[1]", 800), /JSON object/);
  assert.throws(() => I.vegaSetup("{nope", 800));
  const sk = I.excalidrawSkeleton('{"elements":[{"type":"rectangle","label":{"text":"a"}},{"type":"arrow","strokeColor":"#f00"}]}');
  assert.deepEqual([sk[0].strokeColor, sk[0].roughness, sk[0].roundness, sk[0].label.fontFamily, sk[0].label.fontSize], ["#1d1d1b", 1, { type: 3 }, 1, 18]);
  assert.deepEqual([sk[1].strokeColor, sk[1].roundness], ["#f00", null]);
  assert.throws(() => I.excalidrawSkeleton("{}"), /elements/);
  assert.equal(I.fixFontPath("url(/x/dist//dist/a.woff2)"), "url(/x/dist/a.woff2)");
  assert.equal(I.reasonOf(new Error("Parse error\nline 2")), "Parse error");
  assert.equal(I.reasonOf(new Error("x".repeat(300))).length, 200);
  assert.deepEqual(Object.keys(I.FIGURES), ["vega-lite", "mermaid", "excalidraw"]);
});

test("a document counts its figures and keeps its text; the hash moves only with content", () => {
  const d = I.buildDoc({ id: "f", title: "T", by: "x", text: "> c\n```mermaid\nA-->B\n```\n```vega-lite\n{}\n```\n```js\n1\n```" });
  assert.equal(d.figures, 2);
  assert.ok(d.text.startsWith("> c"));
  const a = I.buildDoc({ id: "f", title: "T", by: "x", text: "one" }), b = I.buildDoc({ id: "f", title: "T", by: "x", text: "two" });
  assert.equal(I.hashDocs([a], ""), I.hashDocs([I.buildDoc({ id: "f", title: "T", by: "y", text: "one" })], ""));
  assert.notEqual(I.hashDocs([a], ""), I.hashDocs([b], ""));
  assert.notEqual(I.hashDocs([a], ""), I.hashDocs([a], "boom"));
  assert.notEqual(I.hashDocs([a], ""), I.hashDocs([], ""));
});

const doc = (file, modified) => I.buildDoc({ id: file ? "file:" + file : "plan", title: "T", by: "x", text: "x", file, modified });

test("open requests: act once per id, select the file when it is listed, drop it after 10 s", () => {
  const req = { id: "r1", params: { file: "testing.md" } };
  const takes = [
    ["new id with a file", req, "r0", { file: "testing.md", at: 5 }],
    ["handled id", req, "r1", null],
    ["no file param", { id: "r2", params: {} }, "r1", null],
    ["file is not a string", { id: "r2", params: { file: 3 } }, "r1", null],
    ["no request", undefined, "r1", null],
  ];
  for (const [name, r, last, want] of takes) assert.deepEqual(I.takeRequest(r, last, 5), want, name);
  const docs = [doc("", ""), doc("brief.md", "2026-12-09T10:00:00Z")];
  const pending = { file: "testing.md", at: 1000 };
  const picks = [
    ["listed", docs.concat(doc("testing.md", "2026-12-09T09:00:00Z")), pending, 2000, { sel: "file:testing.md", keep: null }],
    ["not yet listed", docs, pending, 2000, { sel: null, keep: pending }],
    ["after 10 s", docs, pending, 11001, { sel: null, keep: null }],
    ["nothing pending", docs, null, 2000, { sel: null, keep: null }],
  ];
  for (const [name, ds, p, now, want] of picks) assert.deepEqual(I.pickOpen(ds, p, now), want, name);
});

test("default document: the newest card-folder file, else the first", () => {
  const rows = [
    ["newest card file wins over the Plan", [doc("", ""), doc("brief.md", "2026-12-09T09:00:00Z"), doc("testing.md", "2026-12-09T10:00:00Z")], "file:testing.md"],
    ["a tie keeps list order", [doc("", ""), doc("brief.md", "2026-12-09T10:00:00Z"), doc("spec.md", "2026-12-09T10:00:00Z")], "file:brief.md"],
    ["no card file gives the first", [doc("", ""), I.buildDoc({ id: "task:a", title: "A", by: "x", text: "x" })], "plan"],
  ];
  for (const [name, docs, want] of rows) assert.equal(I.defaultDoc(docs).id, want, name);
  assert.equal(I.defaultDoc([]), undefined);
});
