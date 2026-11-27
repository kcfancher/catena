import { BibleReference, BookMeta } from "./types";

/** "psalm 23" → "psalms 23" etc. — input tolerance only; canonical names come from the dataset */
const BOOK_ALIASES: Record<string, string> = {
  psalm: "Psalms",
  "song of songs": "Song of Solomon",
};

function normalize(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Syntax-agnostic reference text grammar:
 *
 *   "John"            → book (bookOnly)
 *   "John 1"          → chapter
 *   "John 1-2"        → chapter range
 *   "John 1.1"        → verse            (":" accepted wherever "." is)
 *   "John 1.1-3"      → verse range
 *   "John 1.51-2.2"   → cross-chapter verse range
 *   "Jude 3", "Jude 3-4" → single-chapter books: bare numbers read as verses
 *
 * Returns null unless the book exists AND every chapter/verse is within range,
 * so "[[John 99.1]]" stays an ordinary unresolved link.
 */
export class ReferenceParser {
  private byName = new Map<string, BookMeta>();

  constructor(books: BookMeta[]) {
    for (const b of books) this.byName.set(normalize(b.name), b);
    for (const [alias, canonical] of Object.entries(BOOK_ALIASES)) {
      const meta = this.byName.get(normalize(canonical));
      if (meta) this.byName.set(alias, meta);
    }
  }

  get books(): BookMeta[] {
    return [...new Set(this.byName.values())];
  }

  /** longest known book name that prefixes `text`, plus the remainder */
  matchBook(text: string): { meta: BookMeta; rest: string } | null {
    const norm = normalize(text);
    let best: { meta: BookMeta; len: number } | null = null;
    for (const [name, meta] of this.byName) {
      if (norm === name || norm.startsWith(name + " ")) {
        if (!best || name.length > best.len) best = { meta, len: name.length };
      }
    }
    if (!best) return null;
    return { meta: best.meta, rest: norm.slice(best.len).trim() };
  }

  parse(text: string): BibleReference | null {
    const matched = this.matchBook(text);
    if (!matched) return null;
    const { meta, rest } = matched;

    if (rest === "") {
      return { book: meta.name, startChapter: 1, bookOnly: true };
    }

    const m = rest.match(/^(\d+)(?:[.:](\d+))?(?:\s*[-–]\s*(?:(\d+)[.:])?(\d+))?$/);
    if (!m) return null;
    let c1 = parseInt(m[1], 10);
    let v1 = m[2] ? parseInt(m[2], 10) : undefined;
    let c2 = m[3] ? parseInt(m[3], 10) : undefined;
    let v2 = m[4] ? parseInt(m[4], 10) : undefined;

    // Single-chapter books (Obadiah, Philemon, 2/3 John, Jude): "Jude 3" means verse 3.
    if (meta.chapters.length === 1 && v1 === undefined && c1 > 1) {
      if (c2 !== undefined) return null;
      v1 = c1;
      v2 = v2; // "Jude 3-4" arrives as c1=3, v2=4
      c1 = 1;
    } else if (v1 === undefined && v2 !== undefined && c2 === undefined) {
      // "John 1-2": chapter range
      c2 = v2;
      v2 = undefined;
      if (c2 <= c1) return null;
      if (!this.validChapter(meta, c1) || !this.validChapter(meta, c2)) return null;
      return { book: meta.name, startChapter: c1, endChapter: c2 };
    }

    if (!this.validChapter(meta, c1)) return null;

    if (v1 === undefined) {
      // whole chapter
      return { book: meta.name, startChapter: c1 };
    }
    if (!this.validVerse(meta, c1, v1)) return null;

    if (v2 === undefined) {
      return { book: meta.name, startChapter: c1, startVerse: v1 };
    }

    const endChapter = c2 ?? c1;
    if (!this.validChapter(meta, endChapter) || !this.validVerse(meta, endChapter, v2)) return null;
    // range must move forward
    if (endChapter < c1 || (endChapter === c1 && v2 <= v1)) return null;

    return {
      book: meta.name,
      startChapter: c1,
      startVerse: v1,
      endChapter: endChapter === c1 ? undefined : endChapter,
      endVerse: v2,
    };
  }

  private validChapter(meta: BookMeta, c: number): boolean {
    return c >= 1 && c <= meta.chapters.length;
  }

  private validVerse(meta: BookMeta, c: number, v: number): boolean {
    return v >= 1 && v <= (meta.chapters[c - 1] ?? 0);
  }
}

/** "John 1.1-3" (sep=".") or "John 1:1-3" (sep=":") */
export function formatRef(ref: BibleReference, sep: "." | ":"): string {
  if (ref.bookOnly) return ref.book;
  let s = `${ref.book} ${ref.startChapter}`;
  if (ref.startVerse !== undefined) s += `${sep}${ref.startVerse}`;
  if (ref.endChapter !== undefined && ref.endVerse !== undefined) {
    s += `-${ref.endChapter}${sep}${ref.endVerse}`;
  } else if (ref.endVerse !== undefined) {
    s += `-${ref.endVerse}`;
  } else if (ref.endChapter !== undefined) {
    s += `-${ref.endChapter}`;
  }
  return s;
}

/** human display form, always colon style: "John 1:1-3" */
export function displayRef(ref: BibleReference): string {
  return formatRef(ref, ":");
}

/**
 * Round-trippable encoding for `data-vb-ref` attributes and editor-widget
 * identity: the colon form plus any translation override ("John 3:16|kjv").
 * `Resolver.resolveRef` parses it back, so hover/click preserve the override.
 */
export function refToken(ref: BibleReference): string {
  return formatRef(ref, ":") + (ref.translation ? `|${ref.translation}` : "");
}

/**
 * Rewrite the translation override inside a raw `{{…}}` reference, preserving the
 * embed bang and the reference text. `transName` null removes the override
 * (i.e. revert to the default); a string sets it.
 *   setTranslationInCurly("{{!John 3:16|KJV}}", "WEB") → "{{!John 3:16|WEB}}"
 *   setTranslationInCurly("{{John 3:16}}", "KJV")            → "{{John 3:16|KJV}}"
 *   setTranslationInCurly("{{John 3:16|KJV}}", null)          → "{{John 3:16}}"
 */
export function setTranslationInCurly(raw: string, transName: string | null): string {
  const m = raw.match(/^\{\{(!?)([^{}\n]+)\}\}$/);
  if (!m) return raw;
  let inner = m[2];
  const pipe = inner.lastIndexOf("|");
  if (pipe !== -1) inner = inner.slice(0, pipe);
  inner = inner.replace(/\s+$/, "");
  return transName ? `{{${m[1]}${inner}|${transName}}}` : `{{${m[1]}${inner}}}`;
}
