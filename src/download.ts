import { App, normalizePath, requestUrl } from "obsidian";
import { TranslationIndex, TranslationSource } from "./types";

/**
 * Fetches a translation dataset (`index.json` + one JSON file per book) from a
 * remote source into `<plugin>/data/<id>/`, so devices that never received the
 * data folder (e.g. mobile via Obsidian Sync, which only syncs a plugin's
 * top-level files) can install it on first run.
 *
 * Sources are plain base URLs. A token, when set, is sent as a bearer token;
 * GitHub URLs with a token are routed through the contents API, which is the
 * reliable way to read a private repo with a fine-grained token. Public GitHub
 * sources stay on raw.githubusercontent.com (the API's anonymous rate limit
 * is lower than one translation's file count).
 */

const RAW_GH = /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/?(.*)$/;
const TREE_GH = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:tree|blob)\/([^/]+)\/?(.*)$/;

/** book file names come from remote JSON — only accept plain `name.json` leaves */
export function isSafeDataFile(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(name) && !name.includes("..");
}

/** translation ids become folder names under data/ */
export function isSafeTranslationId(id: string): boolean {
  return /^[a-z0-9][a-z0-9_-]*$/.test(id);
}

/** URL + headers used to fetch `file` from a source */
export function resolveFetch(source: TranslationSource, file: string): { url: string; headers: Record<string, string> } {
  const base = source.url.trim().replace(/\/+$/, "");
  const token = source.token?.trim();
  const gh = base.match(RAW_GH) ?? base.match(TREE_GH);

  if (gh && token) {
    const [, owner, repo, ref, path] = gh;
    const fullPath = [path, file].filter(Boolean).join("/");
    return {
      url: `https://api.github.com/repos/${owner}/${repo}/contents/${fullPath}?ref=${encodeURIComponent(ref)}`,
      headers: {
        Accept: "application/vnd.github.raw+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
    };
  }
  if (gh) {
    // a pasted github.com/…/tree/… browser URL: serve it from raw
    const [, owner, repo, ref, path] = gh;
    const fullPath = [path, file].filter(Boolean).join("/");
    return { url: `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${fullPath}`, headers: {} };
  }
  return {
    url: `${base}/${file}`,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  };
}

async function fetchText(source: TranslationSource, file: string): Promise<string> {
  const { url, headers } = resolveFetch(source, file);
  const res = await requestUrl({ url, headers, throw: false });
  if (res.status < 200 || res.status >= 300) {
    const hint =
      res.status === 401 || res.status === 403
        ? " (check the token)"
        : res.status === 404
          ? " (check the URL — a private repo also answers 404 without a valid token)"
          : "";
    throw new Error(`${file}: HTTP ${res.status}${hint}`);
  }
  return res.text;
}

export interface DownloadProgress {
  (done: number, total: number): void;
}

/**
 * Download one source into `<pluginDir>/data/<id>/`. index.json is written
 * LAST, so an interrupted download is never mistaken for an installed
 * translation (discovery keys off index.json).
 */
export async function downloadTranslation(
  app: App,
  pluginDir: string,
  source: TranslationSource,
  onProgress?: DownloadProgress
): Promise<TranslationIndex> {
  if (!isSafeTranslationId(source.id)) throw new Error(`invalid translation id "${source.id}"`);
  const adapter = app.vault.adapter;

  const indexRaw = await fetchText(source, "index.json");
  let index: TranslationIndex;
  try {
    index = JSON.parse(indexRaw) as TranslationIndex;
  } catch {
    throw new Error("index.json is not valid JSON (is the URL pointing at the translation folder?)");
  }
  if (!Array.isArray(index.books) || index.books.length === 0) {
    throw new Error("index.json has no books");
  }
  for (const b of index.books) {
    if (!isSafeDataFile(b.file)) throw new Error(`unsafe book file name "${b.file}"`);
  }

  const dir = normalizePath(`${pluginDir}/data/${source.id}`);
  if (!(await adapter.exists(normalizePath(`${pluginDir}/data`)))) {
    await adapter.mkdir(normalizePath(`${pluginDir}/data`));
  }
  if (!(await adapter.exists(dir))) await adapter.mkdir(dir);

  const files = index.books.map((b) => b.file);
  const total = files.length + 1;
  let done = 0;
  onProgress?.(done, total);

  // a few requests in flight: fast on mobile without hammering the host
  const queue = [...files];
  const worker = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      const text = await fetchText(source, file);
      JSON.parse(text); // reject HTML error pages / truncated bodies before writing
      await adapter.write(normalizePath(`${dir}/${file}`), text);
      onProgress?.(++done, total);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));

  // folder id is authoritative: the store looks translations up by folder
  index.id = source.id;
  await adapter.write(normalizePath(`${dir}/index.json`), JSON.stringify(index));
  onProgress?.(++done, total);
  return index;
}

/** is `<pluginDir>/data/<id>/index.json` present on this device? */
export async function isInstalled(app: App, pluginDir: string, id: string): Promise<boolean> {
  try {
    return await app.vault.adapter.exists(normalizePath(`${pluginDir}/data/${id}/index.json`));
  } catch {
    return false;
  }
}
