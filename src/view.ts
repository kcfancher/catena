import { ItemView, Notice, ViewStateResult, WorkspaceLeaf } from "obsidian";
import type CatenaPlugin from "./main";
import { BibleReference, VerseText } from "./types";
import { formatRef } from "./reference";

export const VIEW_TYPE_BIBLE = "virtual-bible-view";

interface BibleViewState {
  book: string;
  chapter: number;
  /** translation id this passage opened in; falls back to the global default */
  translation?: string;
  hlStartChapter?: number;
  hlStartVerse?: number;
  hlEndChapter?: number;
  hlEndVerse?: number;
  [key: string]: unknown;
}

/**
 * The reading pane a verse link opens into: full chapter, linked verses
 * highlighted, continuous prev/next navigation across book boundaries.
 */
export class BibleView extends ItemView {
  navigation = true;
  private state: BibleViewState | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: CatenaPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_BIBLE;
  }

  getDisplayText(): string {
    return this.state ? `${this.state.book} ${this.state.chapter}` : "Bible";
  }

  getIcon(): string {
    return "book-open";
  }

  static stateFromRef(ref: BibleReference): BibleViewState {
    return {
      book: ref.book,
      chapter: ref.startChapter,
      translation: ref.translation,
      hlStartChapter: ref.startVerse !== undefined ? ref.startChapter : undefined,
      hlStartVerse: ref.startVerse,
      hlEndChapter: ref.endVerse !== undefined ? (ref.endChapter ?? ref.startChapter) : undefined,
      hlEndVerse: ref.endVerse ?? ref.startVerse,
    };
  }

  async setState(state: BibleViewState, result: ViewStateResult): Promise<void> {
    this.state = state;
    await this.render();
    await super.setState(state, result);
  }

  getState(): BibleViewState {
    return this.state ?? { book: "Genesis", chapter: 1 };
  }

  private isHighlighted(v: VerseText): boolean {
    const s = this.state;
    if (!s || s.hlStartVerse === undefined || s.hlStartChapter === undefined) return false;
    const startKey = s.hlStartChapter * 1000 + s.hlStartVerse;
    const endKey = (s.hlEndChapter ?? s.hlStartChapter) * 1000 + (s.hlEndVerse ?? s.hlStartVerse);
    const key = v.chapter * 1000 + v.verse;
    return key >= startKey && key <= endKey;
  }

  private async render(): Promise<void> {
    const container = this.contentEl;
    container.empty();
    container.addClass("vb-view");
    const s = this.state;
    if (!s) return;
    if (!this.plugin.ready) {
      container.createDiv({ text: "Catena: dataset not loaded (see settings)." });
      return;
    }

    const tid = s.translation ?? this.plugin.settings.translationId;
    const header = container.createDiv({ cls: "vb-view-header" });
    const navBtn = (label: string, dir: 1 | -1) => {
      const adj = this.plugin.store.adjacentChapter(s.book, s.chapter, dir, tid);
      const btn = header.createEl("button", { cls: "vb-nav", text: label });
      btn.disabled = !adj;
      if (adj) {
        btn.addEventListener("click", () => {
          void this.leaf.setViewState({
            type: VIEW_TYPE_BIBLE,
            active: true,
            state: { book: adj.book, chapter: adj.chapter, translation: s.translation },
          });
        });
      }
      return btn;
    };

    navBtn("←", -1);
    header.createDiv({
      cls: "vb-view-title",
      text: `${s.book} ${s.chapter} · ${this.plugin.store.translationName(tid)}`,
    });
    navBtn("→", 1);

    const chapterRef: BibleReference = { book: s.book, startChapter: s.chapter };
    const verses = await this.plugin.store.getVerses(chapterRef, tid);

    const body = container.createDiv({ cls: "vb-view-body Bible" });
    let firstHl: HTMLElement | null = null;
    for (const v of verses) {
      const verseEl = body.createDiv({ cls: "vb-view-verse" });
      if (this.isHighlighted(v)) {
        verseEl.addClass("vb-hl");
        firstHl = firstHl ?? verseEl;
      }
      const num = verseEl.createEl("sup", { cls: "vb-vnum", text: String(v.verse) });
      num.setAttribute("aria-label", "Copy link to this verse");
      num.addEventListener("click", async () => {
        const link = `[[${formatRef({ book: s.book, startChapter: v.chapter, startVerse: v.verse }, ".")}]]`;
        await navigator.clipboard.writeText(link);
        new Notice(`Copied ${link}`);
      });
      verseEl.appendText(v.text);
    }

    if (firstHl) {
      requestAnimationFrame(() => firstHl?.scrollIntoView({ block: "center" }));
    }

    // updateHeader is internal API; optional-call so a future removal degrades to a stale tab title
    (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
  }

  /** open a reference, reusing an existing Bible tab unless newLeaf is requested */
  static async open(plugin: CatenaPlugin, ref: BibleReference, newLeaf: boolean): Promise<void> {
    const { workspace } = plugin.app;
    const existing = workspace.getLeavesOfType(VIEW_TYPE_BIBLE);
    const leaf = !newLeaf && existing.length > 0 ? existing[0] : workspace.getLeaf("tab");
    await leaf.setViewState({
      type: VIEW_TYPE_BIBLE,
      active: true,
      state: BibleView.stateFromRef(ref),
    });
    workspace.revealLeaf(leaf);
  }
}
