import {
  Editor,
  EditorPosition,
  EditorSuggest,
  EditorSuggestContext,
  EditorSuggestTriggerInfo,
  TFile,
} from "obsidian";
import type CatenaPlugin from "./main";
import { formatRef } from "./reference";

interface VSug {
  /** reference body to insert (no braces/brackets, no bang) */
  insert: string;
  label: string;
  detail?: string;
  /** book suggestions keep the popup flowing rather than completing the ref */
  kind: "book" | "chapter" | "verse" | "range" | "translation";
}

type TriggerMode = { syntax: "curly"; bang: boolean } | { syntax: "wiki" };

function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Verse autocomplete for both syntaxes:
 *  - `{{` (and `{{!`) — owned trigger, fires exclusively, inserts colon form
 *    and the closing braces.
 *  - `[[` — legacy: only claims queries that plausibly start a book name so
 *    the core file suggester keeps handling normal links; inserts dot form.
 */
export class VerseSuggest extends EditorSuggest<VSug> {
  limit = 15;
  private mode: TriggerMode = { syntax: "wiki" };

  constructor(private plugin: CatenaPlugin) {
    super(plugin.app);
  }

  onTrigger(cursor: EditorPosition, editor: Editor, _file: TFile | null): EditorSuggestTriggerInfo | null {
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
      // when a "|translation" override is being typed, gate on the reference
      // part only — the book name is what tells us this is ours to complete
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

  private queryTouchesBooks(query: string): boolean {
    const q = norm(query);
    if (this.plugin.store.books.some((b) => norm(b.name).startsWith(q))) return true;
    return this.plugin.parser?.matchBook(q) != null;
  }

  /** complete the translation after a "<ref>|" override in {{ }} syntax */
  private translationSuggestions(rawQuery: string, pipe: number): VSug[] {
    const parser = this.plugin.parser;
    if (!parser) return [];
    const ref = parser.parse(rawQuery.slice(0, pipe).trim());
    if (!ref) return []; // the reference itself must be valid before we offer a translation
    const refText = formatRef(ref, ":");
    const token = norm(rawQuery.slice(pipe + 1));
    const out: VSug[] = [];
    for (const t of this.plugin.store.translations) {
      if (token && !t.id.toLowerCase().startsWith(token) && !t.name.toLowerCase().startsWith(token)) {
        continue;
      }
      out.push({
        kind: "translation",
        insert: `${refText}|${t.name}`,
        label: `${refText} · ${t.name}`,
        detail: t.id,
      });
    }
    return out.slice(0, this.limit);
  }

  async getSuggestions(context: EditorSuggestContext): Promise<VSug[]> {
    const plugin = this.plugin;
    const parser = plugin.parser;
    if (!parser) return [];
    const sep = this.mode.syntax === "curly" ? ":" : ".";
    const rawQuery = this.mode.syntax === "curly" && context.query.startsWith("!")
      ? context.query.slice(1)
      : context.query;

    // "{{John 3:16|kj" — complete the translation override ({{ }} only)
    if (this.mode.syntax === "curly") {
      const pipe = rawQuery.lastIndexOf("|");
      if (pipe !== -1) return this.translationSuggestions(rawQuery, pipe);
    }

    const q = norm(rawQuery);
    const out: VSug[] = [];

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

    const mkInsert = (c: number, v?: number, v2?: number) =>
      `${meta.name} ${c}` + (v !== undefined ? `${sep}${v}` : "") + (v2 !== undefined ? `-${v2}` : "");

    const restMatch = rest.match(/^(\d*)(?:[.:](\d*))?(?:\s*[-–]\s*(\d*))?$/);
    if (!restMatch) return out.slice(0, this.limit);
    const [, cPart, vPart, v2Part] = restMatch;
    const typingVerse = rest.includes(".") || rest.includes(":");
    const typingRange = rest.includes("-") || rest.includes("–");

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
          detail: v.text,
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
            detail: v.text,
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
          detail: `${meta.chapters[c - 1]} verses`,
        });
      }
    }
    return out.slice(0, this.limit);
  }

  renderSuggestion(s: VSug, el: HTMLElement): void {
    // native Obsidian suggestion structure so styling matches core popups
    el.addClass("mod-complex");
    const content = el.createDiv({ cls: "suggestion-content" });
    content.createDiv({ cls: "suggestion-title", text: s.label });
    if (s.detail) content.createDiv({ cls: "suggestion-note vb-suggestion-note", text: s.detail });
  }

  selectSuggestion(s: VSug, _evt: MouseEvent | KeyboardEvent): void {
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
          // user already typed the closing braces; land after them instead
          insert = insert.slice(0, -2);
          cursorOffset = 2;
        }
      }
    }

    ctx.editor.replaceRange(insert, ctx.start, ctx.end);
    ctx.editor.setCursor({ line: ctx.start.line, ch: ctx.start.ch + insert.length + cursorOffset });
    if (s.kind !== "book") this.close();
  }
}
