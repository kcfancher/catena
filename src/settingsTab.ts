import { App, PluginSettingTab, Setting } from "obsidian";
import type CatenaPlugin from "./main";

export class VBSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: CatenaPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    const translations = this.plugin.store.translations;
    const datasetSetting = new Setting(containerEl)
      .setName("Default translation")
      .setDesc(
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

    datasetSetting.addButton((b) =>
      b.setButtonText("Reload").onClick(async () => {
        await this.plugin.loadDataset();
        this.display();
      })
    );

    this.displaySources(containerEl);

    new Setting(containerEl)
      .setName("Resolve bare book wikilinks")
      .setDesc(
        "Treat [[John]] as a Bible link. Off by default: bare book names are " +
          "collision-prone with regular notes. ({{John}} always resolves — the " +
          "{{ }} syntax is reserved for scripture, so there is nothing to collide with.)"
      )
      .addToggle((t) =>
        t.setValue(this.plugin.settings.resolveBookLinks).onChange(async (v) => {
          this.plugin.settings.resolveBookLinks = v;
          await this.plugin.saveAndRefresh();
        })
      );

    new Setting(containerEl)
      .setName("Verse numbers in embeds")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.showVerseNumbersInEmbeds).onChange(async (v) => {
          this.plugin.settings.showVerseNumbersInEmbeds = v;
          await this.plugin.saveAndRefresh();
        })
      );

    new Setting(containerEl)
      .setName("Show caption")
      .setDesc('The "John 1:1-3 · KJV" line under embeds — also where the translation switcher lives.')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.embedShowReference).onChange(async (v) => {
          this.plugin.settings.embedShowReference = v;
          await this.plugin.saveAndRefresh();
        })
      );

    new Setting(containerEl)
      .setName("Max verses per embed")
      .setDesc("Safety cap for huge ranges and whole-chapter embeds.")
      .addSlider((s) =>
        s
          .setLimits(25, 500, 25)
          .setValue(this.plugin.settings.maxEmbedVerses)
          .setDynamicTooltip()
          .onChange(async (v) => {
            this.plugin.settings.maxEmbedVerses = v;
            await this.plugin.saveAndRefresh();
          })
      );
  }

  /**
   * Remote datasets for devices without the data folder (e.g. mobile — Obsidian
   * Sync only carries a plugin's top-level files). Tokens live in data.json.
   */
  private displaySources(containerEl: HTMLElement): void {
    new Setting(containerEl)
      .setName("Translation sources")
      .setHeading()
      .setDesc(
        "Where each translation downloads from on devices that don't have it yet. " +
          "URL = the folder holding index.json and the book files. Token is only for " +
          "private sources (e.g. a GitHub fine-grained token with read access to one repo); " +
          "it's stored in this plugin's settings file."
      );

    const sources = this.plugin.settings.sources;
    const save = () => this.plugin.saveData(this.plugin.settings);

    void this.plugin.sourceStatus().then((status) => {
      const installed = new Map(status.map((s) => [s.source.id, s.installed]));
      for (const el of Array.from(containerEl.querySelectorAll<HTMLElement>("[data-vb-source]"))) {
        const ok = installed.get(el.dataset.vbSource ?? "");
        el.setText(ok ? "On this device" : "Not on this device");
      }
    });

    sources.forEach((source, i) => {
      const row = new Setting(containerEl).setName(source.id || "(new source)").setClass("vb-source");
      row.descEl.createSpan({ attr: { "data-vb-source": source.id } });
      row
        .addText((t) =>
          t
            .setPlaceholder("id, e.g. kjv")
            .setValue(source.id)
            .onChange(async (v) => {
              source.id = v.trim().toLowerCase();
              row.setName(source.id || "(new source)");
              await save();
            })
        )
        .addText((t) => {
          t.setPlaceholder("https://raw.githubusercontent.com/owner/repo/main/kjv")
            .setValue(source.url)
            .onChange(async (v) => {
              source.url = v.trim();
              await save();
            });
          t.inputEl.addClass("vb-source-url");
        })
        .addText((t) => {
          t.setPlaceholder("token (optional)")
            .setValue(source.token ?? "")
            .onChange(async (v) => {
              source.token = v.trim() || undefined;
              await save();
            });
          t.inputEl.type = "password";
        })
        .addExtraButton((b) =>
          b
            .setIcon("download")
            .setTooltip("Download to this device")
            .onClick(async () => {
              if (!source.id || !source.url) return;
              await this.plugin.downloadSources([source]);
              this.display();
            })
        )
        .addExtraButton((b) =>
          b
            .setIcon("trash")
            .setTooltip("Remove source (downloaded data stays)")
            .onClick(async () => {
              sources.splice(i, 1);
              await save();
              this.display();
            })
        );
    });

    new Setting(containerEl).addButton((b) =>
      b.setButtonText("Add source").onClick(async () => {
        sources.push({ id: "", url: "" });
        await save();
        this.display();
      })
    );
  }
}
