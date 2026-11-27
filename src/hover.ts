import { Component, HoverParent, HoverPopover } from "obsidian";
import type CatenaPlugin from "./main";
import { BibleReference } from "./types";

/**
 * Custom hover previews. Core Page Preview only serves real files, so virtual
 * references get their own HoverPopover (same pattern as Hover Editor et al.).
 */
export class HoverManager extends Component implements HoverParent {
  hoverPopover: HoverPopover | null = null;
  private lastEl: HTMLElement | null = null;

  constructor(private plugin: CatenaPlugin) {
    super();
  }

  onLinkHover(event: MouseEvent, targetEl: HTMLElement): void {
    if (!this.plugin.ready) return;
    // don't restack a popover on the element we're already previewing
    if (this.lastEl === targetEl && this.hoverPopover) return;

    const refText = targetEl.getAttribute("data-vb-ref");
    if (!refText) return;
    const ref = this.plugin.resolver.resolveRef(refText);
    if (!ref) return;

    this.showPopover(targetEl, ref);
  }

  private showPopover(targetEl: HTMLElement, ref: BibleReference): void {
    this.lastEl = targetEl;
    const popover = new HoverPopover(this, targetEl, 300);
    this.hoverPopover = popover;
    popover.hoverEl.addClass("vb-popover");
    const content = popover.hoverEl.createDiv({ cls: "vb-popover-content" });
    void this.plugin.fillPassage(content, ref, { hover: true });
    popover.onunload = () => {
      if (this.lastEl === targetEl) this.lastEl = null;
    };
  }
}
