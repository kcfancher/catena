import { App } from "obsidian";
import { BibleReference, VBSettings } from "./types";
import { ReferenceParser } from "./reference";

/**
 * The two reference namespaces:
 *
 * - **Wikilinks** (`[[John 1.1]]`) — legacy, shared ground. A real file always
 *   wins, bare book names are gated by settings, subpaths are never ours.
 *   Kept read-only so existing notes work forever without migration. No
 *   translation override here: `|` already means display-text in a wikilink.
 *
 * - **Curly** (`{{John 1:1}}`, `{{!John 1:1-3}}`, `{{John}}`) — owned ground.
 *   Nothing in Obsidian competes for this syntax, so it never defers to files
 *   and bare book references are always allowed. A trailing `|<translation>`
 *   pins the reference to a specific translation (`{{John 3:16|KJV}}`). Only
 *   strings that validate against the dataset are claimed, which is what keeps
 *   template tokens like QuickAdd's {{VALUE}} untouched.
 */
export class Resolver {
  constructor(
    private app: App,
    private parser: () => ReferenceParser | null,
    private settings: () => VBSettings,
    /** token (id or display name) → canonical translation id, or null if unknown */
    private resolveTranslation: (token: string) => string | null
  ) {}

  /** wikilink namespace (legacy) */
  resolveLink(rawTarget: string, sourcePath: string): BibleReference | null {
    if (!rawTarget || rawTarget.includes("#")) return null;
    const target = rawTarget.trim();
    if (!target || !/^[1-3A-Za-z]/.test(target)) return null;
    const ref = this.parser()?.parse(target) ?? null;
    if (!ref) return null;
    if (ref.bookOnly && !this.settings().resolveBookLinks) return null;
    if (this.app.metadataCache.getFirstLinkpathDest(target, sourcePath)) return null;
    return ref;
  }

  /** {{ }} namespace (owned) — also used for data-vb-ref hover attributes */
  resolveRef(text: string): BibleReference | null {
    let target = text.trim();

    // optional trailing "|<translation>" override
    let translation: string | undefined;
    const pipe = target.lastIndexOf("|");
    if (pipe !== -1) {
      const id = this.resolveTranslation(target.slice(pipe + 1));
      // unknown translation → don't claim the {{…}} at all, so typos stay as
      // literal text instead of silently rendering the default translation
      if (!id) return null;
      translation = id;
      target = target.slice(0, pipe).trim();
    }

    if (!target || !/^[1-3A-Za-z]/.test(target)) return null;
    const ref = this.parser()?.parse(target) ?? null;
    if (!ref) return null;
    return translation ? { ...ref, translation } : ref;
  }
}
