import { readFileSync } from "node:fs";
import { ReferenceParser, refToken, setTranslationInCurly } from "../src/reference";
import { BibleStore } from "../src/store";
import { Resolver } from "../src/resolver";
import { TranslationIndex, VBSettings } from "../src/types";
import { downloadTranslation, isSafeDataFile, isSafeTranslationId, resolveFetch } from "../src/download";
import { net } from "./obsidian-stub";

const index = JSON.parse(readFileSync("data/kjv/index.json", "utf8")) as TranslationIndex;
const parser = new ReferenceParser(index.books);

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra?: unknown): void {
  if (cond) pass++;
  else {
    fail++;
    console.error(`FAIL: ${name}`, extra ?? "");
  }
}

// --- parser grammar ---
const r1 = parser.parse("John 1.1");
check("verse", !!r1 && r1.startChapter === 1 && r1.startVerse === 1 && !r1.endVerse, r1);
const r2 = parser.parse("John 1:1");
check("colon tolerance", !!r2 && r2.startVerse === 1, r2);
const r3 = parser.parse("John 1.1-3");
check("verse range", !!r3 && r3.startVerse === 1 && r3.endVerse === 3 && r3.endChapter === undefined, r3);
const r4 = parser.parse("John 1.51-2.2");
check("cross-chapter range", !!r4 && r4.endChapter === 2 && r4.endVerse === 2, r4);
const r5 = parser.parse("John 1-2");
check("chapter range", !!r5 && r5.startChapter === 1 && r5.endChapter === 2 && r5.startVerse === undefined, r5);
const r6 = parser.parse("Jude 3");
check("single-chapter book verse", !!r6 && r6.startChapter === 1 && r6.startVerse === 3, r6);
const r7 = parser.parse("Jude 3-4");
check("single-chapter book range", !!r7 && r7.startVerse === 3 && r7.endVerse === 4, r7);
const r8 = parser.parse("Psalm 23.1");
check("book alias", !!r8 && r8.book === "Psalms", r8);
const r9 = parser.parse("Song of Solomon 2.1");
check("multi-word book", !!r9 && r9.book === "Song of Solomon", r9);
const r10 = parser.parse("1 John 5.4");
check("numbered book", !!r10 && r10.book === "1 John", r10);
check("invalid chapter", parser.parse("John 99.1") === null);
check("invalid verse", parser.parse("John 1.99") === null);
check("unknown book", parser.parse("Johnson 1.1") === null);
check("backwards range", parser.parse("John 1.3-1") === null);
check("book only", parser.parse("John")?.bookOnly === true);
check("not a ref", parser.parse("Meeting notes 2026") === null);
check("psalm 119.176", parser.parse("Psalms 119.176") !== null);
check("psalm 119.177 invalid", parser.parse("Psalms 119.177") === null);

// --- store expansion against the real dataset ---
// data/fixture/* is a tiny made-up second translation (Genesis 1:1-2 only)
const fixturePath = (p: string) => p.replace(/^(\.\/)?data\/fixture\//, "test/fixtures/fixture/");
const fakeApp = {
  vault: { adapter: { read: async (p: string) => readFileSync(fixturePath(p), "utf8") } },
} as never;
const store = new BibleStore(fakeApp, ".");
await store.load("kjv");

const t = (n: string, p: Promise<unknown[]>, expect: number) =>
  p.then((v) => check(n, v.length === expect, `got ${v.length}, want ${expect}`));

await t("expand John 1.1-3", store.getVerses(parser.parse("John 1.1-3")!, "kjv"), 3);
await t("expand John 1 (chapter)", store.getVerses(parser.parse("John 1")!, "kjv"), 51);
await t("expand John 1.51-2.2", store.getVerses(parser.parse("John 1.51-2.2")!, "kjv"), 3);
await t("expand John 1-2 (chapters)", store.getVerses(parser.parse("John 1-2")!, "kjv"), 76);
await t("expand Psalms 119", store.getVerses(parser.parse("Psalms 119")!, "kjv"), 176);
await t("expand Jude 3-4", store.getVerses(parser.parse("Jude 3-4")!, "kjv"), 2);

const single = await store.getVerses(parser.parse("John 3.16")!, "kjv");
check("John 3.16 text", single.length === 1 && single[0].text.includes("only begotten"), single[0]?.text);

// --- sync path + estimates (used for flicker-free editor widgets) ---
check("sync: unloaded book returns null", store.getVersesSync(parser.parse("Revelation 1.1")!, "kjv") === null);
const syncJohn = store.getVersesSync(parser.parse("John 1.1-3")!, "kjv");
check("sync: cached book expands", syncJohn !== null && syncJohn.length === 3, syncJohn?.length);
check("estimate John 1 = 51", store.estimateVerseCount(parser.parse("John 1")!) === 51);
check("estimate John 1.51-2.2 = 3", store.estimateVerseCount(parser.parse("John 1.51-2.2")!) === 3);
check("estimate John 3.16 = 1", store.estimateVerseCount(parser.parse("John 3.16")!) === 1);
check("estimate Psalms 119 = 176", store.estimateVerseCount(parser.parse("Psalms 119")!) === 176);

check("adjacent: John 21 → Acts 1", JSON.stringify(store.adjacentChapter("John", 21, 1)) === JSON.stringify({ book: "Acts", chapter: 1 }));
check("adjacent: Genesis 1 prev = null", store.adjacentChapter("Genesis", 1, -1) === null);
check("adjacent: Matthew 1 prev = Malachi 4", JSON.stringify(store.adjacentChapter("Matthew", 1, -1)) === JSON.stringify({ book: "Malachi", chapter: 4 }));

// --- multi-translation: one store serves a second translation on demand ---
const kjvGen = await store.getVerses(parser.parse("Genesis 1.1")!, "kjv");
const fixGen = await store.getVerses(parser.parse("Genesis 1.1")!, "fixture");
check("kjv Genesis 1:1 = 'heaven'", kjvGen[0]?.text.includes("the heaven and the earth"), kjvGen[0]?.text);
check("fixture Genesis 1:1", fixGen[0]?.text === "Fixture text for Genesis one one.", fixGen[0]?.text);
check("per-translation cache: kjv unaffected by fixture read", kjvGen[0]?.text.includes("heaven"), kjvGen[0]?.text);
const fixSync = store.getVersesSync(parser.parse("Genesis 1.1")!, "fixture");
check("sync: fixture cached after async read", fixSync !== null && fixSync[0].text.startsWith("Fixture"), fixSync?.[0]?.text);
check("estimate falls back to default when override index unloaded",
  store.estimateVerseCount({ ...parser.parse("John 1")!, translation: "zzz-missing" }) === 51);

// --- resolver: pipe translation override in the {{ }} namespace ---
const fakeResolverApp = { metadataCache: { getFirstLinkpathDest: () => null } } as never;
const settings = { resolveBookLinks: false, translationId: "fixture" } as VBSettings;
const transId = (token: string): string | null => {
  const t = token.trim().toLowerCase();
  if (t === "kjv" || t === "king james version") return "kjv";
  if (t === "fixture") return "fixture";
  return null;
};
const resolver = new Resolver(fakeResolverApp, () => parser, () => settings, transId);

const noOverride = resolver.resolveRef("John 3:16");
check("resolveRef plain → no translation", !!noOverride && noOverride.translation === undefined, noOverride);
const kjvOverride = resolver.resolveRef("John 3:16|KJV");
check("resolveRef pipe → translation id", !!kjvOverride && kjvOverride.translation === "kjv" && kjvOverride.startVerse === 16, kjvOverride);
const nameOverride = resolver.resolveRef("John 3:16|King James Version");
check("resolveRef pipe by display name", !!nameOverride && nameOverride.translation === "kjv", nameOverride);
check("resolveRef unknown translation → not claimed", resolver.resolveRef("John 3:16|bogus") === null);
check("resolveRef pipe still validates the reference", resolver.resolveRef("John 99:1|KJV") === null);
check("resolveRef ignores template token", resolver.resolveRef("VALUE|KJV") === null);

// refToken round-trips through resolveRef (data-vb-ref / widget identity)
const token = refToken(kjvOverride!);
check("refToken encodes translation", token === "John 3:16|kjv", token);
check("refToken plain has no pipe", refToken(noOverride!) === "John 3:16", refToken(noOverride!));
const roundTrip = resolver.resolveRef(token);
check("refToken round-trips", !!roundTrip && roundTrip.translation === "kjv" && roundTrip.startVerse === 16, roundTrip);

// --- source rewrite for the caption translation switcher ---
check("setTranslation: add override to link", setTranslationInCurly("{{John 3:16}}", "KJV") === "{{John 3:16|KJV}}");
check("setTranslation: add override to embed", setTranslationInCurly("{{!John 3:16-18}}", "KJV") === "{{!John 3:16-18|KJV}}");
check("setTranslation: replace existing override", setTranslationInCurly("{{!John 3:16|KJV}}", "WEB") === "{{!John 3:16|WEB}}");
check("setTranslation: remove override (null)", setTranslationInCurly("{{John 3:16|KJV}}", null) === "{{John 3:16}}");
check("setTranslation: remove from embed", setTranslationInCurly("{{!John 3:16-18|WEB}}", null) === "{{!John 3:16-18}}");
check("setTranslation: trims space before pipe", setTranslationInCurly("{{John 3:16 }}", "KJV") === "{{John 3:16|KJV}}");
check("setTranslation: leaves non-curly untouched", setTranslationInCurly("John 3:16", "KJV") === "John 3:16");

// --- downloader: URL routing + path safety ---
const pub = resolveFetch({ id: "kjv", url: "https://raw.githubusercontent.com/o/r/main/data/kjv/" }, "index.json");
check("fetch: public raw stays raw, no auth", pub.url === "https://raw.githubusercontent.com/o/r/main/data/kjv/index.json" && !pub.headers.Authorization, pub);
const priv = resolveFetch({ id: "p", url: "https://raw.githubusercontent.com/o/priv/main/p", token: "T" }, "01-genesis.json");
check("fetch: private raw → contents API", priv.url === "https://api.github.com/repos/o/priv/contents/p/01-genesis.json?ref=main", priv.url);
check("fetch: private sends bearer + raw accept", priv.headers.Authorization === "Bearer T" && priv.headers.Accept === "application/vnd.github.raw+json", priv.headers);
const tree = resolveFetch({ id: "p", url: "https://github.com/o/priv/tree/main/p", token: "T" }, "index.json");
check("fetch: pasted github tree URL → contents API", tree.url === "https://api.github.com/repos/o/priv/contents/p/index.json?ref=main", tree.url);
const treePub = resolveFetch({ id: "p", url: "https://github.com/o/r/tree/main/p" }, "index.json");
check("fetch: public tree URL → raw", treePub.url === "https://raw.githubusercontent.com/o/r/main/p/index.json", treePub.url);
const rootPriv = resolveFetch({ id: "p", url: "https://raw.githubusercontent.com/o/priv/main", token: "T" }, "index.json");
check("fetch: repo-root private source", rootPriv.url === "https://api.github.com/repos/o/priv/contents/index.json?ref=main", rootPriv.url);
const other = resolveFetch({ id: "p", url: "https://example.com/bible/p", token: "T" }, "index.json");
check("fetch: non-github keeps URL, adds bearer", other.url === "https://example.com/bible/p/index.json" && other.headers.Authorization === "Bearer T", other);
check("safe file: plain", isSafeDataFile("01-genesis.json"));
check("unsafe file: traversal", !isSafeDataFile("../../main.json"));
check("unsafe file: subdir", !isSafeDataFile("x/y.json"));
check("unsafe file: dotfile", !isSafeDataFile(".hidden.json"));
check("unsafe file: not json", !isSafeDataFile("main.js"));
check("unsafe id", !isSafeTranslationId("../x") && !isSafeTranslationId("") && isSafeTranslationId("web"));

// --- downloader: end-to-end against a fake network + in-memory adapter ---
function memAdapter() {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const writes: string[] = [];
  return {
    files, dirs, writes,
    exists: async (p: string) => files.has(p) || dirs.has(p),
    mkdir: async (p: string) => void dirs.add(p),
    write: async (p: string, d: string) => { files.set(p, d); writes.push(p); },
    read: async (p: string) => { const v = files.get(p); if (v === undefined) throw new Error("ENOENT " + p); return v; },
  };
}
const served = (status: number, text: string) => ({ status, text });
const fixtureFiles: Record<string, string> = {
  "index.json": readFileSync("test/fixtures/fixture/index.json", "utf8"),
  "01-genesis.json": readFileSync("test/fixtures/fixture/01-genesis.json", "utf8"),
};
{
  const mem = memAdapter();
  const seen: string[] = [];
  net.handler = (req) => {
    seen.push(req.headers?.Authorization ?? "");
    const file = req.url.split("?")[0].split("/").pop()!;
    return fixtureFiles[file] ? served(200, fixtureFiles[file]) : served(404, "nope");
  };
  const app = { vault: { adapter: mem } } as never;
  const progress: string[] = [];
  await downloadTranslation(app, "plug", { id: "mine", url: "https://raw.githubusercontent.com/o/priv/main/x", token: "T" },
    (d, n) => progress.push(`${d}/${n}`));
  check("download: writes book then index (index last)", JSON.stringify(mem.writes) === JSON.stringify(["plug/data/mine/01-genesis.json", "plug/data/mine/index.json"]), mem.writes);
  check("download: index id rewritten to source id", JSON.parse(mem.files.get("plug/data/mine/index.json")!).id === "mine");
  check("download: token sent on every request", seen.length === 2 && seen.every((h) => h === "Bearer T"), seen);
  check("download: progress reaches total", progress[progress.length - 1] === "2/2", progress);
  // the downloaded copy is readable by the store
  const s2 = new BibleStore(app, "plug");
  await s2.load("mine");
  const got = await s2.getVerses(parser.parse("Genesis 1.2")!, "mine");
  check("download: store reads downloaded data", got[0]?.text === "Fixture text for Genesis one two.", got);
}
{
  const mem = memAdapter();
  net.handler = (req) => req.url.endsWith("index.json") ? served(200, fixtureFiles["index.json"]) : served(403, "denied");
  let err = "";
  try {
    await downloadTranslation({ vault: { adapter: mem } } as never, "plug", { id: "mine", url: "https://example.com/x" });
  } catch (e) { err = String(e); }
  check("download: HTTP error surfaces with hint", err.includes("HTTP 403") && err.includes("token"), err);
  check("download: failed download leaves no index.json", !mem.files.has("plug/data/mine/index.json"));
}
{
  const mem = memAdapter();
  const evil = JSON.stringify({ translation: "x", id: "x", books: [{ name: "Genesis", number: 1, testament: "OT", file: "../../../main.js", chapters: [1] }] });
  net.handler = () => served(200, evil);
  let err = "";
  try {
    await downloadTranslation({ vault: { adapter: mem } } as never, "plug", { id: "mine", url: "https://example.com/x" });
  } catch (e) { err = String(e); }
  check("download: rejects unsafe book file names", err.includes("unsafe") && mem.writes.length === 0, err);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
