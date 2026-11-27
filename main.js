"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => CatenaPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian10 = require("obsidian");

// src/store.ts
var import_obsidian = require("obsidian");
var BibleStore = class {
  constructor(app, baseDir) {
    this.app = app;
    this.baseDir = baseDir;
    /** loaded indexes, keyed by translation id */
    this.indexes = /* @__PURE__ */ new Map();
    /** in-flight/settled book reads, keyed by `${id}:${bookNumber}` */
    this.cache = /* @__PURE__ */ new Map();
    /** resolved book data, for synchronous (flicker-free) widget rendering */
    this.loaded = /* @__PURE__ */ new Map();
    /** every translation discovered under data/, for validation + the picker */
    this.registry = /* @__PURE__ */ new Map();
    this.defaultId = "";
  }
  get ready() {
    return this.indexes.has(this.defaultId);
  }
  /** display name of a translation (defaults to the active one) */
  translationName(id = this.defaultId) {
    var _a, _b, _c, _d;
    return (_d = (_c = (_a = this.indexes.get(id)) == null ? void 0 : _a.translation) != null ? _c : (_b = this.registry.get(id)) == null ? void 0 : _b.name) != null ? _d : "";
  }
  /** books of a translation (defaults to the active one) */
  booksFor(id = this.defaultId) {
    var _a, _b;
    return (_b = (_a = this.indexes.get(id)) == null ? void 0 : _a.books) != null ? _b : [];
  }
  /** books of the active translation — what the parser and modals build on */
  get books() {
    return this.booksFor();
  }
  /** all discovered translations, for the settings picker */
  get translations() {
    return [...this.registry.values()];
  }
  /** map a user token (id or display name, case-insensitive) to a canonical id */
  resolveTranslationId(token) {
    const t = token.trim().toLowerCase();
    if (!t) return null;
    for (const info of this.registry.values()) {
      if (info.id.toLowerCase() === t || info.name.toLowerCase() === t) return info.id;
    }
    return null;
  }
  meta(bookName, id) {
    var _a;
    return (_a = this.indexes.get(id)) == null ? void 0 : _a.books.find((b) => b.name === bookName);
  }
  /** discover every data/<id>/index.json (best-effort; adapter.list may be absent) */
  async discover() {
    var _a, _b, _c, _d;
    this.registry.clear();
    try {
      const dir = (0, import_obsidian.normalizePath)(`${this.baseDir}/data`);
      const listing = await ((_b = (_a = this.app.vault.adapter).list) == null ? void 0 : _b.call(_a, dir));
      if (!listing) return;
      for (const folder of listing.folders) {
        try {
          const raw = await this.app.vault.adapter.read((0, import_obsidian.normalizePath)(`${folder}/index.json`));
          const idx = JSON.parse(raw);
          const id = (_d = (_c = idx.id) != null ? _c : folder.split("/").pop()) != null ? _d : "";
          if (id) this.registry.set(id, { id, name: idx.translation });
        } catch (e) {
        }
      }
    } catch (e) {
    }
  }
  /** load (and cache) a translation index, returning it */
  async ensureIndex(id) {
    let idx = this.indexes.get(id);
    if (!idx) {
      const path = (0, import_obsidian.normalizePath)(`${this.baseDir}/data/${id}/index.json`);
      const raw = await this.app.vault.adapter.read(path);
      idx = JSON.parse(raw);
      this.indexes.set(id, idx);
      if (!this.registry.has(id)) this.registry.set(id, { id, name: idx.translation });
    }
    return idx;
  }
  /** set the default translation, clearing caches and discovering siblings */
  async load(translationId) {
    this.defaultId = translationId;
    this.indexes.clear();
    this.cache.clear();
    this.loaded.clear();
    await this.discover();
    await this.ensureIndex(translationId);
  }
  getBook(meta, id) {
    const key = `${id}:${meta.number}`;
    let p = this.cache.get(key);
    if (!p) {
      const path = (0, import_obsidian.normalizePath)(`${this.baseDir}/data/${id}/${meta.file}`);
      p = this.app.vault.adapter.read(path).then((raw) => {
        const data = JSON.parse(raw);
        this.loaded.set(key, data);
        return data;
      });
      this.cache.set(key, p);
    }
    return p;
  }
  /** Expand a reference to its verses. Chapter refs return the whole chapter(s). */
  async getVerses(ref, translationId) {
    await this.ensureIndex(translationId);
    const meta = this.meta(ref.book, translationId);
    if (!meta) return [];
    const data = await this.getBook(meta, translationId);
    return this.expand(data, ref);
  }
  /**
   * Synchronous variant: returns null until the book file (and, for an override
   * translation, its index) has been read once, kicking off those reads as a
   * side effect. Lets widgets re-created during scrolling render at full height
   * immediately instead of "…" then reflowing.
   */
  getVersesSync(ref, translationId) {
    if (!this.indexes.has(translationId)) {
      void this.ensureIndex(translationId);
      return null;
    }
    const meta = this.meta(ref.book, translationId);
    if (!meta) return null;
    const data = this.loaded.get(`${translationId}:${meta.number}`);
    if (!data) {
      void this.getBook(meta, translationId);
      return null;
    }
    return this.expand(data, ref);
  }
  /** verse count straight from the index — no book data needed */
  estimateVerseCount(ref, id = ((_a) => (_a = ref.translation) != null ? _a : this.defaultId)()) {
    var _a2, _b;
    const lookupId = this.indexes.has(id) ? id : this.defaultId;
    const meta = this.meta(ref.book, lookupId);
    if (!meta) return -1;
    const endC = (_a2 = ref.endChapter) != null ? _a2 : ref.startChapter;
    let n = 0;
    for (let c = ref.startChapter; c <= endC; c++) {
      const count = (_b = meta.chapters[c - 1]) != null ? _b : 0;
      let from = 1;
      let to = count;
      if (c === ref.startChapter && ref.startVerse !== void 0) from = ref.startVerse;
      if (c === endC && ref.endVerse !== void 0) to = ref.endVerse;
      else if (c === ref.startChapter && ref.startVerse !== void 0 && ref.endVerse === void 0 && ref.endChapter === void 0) {
        to = ref.startVerse;
      }
      n += Math.max(0, to - from + 1);
    }
    return n;
  }
  expand(data, ref) {
    var _a;
    const startC = ref.startChapter;
    const endC = (_a = ref.endChapter) != null ? _a : startC;
    const out = [];
    for (let c = startC; c <= endC; c++) {
      const verses = data.chapters[c - 1];
      if (!verses) continue;
      const fromV = c === startC && ref.startVerse !== void 0 ? ref.startVerse : 1;
      let toV = verses.length;
      if (c === endC && ref.endVerse !== void 0) toV = ref.endVerse;
      else if (c === startC && ref.startVerse !== void 0 && ref.endVerse === void 0 && ref.endChapter === void 0) {
        toV = ref.startVerse;
      }
      for (let v = fromV; v <= toV; v++) {
        const text = verses[v - 1];
        if (text) out.push({ chapter: c, verse: v, text });
      }
    }
    return out;
  }
  /** full-text search across all books — replaces vault search for verse text */
  async searchAll(translationId, query, limit) {
    const index = await this.ensureIndex(translationId);
    const q = query.toLowerCase();
    const out = [];
    for (const meta of index.books) {
      const data = await this.getBook(meta, translationId);
      for (let c = 0; c < data.chapters.length; c++) {
        const verses = data.chapters[c];
        for (let v = 0; v < verses.length; v++) {
          if (verses[v] && verses[v].toLowerCase().includes(q)) {
            out.push({ book: meta.name, chapter: c + 1, verse: v + 1, text: verses[v] });
            if (out.length >= limit) return out;
          }
        }
      }
    }
    return out;
  }
  /** previous/next chapter across book boundaries, for continuous reading */
  adjacentChapter(bookName, chapter, dir, id = this.defaultId) {
    const books = this.booksFor(id);
    if (books.length === 0) return null;
    const i = books.findIndex((b) => b.name === bookName);
    if (i === -1) return null;
    const target = chapter + dir;
    if (target >= 1 && target <= books[i].chapters.length) {
      return { book: bookName, chapter: target };
    }
    const j = i + dir;
    if (j < 0 || j >= books.length) return null;
    return { book: books[j].name, chapter: dir === 1 ? 1 : books[j].chapters.length };
  }
};

// src/resolver.ts
var Resolver = class {
  constructor(app, parser, settings, resolveTranslation) {
    this.app = app;
    this.parser = parser;
    this.settings = settings;
    this.resolveTranslation = resolveTranslation;
  }
  /** wikilink namespace (legacy) */
  resolveLink(rawTarget, sourcePath) {
    var _a, _b;
    if (!rawTarget || rawTarget.includes("#")) return null;
    const target = rawTarget.trim();
    if (!target || !/^[1-3A-Za-z]/.test(target)) return null;
    const ref = (_b = (_a = this.parser()) == null ? void 0 : _a.parse(target)) != null ? _b : null;
    if (!ref) return null;
    if (ref.bookOnly && !this.settings().resolveBookLinks) return null;
    if (this.app.metadataCache.getFirstLinkpathDest(target, sourcePath)) return null;
    return ref;
  }
  /** {{ }} namespace (owned) — also used for data-vb-ref hover attributes */
  resolveRef(text) {
    var _a, _b;
    let target = text.trim();
    let translation;
    const pipe = target.lastIndexOf("|");
    if (pipe !== -1) {
      const id = this.resolveTranslation(target.slice(pipe + 1));
      if (!id) return null;
      translation = id;
      target = target.slice(0, pipe).trim();
    }
    if (!target || !/^[1-3A-Za-z]/.test(target)) return null;
    const ref = (_b = (_a = this.parser()) == null ? void 0 : _a.parse(target)) != null ? _b : null;
    if (!ref) return null;
    return translation ? { ...ref, translation } : ref;
  }
};

// src/reference.ts
var BOOK_ALIASES = {
  psalm: "Psalms",
  "song of songs": "Song of Solomon"
};
function normalize(s) {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}
var ReferenceParser = class {
  constructor(books) {
    this.byName = /* @__PURE__ */ new Map();
    for (const b of books) this.byName.set(normalize(b.name), b);
    for (const [alias, canonical] of Object.entries(BOOK_ALIASES)) {
      const meta = this.byName.get(normalize(canonical));
      if (meta) this.byName.set(alias, meta);
    }
  }
  get books() {
    return [...new Set(this.byName.values())];
  }
  /** longest known book name that prefixes `text`, plus the remainder */
  matchBook(text) {
    const norm2 = normalize(text);
    let best = null;
    for (const [name, meta] of this.byName) {
      if (norm2 === name || norm2.startsWith(name + " ")) {
        if (!best || name.length > best.len) best = { meta, len: name.length };
      }
    }
    if (!best) return null;
    return { meta: best.meta, rest: norm2.slice(best.len).trim() };
  }
  parse(text) {
    const matched = this.matchBook(text);
    if (!matched) return null;
    const { meta, rest } = matched;
    if (rest === "") {
      return { book: meta.name, startChapter: 1, bookOnly: true };
    }
    const m = rest.match(/^(\d+)(?:[.:](\d+))?(?:\s*[-–]\s*(?:(\d+)[.:])?(\d+))?$/);
    if (!m) return null;
    let c1 = parseInt(m[1], 10);
    let v1 = m[2] ? parseInt(m[2], 10) : void 0;
    let c2 = m[3] ? parseInt(m[3], 10) : void 0;
    let v2 = m[4] ? parseInt(m[4], 10) : void 0;
    if (meta.chapters.length === 1 && v1 === void 0 && c1 > 1) {
      if (c2 !== void 0) return null;
      v1 = c1;
      v2 = v2;
      c1 = 1;
    } else if (v1 === void 0 && v2 !== void 0 && c2 === void 0) {
      c2 = v2;
      v2 = void 0;
      if (c2 <= c1) return null;
      if (!this.validChapter(meta, c1) || !this.validChapter(meta, c2)) return null;
      return { book: meta.name, startChapter: c1, endChapter: c2 };
    }
    if (!this.validChapter(meta, c1)) return null;
    if (v1 === void 0) {
      return { book: meta.name, startChapter: c1 };
    }
    if (!this.validVerse(meta, c1, v1)) return null;
    if (v2 === void 0) {
      return { book: meta.name, startChapter: c1, startVerse: v1 };
    }
    const endChapter = c2 != null ? c2 : c1;
    if (!this.validChapter(meta, endChapter) || !this.validVerse(meta, endChapter, v2)) return null;
    if (endChapter < c1 || endChapter === c1 && v2 <= v1) return null;
    return {
      book: meta.name,
      startChapter: c1,
      startVerse: v1,
      endChapter: endChapter === c1 ? void 0 : endChapter,
      endVerse: v2
    };
  }
  validChapter(meta, c) {
    return c >= 1 && c <= meta.chapters.length;
  }
  validVerse(meta, c, v) {
    var _a;
    return v >= 1 && v <= ((_a = meta.chapters[c - 1]) != null ? _a : 0);
  }
};
function formatRef(ref, sep) {
  if (ref.bookOnly) return ref.book;
  let s = `${ref.book} ${ref.startChapter}`;
  if (ref.startVerse !== void 0) s += `${sep}${ref.startVerse}`;
  if (ref.endChapter !== void 0 && ref.endVerse !== void 0) {
    s += `-${ref.endChapter}${sep}${ref.endVerse}`;
  } else if (ref.endVerse !== void 0) {
    s += `-${ref.endVerse}`;
  } else if (ref.endChapter !== void 0) {
    s += `-${ref.endChapter}`;
  }
  return s;
}
function displayRef(ref) {
  return formatRef(ref, ":");
}
function refToken(ref) {
  return formatRef(ref, ":") + (ref.translation ? `|${ref.translation}` : "");
}
function setTranslationInCurly(raw, transName) {
  const m = raw.match(/^\{\{(!?)([^{}\n]+)\}\}$/);
  if (!m) return raw;
  let inner = m[2];
  const pipe = inner.lastIndexOf("|");
  if (pipe !== -1) inner = inner.slice(0, pipe);
  inner = inner.replace(/\s+$/, "");
  return transName ? `{{${m[1]}${inner}|${transName}}}` : `{{${m[1]}${inner}}}`;
}

// src/hover.ts
var import_obsidian2 = require("obsidian");
var HoverManager = class extends import_obsidian2.Component {
  constructor(plugin) {
    super();
    this.plugin = plugin;
    this.hoverPopover = null;
    this.lastEl = null;
  }
  onLinkHover(event, targetEl) {
    if (!this.plugin.ready) return;
    if (this.lastEl === targetEl && this.hoverPopover) return;
    const refText = targetEl.getAttribute("data-vb-ref");
    if (!refText) return;
    const ref = this.plugin.resolver.resolveRef(refText);
    if (!ref) return;
    this.showPopover(targetEl, ref);
  }
  showPopover(targetEl, ref) {
    this.lastEl = targetEl;
    const popover = new import_obsidian2.HoverPopover(this, targetEl, 300);
    this.hoverPopover = popover;
    popover.hoverEl.addClass("vb-popover");
    const content = popover.hoverEl.createDiv({ cls: "vb-popover-content" });
    void this.plugin.fillPassage(content, ref, { hover: true });
    popover.onunload = () => {
      if (this.lastEl === targetEl) this.lastEl = null;
    };
  }
};

// src/types.ts
var KJV_SOURCE_URL = "https://raw.githubusercontent.com/kcfancher/catena/main/data/kjv";
var DEFAULT_SETTINGS = {
  // KJV is public domain, so it's the bundled default a fresh install can ship
  translationId: "kjv",
  sources: [{ id: "kjv", url: KJV_SOURCE_URL }],
  resolveBookLinks: false,
  showVerseNumbersInEmbeds: true,
  embedShowReference: true,
  maxEmbedVerses: 200
};

// src/download.ts
var import_obsidian3 = require("obsidian");
var RAW_GH = /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/?(.*)$/;
var TREE_GH = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:tree|blob)\/([^/]+)\/?(.*)$/;
function isSafeDataFile(name) {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(name) && !name.includes("..");
}
function isSafeTranslationId(id) {
  return /^[a-z0-9][a-z0-9_-]*$/.test(id);
}
function resolveFetch(source, file) {
  var _a, _b;
  const base = source.url.trim().replace(/\/+$/, "");
  const token = (_a = source.token) == null ? void 0 : _a.trim();
  const gh = (_b = base.match(RAW_GH)) != null ? _b : base.match(TREE_GH);
  if (gh && token) {
    const [, owner, repo, ref, path] = gh;
    const fullPath = [path, file].filter(Boolean).join("/");
    return {
      url: `https://api.github.com/repos/${owner}/${repo}/contents/${fullPath}?ref=${encodeURIComponent(ref)}`,
      headers: {
        Accept: "application/vnd.github.raw+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28"
      }
    };
  }
  if (gh) {
    const [, owner, repo, ref, path] = gh;
    const fullPath = [path, file].filter(Boolean).join("/");
    return { url: `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${fullPath}`, headers: {} };
  }
  return {
    url: `${base}/${file}`,
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  };
}
async function fetchText(source, file) {
  const { url, headers } = resolveFetch(source, file);
  const res = await (0, import_obsidian3.requestUrl)({ url, headers, throw: false });
  if (res.status < 200 || res.status >= 300) {
    const hint = res.status === 401 || res.status === 403 ? " (check the token)" : res.status === 404 ? " (check the URL \u2014 a private repo also answers 404 without a valid token)" : "";
    throw new Error(`${file}: HTTP ${res.status}${hint}`);
  }
  return res.text;
}
async function downloadTranslation(app, pluginDir, source, onProgress) {
  if (!isSafeTranslationId(source.id)) throw new Error(`invalid translation id "${source.id}"`);
  const adapter = app.vault.adapter;
  const indexRaw = await fetchText(source, "index.json");
  let index;
  try {
    index = JSON.parse(indexRaw);
  } catch (e) {
    throw new Error("index.json is not valid JSON (is the URL pointing at the translation folder?)");
  }
  if (!Array.isArray(index.books) || index.books.length === 0) {
    throw new Error("index.json has no books");
  }
  for (const b of index.books) {
    if (!isSafeDataFile(b.file)) throw new Error(`unsafe book file name "${b.file}"`);
  }
  const dir = (0, import_obsidian3.normalizePath)(`${pluginDir}/data/${source.id}`);
  if (!await adapter.exists((0, import_obsidian3.normalizePath)(`${pluginDir}/data`))) {
    await adapter.mkdir((0, import_obsidian3.normalizePath)(`${pluginDir}/data`));
  }
  if (!await adapter.exists(dir)) await adapter.mkdir(dir);
  const files = index.books.map((b) => b.file);
  const total = files.length + 1;
  let done = 0;
  onProgress == null ? void 0 : onProgress(done, total);
  const queue = [...files];
  const worker = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      const text = await fetchText(source, file);
      JSON.parse(text);
      await adapter.write((0, import_obsidian3.normalizePath)(`${dir}/${file}`), text);
      onProgress == null ? void 0 : onProgress(++done, total);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  index.id = source.id;
  await adapter.write((0, import_obsidian3.normalizePath)(`${dir}/index.json`), JSON.stringify(index));
  onProgress == null ? void 0 : onProgress(++done, total);
  return index;
}
async function isInstalled(app, pluginDir, id) {
  try {
    return await app.vault.adapter.exists((0, import_obsidian3.normalizePath)(`${pluginDir}/data/${id}/index.json`));
  } catch (e) {
    return false;
  }
}

// src/editorExtension.ts
var import_state = require("@codemirror/state");
var import_view = require("@codemirror/view");
var import_language = require("@codemirror/language");
var import_obsidian4 = require("obsidian");
function findCurlyAround(text, col) {
  const re = /\{\{!?[^{}\n]+\}\}/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    if (col >= start && col <= end) return { start, end };
  }
  return null;
}
var WIKI_LINK_RE = /(?<!!)\[\[([^\[\]\n|#]+)(\|[^\[\]\n]*)?\]\]/g;
var CURLY_RE = /\{\{(!?)([^{}\n]+)\}\}/g;
var dragSettled = import_state.StateEffect.define();
var PassageWidget = class extends import_view.WidgetType {
  constructor(plugin, ref, key, view) {
    super();
    this.plugin = plugin;
    this.ref = ref;
    this.key = key;
    this.view = view;
  }
  eq(other) {
    return other.key === this.key;
  }
  /** lets CM reserve realistic space for offscreen embeds during scrolling */
  get estimatedHeight() {
    const n = this.plugin.store.estimateVerseCount(this.ref);
    if (n <= 0) return -1;
    return Math.min(n, this.plugin.settings.maxEmbedVerses) * 25 + 44;
  }
  toDOM() {
    const el = createDiv({ cls: "vb-embed" });
    el.setAttribute("data-vb-ref", refToken(this.ref));
    el.createDiv({ cls: "vb-loading", text: "\u2026" });
    el.addEventListener("mousedown", (evt) => evt.preventDefault());
    el.addEventListener("click", (evt) => {
      var _a;
      if ((_a = evt.target) == null ? void 0 : _a.closest(".vb-ref")) return;
      evt.preventDefault();
      this.revealSource(el);
    });
    void this.plugin.fillPassage(el, this.ref, {
      openTarget: "caption",
      forceReference: true,
      onSwitch: (tid) => this.switchTranslation(el, tid)
    });
    return el;
  }
  /** rewrite this embed's `{{!…}}` source to the chosen translation (persists) */
  switchTranslation(el, newTid) {
    try {
      const pos = this.view.posAtDOM(el);
      const line = this.view.state.doc.lineAt(pos);
      const found = findCurlyAround(line.text, pos - line.from);
      if (!found) return;
      const raw = line.text.slice(found.start, found.end);
      const name = newTid === this.plugin.settings.translationId ? null : this.plugin.store.translationName(newTid);
      const next = setTranslationInCurly(raw, name);
      if (next === raw) return;
      this.view.dispatch({
        changes: { from: line.from + found.start, to: line.from + found.end, insert: next }
      });
    } catch (e) {
    }
  }
  revealSource(el) {
    try {
      const pos = this.view.posAtDOM(el);
      this.view.dispatch({ selection: { anchor: Math.min(pos + 2, this.view.state.doc.length) } });
      this.view.focus();
    } catch (e) {
    }
  }
  ignoreEvent(event) {
    return event.type === "click" || event.type === "mousedown";
  }
};
var InlineRefWidget = class extends import_view.WidgetType {
  constructor(plugin, ref, key) {
    super();
    this.plugin = plugin;
    this.ref = ref;
    this.key = key;
  }
  eq(other) {
    return other.key === this.key;
  }
  toDOM() {
    const el = createSpan({ cls: "vb-link vb-inline-link", text: displayRef(this.ref) });
    el.setAttribute("data-vb-ref", refToken(this.ref));
    el.addEventListener("mousedown", (evt) => evt.preventDefault());
    el.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      void this.plugin.openBibleView(this.ref, Boolean(import_obsidian4.Keymap.isModEvent(evt)));
    });
    return el;
  }
  ignoreEvent(event) {
    return event.type === "click" || event.type === "mousedown";
  }
};
function inCodeOrFrontmatter(view, pos) {
  const node = (0, import_language.syntaxTree)(view.state).resolveInner(pos, 1);
  for (let n = node; n; n = n.parent) {
    if (/code|math|frontmatter|comment|templater/i.test(n.type.name)) return true;
  }
  return false;
}
function buildEditorExtension(plugin) {
  const viewPlugin = import_view.ViewPlugin.fromClass(
    class {
      constructor(view) {
        /**
         * Selection snapshot taken at mousedown. While the button is down,
         * embeds keep the rendering state implied by THIS selection instead of
         * the live one. Otherwise a drag crossing an embed collapses it, the
         * page reflows under the stationary mouse, the remapped pointer position
         * flips the selection back off the line, and the loop repeats as visible
         * jitter. Settled once via the dragSettled effect on mouseup.
         */
        this.dragFreeze = null;
        this.decorations = this.build(view);
        this.onMouseUp = () => {
          if (!this.dragFreeze) return;
          this.dragFreeze = null;
          window.setTimeout(() => {
            try {
              view.dispatch({ effects: dragSettled.of(null) });
            } catch (e) {
            }
          }, 0);
        };
        window.addEventListener("mouseup", this.onMouseUp, true);
      }
      destroy() {
        window.removeEventListener("mouseup", this.onMouseUp, true);
      }
      update(update) {
        if (update.docChanged && this.dragFreeze) {
          this.dragFreeze = this.dragFreeze.map(update.changes);
        }
        const settled = update.transactions.some(
          (tr) => tr.effects.some((e) => e.is(dragSettled))
        );
        if (update.docChanged || update.viewportChanged || update.selectionSet || settled) {
          this.decorations = this.build(update.view);
        }
      }
      build(view) {
        var _a, _b, _c, _d;
        const builder = new import_state.RangeSetBuilder();
        if (!plugin.ready) return builder.finish();
        if (!view.state.field(import_obsidian4.editorLivePreviewField)) return builder.finish();
        const sourcePath = (_c = (_b = (_a = view.state.field(import_obsidian4.editorInfoField)) == null ? void 0 : _a.file) == null ? void 0 : _b.path) != null ? _c : "";
        const selection = view.state.selection.ranges;
        const pillTouched = (start, end) => selection.some(
          (r) => r.from > start && r.from < end || r.to > start && r.to < end
        );
        const embedSelection = ((_d = this.dragFreeze) != null ? _d : view.state.selection).ranges;
        const embedTouched = (start, end) => {
          const lineFrom = view.state.doc.lineAt(start).from;
          const lineTo = view.state.doc.lineAt(end).to;
          return embedSelection.some((r) => r.from <= lineTo && r.to >= lineFrom);
        };
        const matches = [];
        for (const { from, to } of view.visibleRanges) {
          const text = view.state.doc.sliceString(from, to);
          WIKI_LINK_RE.lastIndex = 0;
          let m;
          while ((m = WIKI_LINK_RE.exec(text)) !== null) {
            const start = from + m.index;
            const end = start + m[0].length;
            const ref = plugin.applyNoteTranslation(
              plugin.resolver.resolveLink(m[1].trim(), sourcePath),
              sourcePath
            );
            if (!ref || inCodeOrFrontmatter(view, start)) continue;
            matches.push({
              from: start,
              to: end,
              deco: import_view.Decoration.mark({
                class: "vb-link",
                attributes: { "data-vb-ref": refToken(ref) }
              })
            });
          }
          CURLY_RE.lastIndex = 0;
          while ((m = CURLY_RE.exec(text)) !== null) {
            const start = from + m.index;
            const end = start + m[0].length;
            const isEmbed = m[1] === "!";
            const ref = plugin.applyNoteTranslation(plugin.resolver.resolveRef(m[2]), sourcePath);
            if (!ref || inCodeOrFrontmatter(view, start)) continue;
            if (isEmbed ? embedTouched(start, end) : pillTouched(start, end)) continue;
            const key = refToken(ref) + "|" + plugin.settingsKey();
            matches.push({
              from: start,
              to: end,
              deco: import_view.Decoration.replace({
                widget: isEmbed ? new PassageWidget(plugin, ref, key, view) : new InlineRefWidget(plugin, ref, key)
              })
            });
          }
        }
        matches.sort((a, b) => a.from - b.from || a.to - b.to);
        for (const { from, to, deco } of matches) builder.add(from, to, deco);
        return builder.finish();
      }
    },
    {
      decorations: (v) => v.decorations,
      eventHandlers: {
        mousedown(e, view) {
          if (e.button === 0) this.dragFreeze = view.state.selection;
        }
      }
    }
  );
  return import_state.Prec.highest(viewPlugin);
}

// src/postProcessor.ts
var import_obsidian5 = require("obsidian");
var CURLY_RE2 = /\{\{(!?)([^{}\n]+)\}\}/g;
var PassageEmbed = class extends import_obsidian5.MarkdownRenderChild {
  constructor(containerEl, plugin, ref) {
    super(containerEl);
    this.plugin = plugin;
    this.ref = ref;
  }
  onload() {
    this.containerEl.empty();
    this.containerEl.addClass("vb-embed", "vb-embed-reading");
    void this.plugin.fillPassage(this.containerEl, this.ref);
  }
};
function makeInlineLink(plugin, ref) {
  const span = createSpan({ cls: "vb-link vb-inline-link", text: displayRef(ref) });
  span.setAttribute("data-vb-ref", refToken(ref));
  span.addEventListener("click", (evt) => {
    evt.preventDefault();
    void plugin.openBibleView(ref, Boolean(import_obsidian5.Keymap.isModEvent(evt)));
  });
  return span;
}
function registerPostProcessor(plugin) {
  plugin.registerMarkdownPostProcessor((el, ctx) => {
    var _a;
    if (!plugin.ready) return;
    el.querySelectorAll("a.internal-link").forEach((a) => {
      var _a2, _b;
      if (a.hasClass("vb-link")) return;
      const target = (_b = (_a2 = a.getAttribute("data-href")) != null ? _a2 : a.getAttribute("href")) != null ? _b : "";
      const ref = plugin.applyNoteTranslation(plugin.resolver.resolveLink(target, ctx.sourcePath), ctx.sourcePath);
      if (!ref) return;
      a.addClass("vb-link");
      a.removeClass("is-unresolved");
      a.setAttribute("data-vb-ref", refToken(ref));
    });
    el.querySelectorAll("span.internal-embed").forEach((span) => {
      var _a2;
      const src = (_a2 = span.getAttribute("src")) != null ? _a2 : "";
      const ref = plugin.applyNoteTranslation(plugin.resolver.resolveLink(src, ctx.sourcePath), ctx.sourcePath);
      if (!ref) return;
      const own = createDiv();
      span.replaceWith(own);
      ctx.addChild(new PassageEmbed(own, plugin, ref));
    });
    const walker = el.doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const candidates = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeValue && n.nodeValue.includes("{{")) candidates.push(n);
    }
    for (const textNode of candidates) {
      const parent = textNode.parentElement;
      if (!parent || parent.closest("code, pre, .vb-embed, .vb-inline-link")) continue;
      const text = (_a = textNode.nodeValue) != null ? _a : "";
      CURLY_RE2.lastIndex = 0;
      let m;
      let last = 0;
      let frag = null;
      while ((m = CURLY_RE2.exec(text)) !== null) {
        const ref = plugin.applyNoteTranslation(plugin.resolver.resolveRef(m[2]), ctx.sourcePath);
        if (!ref) continue;
        frag = frag != null ? frag : el.doc.createDocumentFragment();
        if (m.index > last) frag.appendChild(el.doc.createTextNode(text.slice(last, m.index)));
        if (m[1] === "!") {
          const embedEl = createDiv();
          frag.appendChild(embedEl);
          ctx.addChild(new PassageEmbed(embedEl, plugin, ref));
        } else {
          frag.appendChild(makeInlineLink(plugin, ref));
        }
        last = m.index + m[0].length;
      }
      if (frag) {
        if (last < text.length) frag.appendChild(el.doc.createTextNode(text.slice(last)));
        textNode.replaceWith(frag);
      }
    }
  });
}

// src/patchOpenLink.ts
var import_obsidian6 = require("obsidian");

// node_modules/monkey-around/dist/index.mjs
function around(obj, factories) {
  const removers = Object.keys(factories).map((key) => around1(obj, key, factories[key]));
  return removers.length === 1 ? removers[0] : function() {
    removers.forEach((r) => r());
  };
}
function around1(obj, method, createWrapper) {
  const inherited = obj[method], hadOwn = obj.hasOwnProperty(method), original = hadOwn ? inherited : function() {
    return Object.getPrototypeOf(obj)[method].apply(this, arguments);
  };
  let current = createWrapper(original);
  if (inherited)
    Object.setPrototypeOf(current, inherited);
  Object.setPrototypeOf(wrapper, current);
  obj[method] = wrapper;
  return remove;
  function wrapper(...args) {
    if (current === original && obj[method] === wrapper)
      remove();
    return current.apply(this, args);
  }
  function remove() {
    if (obj[method] === wrapper) {
      if (hadOwn)
        obj[method] = original;
      else
        delete obj[method];
    }
    if (current === original)
      return;
    current = original;
    Object.setPrototypeOf(wrapper, inherited || Function);
  }
}

// src/patchOpenLink.ts
function patchOpenLink(plugin) {
  plugin.register(
    around(import_obsidian6.Workspace.prototype, {
      openLinkText: (old) => function(linktext, sourcePath, newLeaf, openViewState) {
        try {
          if (plugin.ready) {
            const path = String(sourcePath != null ? sourcePath : "");
            const ref = plugin.applyNoteTranslation(
              plugin.resolver.resolveLink(String(linktext != null ? linktext : ""), path),
              path
            );
            if (ref) {
              return Promise.resolve(plugin.openBibleView(ref, Boolean(newLeaf)));
            }
          }
        } catch (e) {
          console.error("Catena: openLinkText patch failed, falling through", e);
        }
        return old.call(this, linktext, sourcePath, newLeaf, openViewState);
      }
    })
  );
}

// src/suggest.ts
var import_obsidian7 = require("obsidian");
function norm(s) {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}
var VerseSuggest = class extends import_obsidian7.EditorSuggest {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.limit = 15;
    this.mode = { syntax: "wiki" };
  }
  onTrigger(cursor, editor, _file) {
    if (!this.plugin.ready) return null;
    const line = editor.getLine(cursor.line).slice(0, cursor.ch);
    const curlyIdx = line.lastIndexOf("{{");
    const wikiIdx = line.lastIndexOf("[[");
    if (curlyIdx > wikiIdx) {
      let query = line.slice(curlyIdx + 2);
      if (query.includes("}}")) return null;
      const bang = query.startsWith("!");
      if (bang) query = query.slice(1);
      if (query.length < 1 || query.includes("{")) return null;
      if (!/^[1-3A-Za-z]/.test(query)) return null;
      const pipe = query.indexOf("|");
      const bookPart = pipe === -1 ? query : query.slice(0, pipe);
      if (!this.queryTouchesBooks(bookPart)) return null;
      this.mode = { syntax: "curly", bang };
      return { start: { line: cursor.line, ch: curlyIdx + 2 }, end: cursor, query };
    }
    if (wikiIdx > -1) {
      const query = line.slice(wikiIdx + 2);
      if (query.includes("]]") || query.includes("|") || query.includes("#")) return null;
      if (query.length < 2) return null;
      if (!/^[1-3]?\s?[A-Za-z][A-Za-z 0-9.:\-–]*$/.test(query)) return null;
      if (!this.queryTouchesBooks(query)) return null;
      this.mode = { syntax: "wiki" };
      return { start: { line: cursor.line, ch: wikiIdx + 2 }, end: cursor, query };
    }
    return null;
  }
  queryTouchesBooks(query) {
    var _a;
    const q = norm(query);
    if (this.plugin.store.books.some((b) => norm(b.name).startsWith(q))) return true;
    return ((_a = this.plugin.parser) == null ? void 0 : _a.matchBook(q)) != null;
  }
  /** complete the translation after a "<ref>|" override in {{ }} syntax */
  translationSuggestions(rawQuery, pipe) {
    const parser = this.plugin.parser;
    if (!parser) return [];
    const ref = parser.parse(rawQuery.slice(0, pipe).trim());
    if (!ref) return [];
    const refText = formatRef(ref, ":");
    const token = norm(rawQuery.slice(pipe + 1));
    const out = [];
    for (const t of this.plugin.store.translations) {
      if (token && !t.id.toLowerCase().startsWith(token) && !t.name.toLowerCase().startsWith(token)) {
        continue;
      }
      out.push({
        kind: "translation",
        insert: `${refText}|${t.name}`,
        label: `${refText} \xB7 ${t.name}`,
        detail: t.id
      });
    }
    return out.slice(0, this.limit);
  }
  async getSuggestions(context) {
    const plugin = this.plugin;
    const parser = plugin.parser;
    if (!parser) return [];
    const sep = this.mode.syntax === "curly" ? ":" : ".";
    const rawQuery = this.mode.syntax === "curly" && context.query.startsWith("!") ? context.query.slice(1) : context.query;
    if (this.mode.syntax === "curly") {
      const pipe = rawQuery.lastIndexOf("|");
      if (pipe !== -1) return this.translationSuggestions(rawQuery, pipe);
    }
    const q = norm(rawQuery);
    const out = [];
    for (const b of plugin.store.books) {
      const name = norm(b.name);
      if (name.startsWith(q) && name !== q) {
        out.push({ kind: "book", insert: `${b.name} `, label: b.name, detail: `${b.chapters.length} chapters` });
      }
    }
    if (out.length > 0 && !parser.matchBook(q)) return out.slice(0, this.limit);
    const matched = parser.matchBook(q);
    if (!matched) return out.slice(0, this.limit);
    const { meta, rest } = matched;
    const mkInsert = (c, v, v2) => `${meta.name} ${c}` + (v !== void 0 ? `${sep}${v}` : "") + (v2 !== void 0 ? `-${v2}` : "");
    const restMatch = rest.match(/^(\d*)(?:[.:](\d*))?(?:\s*[-–]\s*(\d*))?$/);
    if (!restMatch) return out.slice(0, this.limit);
    const [, cPart, vPart, v2Part] = restMatch;
    const typingVerse = rest.includes(".") || rest.includes(":");
    const typingRange = rest.includes("-") || rest.includes("\u2013");
    if (typingRange && cPart && vPart) {
      const c = parseInt(cPart, 10);
      const v1 = parseInt(vPart, 10);
      const verses = await plugin.store.getVerses({ book: meta.name, startChapter: c }, plugin.settings.translationId);
      for (const v of verses) {
        if (v.verse <= v1) continue;
        if (v2Part && !String(v.verse).startsWith(v2Part)) continue;
        out.push({
          kind: "range",
          insert: mkInsert(c, v1, v.verse),
          label: `${meta.name} ${c}:${v1}-${v.verse}`,
          detail: v.text
        });
      }
    } else if (typingVerse && cPart) {
      const c = parseInt(cPart, 10);
      if (c >= 1 && c <= meta.chapters.length) {
        const verses = await plugin.store.getVerses({ book: meta.name, startChapter: c }, plugin.settings.translationId);
        for (const v of verses) {
          if (vPart && !String(v.verse).startsWith(vPart)) continue;
          out.push({
            kind: "verse",
            insert: mkInsert(c, v.verse),
            label: `${meta.name} ${c}:${v.verse}`,
            detail: v.text
          });
        }
      }
    } else {
      for (let c = 1; c <= meta.chapters.length; c++) {
        if (cPart && !String(c).startsWith(cPart)) continue;
        out.push({
          kind: "chapter",
          insert: mkInsert(c),
          label: `${meta.name} ${c}`,
          detail: `${meta.chapters[c - 1]} verses`
        });
      }
    }
    return out.slice(0, this.limit);
  }
  renderSuggestion(s, el) {
    el.addClass("mod-complex");
    const content = el.createDiv({ cls: "suggestion-content" });
    content.createDiv({ cls: "suggestion-title", text: s.label });
    if (s.detail) content.createDiv({ cls: "suggestion-note vb-suggestion-note", text: s.detail });
  }
  selectSuggestion(s, _evt) {
    const ctx = this.context;
    if (!ctx) return;
    let insert = s.insert;
    let cursorOffset = 0;
    if (this.mode.syntax === "curly") {
      if (this.mode.bang) insert = "!" + insert;
      if (s.kind !== "book") {
        const after = ctx.editor.getLine(ctx.end.line).slice(ctx.end.ch, ctx.end.ch + 2);
        insert += "}}";
        if (after === "}}") {
          insert = insert.slice(0, -2);
          cursorOffset = 2;
        }
      }
    }
    ctx.editor.replaceRange(insert, ctx.start, ctx.end);
    ctx.editor.setCursor({ line: ctx.start.line, ch: ctx.start.ch + insert.length + cursorOffset });
    if (s.kind !== "book") this.close();
  }
};

// src/view.ts
var import_obsidian8 = require("obsidian");
var VIEW_TYPE_BIBLE = "virtual-bible-view";
var BibleView = class _BibleView extends import_obsidian8.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.navigation = true;
    this.state = null;
  }
  getViewType() {
    return VIEW_TYPE_BIBLE;
  }
  getDisplayText() {
    return this.state ? `${this.state.book} ${this.state.chapter}` : "Bible";
  }
  getIcon() {
    return "book-open";
  }
  static stateFromRef(ref) {
    var _a, _b;
    return {
      book: ref.book,
      chapter: ref.startChapter,
      translation: ref.translation,
      hlStartChapter: ref.startVerse !== void 0 ? ref.startChapter : void 0,
      hlStartVerse: ref.startVerse,
      hlEndChapter: ref.endVerse !== void 0 ? (_a = ref.endChapter) != null ? _a : ref.startChapter : void 0,
      hlEndVerse: (_b = ref.endVerse) != null ? _b : ref.startVerse
    };
  }
  async setState(state, result) {
    this.state = state;
    await this.render();
    await super.setState(state, result);
  }
  getState() {
    var _a;
    return (_a = this.state) != null ? _a : { book: "Genesis", chapter: 1 };
  }
  isHighlighted(v) {
    var _a, _b;
    const s = this.state;
    if (!s || s.hlStartVerse === void 0 || s.hlStartChapter === void 0) return false;
    const startKey = s.hlStartChapter * 1e3 + s.hlStartVerse;
    const endKey = ((_a = s.hlEndChapter) != null ? _a : s.hlStartChapter) * 1e3 + ((_b = s.hlEndVerse) != null ? _b : s.hlStartVerse);
    const key = v.chapter * 1e3 + v.verse;
    return key >= startKey && key <= endKey;
  }
  async render() {
    var _a, _b, _c;
    const container = this.contentEl;
    container.empty();
    container.addClass("vb-view");
    const s = this.state;
    if (!s) return;
    if (!this.plugin.ready) {
      container.createDiv({ text: "Catena: dataset not loaded (see settings)." });
      return;
    }
    const tid = (_a = s.translation) != null ? _a : this.plugin.settings.translationId;
    const header = container.createDiv({ cls: "vb-view-header" });
    const navBtn = (label, dir) => {
      const adj = this.plugin.store.adjacentChapter(s.book, s.chapter, dir, tid);
      const btn = header.createEl("button", { cls: "vb-nav", text: label });
      btn.disabled = !adj;
      if (adj) {
        btn.addEventListener("click", () => {
          void this.leaf.setViewState({
            type: VIEW_TYPE_BIBLE,
            active: true,
            state: { book: adj.book, chapter: adj.chapter, translation: s.translation }
          });
        });
      }
      return btn;
    };
    navBtn("\u2190", -1);
    header.createDiv({
      cls: "vb-view-title",
      text: `${s.book} ${s.chapter} \xB7 ${this.plugin.store.translationName(tid)}`
    });
    navBtn("\u2192", 1);
    const chapterRef = { book: s.book, startChapter: s.chapter };
    const verses = await this.plugin.store.getVerses(chapterRef, tid);
    const body = container.createDiv({ cls: "vb-view-body Bible" });
    let firstHl = null;
    for (const v of verses) {
      const verseEl = body.createDiv({ cls: "vb-view-verse" });
      if (this.isHighlighted(v)) {
        verseEl.addClass("vb-hl");
        firstHl = firstHl != null ? firstHl : verseEl;
      }
      const num = verseEl.createEl("sup", { cls: "vb-vnum", text: String(v.verse) });
      num.setAttribute("aria-label", "Copy link to this verse");
      num.addEventListener("click", async () => {
        const link = `[[${formatRef({ book: s.book, startChapter: v.chapter, startVerse: v.verse }, ".")}]]`;
        await navigator.clipboard.writeText(link);
        new import_obsidian8.Notice(`Copied ${link}`);
      });
      verseEl.appendText(v.text);
    }
    if (firstHl) {
      requestAnimationFrame(() => firstHl == null ? void 0 : firstHl.scrollIntoView({ block: "center" }));
    }
    (_c = (_b = this.leaf).updateHeader) == null ? void 0 : _c.call(_b);
  }
  /** open a reference, reusing an existing Bible tab unless newLeaf is requested */
  static async open(plugin, ref, newLeaf) {
    const { workspace } = plugin.app;
    const existing = workspace.getLeavesOfType(VIEW_TYPE_BIBLE);
    const leaf = !newLeaf && existing.length > 0 ? existing[0] : workspace.getLeaf("tab");
    await leaf.setViewState({
      type: VIEW_TYPE_BIBLE,
      active: true,
      state: _BibleView.stateFromRef(ref)
    });
    workspace.revealLeaf(leaf);
  }
};

// src/settingsTab.ts
var import_obsidian9 = require("obsidian");
var VBSettingTab = class extends import_obsidian9.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    const translations = this.plugin.store.translations;
    const datasetSetting = new import_obsidian9.Setting(containerEl).setName("Default translation").setDesc(
      "Override per note with a `bible-translation:` frontmatter key, or per link with `{{John 3:16|KJV}}`."
    );
    if (translations.length > 0) {
      datasetSetting.addDropdown((dd) => {
        for (const t of translations) dd.addOption(t.id, t.name);
        dd.setValue(this.plugin.settings.translationId).onChange(async (v) => {
          this.plugin.settings.translationId = v;
          await this.plugin.saveData(this.plugin.settings);
          await this.plugin.loadDataset();
          this.display();
        });
      });
    }
    datasetSetting.addButton(
      (b) => b.setButtonText("Reload").onClick(async () => {
        await this.plugin.loadDataset();
        this.display();
      })
    );
    this.displaySources(containerEl);
    new import_obsidian9.Setting(containerEl).setName("Resolve bare book wikilinks").setDesc(
      "Treat [[John]] as a Bible link. Off by default: bare book names are collision-prone with regular notes. ({{John}} always resolves \u2014 the {{ }} syntax is reserved for scripture, so there is nothing to collide with.)"
    ).addToggle(
      (t) => t.setValue(this.plugin.settings.resolveBookLinks).onChange(async (v) => {
        this.plugin.settings.resolveBookLinks = v;
        await this.plugin.saveAndRefresh();
      })
    );
    new import_obsidian9.Setting(containerEl).setName("Verse numbers in embeds").addToggle(
      (t) => t.setValue(this.plugin.settings.showVerseNumbersInEmbeds).onChange(async (v) => {
        this.plugin.settings.showVerseNumbersInEmbeds = v;
        await this.plugin.saveAndRefresh();
      })
    );
    new import_obsidian9.Setting(containerEl).setName("Show caption").setDesc('The "John 1:1-3 \xB7 KJV" line under embeds \u2014 also where the translation switcher lives.').addToggle(
      (t) => t.setValue(this.plugin.settings.embedShowReference).onChange(async (v) => {
        this.plugin.settings.embedShowReference = v;
        await this.plugin.saveAndRefresh();
      })
    );
    new import_obsidian9.Setting(containerEl).setName("Max verses per embed").setDesc("Safety cap for huge ranges and whole-chapter embeds.").addSlider(
      (s) => s.setLimits(25, 500, 25).setValue(this.plugin.settings.maxEmbedVerses).setDynamicTooltip().onChange(async (v) => {
        this.plugin.settings.maxEmbedVerses = v;
        await this.plugin.saveAndRefresh();
      })
    );
  }
  /**
   * Remote datasets for devices without the data folder (e.g. mobile — Obsidian
   * Sync only carries a plugin's top-level files). Tokens live in data.json.
   */
  displaySources(containerEl) {
    new import_obsidian9.Setting(containerEl).setName("Translation sources").setHeading().setDesc(
      "Where each translation downloads from on devices that don't have it yet. URL = the folder holding index.json and the book files. Token is only for private sources (e.g. a GitHub fine-grained token with read access to one repo); it's stored in this plugin's settings file."
    );
    const sources = this.plugin.settings.sources;
    const save = () => this.plugin.saveData(this.plugin.settings);
    void this.plugin.sourceStatus().then((status) => {
      var _a;
      const installed = new Map(status.map((s) => [s.source.id, s.installed]));
      for (const el of Array.from(containerEl.querySelectorAll("[data-vb-source]"))) {
        const ok = installed.get((_a = el.dataset.vbSource) != null ? _a : "");
        el.setText(ok ? "On this device" : "Not on this device");
      }
    });
    sources.forEach((source, i) => {
      const row = new import_obsidian9.Setting(containerEl).setName(source.id || "(new source)").setClass("vb-source");
      row.descEl.createSpan({ attr: { "data-vb-source": source.id } });
      row.addText(
        (t) => t.setPlaceholder("id, e.g. kjv").setValue(source.id).onChange(async (v) => {
          source.id = v.trim().toLowerCase();
          row.setName(source.id || "(new source)");
          await save();
        })
      ).addText((t) => {
        t.setPlaceholder("https://raw.githubusercontent.com/owner/repo/main/kjv").setValue(source.url).onChange(async (v) => {
          source.url = v.trim();
          await save();
        });
        t.inputEl.addClass("vb-source-url");
      }).addText((t) => {
        var _a;
        t.setPlaceholder("token (optional)").setValue((_a = source.token) != null ? _a : "").onChange(async (v) => {
          source.token = v.trim() || void 0;
          await save();
        });
        t.inputEl.type = "password";
      }).addExtraButton(
        (b) => b.setIcon("download").setTooltip("Download to this device").onClick(async () => {
          if (!source.id || !source.url) return;
          await this.plugin.downloadSources([source]);
          this.display();
        })
      ).addExtraButton(
        (b) => b.setIcon("trash").setTooltip("Remove source (downloaded data stays)").onClick(async () => {
          sources.splice(i, 1);
          await save();
          this.display();
        })
      );
    });
    new import_obsidian9.Setting(containerEl).addButton(
      (b) => b.setButtonText("Add source").onClick(async () => {
        sources.push({ id: "", url: "" });
        await save();
        this.display();
      })
    );
  }
};

// src/render.ts
function renderPassage(container, ref, verses, opts) {
  var _a;
  container.empty();
  container.addClass("vb-passage");
  if (verses.length === 0) {
    container.createDiv({ cls: "vb-missing", text: `${displayRef(ref)} \u2014 passage not found in dataset` });
    return;
  }
  const truncated = verses.length > opts.settings.maxEmbedVerses;
  const shown = truncated ? verses.slice(0, opts.settings.maxEmbedVerses) : verses;
  const body = container.createDiv({ cls: "vb-body" });
  const multiChapter = shown.some((v) => v.chapter !== shown[0].chapter);
  for (const v of shown) {
    const verseEl = body.createSpan({ cls: "vb-verse" });
    if ((_a = opts.highlight) == null ? void 0 : _a.call(opts, v)) verseEl.addClass("vb-hl");
    if (opts.settings.showVerseNumbersInEmbeds) {
      verseEl.createEl("sup", {
        cls: "vb-vnum",
        text: multiChapter ? `${v.chapter}:${v.verse}` : String(v.verse)
      });
    }
    verseEl.appendText(v.text + " ");
  }
  if (truncated) {
    container.createDiv({
      cls: "vb-truncated",
      text: `\u2026 ${verses.length - shown.length} more verses (raise the limit in settings)`
    });
  }
  if (opts.settings.embedShowReference || opts.forceReference) {
    const cap = container.createDiv({ cls: "vb-ref" });
    const refEl = cap.createSpan({ cls: "vb-ref-nav", text: displayRef(ref) });
    cap.appendText(" \xB7 ");
    const transEl = cap.createSpan({ cls: "vb-ref-trans", text: opts.translationName });
    if (opts.onOpen && opts.openTarget === "caption") {
      refEl.addClass("vb-ref-link");
      refEl.setAttribute("aria-label", "Open in Bible view");
      refEl.addEventListener("click", (evt) => {
        evt.preventDefault();
        evt.stopPropagation();
        opts.onOpen(evt);
      });
    }
    if (opts.onTranslationClick) {
      transEl.addClass("vb-ref-trans-link");
      transEl.setAttribute("aria-label", "Switch translation");
      transEl.addEventListener("click", (evt) => {
        evt.preventDefault();
        evt.stopPropagation();
        opts.onTranslationClick(evt);
      });
    }
  }
  if (opts.onOpen && opts.openTarget !== "caption") {
    container.addClass("vb-clickable");
    container.addEventListener("click", (evt) => {
      const sel = window.getSelection();
      if (sel && sel.toString().length > 0) return;
      opts.onOpen(evt);
    });
  }
}

// src/main.ts
var CatenaPlugin = class extends import_obsidian10.Plugin {
  constructor() {
    super(...arguments);
    this.settings = DEFAULT_SETTINGS;
    this.parser = null;
    this.ready = false;
    this.pluginDir = "";
    this.downloading = false;
  }
  async onload() {
    var _a;
    await this.loadSettings();
    this.pluginDir = (_a = this.manifest.dir) != null ? _a : `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    this.store = new BibleStore(this.app, this.pluginDir);
    this.resolver = new Resolver(
      this.app,
      () => this.parser,
      () => this.settings,
      (token) => this.store.resolveTranslationId(token)
    );
    this.hover = new HoverManager(this);
    this.addChild(this.hover);
    this.registerView(VIEW_TYPE_BIBLE, (leaf) => new BibleView(leaf, this));
    this.registerEditorExtension(buildEditorExtension(this));
    registerPostProcessor(this);
    patchOpenLink(this);
    const suggest = new VerseSuggest(this);
    this.registerEditorSuggest(suggest);
    this.prioritizeSuggest(suggest);
    this.registerDomEvent(document, "mouseover", (event) => {
      var _a2, _b;
      const target = (_b = (_a2 = event.target) == null ? void 0 : _a2.closest) == null ? void 0 : _b.call(_a2, ".vb-link");
      if (target instanceof HTMLElement) this.hover.onLinkHover(event, target);
    });
    this.addCommand({
      id: "open-passage",
      name: "Open passage\u2026",
      callback: () => new PassageModal(this).open()
    });
    this.addCommand({
      id: "search-bible",
      name: "Search Bible\u2026",
      callback: () => new BibleSearchModal(this).open()
    });
    this.addCommand({
      id: "download-data",
      name: "Download Bible data\u2026",
      callback: () => void this.openDownloadModal(false)
    });
    this.addCommand({
      id: "migrate-embeds",
      name: "Convert wikilink verse embeds to {{! }} syntax\u2026",
      callback: () => void this.migrateEmbeds()
    });
    this.addSettingTab(new VBSettingTab(this.app, this));
    this.app.workspace.onLayoutReady(() => void this.loadDataset(true));
  }
  /**
   * @param offerDownload on first load, a missing default translation opens the
   *   download prompt (fresh device / mobile) instead of just a notice
   */
  async loadDataset(offerDownload = false) {
    try {
      await this.store.load(this.settings.translationId);
      this.parser = new ReferenceParser(this.store.books);
      this.ready = true;
      this.refreshAllViews();
    } catch (e) {
      this.ready = false;
      const id = this.settings.translationId;
      const hasSource = this.settings.sources.some((s) => s.id === id);
      if (offerDownload && (await this.sourceStatus()).some((s) => !s.installed)) {
        await this.openDownloadModal(true);
        return;
      }
      console.error("Catena: failed to load dataset", e);
      new import_obsidian10.Notice(
        `Catena: "${id}" isn't on this device. ` + (hasSource ? `Run "Download Bible data\u2026" from the command palette.` : `Add a source for it in settings, or pick another default translation.`),
        1e4
      );
    }
  }
  /** configured sources, each with whether it's already on this device */
  async sourceStatus() {
    return Promise.all(
      this.settings.sources.map(async (source) => ({
        source,
        installed: await isInstalled(this.app, this.pluginDir, source.id)
      }))
    );
  }
  async openDownloadModal(firstRun) {
    const status = await this.sourceStatus();
    if (status.length === 0) {
      new import_obsidian10.Notice("Catena: no translation sources configured (see settings).");
      return;
    }
    new DownloadModal(this, status, firstRun).open();
  }
  /** download the given sources one after another, then reload the store */
  async downloadSources(sources) {
    if (this.downloading) {
      new import_obsidian10.Notice("Catena: a download is already running.");
      return;
    }
    this.downloading = true;
    const notice = new import_obsidian10.Notice("Catena: starting download\u2026", 0);
    const failed = [];
    try {
      for (const source of sources) {
        try {
          await downloadTranslation(
            this.app,
            this.pluginDir,
            source,
            (done, total) => notice.setMessage(`Catena: downloading ${source.id}\u2026 ${done}/${total}`)
          );
        } catch (e) {
          console.error(`Catena: download of "${source.id}" failed`, e);
          failed.push(`${source.id}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } finally {
      this.downloading = false;
      notice.hide();
    }
    if (failed.length > 0) new import_obsidian10.Notice(`Catena: download failed \u2014
${failed.join("\n")}`, 15e3);
    if (failed.length < sources.length) {
      new import_obsidian10.Notice(`Catena: downloaded ${sources.length - failed.length} translation(s).`);
      await this.loadDataset();
    }
  }
  refreshAllViews() {
    var _a;
    this.app.workspace.updateOptions();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      (_a = view.previewMode) == null ? void 0 : _a.rerender(true);
    }
  }
  async saveAndRefresh() {
    await this.saveData(this.settings);
    if (this.ready) this.refreshAllViews();
  }
  async loadSettings() {
    var _a;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.settings.sources = ((_a = this.settings.sources) != null ? _a : []).map((s) => ({ ...s }));
  }
  /** participates in widget identity so embeds re-render when display settings change */
  settingsKey() {
    const s = this.settings;
    return [s.translationId, s.showVerseNumbersInEmbeds, s.embedShowReference, s.maxEmbedVerses].join("|");
  }
  /**
   * Shared fill used by embeds (both modes) and hover popovers. Renders
   * synchronously when the book is already cached so widget heights are
   * correct on first paint; falls back to async for the first read.
   */
  fillPassage(el, ref, opts) {
    var _a;
    const tid = (_a = ref.translation) != null ? _a : this.settings.translationId;
    const switchable = this.store.translations.length >= 2;
    const render = (verses) => renderPassage(el, ref, verses, {
      settings: this.settings,
      translationName: this.store.translationName(tid),
      openTarget: opts == null ? void 0 : opts.openTarget,
      forceReference: opts == null ? void 0 : opts.forceReference,
      onOpen: (opts == null ? void 0 : opts.hover) ? void 0 : (evt) => void this.openBibleView(ref, Boolean(import_obsidian10.Keymap.isModEvent(evt))),
      onTranslationClick: switchable ? (evt) => this.openTranslationMenu(evt, el, ref, tid, opts) : void 0
    });
    const sync = this.store.getVersesSync(ref, tid);
    if (sync) {
      render(sync);
      return;
    }
    return this.store.getVerses(ref, tid).then(render);
  }
  /** dropdown to switch the translation of a single rendered passage */
  openTranslationMenu(evt, el, ref, currentTid, opts) {
    const menu = new import_obsidian10.Menu();
    for (const t of this.store.translations) {
      menu.addItem(
        (item) => item.setTitle(t.name).setChecked(t.id === currentTid).onClick(() => {
          if (t.id === currentTid) return;
          if (opts == null ? void 0 : opts.onSwitch) opts.onSwitch(t.id);
          else void this.fillPassage(el, { ...ref, translation: t.id }, opts);
        })
      );
    }
    menu.showAtMouseEvent(evt);
  }
  /** canonical translation id declared in a note's `bible-translation` frontmatter, if valid */
  noteTranslation(sourcePath) {
    var _a, _b;
    if (!sourcePath) return void 0;
    const fm = (_a = this.app.metadataCache.getCache(sourcePath)) == null ? void 0 : _a.frontmatter;
    const raw = fm == null ? void 0 : fm["bible-translation"];
    if (typeof raw !== "string") return void 0;
    return (_b = this.store.resolveTranslationId(raw)) != null ? _b : void 0;
  }
  /**
   * Bake the note-level default translation into a resolved reference when it
   * has no explicit `|override`. Doing it here — where the source path is known
   * — means everything downstream (render, data-vb-ref, hover, click) shares
   * one effective translation. Precedence: pipe override > note default > setting.
   */
  applyNoteTranslation(ref, sourcePath) {
    if (ref && !ref.translation) {
      const d = this.noteTranslation(sourcePath);
      if (d) ref.translation = d;
    }
    return ref;
  }
  openBibleView(ref, newLeaf) {
    return BibleView.open(this, ref, newLeaf);
  }
  /**
   * Core's built-in file suggester also triggers on "[[" and consumes the
   * event before later-registered suggests get asked. The suggest list is
   * internal API, so reorder defensively: if the shape ever changes we just
   * stay at default priority. (The {{ trigger needs no priority — nothing
   * else claims it.)
   */
  prioritizeSuggest(suggest) {
    var _a;
    try {
      const ws = this.app.workspace;
      const arr = (_a = ws.editorSuggest) == null ? void 0 : _a.suggests;
      if (!Array.isArray(arr)) return;
      const i = arr.indexOf(suggest);
      if (i > 0) {
        arr.splice(i, 1);
        arr.unshift(suggest);
      }
    } catch (e) {
      console.warn("Catena: could not prioritize suggester", e);
    }
  }
  /**
   * One-time conversion of legacy ![[...]] verse embeds to {{! }} syntax.
   * Links are left untouched — only embeds, and only targets that validate
   * against the dataset. Embeds currently resolved by real verse files in
   * the vault are converted too, so they keep working after those files
   * are removed.
   */
  async migrateEmbeds() {
    if (!this.ready || !this.parser) {
      new import_obsidian10.Notice("Catena: dataset not loaded.");
      return;
    }
    const re = /!\[\[([^\[\]\n|#]+)(?:\|[^\[\]\n]*)?\]\]/g;
    const plan = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const text = await this.app.vault.cachedRead(file);
      let count = 0;
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text)) !== null) {
        if (this.parser.parse(m[1].trim())) count++;
      }
      if (count > 0) plan.push({ file, count });
    }
    const total = plan.reduce((n, p) => n + p.count, 0);
    if (total === 0) {
      new import_obsidian10.Notice("No wikilink verse embeds found.");
      return;
    }
    new ConfirmModal(
      this.app,
      `Convert ${total} verse embed${total === 1 ? "" : "s"} in ${plan.length} file${plan.length === 1 ? "" : "s"} from ![[\u2026]] to {{!\u2026}} syntax? Links ([[\u2026]]) are not touched. This edits your notes \u2014 make sure your vault is backed up or committed first.`,
      async () => {
        const parser = this.parser;
        for (const { file } of plan) {
          await this.app.vault.process(
            file,
            (text) => text.replace(re, (whole, target) => {
              const ref = parser.parse(target.trim());
              return ref ? `{{!${formatRef(ref, ":")}}}` : whole;
            })
          );
        }
        new import_obsidian10.Notice(`Converted ${total} embeds in ${plan.length} files.`);
      }
    ).open();
  }
};
var ConfirmModal = class extends import_obsidian10.Modal {
  constructor(app, message, onConfirm) {
    super(app);
    this.message = message;
    this.onConfirm = onConfirm;
  }
  onOpen() {
    this.contentEl.createEl("p", { text: this.message });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
    const go = buttons.createEl("button", { text: "Convert", cls: "mod-cta" });
    go.addEventListener("click", () => {
      this.close();
      void this.onConfirm();
    });
  }
  onClose() {
    this.contentEl.empty();
  }
};
var DownloadModal = class extends import_obsidian10.Modal {
  constructor(plugin, status, firstRun) {
    super(plugin.app);
    this.plugin = plugin;
    this.status = status;
    this.firstRun = firstRun;
    this.selected = /* @__PURE__ */ new Set();
    for (const s of status) if (!s.installed) this.selected.add(s.source.id);
  }
  onOpen() {
    const { contentEl } = this;
    this.setTitle("Download Bible data");
    contentEl.createEl("p", {
      text: this.firstRun ? "The Bible text isn't on this device yet. Download it once (about 4 MB per translation); after that it works offline." : "Download or refresh translations on this device."
    });
    for (const { source, installed } of this.status) {
      new import_obsidian10.Setting(contentEl).setName(source.id).setDesc(installed ? "On this device \u2014 re-download to refresh" : "Not on this device").addToggle(
        (t) => t.setValue(this.selected.has(source.id)).onChange((v) => {
          if (v) this.selected.add(source.id);
          else this.selected.delete(source.id);
        })
      );
    }
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "Not now" }).addEventListener("click", () => this.close());
    const go = buttons.createEl("button", { text: "Download", cls: "mod-cta" });
    go.addEventListener("click", () => {
      const sources = this.status.map((s) => s.source).filter((s) => this.selected.has(s.id));
      this.close();
      if (sources.length > 0) void this.plugin.downloadSources(sources);
    });
  }
  onClose() {
    this.contentEl.empty();
  }
};
var PassageModal = class extends import_obsidian10.SuggestModal {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.setPlaceholder("John 3:16, Psalms 23, Romans 8:28-39 \u2026");
  }
  getSuggestions(query) {
    const q = query.trim();
    if (!q || !this.plugin.parser) {
      return this.plugin.store.books.map((b) => b.name);
    }
    const out = [];
    const ref = this.plugin.parser.parse(q);
    if (ref && !ref.bookOnly) out.push(q);
    const qn = q.toLowerCase();
    for (const b of this.plugin.store.books) {
      if (b.name.toLowerCase().startsWith(qn) && b.name.toLowerCase() !== qn) out.push(b.name);
    }
    return out.slice(0, 20);
  }
  renderSuggestion(value, el) {
    var _a;
    const ref = (_a = this.plugin.parser) == null ? void 0 : _a.parse(value);
    el.setText(ref && !ref.bookOnly ? `Open ${displayRef(ref)}` : value);
  }
  selectSuggestion(value, evt) {
    var _a;
    const ref = (_a = this.plugin.parser) == null ? void 0 : _a.parse(value);
    if (ref && !ref.bookOnly) {
      super.selectSuggestion(value, evt);
      return;
    }
    this.inputEl.value = value + " ";
    this.inputEl.dispatchEvent(new Event("input"));
  }
  onChooseSuggestion(value) {
    var _a;
    const ref = (_a = this.plugin.parser) == null ? void 0 : _a.parse(value);
    if (ref) void this.plugin.openBibleView(ref, false);
  }
};
var BibleSearchModal = class extends import_obsidian10.SuggestModal {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.setPlaceholder(`Search ${plugin.store.translationName() || "Bible"}\u2026 (min 3 characters)`);
  }
  async getSuggestions(query) {
    const q = query.trim();
    if (q.length < 3 || !this.plugin.ready) return [];
    return this.plugin.store.searchAll(this.plugin.settings.translationId, q, 50);
  }
  renderSuggestion(hit, el) {
    el.addClass("mod-complex");
    const content = el.createDiv({ cls: "suggestion-content" });
    content.createDiv({ cls: "suggestion-title", text: `${hit.book} ${hit.chapter}:${hit.verse}` });
    content.createDiv({ cls: "suggestion-note vb-suggestion-note", text: hit.text });
  }
  onChooseSuggestion(hit) {
    void this.plugin.openBibleView({ book: hit.book, startChapter: hit.chapter, startVerse: hit.verse }, false);
  }
};
