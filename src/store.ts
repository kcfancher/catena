import { App, normalizePath } from "obsidian";
import { BibleReference, BookData, BookMeta, TranslationIndex, VerseText } from "./types";

/** id + display name of a translation discovered under <plugin>/data/ */
export interface TranslationInfo {
  id: string;
  name: string;
}

/**
 * Loads the converted datasets from the plugin folder:
 *   <plugin>/data/<translationId>/index.json
 *   <plugin>/data/<translationId>/NN-book.json   (lazy, cached)
 *
 * Holds many translations at once: a default (eager) plus any others pulled in
 * on demand by per-link / per-note overrides. Books are cached per (id, book).
 */
export class BibleStore {
  /** loaded indexes, keyed by translation id */
  private indexes = new Map<string, TranslationIndex>();
  /** in-flight/settled book reads, keyed by `${id}:${bookNumber}` */
  private cache = new Map<string, Promise<BookData>>();
  /** resolved book data, for synchronous (flicker-free) widget rendering */
  private loaded = new Map<string, BookData>();
  /** every translation discovered under data/, for validation + the picker */
  private registry = new Map<string, TranslationInfo>();
  private defaultId = "";

  constructor(private app: App, private baseDir: string) {}

  get ready(): boolean {
    return this.indexes.has(this.defaultId);
  }

  /** display name of a translation (defaults to the active one) */
  translationName(id: string = this.defaultId): string {
    return this.indexes.get(id)?.translation ?? this.registry.get(id)?.name ?? "";
  }

  /** books of a translation (defaults to the active one) */
  booksFor(id: string = this.defaultId): BookMeta[] {
    return this.indexes.get(id)?.books ?? [];
  }

  /** books of the active translation — what the parser and modals build on */
  get books(): BookMeta[] {
    return this.booksFor();
  }

  /** all discovered translations, for the settings picker */
  get translations(): TranslationInfo[] {
    return [...this.registry.values()];
  }

  /** map a user token (id or display name, case-insensitive) to a canonical id */
  resolveTranslationId(token: string): string | null {
    const t = token.trim().toLowerCase();
    if (!t) return null;
    for (const info of this.registry.values()) {
      if (info.id.toLowerCase() === t || info.name.toLowerCase() === t) return info.id;
    }
    return null;
  }

  private meta(bookName: string, id: string): BookMeta | undefined {
    return this.indexes.get(id)?.books.find((b) => b.name === bookName);
  }

  /** discover every data/<id>/index.json (best-effort; adapter.list may be absent) */
  private async discover(): Promise<void> {
    this.registry.clear();
    try {
      const dir = normalizePath(`${this.baseDir}/data`);
      const listing = await this.app.vault.adapter.list?.(dir);
      if (!listing) return;
      for (const folder of listing.folders) {
        try {
          const raw = await this.app.vault.adapter.read(normalizePath(`${folder}/index.json`));
          const idx = JSON.parse(raw) as TranslationIndex;
          const id = idx.id ?? folder.split("/").pop() ?? "";
          if (id) this.registry.set(id, { id, name: idx.translation });
        } catch {
          // not a translation folder (no readable index.json); skip
        }
      }
    } catch {
      // adapter without list(): rely on the eager default registered in load()
    }
  }

  /** load (and cache) a translation index, returning it */
  private async ensureIndex(id: string): Promise<TranslationIndex> {
    let idx = this.indexes.get(id);
    if (!idx) {
      const path = normalizePath(`${this.baseDir}/data/${id}/index.json`);
      const raw = await this.app.vault.adapter.read(path);
      idx = JSON.parse(raw) as TranslationIndex;
      this.indexes.set(id, idx);
      if (!this.registry.has(id)) this.registry.set(id, { id, name: idx.translation });
    }
    return idx;
  }

  /** set the default translation, clearing caches and discovering siblings */
  async load(translationId: string): Promise<void> {
    this.defaultId = translationId;
    this.indexes.clear();
    this.cache.clear();
    this.loaded.clear();
    await this.discover();
    await this.ensureIndex(translationId); // guarantees the default is usable
  }

  private getBook(meta: BookMeta, id: string): Promise<BookData> {
    const key = `${id}:${meta.number}`;
    let p = this.cache.get(key);
    if (!p) {
      const path = normalizePath(`${this.baseDir}/data/${id}/${meta.file}`);
      p = this.app.vault.adapter.read(path).then((raw) => {
        const data = JSON.parse(raw) as BookData;
        this.loaded.set(key, data);
        return data;
      });
      this.cache.set(key, p);
    }
    return p;
  }

  /** Expand a reference to its verses. Chapter refs return the whole chapter(s). */
  async getVerses(ref: BibleReference, translationId: string): Promise<VerseText[]> {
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
  getVersesSync(ref: BibleReference, translationId: string): VerseText[] | null {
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
  estimateVerseCount(ref: BibleReference, id: string = ref.translation ?? this.defaultId): number {
    // chapter/verse counts are shared across same-canon translations, so fall
    // back to the default index when an override's index isn't loaded yet.
    const lookupId = this.indexes.has(id) ? id : this.defaultId;
    const meta = this.meta(ref.book, lookupId);
    if (!meta) return -1;
    const endC = ref.endChapter ?? ref.startChapter;
    let n = 0;
    for (let c = ref.startChapter; c <= endC; c++) {
      const count = meta.chapters[c - 1] ?? 0;
      let from = 1;
      let to = count;
      if (c === ref.startChapter && ref.startVerse !== undefined) from = ref.startVerse;
      if (c === endC && ref.endVerse !== undefined) to = ref.endVerse;
      else if (
        c === ref.startChapter &&
        ref.startVerse !== undefined &&
        ref.endVerse === undefined &&
        ref.endChapter === undefined
      ) {
        to = ref.startVerse;
      }
      n += Math.max(0, to - from + 1);
    }
    return n;
  }

  private expand(data: BookData, ref: BibleReference): VerseText[] {
    const startC = ref.startChapter;
    const endC = ref.endChapter ?? startC;
    const out: VerseText[] = [];

    for (let c = startC; c <= endC; c++) {
      const verses = data.chapters[c - 1];
      if (!verses) continue;
      const fromV = c === startC && ref.startVerse !== undefined ? ref.startVerse : 1;
      let toV = verses.length;
      if (c === endC && ref.endVerse !== undefined) toV = ref.endVerse;
      else if (c === startC && ref.startVerse !== undefined && ref.endVerse === undefined && ref.endChapter === undefined) {
        toV = ref.startVerse; // single verse
      }
      for (let v = fromV; v <= toV; v++) {
        const text = verses[v - 1];
        if (text) out.push({ chapter: c, verse: v, text });
      }
    }
    return out;
  }

  /** full-text search across all books — replaces vault search for verse text */
  async searchAll(
    translationId: string,
    query: string,
    limit: number
  ): Promise<Array<VerseText & { book: string }>> {
    const index = await this.ensureIndex(translationId);
    const q = query.toLowerCase();
    const out: Array<VerseText & { book: string }> = [];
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
  adjacentChapter(
    bookName: string,
    chapter: number,
    dir: 1 | -1,
    id: string = this.defaultId
  ): { book: string; chapter: number } | null {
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
}
