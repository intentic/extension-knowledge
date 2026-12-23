import type { NoteEdge, KnowledgeIndex } from "./index-notes.js";
import { factsOf, type ParsedNote } from "./note.js";
import { wikiLinksIn } from "./wiki-links.js";

// Search, filter, and the neighbourhood around one note. Ranking is explainable, not a second retrieval engine: the
// note actually named that, then one that goes by that, then notes that mention it, then notes that hold every word of it
// somewhere. Only when no note does are the ones holding at least half of the words shown, best covered first.
//
// (2026-12-23) Until then the whole query was one literal phrase, so a search of several words found a note only where
// they stood side by side: 20 of 29 real searches found nothing, several of them for a note that was there.

export interface SearchFilters {
    readonly query?: string | undefined;
    readonly type?: string | undefined;
    readonly tag?: string | undefined;
    // Notes that link to this one, by any relation ("everything about the Intentic project").
    readonly linkedTo?: string | undefined;
    readonly limit?: number | undefined;
}

export interface SearchHit {
    readonly path: string;
    readonly title: string;
    readonly type: string | undefined;
    readonly tags: readonly string[];
    readonly modifiedAt: number;
    // Why this note matched, in one word: title, alias, tag, type, field, or body.
    readonly matched: string;
    // The matching line or fact; absent for a name match, where the title itself is the evidence.
    readonly snippet: string | undefined;
    readonly score: number;
}

const DEFAULT_LIMIT = 50;

// Tiers, not a formula: the gap between them keeps body matches from ever outranking an actual name match.
const TITLE_EXACT = 1000;
const ALIAS_EXACT = 900;
const TITLE_PREFIX = 700;
const TITLE_CONTAINS = 500;
const TAG_OR_TYPE = 300;
// Header fields are searchable too: what you'd look a note up by may never appear in the prose.
const FIELD = 200;
const BODY = 100;

// Evidence, not source: shown in a narrow column with no renderer, so markdown markup like `**bold**` or `[[links]]`
// would read as damage. Words are kept exactly; only that punctuation is stripped.
const withoutWikiMarkers = (line: string): string => {
    const plain: string[] = [];
    let cursor = 0;
    for (const link of wikiLinksIn(line)) {
        plain.push(line.slice(cursor, link.start), (link.label ?? link.target).trim());
        cursor = link.end;
    }
    plain.push(line.slice(cursor));
    return plain.join("");
};

const plainly = (line: string): string =>
    withoutWikiMarkers(line)
        .replace(/`([^`]*)`/g, "$1")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/(^|\s)[*_]([^*_]+)[*_](?=\s|$|[.,;:!?])/g, "$1$2")
        .replace(/^#{1,6}\s+/, "")
        .replace(/^[-*+]\s+/, "")
        .trim();

const bodyHit = (note: ParsedNote, needle: string): { hits: number; line: string | undefined } => {
    const lines = note.body.split(/\r?\n/);
    let hits = 0;
    let line: string | undefined;
    for (const candidate of lines) {
        if (candidate.toLowerCase().includes(needle)) {
            hits++;
            line ??= plainly(candidate);
        }
    }
    return { hits, line };
};

const scoreNote = (note: ParsedNote, needle: string): { score: number; matched: string; snippet: string | undefined } | undefined => {
    const title = note.title.toLowerCase();
    if (title === needle || note.slug.toLowerCase() === needle) {
        return { score: TITLE_EXACT, matched: "title", snippet: undefined };
    }
    if (note.aliases.some((alias) => alias.toLowerCase() === needle)) {
        return { score: ALIAS_EXACT, matched: "alias", snippet: undefined };
    }
    if (title.startsWith(needle)) {
        return { score: TITLE_PREFIX, matched: "title", snippet: undefined };
    }
    if (title.includes(needle) || note.slug.toLowerCase().includes(needle)) {
        return { score: TITLE_CONTAINS, matched: "title", snippet: undefined };
    }
    if (note.tags.includes(needle) || note.type?.toLowerCase() === needle) {
        return { score: TAG_OR_TYPE, matched: note.tags.includes(needle) ? "tag" : "type", snippet: undefined };
    }
    for (const [key, values] of factsOf(note)) {
        const value = values.find((candidate) => candidate.toLowerCase().includes(needle));
        if (value !== undefined) {
            return { score: FIELD, matched: "field", snippet: `${key}: ${value}` };
        }
    }
    const { hits, line } = bodyHit(note, needle);
    // Capped: past a point, more hits mean a longer note, not a more relevant one.
    return hits === 0 ? undefined : { score: BODY + Math.min(hits, 8), matched: "body", snippet: line };
};

// The words of a query worth matching on their own: what every note has cannot tell one from another.
const COMMON = new Set(
    "a an and are as at be by did do does for from has have how in is it its not of on or should that the their this to was we were what when where which who why will with".split(" "),
);
export const wordsOf = (text: string): readonly string[] => {
    const words = [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
    const telling = words.filter((word) => !COMMON.has(word));
    return telling.length === 0 ? words : telling;
};

// A long word matches inside another ("browser" in "browsers") and a plural matches its singular; a short one only as a
// whole word, or "os" would match "those".
const holds = (text: string, word: string): boolean => {
    if (word.length < 4) {
        return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).includes(word);
    }
    const lower = text.toLowerCase();
    return lower.includes(word) || (word.length > 4 && word.endsWith("s") && lower.includes(word.slice(0, -1)));
};

const wordScore = (note: ParsedNote, word: string): number => {
    if ([note.title, note.slug, ...note.aliases].some((name) => holds(name, word))) {
        return TITLE_CONTAINS;
    }
    if (note.tags.some((tag) => holds(tag, word)) || (note.type !== undefined && holds(note.type, word))) {
        return TAG_OR_TYPE;
    }
    if (factsOf(note).some(([, values]) => values.some((value) => holds(value, word)))) {
        return FIELD;
    }
    return holds(note.body, word) ? BODY : 0;
};

// The line of prose that holds the most of the words, first one wins.
const bestLine = (note: ParsedNote, words: readonly string[]): string | undefined => {
    let best: { readonly line: string; readonly held: number } | undefined;
    for (const line of note.body.split(/\r?\n/)) {
        const held = words.filter((word) => holds(line, word)).length;
        if (held > (best?.held ?? 0)) {
            best = { line, held };
        }
    }
    return best === undefined ? undefined : plainly(best.line);
};

interface Scored {
    readonly score: number;
    readonly matched: string;
    readonly snippet: string | undefined;
    // How much of the query the note holds, 0 to 1.
    readonly covered: number;
}

const scoreWords = (note: ParsedNote, words: readonly string[]): Scored | undefined => {
    const scores = words.map((word) => wordScore(note, word));
    const covered = scores.filter((score) => score > 0).length / words.length;
    // Below the phrase itself in the same place, so a note that says exactly that still comes first.
    return covered < 0.5
        ? undefined
        : { score: (0.9 * scores.reduce((sum, score) => sum + score, 0)) / words.length, matched: "words", snippet: bestLine(note, words), covered };
};

export const search = (index: KnowledgeIndex, filters: SearchFilters): readonly SearchHit[] => {
    const needle = filters.query?.trim().toLowerCase() ?? "";
    const linkedTo = filters.linkedTo === undefined ? undefined : index.resolve(filters.linkedTo)?.path;
    const linked = linkedTo === undefined ? undefined : new Set((index.backlinks.get(linkedTo) ?? []).map((edge) => edge.from));
    const words = wordsOf(needle);
    const hits: (SearchHit & { readonly covered: number })[] = [];
    for (const note of index.notes) {
        if (filters.type !== undefined && note.type?.toLowerCase() !== filters.type.toLowerCase()) {
            continue;
        }
        if (filters.tag !== undefined && !note.tags.includes(filters.tag.toLowerCase())) {
            continue;
        }
        if (linked !== undefined && !linked.has(note.path)) {
            continue;
        }
        // No query text means the filters are the query: every note that survives them, newest first.
        const phrase = needle === "" ? { score: 0, matched: "all", snippet: undefined } : scoreNote(note, needle);
        const scored: Scored | undefined = phrase === undefined ? scoreWords(note, words) : { ...phrase, covered: 1 };
        if (scored === undefined) {
            continue;
        }
        hits.push({
            path: note.path,
            title: note.title,
            type: note.type,
            tags: note.tags,
            modifiedAt: note.modifiedAt,
            matched: scored.matched,
            snippet: scored.snippet,
            score: scored.score,
            covered: scored.covered,
        });
    }
    const whole = hits.filter(({ covered }) => covered === 1);
    // Recency breaks ties, so two equally-ranked notes surface the one being worked on.
    return (whole.length > 0 ? whole : hits)
        .map(({ covered: _covered, ...hit }) => hit)
        .toSorted((a, b) => b.score - a.score || b.modifiedAt - a.modifiedAt || a.path.localeCompare(b.path))
        .slice(0, filters.limit ?? DEFAULT_LIMIT);
};

// How much of two names' telling words are the same, 0 to 1.
const alike = (a: readonly string[], b: readonly string[]): number => {
    const shared = a.filter((word) => b.includes(word)).length;
    return shared === 0 ? 0 : shared / new Set([...a, ...b]).size;
};
// Two notes on neighbouring subjects share about a third of their words; two on the same one, most of them.
const SAME_SUBJECT = 0.6;

/** The note whose name says nearly the same as this one, if there is one: what a second note on a subject is stopped by. */
export const nearDuplicate = (index: KnowledgeIndex, title: string): ParsedNote | undefined => {
    const words = wordsOf(title);
    const closest = index.notes
        .map((note) => ({ note, score: Math.max(...[note.title, ...note.aliases].map((name) => alike(words, wordsOf(name)))) }))
        .toSorted((a, b) => b.score - a.score)[0];
    return closest !== undefined && closest.score >= SAME_SUBJECT ? closest.note : undefined;
};

// The neighbourhood.

export interface GraphNode {
    readonly path: string;
    readonly title: string;
    readonly type: string | undefined;
    // Steps from the focus note; lets the picture fade the outer ring instead of drawing it flat.
    readonly depth: number;
}

export interface GraphView {
    readonly focus: string | undefined;
    readonly nodes: readonly GraphNode[];
    readonly edges: readonly NoteEdge[];
    // Neighbours that didn't fit the cap, said out loud rather than silently dropped.
    readonly omitted: number;
}

const MAX_NODES = 60;

// Everything within `depth` steps, links followed in both directions since connectivity doesn't care who holds the
// link. Breadth-first, so the cap trims the far ring, not an arbitrary branch; the first ring is always complete.
export const neighbourhood = (index: KnowledgeIndex, focus: string, depth: number): GraphView => {
    const start = index.resolve(focus) ?? index.byPath.get(focus);
    if (start === undefined) {
        return { focus: undefined, nodes: [], edges: [], omitted: 0 };
    }
    const seen = new Map<string, number>([[start.path, 0]]);
    let frontier = [start.path];
    let omitted = 0;
    for (let step = 1; step <= depth && frontier.length > 0; step++) {
        const next: string[] = [];
        for (const path of frontier) {
            const touching = [...(index.outgoing.get(path) ?? []), ...(index.backlinks.get(path) ?? [])];
            for (const edge of touching) {
                const other = edge.from === path ? edge.to : edge.from;
                if (other === undefined || seen.has(other)) {
                    continue;
                }
                if (seen.size >= MAX_NODES) {
                    omitted++;
                    continue;
                }
                seen.set(other, step);
                next.push(other);
            }
        }
        frontier = next;
    }
    const nodes = [...seen]
        .map(([path, depthOf]) => {
            const note = index.byPath.get(path);
            return { path, title: note?.title ?? path, type: note?.type, depth: depthOf };
        })
        .toSorted((a, b) => a.depth - b.depth || a.title.localeCompare(b.title));
    // Only edges between notes that made the cut; an edge to an undrawn node is a line into nothing.
    const edges = index.edges.filter((edge) => edge.to !== undefined && seen.has(edge.from) && seen.has(edge.to));
    return { focus: start.path, nodes, edges, omitted };
};
