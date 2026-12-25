/* DSC540 notebook viewer. Tap a cell to edit it or leave a note.
   The page reads the .ipynb files straight from the repo, so whatever is on main is what you see.
   Edits and notes are kept in this browser (localStorage). The list of changes turns them into one
   message to paste to Claude, who applies them to the notebook. When the notebook on main matches
   an edit, that edit clears itself. */

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const src = (cell) => (Array.isArray(cell.source) ? cell.source.join("") : cell.source || "");

let notebooks = [];          // from site/notebooks.json
const loaded = new Map();    // path -> { nb, cells, byId }

/* ------------------------------------------------------------ storage */
// One record per notebook: { edits: { cellId: { orig, text } }, notes: [ { id, cellId, quote, text } ] }
const Store = {
  key: (path) => `dsc540-review:${path}`,
  get(path) {
    try { return Object.assign({ edits: {}, notes: [] }, JSON.parse(localStorage.getItem(this.key(path)))); }
    catch { return { edits: {}, notes: [] }; }
  },
  set(path, rec) {
    if (!Object.keys(rec.edits).length && !rec.notes.length) localStorage.removeItem(this.key(path));
    else localStorage.setItem(this.key(path), JSON.stringify(rec));
    drawBar();
  },
  count(path) { const r = this.get(path); return { edits: Object.keys(r.edits).length, notes: r.notes.length }; },
  total() {
    return notebooks.reduce((t, n) => { const c = this.count(n.path); t.edits += c.edits; t.notes += c.notes; return t; }, { edits: 0, notes: 0 });
  },
};

function plural(n, word) { return `${n} ${word}${n === 1 ? "" : "s"}`; }

/* ------------------------------------------------------------ python highlighting */
const KW = new Set("False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case".split(" "));
const BI = new Set("print len range sorted enumerate zip list dict set tuple str int float bool open sum min max abs map filter isinstance type round any all reversed iter next super object input format repr hash id chr ord divmod pow".split(" "));
const TOKEN = /(#[^\n]*)|([rbfuRBFU]{0,2}(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'))|(\b\d[\d_]*\.?\d*(?:e[+-]?\d+)?j?\b)|([A-Za-z_]\w*)(?=\s*\()|([A-Za-z_]\w*)/g;

function highlight(code) {
  let out = "", last = 0, m;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(code))) {
    out += esc(code.slice(last, m.index));
    const [tok, com, str, num, call, word] = m;
    if (com) out += `<span class="t-com">${esc(com)}</span>`;
    else if (str) out += `<span class="t-str">${esc(str)}</span>`;
    else if (num) out += `<span class="t-num">${esc(num)}</span>`;
    else {
      const w = call || word;
      const cls = KW.has(w) ? "t-kw" : BI.has(w) ? "t-bi" : call ? "t-fn" : "";
      out += cls ? `<span class="${cls}">${esc(w)}</span>` : esc(w);
    }
    last = m.index + tok.length;
  }
  return out + esc(code.slice(last));
}

/* ------------------------------------------------------------ outputs */
const stripAnsi = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");

// Up to three charts show at once. With more, two show and a button opens the rest.
function renderOutputs(cell, stale) {
  const outs = cell.outputs || [];
  if (!outs.length) return "";
  const rest = [], charts = [];
  for (const o of outs) {
    const d = o.data || {};
    if (o.output_type === "stream") rest.push(`<pre class="out ${o.name === "stderr" ? "err" : ""}">${esc([].concat(o.text).join(""))}</pre>`);
    else if (o.output_type === "error") rest.push(`<pre class="out err">${esc(stripAnsi((o.traceback || []).join("\n")) || `${o.ename}: ${o.evalue}`)}</pre>`);
    else if (d["image/png"]) charts.push(`<img alt="chart output" src="data:image/png;base64,${[].concat(d["image/png"]).join("").trim()}">`);
    else if (d["text/html"]) rest.push(`<div class="scroll">${[].concat(d["text/html"]).join("")}</div>`);
    else if (d["text/plain"]) rest.push(`<pre class="out">${esc([].concat(d["text/plain"]).join(""))}</pre>`);
  }
  const some = charts.length > 3 && !cell.open;
  return `<div class="outs${stale ? " old" : ""}">${rest.join("")}
    ${charts.length ? `<div class="charts">${(some ? charts.slice(0, 2) : charts).join("")}</div>` : ""}
    ${some ? `<button class="more" type="button" data-do="charts">Show ${charts.length - 2} more charts</button>` : ""}</div>`;
}

/* ------------------------------------------------------------ loading */
async function loadNotebook(path) {
  if (loaded.has(path)) return loaded.get(path);
  // no-cache: always ask Pages whether there's a newer copy, so a fresh save shows up on reload
  const res = await fetch(path, { cache: "no-cache" });
  if (!res.ok) throw new Error(`Couldn't load ${path} (${res.status})`);
  const nb = await res.json();
  const cells = nb.cells.map((c, i) => ({ ...c, n: i + 1, id: c.id || `cell-${i + 1}`, text: src(c) }));
  // The section each cell sits under: the last heading above it.
  let section = "";
  for (const c of cells) {
    if (c.cell_type === "markdown") {
      const h = c.text.split("\n").find((l) => /^#{1,4}\s/.test(l));
      if (h) section = h.replace(/^#+\s*/, "").trim();
    }
    c.section = section;
  }
  const entry = { nb, cells, byId: new Map(cells.map((c) => [c.id, c])) };
  loaded.set(path, entry);
  return entry;
}

// Compare saved edits with the notebook as it is now. An edit whose text is now in the notebook
// has been applied, so it's dropped. One whose original no longer matches is marked stale.
function reconcile(path, entry) {
  const rec = Store.get(path);
  let applied = 0;
  for (const [id, e] of Object.entries(rec.edits)) {
    const cell = entry.byId.get(id);
    if (cell && cell.text === e.text) { delete rec.edits[id]; applied++; }
    else e.stale = !cell || cell.text !== e.orig;
  }
  Store.set(path, rec);
  return applied;
}

/* ------------------------------------------------------------ small pieces */
const PENCIL = `<svg role="img" aria-label="Yours" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z"/></svg>`;
const onPhone = () => innerWidth <= 900;
const newId = () => Date.now().toString(36);

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
}

// "Are you sure?" The safe choice has the focus, and Escape means no.
function sure(title, detail, yes, no = "Cancel") {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.innerHTML = `<h2>${esc(title)}</h2><p>${esc(detail)}</p><div class="keys">
      <button class="btn go" type="button" autofocus>${esc(no)}</button><button class="btn risk" type="button">${esc(yes)}</button></div>`;
    let answer = false;
    $(".go", d).onclick = () => d.close();
    $(".risk", d).onclick = () => { answer = true; d.close(); };
    d.addEventListener("close", () => { d.remove(); resolve(answer); });
    document.body.append(d);
    d.showModal();
  });
}

// Line-by-line comparison of the saved cell and your edit
function diff(a, b) {
  a = a.split("\n"); b = b.split("\n");
  const L = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  }
  let i = 0, j = 0, out = "";
  const put = (cls, sign, text) => { out += `<div class="${cls}">${sign} ${esc(text) || " "}</div>`; };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { put("", "\u00a0", a[i]); i++; j++; }
    else if (i < a.length && (j === b.length || L[i + 1][j] >= L[i][j + 1])) put("d", "−", a[i++]);
    else put("a", "+", b[j++]);
  }
  return `<div class="diff">${out}</div>`;
}

/* ------------------------------------------------------------ the notebook on screen */
let current = null;   // { meta, entry }
let sel = null;       // id of the cell you tapped
let mode = null;      // what's open: { kind: "edit" | "note", cell: id or null for the whole notebook, note: id }
let secs = [];        // the notebook's ## headings: { id, title }

function cellEl(id) { return document.querySelector(`.cell[data-id="${CSS.escape(id)}"]`); }

const noteCard = (n) => `<div class="mine note" data-note="${esc(n.id)}"><span class="tag">${PENCIL}</span>
  <p>${esc(n.text)}</p><button type="button" data-do="change-note">Change</button></div>`;

const noteEditor = (text, saved, label) => `<div class="editor">
  <div class="chips">${["Explain this to me", "Make this simpler", "Check this is right"].map((t) => `<button type="button" data-chip="${t}">${t}</button>`).join("")}</div>
  <textarea id="ed" aria-label="${label}" placeholder="A change you want, or a question">${esc(text)}</textarea>
  <div class="keys"><button class="btn go" type="button" data-do="done">Done</button>
  <button class="btn" type="button" data-do="delete-note">Delete note</button></div></div>`;

function notesHtml(cellId) {
  const notes = Store.get(current.meta.path).notes.filter((n) => (n.cellId || null) === cellId);
  const open = mode?.kind === "note" && mode.cell === cellId ? mode.note : null;
  const label = cellId ? "Note on this cell" : "Note on the whole notebook";
  return notes.map((n) => (n.id === open ? noteEditor(n.text, true, label) : noteCard(n))).join("")
    + (open && !notes.some((n) => n.id === open) ? noteEditor("", false, label) : "");
}

function drawPageNotes() { $("#pageNotes").innerHTML = notesHtml(null); wireEditor($("#pageNotes")); }

function drawCell(cell) {
  const el = cellEl(cell.id);
  if (!el) return;
  const rec = Store.get(current.meta.path);
  const edit = rec.edits[cell.id];
  const text = edit ? edit.text : cell.text;
  const code = cell.cell_type === "code";
  const busy = mode?.cell === cell.id;
  const editing = busy && mode.kind === "edit";
  const hasNotes = rec.notes.some((n) => n.cellId === cell.id);
  el.className = ["cell", code ? "code" : "md", !code && /^>\s*\*\*DRAFT/.test(text) && "draft", sel === cell.id && "sel", busy && "busy", edit && !editing && "changed", (hasNotes || busy) && "has"].filter(Boolean).join(" ");

  const shown = code ? `<pre class="src"><code>${highlight(text)}</code></pre>` : `<div class="text">${marked.parse(text)}</div>`;
  const editor = `<div class="editor"><textarea id="ed" class="${code ? "mono" : ""}" aria-label="Edit cell ${cell.n}" spellcheck="${!code}" autocapitalize="off" autocorrect="off" autocomplete="off">${esc(text)}</textarea>
    <div class="keys"><button class="btn go" type="button" data-do="done">Done</button></div>
    ${code ? "" : `<div class="live text">${marked.parse(text)}</div>`}</div>`;
  el.innerHTML = `<div class="acts"><div><button type="button" data-do="edit">Edit</button><button type="button" data-do="note">Note</button></div></div>
    ${edit && !editing ? `<div class="mine edited"><span class="tag">${PENCIL}</span>
      <button class="deskonly" type="button" data-do="edit">Edit</button><button class="deskonly" type="button" data-do="note">Note</button>
      <button type="button" data-do="diff">${cell.diff ? "Hide" : "Show"} changes</button><button type="button" data-do="revert">Put back original</button>
      ${edit.stale ? `<span class="stale">The notebook has changed since this edit.</span>` : ""}</div>${cell.diff ? diff(cell.text, text) : ""}` : ""}
    ${editing ? editor : shown}
    ${code ? renderOutputs(cell, !!edit) : ""}
    ${notesHtml(cell.id)}`;
  wireEditor(el);
}

// Every keystroke is saved, so nothing is lost if the phone switches apps.
function wireEditor(host) {
  const box = $("#ed", host);
  if (!box) return;
  const { kind, cell: cellId, note } = mode;
  const path = current.meta.path;
  const cell = cellId && current.entry.byId.get(cellId);
  const grow = () => { box.style.height = "auto"; box.style.height = box.scrollHeight + 4 + "px"; };
  grow();
  box.addEventListener("input", () => {
    grow();
    const rec = Store.get(path);
    if (kind === "edit") {
      const was = rec.edits[cellId];
      if (box.value === cell.text) delete rec.edits[cellId];
      else rec.edits[cellId] = { ...was, id: was?.id ?? newId(), orig: was?.orig ?? cell.text, text: box.value };
      const live = $(".live", host);
      if (live) live.innerHTML = marked.parse(box.value);
    } else {
      const i = rec.notes.findIndex((n) => n.id === note);
      if (!box.value.trim()) { if (i >= 0) rec.notes.splice(i, 1); }
      else if (i >= 0) rec.notes[i].text = box.value;
      else rec.notes.push({ id: note, cellId, quote: cell ? firstLine(cell.text) : "", text: box.value });
    }
    Store.set(path, rec);
  });
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) { e.preventDefault(); setState(null); }
  });
}

const redraw = (id) => { const c = current.entry.byId.get(id); if (c) drawCell(c); };

// Change which cell is selected and which editor is open, and redraw what that touches.
function setState(cellId, open = null) {
  const touched = new Set([sel, mode?.cell, cellId, open?.cell].filter(Boolean));
  const page = (mode && !mode.cell) || (open && !open.cell);
  sel = cellId; mode = open;
  document.body.classList.toggle("typing", !!open);
  touched.forEach(redraw);
  if (page) drawPageNotes();
  drawBar();
  const box = $("#ed");
  if (box) {
    box.focus({ preventScroll: true });
    box.setSelectionRange(box.value.length, box.value.length);
    box.closest(".editor").scrollIntoView({ block: "nearest" });
  }
}

async function act(what, cellId, noteId) {
  const path = current.meta.path;
  if (what === "edit") return setState(cellId, { kind: "edit", cell: cellId });
  if (what === "note") return setState(cellId, { kind: "note", cell: cellId, note: newId() });
  if (what === "change-note") return setState(cellId, { kind: "note", cell: cellId, note: noteId });
  if (what === "done") return setState(null);
  if (what === "delete-note") {
    const id = mode.note, has = Store.get(path).notes.some((n) => n.id === id);
    if (has && !(await sure("Delete this note?", "This can't be undone.", "Delete note", "Keep note"))) return;
    const rec = Store.get(path);
    rec.notes = rec.notes.filter((n) => n.id !== id);
    Store.set(path, rec);
    return setState(null);
  }
  const cell = current.entry.byId.get(cellId);
  if (what === "charts") { cell.open = true; return drawCell(cell); }
  if (what === "diff") { cell.diff = !cell.diff; return drawCell(cell); }
  if (what === "revert") {
    if (!(await sure("Put back the original?", "This can't be undone.", "Put back original", "Keep my edit"))) return;
    const rec = Store.get(path);
    delete rec.edits[cellId];
    Store.set(path, rec);
    cell.diff = false;
    return drawCell(cell);
  }
}

/* ------------------------------------------------------------ getting around */
// The section you're in: the last heading above a third of the screen's height.
function here() {
  let cur = secs[0];
  for (const s of secs) if (cellEl(s.id)?.getBoundingClientRect().top < innerHeight * 0.35) cur = s;
  return cur;
}

function secButtons() {
  const h = here();
  return secs.map((s) => `<button type="button" data-sec="${esc(s.id)}" class="${s === h ? "on" : ""}">${esc(s.title)}</button>`).join("");
}

// Notebooks in order, as [{ name, parts: [{ sub, books }] }]
function groups() {
  const out = [];
  for (const n of notebooks) {
    let g = out.find((x) => x.name === n.group);
    if (!g) out.push(g = { name: n.group, parts: [] });
    let p = g.parts.find((x) => x.sub === (n.sub || ""));
    if (!p) g.parts.push(p = { sub: n.sub || "", books: [] });
    p.books.push(n);
  }
  return out;
}

function drawSide() {
  $("#side").innerHTML = `<a class="home" href="#/">DSC540</a>` + groups().map((g) => `<p>${esc(g.name)}</p>` + g.parts.map((p) =>
    (p.sub ? `<p class="sub">${esc(p.sub)}</p>` : "") + p.books.map((n) => {
      const on = current?.meta.id === n.id;
      return `<a class="nb${on ? " on" : ""}${p.sub ? " in" : ""}" href="#/nb/${esc(n.id)}"${on ? ` aria-current="page"` : ""}>${esc(n.title)}</a>${on && secs.length ? `<div class="secs">${secButtons()}</div>` : ""}`;
    }).join("")).join("")).join("") + `<button class="refresh" type="button" data-open="refresh" title="Refresh" aria-label="Refresh"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v4.5h-4.5"/></svg></button>`;
}

function drawBar() {
  const t = Store.total(), n = t.edits + t.notes;
  const head = $("#phoneChanges");
  head.hidden = !n;
  head.textContent = plural(n, "change");
  const picked = sel && !mode && current?.entry.byId.get(sel);
  const left = picked
    ? `<button class="phone grow" type="button" data-do="edit">Edit cell ${picked.n}</button><button class="phone" type="button" data-do="note">Note</button><button class="phone" type="button" data-do="done">Close</button>`
    : secs.length ? `<button class="phone grow" type="button" data-open="secs">${esc(here().title)}</button>` : "";
  $("#bar").innerHTML = left + (n ? `<button class="changes deskonly" type="button" data-open="changes">${plural(n, "change")}</button>` : "");
  $("#bar").hidden = onPhone() ? !left : !n;
}

function render(html) {
  $("#app").innerHTML = html;
  window.scrollTo(0, 0);
}

function leave() {
  current = null; sel = mode = null; secs = [];
  document.body.classList.remove("typing");
}

function drawHome() {
  leave();
  const row = (n) => {
    const c = Store.count(n.path), k = c.edits + c.notes;
    const due = n.due ? `Due ${n.due}` : "";
    return `<a class="row" href="#/nb/${esc(n.id)}"><div><b>${esc(n.title)}</b>${n.covers ? `<span>${esc(n.covers)}</span>` : ""}${due ? `<span>${esc(due)}</span>` : ""}</div><i>${k ? plural(k, "change") : ""}</i></a>`;
  };
  render(`<div class="homepage"><h1>Data Preparation</h1>${groups().map((g) => `<h2>${esc(g.name)}</h2>` + g.parts.map((p) =>
    `${p.sub ? `<h3>${esc(p.sub)}</h3>` : ""}<div class="books">${p.books.map(row).join("")}</div>`).join("")).join("")}</div>`);
  drawSide(); drawBar();
}

async function drawNotebook(id) {
  const meta = notebooks.find((n) => n.id === id);
  leave();
  if (!meta) { drawSide(); drawBar(); return render(`<p>No notebook called ${esc(id)}. <a href="#/">Back to notebooks</a></p>`); }
  render(`<p class="muted">Loading…</p>`);
  let entry;
  try { entry = await loadNotebook(meta.path); }
  catch (err) { drawSide(); drawBar(); return render(`<p class="warn">${esc(err.message)}</p>`); }
  if (location.hash !== `#/nb/${id}`) return;   // you've moved on while it loaded
  current = { meta, entry };
  const applied = reconcile(meta.path, entry);
  if (applied) toast(`${plural(applied, "edit")} now in the notebook, cleared`);
  secs = entry.cells.filter((c) => c.cell_type === "markdown").flatMap((c) => {
    const m = c.text.match(/^##\s+(.+)$/m);
    return m ? [{ id: c.id, title: m[1].trim() }] : [];
  });
  render(`<div class="top"><button class="link" type="button" data-open="page-note">Note on whole notebook</button></div>
    <div id="pageNotes"></div>${entry.cells.map((c) => `<section class="cell" data-id="${esc(c.id)}"></section>`).join("")}`);
  entry.cells.forEach(drawCell);
  drawPageNotes(); drawSide(); drawBar();
}

const firstLine = (t) => { const l = (t.split("\n").find((x) => x.trim()) || "").trim(); return l.length > 70 ? l.slice(0, 67) + "…" : l; };

/* ------------------------------------------------------------ export */
function fence(text) {
  let f = "~~~";
  while (text.includes(f)) f += "~";
  return f;
}

async function exportText() {
  let out = "", total = { edits: 0, notes: 0 };
  for (const meta of notebooks) {
    const rec = Store.get(meta.path);
    const edits = Object.entries(rec.edits);
    if (!edits.length && !rec.notes.length) continue;
    let entry = null;
    try { entry = await loadNotebook(meta.path); } catch {}
    total.edits += edits.length; total.notes += rec.notes.length;
    out += `\n# ${meta.path}\n`;
    const where = (id) => {
      const c = entry?.byId.get(id);
      return c ? `cell ${c.n} (${c.cell_type}, id ${id})${c.section ? ` under “${c.section}”` : ""}` : `cell id ${id} (no longer in the notebook)`;
    };
    // Edits in notebook order
    edits.sort((a, b) => (entry?.byId.get(a[0])?.n ?? 1e9) - (entry?.byId.get(b[0])?.n ?? 1e9));
    edits.forEach(([id, e], i) => {
      const lang = entry?.byId.get(id)?.cell_type === "markdown" ? "markdown" : "python";
      const f = fence(e.text);
      out += `\n## Edit ${i + 1} [e:${e.id || "-"}]: ${where(id)}\n`;
      if (e.stale) out += `(The notebook changed in this cell after I edited it. My edit was based on a cell starting: ${firstLine(e.orig)})\n`;
      out += `Replace the whole cell with:\n${f}${lang}\n${e.text}\n${f}\n`;
    });
    rec.notes.forEach((n, i) => {
      out += `\n## Note ${i + 1} [n:${n.id}]: ${n.cellId ? `${where(n.cellId)}, starting “${n.quote}”` : "whole notebook"}\n${n.text}\n`;
    });
  }
  const head = `DSC540 review: ${plural(total.edits, "edit")}, ${plural(total.notes, "note")}.\nWhen done, list the [e:] and [n:] refs in site/applied.json.\n`;
  return head + out;
}

/* ------------------------------------------------------------ side sheet: sections on a phone, changes everywhere */
// It slides up from the bottom bar on a phone, and in from the right on a computer.
let cameFrom = null, closing = null;
function slide(opening) {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const away = { transform: onPhone() ? "translateY(100%)" : "translateX(100%)" }, there = { transform: "none" };
  const how = { duration: still ? 0 : opening ? 300 : 200, easing: opening ? "cubic-bezier(.2,.8,.2,1)" : "ease-in", fill: opening ? "none" : "forwards" };
  $("#shade").animate(opening ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], how);
  return $("#sheet").animate(opening ? [away, there] : [there, away], how);
}
function settle() {   // drop any slide still running
  closing = null;
  [$("#sheet"), $("#shade")].forEach((el) => el.getAnimations().forEach((a) => a.cancel()));
}
function openSheet(html) {
  const fresh = $("#sheet").hidden || closing;
  if (fresh) cameFrom = document.activeElement;
  settle();
  $("#sheet").innerHTML = html;
  $("#sheet").hidden = $("#shade").hidden = false;
  document.body.style.overflow = "hidden";
  $("#sheet").focus({ preventScroll: true });
  if (fresh) slide(true);
}
function closeSheet() {
  if ($("#sheet").hidden || closing) return;
  const mine = closing = slide(false);
  mine.onfinish = () => {
    if (closing !== mine) return;   // it was opened again
    $("#sheet").hidden = $("#shade").hidden = true;
    settle();
  };
  document.body.style.overflow = "";
  if (cameFrom?.isConnected) cameFrom.focus({ preventScroll: true });
}

function allChanges() {
  return notebooks.flatMap((meta) => {
    const rec = Store.get(meta.path), n = (id) => loaded.get(meta.path)?.byId.get(id)?.n;
    return [...Object.entries(rec.edits).map(([cell, e]) => ({ meta, cell, kind: "Edit", text: e.text, n: n(cell) })),
      ...rec.notes.map((x) => ({ meta, cell: x.cellId, kind: "Note", text: x.text, n: n(x.cellId) }))].sort((a, b) => (a.n ?? 0) - (b.n ?? 0));
  });
}

async function showChanges() {
  const message = await exportText();   // also loads the notebooks, for the cell numbers
  const list = allChanges(), notes = Store.total().notes;
  if (!list.length) { closeSheet(); return; }
  openSheet(`<h2>${plural(list.length, "change")}</h2>
    <div class="list">${list.map((x, i) => `<button class="item" type="button" data-item="${i}"><b>${x.kind} · ${esc(x.meta.title)}, ${x.cell ? (x.n ? `cell ${x.n}` : "a cell that's gone") : "whole notebook"}</b><span>${esc(firstLine(x.text))}</span></button>`).join("")}</div>
    <div class="keys"><button class="btn go" type="button" id="copy">Copy for Claude</button><button class="btn" type="button" data-open="close">Close</button></div>
    <div class="keys">${notes ? `<button class="link" type="button" id="clearNotes">Clear notes</button>` : ""}<button class="link" type="button" id="clearAll">Clear everything</button></div>`);
  $("#copy").onclick = async () => {
    try { await navigator.clipboard.writeText(message); $("#copy").textContent = "Copied"; }
    catch {
      const box = document.createElement("textarea");
      box.readOnly = true; box.value = message; box.setAttribute("aria-label", "Message to copy");
      $("#sheet .list").replaceChildren(box); box.select();
    }
  };
  document.querySelectorAll("[data-item]").forEach((b) => { b.onclick = async () => {
    const x = list[b.dataset.item];
    closeSheet();
    if (current?.meta !== x.meta) { history.pushState(null, "", `#/nb/${x.meta.id}`); await drawNotebook(x.meta.id); }
    if (x.cell && cellEl(x.cell)) { setState(x.cell); cellEl(x.cell).scrollIntoView({ block: "start" }); }
    else window.scrollTo(0, 0);
  }; });
  const clear = async (title, detail, yes, change) => {
    if (!(await sure(title, detail, yes, "Keep them"))) return;
    for (const m of notebooks) { const r = Store.get(m.path); r.notes = []; if (change) r.edits = {}; Store.set(m.path, r); }
    if (current) { setState(null); current.entry.cells.forEach(drawCell); drawPageNotes(); } else drawHome();
    showChanges();
  };
  if ($("#clearNotes")) $("#clearNotes").onclick = () => clear(`Delete ${plural(notes, "note")}?`, "Your edits stay. This can't be undone.", "Delete notes", false);
  $("#clearAll").onclick = () => clear("Delete every edit and note?", "This covers all notebooks and can't be undone.", "Delete everything", true);
}

/* ------------------------------------------------------------ handled items */
// After a round, Claude lists the refs of the edits and notes it handled in site/applied.json:
// { "edits": [ids], "notes": [ids], "before": ISO time }. Those are removed here on load.
// "before" also clears notes made before that time and edits saved before edits had ids.
async function clearHandled() {
  let done;
  try { done = await (await fetch("site/applied.json", { cache: "no-cache" })).json(); } catch { return; }
  const edits = new Set(done.edits || []), notes = new Set(done.notes || []);
  const before = done.before ? Date.parse(done.before) : 0;
  const madeAt = (id) => parseInt(id, 36);
  let cleared = 0;
  for (const meta of notebooks) {
    const rec = Store.get(meta.path);
    for (const [cid, e] of Object.entries(rec.edits)) {
      if ((e.id && edits.has(e.id)) || (!e.id && before)) { delete rec.edits[cid]; cleared++; }
    }
    const keep = rec.notes.filter((n) => !(notes.has(n.id) || (before && madeAt(n.id) < before)));
    cleared += rec.notes.length - keep.length;
    rec.notes = keep;
    Store.set(meta.path, rec);
  }
  if (cleared) toast(`Cleared ${plural(cleared, "item")} Claude has handled`);
}

/* ------------------------------------------------------------ refresh */
// Reload with a fresh ?v= so the browser can't serve a stale copy, staying on the same page.
function refresh(btn) {
  btn.classList.add("spin");
  setTimeout(() => location.replace(location.pathname + "?v=" + Date.now() + location.hash), 250);
}

// Browsers may keep app.js and style.css for up to 10 minutes after an update. index.html names them
// with ?v=N (bump N whenever either changes), so ask for a fresh index.html and compare: if it names
// a newer script than the one running, reload once to get it.
async function checkForUpdate() {
  try {
    const mine = document.querySelector('script[src*="site/app.js"]')?.src.match(/v=(\w+)/)?.[1];
    const page = await (await fetch("index.html", { cache: "no-cache" })).text();
    const latest = page.match(/site\/app\.js\?v=(\w+)/)?.[1];
    if (!mine || !latest || mine === latest) return;
    if (sessionStorage.getItem("dsc540-reloaded-for") === latest) return;   // already tried: don't loop
    sessionStorage.setItem("dsc540-reloaded-for", latest);
    location.replace(location.pathname + "?v=" + Date.now() + location.hash);
  } catch { /* offline: keep what we have */ }
}

/* ------------------------------------------------------------ events & routing */
document.addEventListener("click", (ev) => {
  const t = ev.target, b = t.closest("button");
  if (t.closest("dialog")) return;
  if (t.id === "shade") return closeSheet();
  const open = b?.dataset.open;
  if (open === "close") return closeSheet();
  if (open === "refresh") return refresh(b);
  if (open === "changes") return showChanges();
  if (open === "page-note") return setState(null, { kind: "note", cell: null, note: newId() });
  if (open === "secs") return openSheet(`<h2>Sections</h2><div class="secs">${secButtons()}</div>`);
  if (b?.dataset.sec) { closeSheet(); return cellEl(b.dataset.sec)?.scrollIntoView(); }
  if (b?.dataset.chip) {
    const box = $("#ed");
    box.value = (box.value.trim() ? box.value.trim() + "\n" : "") + b.dataset.chip;
    box.dispatchEvent(new Event("input"));
    return box.focus();
  }
  const cell = t.closest(".cell");
  if (b?.dataset.do) return act(b.dataset.do, cell ? cell.dataset.id : t.closest("#pageNotes") ? null : sel, b.closest("[data-note]")?.dataset.note);
  // Tapping a cell selects it, unless you're following a link, selecting text, or have an editor open.
  if (!cell || mode || t.closest("a, .mine, .editor") || String(getSelection())) return;
  setState(sel === cell.dataset.id ? null : cell.dataset.id);
});
addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("dialog")) closeSheet(); });
addEventListener("resize", drawBar);

let queued = false;
addEventListener("scroll", () => {
  if (queued || !secs.length) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    const h = here();
    if (!h) return;
    document.querySelectorAll("#side [data-sec]").forEach((b) => b.classList.toggle("on", b.dataset.sec === h.id));
    const pill = $('#bar [data-open="secs"]');
    if (pill && pill.textContent !== h.title) pill.textContent = h.title;
  });
}, { passive: true });

function route() {
  closeSheet();
  const h = location.hash.replace(/^#\/?/, "");
  if (h.startsWith("nb/")) return drawNotebook(decodeURIComponent(h.slice(3)));
  return drawHome();
}

async function start() {
  try {
    notebooks = await (await fetch("site/notebooks.json", { cache: "no-cache" })).json();
  } catch {
    return render(`<p class="warn">Couldn't load the notebook list.</p>`);
  }
  marked.setOptions({ gfm: true });
  await clearHandled();
  addEventListener("hashchange", route);
  route();
  checkForUpdate();
}

start();
