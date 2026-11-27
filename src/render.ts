import { BibleReference, VBSettings, VerseText } from "./types";
import { displayRef } from "./reference";

export interface RenderOptions {
  settings: VBSettings;
  translationName: string;
  /** highlight these verses (used by the Bible view) */
  highlight?: (v: VerseText) => boolean;
  /** clicking the passage / reference opens the Bible view */
  onOpen?: (evt: MouseEvent) => void;
  /** clicking the translation label in the caption opens the switcher menu */
  onTranslationClick?: (evt: MouseEvent) => void;
  /**
   * Where the open-click lives. "container" (reading mode): whole embed
   * navigates. "caption" (Live Preview): only the reference caption navigates,
   * because clicking the body is reserved for revealing the raw source.
   */
  openTarget?: "container" | "caption";
  /** show the caption even when disabled in settings (LP needs the affordance) */
  forceReference?: boolean;
}

/** Shared passage DOM used by embeds, hover popovers, and the Bible view. */
export function renderPassage(
  container: HTMLElement,
  ref: BibleReference,
  verses: VerseText[],
  opts: RenderOptions
): void {
  container.empty();
  container.addClass("vb-passage");

  if (verses.length === 0) {
    container.createDiv({ cls: "vb-missing", text: `${displayRef(ref)} — passage not found in dataset` });
    return;
  }

  const truncated = verses.length > opts.settings.maxEmbedVerses;
  const shown = truncated ? verses.slice(0, opts.settings.maxEmbedVerses) : verses;

  const body = container.createDiv({ cls: "vb-body" });
  const multiChapter = shown.some((v) => v.chapter !== shown[0].chapter);
  for (const v of shown) {
    const verseEl = body.createSpan({ cls: "vb-verse" });
    if (opts.highlight?.(v)) verseEl.addClass("vb-hl");
    if (opts.settings.showVerseNumbersInEmbeds) {
      verseEl.createEl("sup", {
        cls: "vb-vnum",
        text: multiChapter ? `${v.chapter}:${v.verse}` : String(v.verse),
      });
    }
    verseEl.appendText(v.text + " ");
  }

  if (truncated) {
    container.createDiv({
      cls: "vb-truncated",
      text: `… ${verses.length - shown.length} more verses (raise the limit in settings)`,
    });
  }

  // Caption is two independent controls: the reference (navigates to the Bible
  // view) and the translation label (opens the translation switcher menu).
  if (opts.settings.embedShowReference || opts.forceReference) {
    const cap = container.createDiv({ cls: "vb-ref" });
    const refEl = cap.createSpan({ cls: "vb-ref-nav", text: displayRef(ref) });
    cap.appendText(" · ");
    const transEl = cap.createSpan({ cls: "vb-ref-trans", text: opts.translationName });

    if (opts.onOpen && opts.openTarget === "caption") {
      refEl.addClass("vb-ref-link");
      refEl.setAttribute("aria-label", "Open in Bible view");
      refEl.addEventListener("click", (evt) => {
        evt.preventDefault();
        evt.stopPropagation();
        opts.onOpen!(evt);
      });
    }

    if (opts.onTranslationClick) {
      transEl.addClass("vb-ref-trans-link");
      transEl.setAttribute("aria-label", "Switch translation");
      transEl.addEventListener("click", (evt) => {
        evt.preventDefault();
        evt.stopPropagation(); // never let it bubble to a container-level open
        opts.onTranslationClick!(evt);
      });
    }
  }

  // reading mode: the whole embed navigates (the caption parts handle their own
  // clicks above and stop propagation)
  if (opts.onOpen && opts.openTarget !== "caption") {
    container.addClass("vb-clickable");
    container.addEventListener("click", (evt) => {
      // let users select/copy text without triggering navigation
      const sel = window.getSelection();
      if (sel && sel.toString().length > 0) return;
      opts.onOpen!(evt);
    });
  }
}
