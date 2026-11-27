import { Workspace } from "obsidian";
import { around } from "monkey-around";
import type CatenaPlugin from "./main";

/**
 * Route clicks on virtual verse links to the Bible view instead of the
 * default "create new note" path. Every internal-link click in both Live
 * Preview and reading mode funnels through Workspace.openLinkText, so one
 * guarded patch covers all modes. Anything that isn't a valid, unshadowed
 * verse reference is delegated to the original untouched.
 */
export function patchOpenLink(plugin: CatenaPlugin): void {
  plugin.register(
    around(Workspace.prototype, {
      openLinkText: (old) =>
        function (this: Workspace, linktext: string, sourcePath: string, newLeaf?: unknown, openViewState?: unknown) {
          try {
            if (plugin.ready) {
              const path = String(sourcePath ?? "");
              const ref = plugin.applyNoteTranslation(
                plugin.resolver.resolveLink(String(linktext ?? ""), path),
                path
              );
              if (ref) {
                return Promise.resolve(plugin.openBibleView(ref, Boolean(newLeaf)));
              }
            }
          } catch (e) {
            console.error("Catena: openLinkText patch failed, falling through", e);
          }
          return old.call(this, linktext, sourcePath, newLeaf as never, openViewState as never);
        },
    })
  );
}
