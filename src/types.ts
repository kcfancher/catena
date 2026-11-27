export interface BookMeta {
  name: string;
  number: number;
  testament: "OT" | "NT";
  file: string;
  /** chapters[i] = verse count of chapter i+1 */
  chapters: number[];
}

export interface TranslationIndex {
  translation: string;
  id: string;
  books: BookMeta[];
}

export interface BookData {
  name: string;
  number: number;
  testament: string;
  /** chapters[c-1][v-1] = verse text ("" = verse absent in this translation) */
  chapters: string[][];
}

/**
 * A validated scripture reference. The syntax it was written in is irrelevant
 * here — parsing/formatting live in SyntaxProvider implementations so the
 * written form can change (e.g. to a custom non-wikilink syntax) without
 * touching anything that consumes references.
 */
export interface BibleReference {
  /** canonical book name as it appears in the dataset, e.g. "Psalms" */
  book: string;
  startChapter: number;
  /** undefined → whole chapter (or whole book when bookOnly) */
  startVerse?: number;
  /** defined only for ranges that span chapters */
  endChapter?: number;
  /** defined for verse ranges */
  endVerse?: number;
  /** book name with no chapter/verse, e.g. [[John]] — resolution is gated by settings */
  bookOnly?: boolean;
  /**
   * Translation id this reference resolves against, e.g. "kjv". undefined means
   * "use the caller's default" (the note's frontmatter default, else the global
   * setting). Set from a `{{John 3:16|KJV}}` pipe override or a per-note default.
   */
  translation?: string;
}

export interface VerseText {
  chapter: number;
  verse: number;
  text: string;
}

/**
 * Where a translation's dataset can be downloaded from on devices that don't
 * have it yet. `url` points at the folder holding index.json + book files.
 * `token` is only needed for private sources (sent as a bearer token; GitHub
 * URLs with a token go through the contents API). Lives in data.json — the
 * plugin's settings, never part of the plugin source.
 */
export interface TranslationSource {
  /** folder name under data/, e.g. "kjv" */
  id: string;
  url: string;
  token?: string;
}

export interface VBSettings {
  translationId: string;
  /** remote datasets, downloaded on first run when missing on this device */
  sources: TranslationSource[];
  /** resolve bare book names like [[John]] (collision-prone, default off) */
  resolveBookLinks: boolean;
  showVerseNumbersInEmbeds: boolean;
  /** show the "John 1:1-3 · KJV" caption under embeds */
  embedShowReference: boolean;
  /** safety cap for huge ranges/chapter embeds */
  maxEmbedVerses: number;
}

/** public-domain KJV, served from the plugin's own public repo */
export const KJV_SOURCE_URL = "https://raw.githubusercontent.com/kcfancher/catena/main/data/kjv";

export const DEFAULT_SETTINGS: VBSettings = {
  // KJV is public domain, so it's the bundled default a fresh install can ship
  translationId: "kjv",
  sources: [{ id: "kjv", url: KJV_SOURCE_URL }],
  resolveBookLinks: false,
  showVerseNumbersInEmbeds: true,
  embedShowReference: true,
  maxEmbedVerses: 200,
};
