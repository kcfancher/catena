import { Keymap, MarkdownPostProcessorContext, MarkdownRenderChild } from "obsidian";
import type CatenaPlugin from "./main";
import { BibleReference } from "./types";
import { displayRef, refToken } from "./reference";

const CURLY_RE = /\{\{(!?)([^{}\n]+)\}\}/g;

/** reading-mode embed body, with render lifecycle tied to the section */
class PassageEmbed extends MarkdownRenderChild {
  constructor(containerEl: HTMLElement, private plugin: CatenaPlugin, private ref: BibleReference) {
    super(containerEl);
  }

  onload(): void {
    this.containerEl.empty();
    this.containerEl.addClass("vb-embed", "vb-embed-reading");
    void this.plugin.fillPassage(this.containerEl, this.ref);
  }
}

function makeInlineLink(plugin: CatenaPlugin, ref: BibleReference): HTMLElement {
  const span = createSpan({ cls: "vb-link vb-inline-link", text: displayRef(ref) });
  span.setAttribute("data-vb-ref", refToken(ref));
  span.addEventListener("click", (evt) => {
    evt.preventDefault();
    void plugin.openBibleView(ref, Boolean(Keymap.isModEvent(evt)));
  });
  return span;
}

export function registerPostProcessor(plugin: CatenaPlugin): void {
  plugin.registerMarkdownPostProcessor((el, ctx: MarkdownPostProcessorContext) => {
    if (!plugin.ready) return;

    // 1. legacy wikilink verse links: restyle to "resolved" and tag for hover.
    //    Clicks already route through the patched Workspace.openLinkText.
    el.querySelectorAll<HTMLAnchorElement>("a.internal-link").forEach((a) => {
      if (a.hasClass("vb-link")) return;
      const target = a.getAttribute("data-href") ?? a.getAttribute("href") ?? "";
      const ref = plugin.applyNoteTranslation(plugin.resolver.resolveLink(target, ctx.sourcePath), ctx.sourcePath);
      if (!ref) return;
      a.addClass("vb-link");
      a.removeClass("is-unresolved");
      a.setAttribute("data-vb-ref", refToken(ref));
    });

    // 2. legacy wikilink verse embeds (best effort; the supported embed syntax
    //    is {{! }} — the migration command converts these). Detach the span so
    //    core's async embed loader can't clobber the rendered passage.
    el.querySelectorAll<HTMLElement>("span.internal-embed").forEach((span) => {
      const src = span.getAttribute("src") ?? "";
      const ref = plugin.applyNoteTranslation(plugin.resolver.resolveLink(src, ctx.sourcePath), ctx.sourcePath);
      if (!ref) return;
      const own = createDiv();
      span.replaceWith(own);
      ctx.addChild(new PassageEmbed(own, plugin, ref));
    });

    // 3. owned {{ }} syntax: rendered HTML leaves it as literal text, so walk
    //    text nodes and replace matches in place. Invalid refs stay literal,
    //    which is what keeps template tokens like {{VALUE}} untouched.
    const walker = el.doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const candidates: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeValue && n.nodeValue.includes("{{")) candidates.push(n as Text);
    }

    for (const textNode of candidates) {
      const parent = textNode.parentElement;
      if (!parent || parent.closest("code, pre, .vb-embed, .vb-inline-link")) continue;

      const text = textNode.nodeValue ?? "";
      CURLY_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      let last = 0;
      let frag: DocumentFragment | null = null;

      while ((m = CURLY_RE.exec(text)) !== null) {
        const ref = plugin.applyNoteTranslation(plugin.resolver.resolveRef(m[2]), ctx.sourcePath);
        if (!ref) continue;
        frag = frag ?? el.doc.createDocumentFragment();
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
