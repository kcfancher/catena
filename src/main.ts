import { App, Keymap, MarkdownView, Menu, Modal, Notice, Plugin, Setting, SuggestModal, TFile } from "obsidian";
import { BibleStore } from "./store";
import { Resolver } from "./resolver";
import { ReferenceParser, displayRef, formatRef } from "./reference";
import { HoverManager } from "./hover";
import { BibleReference, DEFAULT_SETTINGS, TranslationSource, VBSettings, VerseText } from "./types";
import { downloadTranslation, isInstalled } from "./download";
import { buildEditorExtension } from "./editorExtension";
import { registerPostProcessor } from "./postProcessor";
import { patchOpenLink } from "./patchOpenLink";
import { VerseSuggest } from "./suggest";
import { BibleView, VIEW_TYPE_BIBLE } from "./view";
import { VBSettingTab } from "./settingsTab";
import { renderPassage } from "./render";

export default class CatenaPlugin extends Plugin {
  settings: VBSettings = DEFAULT_SETTINGS;
  store!: BibleStore;
  resolver!: Resolver;
  hover!: HoverManager;
  parser: ReferenceParser | null = null;
  ready = false;
  pluginDir = "";
  private downloading = false;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.pluginDir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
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
      const target = (event.target as HTMLElement | null)?.closest?.(".vb-link");
      if (target instanceof HTMLElement) this.hover.onLinkHover(event, target);
    });

    this.addCommand({
      id: "open-passage",
      name: "Open passage…",
      callback: () => new PassageModal(this).open(),
    });

    this.addCommand({
      id: "search-bible",
      name: "Search Bible…",
      callback: () => new BibleSearchModal(this).open(),
    });

    this.addCommand({
      id: "download-data",
      name: "Download Bible data…",
      callback: () => void this.openDownloadModal(false),
    });

    this.addCommand({
      id: "migrate-embeds",
      name: "Convert wikilink verse embeds to {{! }} syntax…",
      callback: () => void this.migrateEmbeds(),
    });

    this.addSettingTab(new VBSettingTab(this.app, this));

    this.app.workspace.onLayoutReady(() => void this.loadDataset(true));
  }

  /**
   * @param offerDownload on first load, a missing default translation opens the
   *   download prompt (fresh device / mobile) instead of just a notice
   */
  async loadDataset(offerDownload = false): Promise<void> {
    try {
      await this.store.load(this.settings.translationId);
      this.parser = new ReferenceParser(this.store.books);
      this.ready = true;
      this.refreshAllViews();
    } catch (e) {
      this.ready = false;
      const id = this.settings.translationId;
      const hasSource = this.settings.sources.some((s) => s.id === id);
      // fresh device: offer whatever configured sources are missing here
      if (offerDownload && (await this.sourceStatus()).some((s) => !s.installed)) {
        await this.openDownloadModal(true);
        return;
      }
      console.error("Catena: failed to load dataset", e);
      new Notice(
        `Catena: "${id}" isn't on this device. ` +
          (hasSource
            ? `Run "Download Bible data…" from the command palette.`
            : `Add a source for it in settings, or pick another default translation.`),
        10000
      );
    }
  }

  /** configured sources, each with whether it's already on this device */
  async sourceStatus(): Promise<Array<{ source: TranslationSource; installed: boolean }>> {
    return Promise.all(
      this.settings.sources.map(async (source) => ({
        source,
        installed: await isInstalled(this.app, this.pluginDir, source.id),
      }))
    );
  }

  async openDownloadModal(firstRun: boolean): Promise<void> {
    const status = await this.sourceStatus();
    if (status.length === 0) {
      new Notice("Catena: no translation sources configured (see settings).");
      return;
    }
    new DownloadModal(this, status, firstRun).open();
  }

  /** download the given sources one after another, then reload the store */
  async downloadSources(sources: TranslationSource[]): Promise<void> {
    if (this.downloading) {
      new Notice("Catena: a download is already running.");
      return;
    }
    this.downloading = true;
    const notice = new Notice("Catena: starting download…", 0);
    const failed: string[] = [];
    try {
      for (const source of sources) {
        try {
          await downloadTranslation(this.app, this.pluginDir, source, (done, total) =>
            notice.setMessage(`Catena: downloading ${source.id}… ${done}/${total}`)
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
    if (failed.length > 0) new Notice(`Catena: download failed —\n${failed.join("\n")}`, 15000);
    if (failed.length < sources.length) {
      new Notice(`Catena: downloaded ${sources.length - failed.length} translation(s).`);
      await this.loadDataset();
    }
  }

  refreshAllViews(): void {
    this.app.workspace.updateOptions();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view as MarkdownView;
      view.previewMode?.rerender(true);
    }
  }

  async saveAndRefresh(): Promise<void> {
    await this.saveData(this.settings);
    if (this.ready) this.refreshAllViews();
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    // own copy: settings UI edits this list in place, DEFAULT_SETTINGS must stay pristine
    this.settings.sources = (this.settings.sources ?? []).map((s) => ({ ...s }));
  }

  /** participates in widget identity so embeds re-render when display settings change */
  settingsKey(): string {
    const s = this.settings;
    return [s.translationId, s.showVerseNumbersInEmbeds, s.embedShowReference, s.maxEmbedVerses].join("|");
  }

  /**
   * Shared fill used by embeds (both modes) and hover popovers. Renders
   * synchronously when the book is already cached so widget heights are
   * correct on first paint; falls back to async for the first read.
   */
  fillPassage(
    el: HTMLElement,
    ref: BibleReference,
    opts?: {
      hover?: boolean;
      openTarget?: "container" | "caption";
      forceReference?: boolean;
      /** persist a translation switch (e.g. rewrite the editor source); when
       *  absent, switching just re-renders this element in the new translation */
      onSwitch?: (translationId: string) => void;
    }
  ): void | Promise<void> {
    const tid = ref.translation ?? this.settings.translationId;
    const switchable = this.store.translations.length >= 2;
    const render = (verses: VerseText[]) =>
      renderPassage(el, ref, verses, {
        settings: this.settings,
        translationName: this.store.translationName(tid),
        openTarget: opts?.openTarget,
        forceReference: opts?.forceReference,
        onOpen: opts?.hover
          ? undefined
          : (evt) => void this.openBibleView(ref, Boolean(Keymap.isModEvent(evt))),
        onTranslationClick: switchable
          ? (evt) => this.openTranslationMenu(evt, el, ref, tid, opts)
          : undefined,
      });

    const sync = this.store.getVersesSync(ref, tid);
    if (sync) {
      render(sync);
      return;
    }
    return this.store.getVerses(ref, tid).then(render);
  }

  /** dropdown to switch the translation of a single rendered passage */
  private openTranslationMenu(
    evt: MouseEvent,
    el: HTMLElement,
    ref: BibleReference,
    currentTid: string,
    opts?: { onSwitch?: (translationId: string) => void; hover?: boolean; openTarget?: "container" | "caption"; forceReference?: boolean }
  ): void {
    const menu = new Menu();
    for (const t of this.store.translations) {
      menu.addItem((item) =>
        item
          .setTitle(t.name)
          .setChecked(t.id === currentTid)
          .onClick(() => {
            if (t.id === currentTid) return;
            if (opts?.onSwitch) opts.onSwitch(t.id);
            // no persistence hook (reading mode / hover): re-render in place
            else void this.fillPassage(el, { ...ref, translation: t.id }, opts);
          })
      );
    }
    menu.showAtMouseEvent(evt);
  }

  /** canonical translation id declared in a note's `bible-translation` frontmatter, if valid */
  noteTranslation(sourcePath: string): string | undefined {
    if (!sourcePath) return undefined;
    const fm = this.app.metadataCache.getCache(sourcePath)?.frontmatter as
      | Record<string, unknown>
      | undefined;
    const raw = fm?.["bible-translation"];
    if (typeof raw !== "string") return undefined;
    return this.store.resolveTranslationId(raw) ?? undefined;
  }

  /**
   * Bake the note-level default translation into a resolved reference when it
   * has no explicit `|override`. Doing it here — where the source path is known
   * — means everything downstream (render, data-vb-ref, hover, click) shares
   * one effective translation. Precedence: pipe override > note default > setting.
   */
  applyNoteTranslation<T extends BibleReference | null>(ref: T, sourcePath: string): T {
    if (ref && !ref.translation) {
      const d = this.noteTranslation(sourcePath);
      if (d) (ref as BibleReference).translation = d;
    }
    return ref;
  }

  openBibleView(ref: BibleReference, newLeaf: boolean): Promise<void> {
    return BibleView.open(this, ref, newLeaf);
  }

  /**
   * Core's built-in file suggester also triggers on "[[" and consumes the
   * event before later-registered suggests get asked. The suggest list is
   * internal API, so reorder defensively: if the shape ever changes we just
   * stay at default priority. (The {{ trigger needs no priority — nothing
   * else claims it.)
   */
  private prioritizeSuggest(suggest: VerseSuggest): void {
    try {
      const ws = this.app.workspace as unknown as { editorSuggest?: { suggests?: unknown[] } };
      const arr = ws.editorSuggest?.suggests;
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
  async migrateEmbeds(): Promise<void> {
    if (!this.ready || !this.parser) {
      new Notice("Catena: dataset not loaded.");
      return;
    }
    const re = /!\[\[([^\[\]\n|#]+)(?:\|[^\[\]\n]*)?\]\]/g;
    const plan: { file: TFile; count: number }[] = [];

    for (const file of this.app.vault.getMarkdownFiles()) {
      const text = await this.app.vault.cachedRead(file);
      let count = 0;
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        if (this.parser.parse(m[1].trim())) count++;
      }
      if (count > 0) plan.push({ file, count });
    }

    const total = plan.reduce((n, p) => n + p.count, 0);
    if (total === 0) {
      new Notice("No wikilink verse embeds found.");
      return;
    }

    new ConfirmModal(
      this.app,
      `Convert ${total} verse embed${total === 1 ? "" : "s"} in ${plan.length} file${plan.length === 1 ? "" : "s"} ` +
        `from ![[…]] to {{!…}} syntax? Links ([[…]]) are not touched. This edits your notes — ` +
        `make sure your vault is backed up or committed first.`,
      async () => {
        const parser = this.parser!;
        for (const { file } of plan) {
          await this.app.vault.process(file, (text) =>
            text.replace(re, (whole, target: string) => {
              const ref = parser.parse(target.trim());
              return ref ? `{{!${formatRef(ref, ":")}}}` : whole;
            })
          );
        }
        new Notice(`Converted ${total} embeds in ${plan.length} files.`);
      }
    ).open();
  }
}

class ConfirmModal extends Modal {
  constructor(app: App, private message: string, private onConfirm: () => Promise<void>) {
    super(app);
  }

  onOpen(): void {
    this.contentEl.createEl("p", { text: this.message });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
    const go = buttons.createEl("button", { text: "Convert", cls: "mod-cta" });
    go.addEventListener("click", () => {
      this.close();
      void this.onConfirm();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** pick which configured sources to download onto this device */
class DownloadModal extends Modal {
  private selected = new Set<string>();

  constructor(
    private plugin: CatenaPlugin,
    private status: Array<{ source: TranslationSource; installed: boolean }>,
    private firstRun: boolean
  ) {
    super(plugin.app);
    for (const s of status) if (!s.installed) this.selected.add(s.source.id);
  }

  onOpen(): void {
    const { contentEl } = this;
    this.setTitle("Download Bible data");
    contentEl.createEl("p", {
      text: this.firstRun
        ? "The Bible text isn't on this device yet. Download it once (about 4 MB per translation); after that it works offline."
        : "Download or refresh translations on this device.",
    });
    for (const { source, installed } of this.status) {
      new Setting(contentEl)
        .setName(source.id)
        .setDesc(installed ? "On this device — re-download to refresh" : "Not on this device")
        .addToggle((t) =>
          t.setValue(this.selected.has(source.id)).onChange((v) => {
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

  onClose(): void {
    this.contentEl.empty();
  }
}

/** "Open passage…" — type a reference (or pick a book) and jump to the Bible view */
class PassageModal extends SuggestModal<string> {
  constructor(private plugin: CatenaPlugin) {
    super(plugin.app);
    this.setPlaceholder("John 3:16, Psalms 23, Romans 8:28-39 …");
  }

  getSuggestions(query: string): string[] {
    const q = query.trim();
    if (!q || !this.plugin.parser) {
      return this.plugin.store.books.map((b) => b.name);
    }
    const out: string[] = [];
    const ref = this.plugin.parser.parse(q);
    if (ref && !ref.bookOnly) out.push(q);
    const qn = q.toLowerCase();
    for (const b of this.plugin.store.books) {
      if (b.name.toLowerCase().startsWith(qn) && b.name.toLowerCase() !== qn) out.push(b.name);
    }
    return out.slice(0, 20);
  }

  renderSuggestion(value: string, el: HTMLElement): void {
    const ref = this.plugin.parser?.parse(value);
    el.setText(ref && !ref.bookOnly ? `Open ${displayRef(ref)}` : value);
  }

  selectSuggestion(value: string, evt: MouseEvent | KeyboardEvent): void {
    const ref = this.plugin.parser?.parse(value);
    if (ref && !ref.bookOnly) {
      super.selectSuggestion(value, evt);
      return;
    }
    this.inputEl.value = value + " ";
    this.inputEl.dispatchEvent(new Event("input"));
  }

  onChooseSuggestion(value: string): void {
    const ref = this.plugin.parser?.parse(value);
    if (ref) void this.plugin.openBibleView(ref, false);
  }
}

/** Full-text search over the dataset — vault search cannot see virtual verses */
class BibleSearchModal extends SuggestModal<{ book: string; chapter: number; verse: number; text: string }> {
  constructor(private plugin: CatenaPlugin) {
    super(plugin.app);
    this.setPlaceholder(`Search ${plugin.store.translationName() || "Bible"}… (min 3 characters)`);
  }

  async getSuggestions(query: string) {
    const q = query.trim();
    if (q.length < 3 || !this.plugin.ready) return [];
    return this.plugin.store.searchAll(this.plugin.settings.translationId, q, 50);
  }

  renderSuggestion(hit: { book: string; chapter: number; verse: number; text: string }, el: HTMLElement): void {
    el.addClass("mod-complex");
    const content = el.createDiv({ cls: "suggestion-content" });
    content.createDiv({ cls: "suggestion-title", text: `${hit.book} ${hit.chapter}:${hit.verse}` });
    content.createDiv({ cls: "suggestion-note vb-suggestion-note", text: hit.text });
  }

  onChooseSuggestion(hit: { book: string; chapter: number; verse: number; text: string }): void {
    void this.plugin.openBibleView({ book: hit.book, startChapter: hit.chapter, startVerse: hit.verse }, false);
  }
}
