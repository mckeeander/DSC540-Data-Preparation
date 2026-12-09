/* DSC540 notebook viewer with a review mode.
   The page reads the .ipynb files straight from the repo, so whatever is on main is what you see.
   Edits and notes are kept in this browser (localStorage). The review page turns them into one
   message to paste to Claude, who applies them to the notebook. When the notebook on main matches
   an edit, that edit clears itself. */

const REPO = "mckeeander/DSC540-Data-Preparation";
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
    updatePending();
  },
  count(path) { const r = this.get(path); return { edits: Object.keys(r.edits).length, notes: r.notes.length }; },
  total() {
    return notebooks.reduce((t, n) => { const c = this.count(n.path); t.edits += c.edits; t.notes += c.notes; return t; }, { edits: 0, notes: 0 });
  },
};

function plural(n, word) { return `${n} ${word}${n === 1 ? "" : "s"}`; }

function updatePending() {
  const t = Store.total();
  const n = t.edits + t.notes;
  const btn = $("#notesBtn"), count = $("#notesCount");
  btn.classList.toggle("has-items", n > 0);
  count.hidden = !n;
  count.textContent = n;
  btn.title = n ? `${plural(t.edits, "edit")} · ${plural(t.notes, "note")}` : "Notes and edits";
}

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
}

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

function renderOutputs(cell) {
  const outs = cell.outputs || [];
  if (!outs.length) return "";
  const parts = outs.map((o) => {
    if (o.output_type === "stream") {
      return `<pre class="out ${o.name === "stderr" ? "out-err" : ""}">${esc([].concat(o.text).join(""))}</pre>`;
    }
    if (o.output_type === "error") {
      return `<pre class="out out-err">${esc(stripAnsi((o.traceback || []).join("\n")) || `${o.ename}: ${o.evalue}`)}</pre>`;
    }
    const d = o.data || {};
    if (d["image/png"]) return `<img class="out-img" alt="chart output" src="data:image/png;base64,${[].concat(d["image/png"]).join("").trim()}">`;
    if (d["text/html"]) return `<div class="out out-html">${[].concat(d["text/html"]).join("")}</div>`;
    if (d["text/plain"]) return `<pre class="out">${esc([].concat(d["text/plain"]).join(""))}</pre>`;
    return "";
  });
  return `<div class="outputs">${parts.join("")}</div>`;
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

async function lastCommit(path) {
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/commits?path=${encodeURIComponent(path)}&per_page=1`);
    if (!r.ok) return null;
    const [c] = await r.json();
    return c ? { msg: c.commit.message.split("\n")[0], date: new Date(c.commit.author.date) } : null;
  } catch { return null; }
}

/* ------------------------------------------------------------ pages */
function render(html) {
  $("#app").innerHTML = html;
  window.scrollTo(0, 0);
}

function drawHome() {
  render(`
    <h1>DSC540 – Data Preparation</h1>
    <div class="nb-list">${notebooks.map((n) => {
      const c = Store.count(n.path);
      const pend = c.edits + c.notes ? `<span class="badge">${[c.edits && plural(c.edits, "edit"), c.notes && plural(c.notes, "note")].filter(Boolean).join(" · ")}</span>` : "";
      return `<a class="panel nb-card" href="#/nb/${esc(n.id)}"><h2>${esc(n.title)} ${pend}</h2>
        <p>${esc(n.covers)}</p><p class="muted">Due ${esc(n.due)}</p></a>`;
    }).join("")}</div>`);
}

let current = null;   // { meta, entry } of the notebook on screen
let reviewing = false;

async function drawNotebook(id) {
  const meta = notebooks.find((n) => n.id === id);
  if (!meta) return render(`<p>No notebook called ${esc(id)}. <a href="#/">Back</a></p>`);
  render(`<p class="muted">Loading notebook…</p>`, esc(meta.title));
  let entry;
  try { entry = await loadNotebook(meta.path); }
  catch (err) { return render(`<p class="bad">${esc(err.message)}</p>`, esc(meta.title)); }
  current = { meta, entry };
  const applied = reconcile(meta.path, entry);
  if (applied) toast(`${plural(applied, "edit")} now in the notebook, cleared`);

  render(`
    <div class="nb-head">
      <p class="muted small" id="saved">${esc(meta.path)}</p>
      <div class="nb-tools">
        <button class="btn review-btn" type="button" aria-pressed="${reviewing}">✎ review</button>
        <button class="btn page-note" type="button">note on whole notebook</button>
      </div>
    </div>
    <div id="pageNotes"></div>
    <div class="cells">${entry.cells.map((c) => `<section class="cell cell-${c.cell_type}" data-id="${esc(c.id)}"></section>`).join("")}</div>
  `, esc(meta.title));
  document.body.classList.toggle("reviewing", reviewing);
  for (const c of entry.cells) drawCell(c);
  drawPageNotes();
  SecNav.build(entry.cells);
  lastCommit(meta.path).then((c) => {
    if (c && $("#saved")) $("#saved").textContent = `Last saved ${c.date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })} · “${c.msg}”`;
  });
}

function cellEl(id) { return document.querySelector(`.cell[data-id="${CSS.escape(id)}"]`); }

function drawCell(cell, opts = {}) {
  const el = cellEl(cell.id);
  if (!el) return;
  const rec = Store.get(current.meta.path);
  const edit = rec.edits[cell.id];
  const text = edit ? edit.text : cell.text;
  const editing = opts.editing || false;
  const code = cell.cell_type === "code";

  let body;
  if (editing) {
    body = `<textarea class="cell-edit ${code ? "mono" : ""}" spellcheck="${!code}" autocapitalize="off" autocorrect="off" autocomplete="off">${esc(text)}</textarea>`;
  } else if (code) {
    body = `<pre class="code"><code>${highlight(text)}</code></pre>`;
  } else {
    body = `<div class="md">${marked.parse(text)}</div>`;
  }

  const flags = [];
  if (edit) flags.push(`<span class="flag flag-edit">edited</span>`);
  if (edit && edit.stale) flags.push(`<span class="flag flag-stale" title="This cell changed in the notebook since you edited it">notebook changed since your edit</span>`);

  el.classList.toggle("is-edited", !!edit);
  el.innerHTML = `
    <div class="cell-bar">
      <span class="cell-num">${code ? "In" : "Md"} ${cell.n}</span>${flags.join("")}
      <span class="cell-actions">
        ${editing ? `<button class="btn act-done" type="button">done</button>` : `<button class="btn act-edit" type="button">edit</button>`}
        ${edit ? `<button class="btn act-revert" type="button">revert</button>` : ""}
        <button class="btn act-note" type="button">note</button>
      </span>
    </div>
    ${body}
    ${code ? `<div class="${edit ? "outputs-stale" : ""}">${edit && (cell.outputs || []).length ? `<p class="muted small">Output below is from the saved version, before your edit.</p>` : ""}${renderOutputs(cell)}</div>` : ""}
    <div class="cell-notes">${rec.notes.filter((n) => n.cellId === cell.id).map(noteCard).join("")}</div>`;

  if (editing) {
    const box = $(".cell-edit", el);
    const grow = () => { box.style.height = "auto"; box.style.height = box.scrollHeight + 4 + "px"; };
    grow();
    box.addEventListener("input", () => { grow(); saveEdit(cell, box.value); });
    box.focus({ preventScroll: true });
  }
}

// Saves on every keystroke, so nothing is lost if the phone switches apps.
function saveEdit(cell, value) {
  const rec = Store.get(current.meta.path);
  if (value === cell.text) delete rec.edits[cell.id];
  else rec.edits[cell.id] = { id: rec.edits[cell.id]?.id ?? Date.now().toString(36), orig: rec.edits[cell.id]?.orig ?? cell.text, text: value };
  Store.set(current.meta.path, rec);
  const el = cellEl(cell.id);
  el.classList.toggle("is-edited", value !== cell.text);
}

function noteCard(n) {
  return `<div class="note-card" data-note="${esc(n.id)}"><span class="note-label">your note</span>
    <p>${esc(n.text)}</p><button class="btn note-edit" type="button">edit</button></div>`;
}

function drawPageNotes() {
  const rec = Store.get(current.meta.path);
  $("#pageNotes").innerHTML = rec.notes.filter((n) => !n.cellId).map((n) => noteCard(n).replace("your note", "note on the whole notebook")).join("");
}

function openNoteEditor(cellId, note = null) {
  document.querySelectorAll(".note-editor").forEach((e) => e.remove());
  const host = cellId ? $(".cell-notes", cellEl(cellId)) : $("#pageNotes");
  if (note) host.querySelector(`[data-note="${CSS.escape(note.id)}"]`)?.remove();
  const ed = document.createElement("div");
  ed.className = "note-editor";
  ed.innerHTML = `<span class="note-label">${cellId ? "note on this cell" : "note on the whole notebook"}</span>
    <textarea rows="3" placeholder="A change you want, or a question…"></textarea>
    <div class="note-actions"><button class="btn note-save" type="button">save</button>
    <button class="btn note-cancel" type="button">cancel</button>
    ${note ? `<button class="btn note-delete" type="button">delete</button>` : ""}</div>`;
  const box = $("textarea", ed);
  box.value = note ? note.text : "";
  const redraw = () => { cellId ? drawCell(current.entry.byId.get(cellId)) : drawPageNotes(); };
  $(".note-save", ed).onclick = () => {
    const text = box.value.trim();
    const rec = Store.get(current.meta.path);
    if (note) {
      const i = rec.notes.findIndex((x) => x.id === note.id);
      if (i >= 0) text ? (rec.notes[i].text = text) : rec.notes.splice(i, 1);
    } else if (text) {
      const cell = cellId && current.entry.byId.get(cellId);
      rec.notes.push({ id: Date.now().toString(36), cellId: cellId || null, quote: cell ? firstLine(cell.text) : "", text });
    }
    Store.set(current.meta.path, rec);
    redraw();
  };
  $(".note-cancel", ed).onclick = redraw;
  const del = $(".note-delete", ed);
  if (del) del.onclick = () => {
    const rec = Store.get(current.meta.path);
    rec.notes = rec.notes.filter((x) => x.id !== note.id);
    Store.set(current.meta.path, rec);
    redraw();
  };
  host.append(ed);
  box.focus({ preventScroll: true });
  ed.scrollIntoView({ block: "nearest", behavior: "smooth" });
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
  const head = `DSC540 review: ${plural(total.edits, "edit")}, ${plural(total.notes, "note")}.\nApply edits word for word; they are my own text. When done, list the [e:] and [n:] refs in site/applied.json.\n`;
  return head + out;
}

async function drawReview() {
  const t = Store.total();
  if (!t.edits && !t.notes) {
    return render(`<h1>Review</h1><p class="lead">Nothing to send yet. Open a notebook, press <b>✎ review</b>,
      then edit a cell or leave a note.</p><p><a href="#/">Back to notebooks</a></p>`, "review");
  }
  const text = await exportText();
  render(`
    <h1>Review</h1>
    <p class="lead">${plural(t.edits, "edit")} and ${plural(t.notes, "note")}. Copy this and paste it to Claude.
      Edits clear themselves once they're in the notebook; clear notes yourself after sending.</p>
    <div class="review-tools">
      <button class="btn btn-primary copy-all" type="button">copy</button>
      <button class="btn clear-notes" type="button" ${t.notes ? "" : "hidden"}>clear notes</button>
      <button class="btn clear-all" type="button">clear everything</button>
    </div>
    <pre class="export">${esc(text)}</pre>`, "review");
  $(".copy-all").onclick = async (ev) => {
    try { await navigator.clipboard.writeText(text); ev.target.textContent = "copied ✓"; }
    catch { selectExport(); ev.target.textContent = "select & copy manually"; }
  };
  $(".clear-notes").onclick = () => {
    if (!confirm(`Delete ${plural(t.notes, "note")}? Edits stay.`)) return;
    for (const m of notebooks) { const r = Store.get(m.path); r.notes = []; Store.set(m.path, r); }
    drawReview();
  };
  $(".clear-all").onclick = () => {
    if (!confirm(`Delete ${plural(t.edits, "edit")} and ${plural(t.notes, "note")}? This can't be undone.`)) return;
    for (const m of notebooks) localStorage.removeItem(Store.key(m.path));
    updatePending();
    drawReview();
  };
}

function selectExport() {
  const r = document.createRange();
  r.selectNodeContents($(".export"));
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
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
// The notebook itself is always re-fetched on load, so this picks up a new round of edits.
$("#refreshBtn").addEventListener("click", () => {
  $("#refreshBtn").classList.add("spin");
  setTimeout(() => location.replace(location.pathname + "?v=" + Date.now() + location.hash), 250);
});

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
  const t = ev.target;
  if (t.closest(".review-btn")) {
    reviewing = !reviewing;
    document.body.classList.toggle("reviewing", reviewing);
    t.closest(".review-btn").setAttribute("aria-pressed", String(reviewing));
    return;
  }
  if (t.closest(".page-note")) return openNoteEditor(null);
  const cellNode = t.closest(".cell");
  const cell = cellNode && current?.entry.byId.get(cellNode.dataset.id);
  if (t.closest(".act-edit")) return drawCell(cell, { editing: true });
  if (t.closest(".act-done")) return drawCell(cell);
  if (t.closest(".act-revert")) {
    if (!confirm("Throw away your edit to this cell?")) return;
    const rec = Store.get(current.meta.path);
    delete rec.edits[cell.id];
    Store.set(current.meta.path, rec);
    return drawCell(cell);
  }
  if (t.closest(".act-note")) return openNoteEditor(cell.id);
  const noteEdit = t.closest(".note-edit");
  if (noteEdit) {
    const id = noteEdit.closest(".note-card").dataset.note;
    const note = Store.get(current.meta.path).notes.find((n) => n.id === id);
    if (note) openNoteEditor(note.cellId, note);
  }
});

/* ------------------------------------------------------------ section menu */
// A round button in the bottom-left corner of a notebook page, after the one on the Deadlock wiki.
// It shows the section you're in; tapping it opens a menu of the notebook's sections (its ## headings).
const SEC_COLORS = ["#60a5fa", "#38bdf8", "#4ade80", "#fbbf24", "#f78c6c", "#c792ea", "#ff9cac", "#2dd4bf"];
const SecNav = {
  items: [],

  // A short label for the icon tile: "Part 1" -> "P1", "Activity 1.01" -> "1.01", "Environment" -> "Env".
  short(title) {
    let m;
    if ((m = title.match(/^Part\s+(\d+)/i))) return "P" + m[1];
    if ((m = title.match(/(\d+\.\d+)/))) return m[1];
    return title.replace(/[^A-Za-z]/g, "").slice(0, 3);
  },

  build(cells) {
    this.items = [];
    for (const c of cells) {
      if (c.cell_type !== "markdown") continue;
      const h = c.text.split("\n").find((l) => /^##\s/.test(l));
      if (h) {
        const title = h.replace(/^##\s*/, "").trim();
        this.items.push({ id: c.id, title, color: SEC_COLORS[this.items.length % SEC_COLORS.length] });
      }
    }
    const nav = $("#secnav");
    nav.hidden = this.items.length < 2;
    $("#secmenu").innerHTML = this.items.map((it) =>
      `<button type="button" role="menuitem" data-sec="${esc(it.id)}" style="--sc:${it.color}">
        <span class="smi">${esc(this.short(it.title))}</span>${esc(it.title.replace(/\s+[–-]\s+.*$/, ""))}</button>`).join("");
    this.open(false);
    this.mark();
  },

  hide() { $("#secnav").hidden = true; this.open(false); },

  // The section you're in: the last heading above 40% of the screen's height.
  current() {
    let cur = this.items[0];
    for (const it of this.items) {
      const el = cellEl(it.id);
      if (el && el.getBoundingClientRect().top < innerHeight * 0.4) cur = it;
    }
    return cur;
  },

  mark() {
    if ($("#secnav").hidden || !this.items.length) return;
    const cur = this.current();
    const pill = $("#secpill"), pi = $("#secpi");
    if (pill._id !== cur.id) {
      pill._id = cur.id;
      pill.style.setProperty("--sc", cur.color);
      pi.textContent = this.short(cur.title);
      pi.classList.remove("swap"); void pi.offsetWidth; pi.classList.add("swap");
    }
    document.querySelectorAll("#secmenu [data-sec]").forEach((b) => b.classList.toggle("on", b.dataset.sec === cur.id));
  },

  open(on) {
    if (on) this.mark();
    $("#secshade").classList.toggle("on", !!on);
    document.body.classList.toggle("menu-open", !!on);
    $("#secnav").classList.toggle("open", !!on);
    $("#secpill").setAttribute("aria-expanded", on ? "true" : "false");
  },

  setup() {
    $("#secpill").addEventListener("click", (e) => { e.stopPropagation(); this.open(!$("#secnav").classList.contains("open")); });
    $("#secmenu").addEventListener("click", (e) => {
      const b = e.target.closest("[data-sec]");
      if (!b) return;
      e.stopPropagation();
      this.open(false);
      cellEl(b.dataset.sec)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    document.addEventListener("click", (e) => { if ($("#secnav").classList.contains("open") && !e.target.closest("#secnav")) this.open(false); }, true);
    // iPhone Safari ignores overflow: hidden on the page, so also block swipes on the menu and the dimmed page
    const noScroll = (e) => { if ($("#secnav").classList.contains("open")) e.preventDefault(); };
    $("#secshade").addEventListener("touchmove", noScroll, { passive: false });
    $("#secnav").addEventListener("touchmove", noScroll, { passive: false });
    $("#secshade").addEventListener("wheel", noScroll, { passive: false });
    $("#secnav").addEventListener("wheel", noScroll, { passive: false });
    let queued = false;
    addEventListener("scroll", () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; this.mark(); });
    }, { passive: true });
  },
};
SecNav.setup();

function route() {
  const h = location.hash.replace(/^#\/?/, "");
  if (!h.startsWith("nb/")) SecNav.hide();
  if (h.startsWith("nb/")) return drawNotebook(decodeURIComponent(h.slice(3)));
  if (h === "review") return drawReview();
  return drawHome();
}

async function start() {
  try {
    notebooks = await (await fetch("site/notebooks.json", { cache: "no-cache" })).json();
  } catch {
    return render(`<p class="bad">Couldn't load the notebook list.</p>`);
  }
  marked.setOptions({ gfm: true });
  await clearHandled();
  updatePending();
  addEventListener("hashchange", route);
  route();
  checkForUpdate();
}

start();
