import { EditorSelection, Prec, RangeSetBuilder, StateEffect } from "@codemirror/state";
import {
  Decoration,
  DecorationSet,
  EditorView,
  ViewPlugin,
  ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { editorInfoField, editorLivePreviewField, Keymap } from "obsidian";
import type CatenaPlugin from "./main";
import { BibleReference } from "./types";
import { displayRef, refToken, setTranslationInCurly } from "./reference";

/** the `{{…}}` (or `{{!…}}`) span in `text` that covers column `col`, if any */
function findCurlyAround(text: string, col: number): { start: number; end: number } | null {
  const re = /\{\{!?[^{}\n]+\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    if (col >= start && col <= end) return { start, end };
  }
  return null;
}

/** non-embed wikilinks only — legacy link styling/hover; embeds belong to {{! }} */
const WIKI_LINK_RE = /(?<!!)\[\[([^\[\]\n|#]+)(\|[^\[\]\n]*)?\]\]/g;
/** owned syntax: {{John 1:1}} link, {{!John 1:1-3}} embed */
const CURLY_RE = /\{\{(!?)([^{}\n]+)\}\}/g;

/** fired on mouseup so embeds settle into their post-drag state exactly once */
const dragSettled = StateEffect.define<null>();

class PassageWidget extends WidgetType {
  constructor(
    private plugin: CatenaPlugin,
    private ref: BibleReference,
    private key: string,
    private view: EditorView
  ) {
    super();
  }

  eq(other: PassageWidget): boolean {
    return other.key === this.key;
  }

  /** lets CM reserve realistic space for offscreen embeds during scrolling */
  get estimatedHeight(): number {
    const n = this.plugin.store.estimateVerseCount(this.ref);
    if (n <= 0) return -1;
    return Math.min(n, this.plugin.settings.maxEmbedVerses) * 25 + 44;
  }

  toDOM(): HTMLElement {
    const el = createDiv({ cls: "vb-embed" });
    el.setAttribute("data-vb-ref", refToken(this.ref));
    el.createDiv({ cls: "vb-loading", text: "…" });
    // selections must never *start* inside the widget — that's what kept
    // stealing drag-selections from the surrounding text
    el.addEventListener("mousedown", (evt) => evt.preventDefault());
    // click on the body = reveal the raw {{! }} text for editing (the
    // math-block idiom); the caption is the navigation affordance instead
    el.addEventListener("click", (evt) => {
      if ((evt.target as HTMLElement | null)?.closest(".vb-ref")) return;
      evt.preventDefault();
      this.revealSource(el);
    });
    void this.plugin.fillPassage(el, this.ref, {
      openTarget: "caption",
      forceReference: true,
      onSwitch: (tid) => this.switchTranslation(el, tid),
    });
    return el;
  }

  /** rewrite this embed's `{{!…}}` source to the chosen translation (persists) */
  private switchTranslation(el: HTMLElement, newTid: string): void {
    try {
      const pos = this.view.posAtDOM(el);
      const line = this.view.state.doc.lineAt(pos);
      const found = findCurlyAround(line.text, pos - line.from);
      if (!found) return;
      const raw = line.text.slice(found.start, found.end);
      // dropping back to the global default clears the override entirely
      const name =
        newTid === this.plugin.settings.translationId ? null : this.plugin.store.translationName(newTid);
      const next = setTranslationInCurly(raw, name);
      if (next === raw) return;
      this.view.dispatch({
        changes: { from: line.from + found.start, to: line.from + found.end, insert: next },
      });
    } catch {
      // widget detached mid-update; nothing to rewrite
    }
  }

  private revealSource(el: HTMLElement): void {
    try {
      const pos = this.view.posAtDOM(el);
      this.view.dispatch({ selection: { anchor: Math.min(pos + 2, this.view.state.doc.length) } });
      this.view.focus();
    } catch {
      // widget detached mid-update; nothing to reveal
    }
  }

  ignoreEvent(event: Event): boolean {
    return event.type === "click" || event.type === "mousedown";
  }
}

class InlineRefWidget extends WidgetType {
  constructor(private plugin: CatenaPlugin, private ref: BibleReference, private key: string) {
    super();
  }

  eq(other: InlineRefWidget): boolean {
    return other.key === this.key;
  }

  toDOM(): HTMLElement {
    const el = createSpan({ cls: "vb-link vb-inline-link", text: displayRef(this.ref) });
    el.setAttribute("data-vb-ref", refToken(this.ref));
    // prevent the native selection/caret move so the widget survives until
    // the click event actually fires
    el.addEventListener("mousedown", (evt) => evt.preventDefault());
    el.addEventListener("click", (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      void this.plugin.openBibleView(this.ref, Boolean(Keymap.isModEvent(evt)));
    });
    return el;
  }

  ignoreEvent(event: Event): boolean {
    return event.type === "click" || event.type === "mousedown";
  }
}

function inCodeOrFrontmatter(view: EditorView, pos: number): boolean {
  const node = syntaxTree(view.state).resolveInner(pos, 1);
  for (let n: typeof node | null = node; n; n = n.parent) {
    if (/code|math|frontmatter|comment|templater/i.test(n.type.name)) return true;
  }
  return false;
}

interface Match {
  from: number;
  to: number;
  deco: Decoration;
}

export function buildEditorExtension(plugin: CatenaPlugin) {
  const viewPlugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      /**
       * Selection snapshot taken at mousedown. While the button is down,
       * embeds keep the rendering state implied by THIS selection instead of
       * the live one. Otherwise a drag crossing an embed collapses it, the
       * page reflows under the stationary mouse, the remapped pointer position
       * flips the selection back off the line, and the loop repeats as visible
       * jitter. Settled once via the dragSettled effect on mouseup.
       */
      dragFreeze: EditorSelection | null = null;
      private onMouseUp: () => void;

      constructor(view: EditorView) {
        this.decorations = this.build(view);
        this.onMouseUp = () => {
          if (!this.dragFreeze) return;
          this.dragFreeze = null;
          window.setTimeout(() => {
            try {
              view.dispatch({ effects: dragSettled.of(null) });
            } catch {
              // view destroyed before the settle tick; nothing to do
            }
          }, 0);
        };
        window.addEventListener("mouseup", this.onMouseUp, true);
      }

      destroy() {
        window.removeEventListener("mouseup", this.onMouseUp, true);
      }

      update(update: ViewUpdate) {
        if (update.docChanged && this.dragFreeze) {
          this.dragFreeze = this.dragFreeze.map(update.changes);
        }
        const settled = update.transactions.some((tr) =>
          tr.effects.some((e) => e.is(dragSettled))
        );
        if (update.docChanged || update.viewportChanged || update.selectionSet || settled) {
          this.decorations = this.build(update.view);
        }
      }

      build(view: EditorView): DecorationSet {
        const builder = new RangeSetBuilder<Decoration>();
        if (!plugin.ready) return builder.finish();
        if (!view.state.field(editorLivePreviewField)) return builder.finish();

        const sourcePath = view.state.field(editorInfoField)?.file?.path ?? "";
        const selection = view.state.selection.ranges;
        // Inline pills reveal their source only when a selection endpoint sits
        // strictly inside the braces — boundary carets and selections sweeping
        // across keep the pill rendered (native wikilink behavior, and what
        // lets clicks land instead of destroying the widget under the mouse).
        // Pills are line-height, so they can follow the live selection without
        // causing reflow.
        const pillTouched = (start: number, end: number) =>
          selection.some(
            (r) => (r.from > start && r.from < end) || (r.to > start && r.to < end)
          );
        // Embeds behave like math blocks instead: the caret arriving anywhere
        // on their line (arrow keys), or any selection overlapping their line,
        // swaps the widget for the raw {{! }} source — but frozen to the
        // pre-drag selection while the mouse button is down.
        const embedSelection = (this.dragFreeze ?? view.state.selection).ranges;
        const embedTouched = (start: number, end: number) => {
          const lineFrom = view.state.doc.lineAt(start).from;
          const lineTo = view.state.doc.lineAt(end).to;
          return embedSelection.some((r) => r.from <= lineTo && r.to >= lineFrom);
        };

        const matches: Match[] = [];

        for (const { from, to } of view.visibleRanges) {
          const text = view.state.doc.sliceString(from, to);

          // legacy wikilink verse links: add styling/hover class, core does the rest
          WIKI_LINK_RE.lastIndex = 0;
          let m: RegExpExecArray | null;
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
              deco: Decoration.mark({
                class: "vb-link",
                attributes: { "data-vb-ref": refToken(ref) },
              }),
            });
          }

          // owned {{ }} syntax: replace with link pill / passage widget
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
              deco: Decoration.replace({
                widget: isEmbed
                  ? new PassageWidget(plugin, ref, key, view)
                  : new InlineRefWidget(plugin, ref, key),
              }),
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
        },
      },
    }
  );

  // high precedence keeps our marks/replacements above core styling
  return Prec.highest(viewPlugin);
}
