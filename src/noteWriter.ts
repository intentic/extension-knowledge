import { sandboxScopeGuard, sandboxShallowRef, sandboxValue } from "@intentic/extension-api";
import { host } from "./host";
import { setBody } from "./notes/frontmatter";

// EVERY CHANGE MADE ON A NOTE, ONE AFTER ANOTHER, EACH ON THE FILE AS THE ONE BEFORE LEFT IT, held by this module rather
// than by the pane that made it. The panel changes a note a value at a time (a fact, the kind, the prose as it is typed),
// and each change is a whole-file write; built on what the server last said, two quick changes would each undo the other,
// so this keeps, per note, the file as it was last known here (the server's copy, or what was just written over it) and
// runs that note's changes in order on it.
//
// Module state, per sandbox, since a write outlives the pane: the prose flushes once more as the note's document goes,
// which is exactly when the reader is leaving (another section, another tab, a closed panel). When the writer lived in
// the pane (2026-12-16 and before), a write that failed then took its error and the prose it was carrying down with the
// pane, and the words were lost. Here a failure stays with its note, with the prose that did not reach the file, for the
// next pane (and the list beside it) to say, and to try again.

interface LastWrite {
    // The file this module's last write on the note replaced, and what it wrote over it.
    readonly before: string;
    readonly after: string;
}

const known = sandboxShallowRef<ReadonlyMap<string, string>>(() => new Map());
const unsaved = sandboxShallowRef<ReadonlyMap<string, string>>(() => new Map());
const failures = sandboxShallowRef<ReadonlyMap<string, string>>(() => new Map());
const writing = sandboxShallowRef<ReadonlySet<string>>(() => new Set());
// Changes on their way, per note, while which the server's copy is older than this module's.
const waiting = sandboxValue(() => new Map<string, number>());
const lastWrites = sandboxValue(() => new Map<string, LastWrite>());
const queues = sandboxValue(() => new Map<string, Promise<unknown>>());
const listeners = new Set<(path: string) => void>();

const withEntry = <T>(map: ReadonlyMap<string, T>, path: string, value: T | undefined): ReadonlyMap<string, T> => {
    const next = new Map(map);
    if (value === undefined) {
        next.delete(path);
    } else {
        next.set(path, value);
    }
    return next;
};

const setWriting = (path: string, on: boolean): void => {
    const next = new Set(writing.value);
    if (on) {
        next.add(path);
    } else {
        next.delete(path);
    }
    writing.value = next;
};

/** The note as it was last known here: newer than the server's copy while a write has not been read back. Reactive. */
export const knownNote = (path: string): string | undefined => known.value.get(path);

/** Prose of the note's that did not reach the file, put back where it was left. Reactive. */
export const unsavedProse = (path: string): string | undefined => unsaved.value.get(path);

/** Why the note's last change was not written, until one is. Reactive. */
export const noteFailure = (path: string): string | undefined => failures.value.get(path);

/** Every note whose last change was not written, with why. Reactive. */
export const failedNotes = (): readonly { readonly path: string; readonly failure: string }[] =>
    [...failures.value].map(([path, failure]) => ({ path, failure }));

/** Whether a change to the note is being written now. Reactive. */
export const isWriting = (path: string): boolean => writing.value.has(path);

/** Hears every note written, for a mounted pane to refresh what reads it (backlinks, counts). Answers its own removal. */
export const onNoteWritten = (listener: (path: string) => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

/**
 * The server's copy of a note arrived. Ignored while a change to that note is on its way, and when it is still the file
 * this module's last write replaced: a pane mounted later reads the note from the cache first, as it was before the write.
 */
export const seenNote = (path: string, content: string): void => {
    if ((waiting.value.get(path) ?? 0) > 0) {
        return;
    }
    const last = lastWrites.value.get(path);
    if (last !== undefined && content === last.before && content !== last.after) {
        return;
    }
    lastWrites.value.delete(path);
    if (known.value.get(path) !== content) {
        known.value = withEntry(known.value, path, content);
    }
};

const put = (path: string, content: string): Promise<unknown> =>
    host().backend.json(`note`, {
        method: `PUT`,
        headers: { "content-type": `application/json` },
        body: JSON.stringify({ path, content }),
    });

const messageOf = (cause: unknown): string => (cause instanceof Error && cause.message !== `` ? cause.message : `Could not save the note.`);

/** Change one note: `change` turns the file as it stands into the file as it should be. False when it was not written. */
export const changeNote = (path: string, change: (content: string) => string): Promise<boolean> => {
    const sameSandbox = sandboxScopeGuard();
    const counts = waiting.value;
    counts.set(path, (counts.get(path) ?? 0) + 1);
    const run = async (): Promise<boolean> => {
        try {
            // A change queued in one sandbox is never written into the next one's notes.
            if (!sameSandbox()) {
                return false;
            }
            const base = known.value.get(path);
            if (base === undefined) {
                return false;
            }
            const next = change(base);
            if (next === base) {
                return true;
            }
            setWriting(path, true);
            await put(path, next);
            if (!sameSandbox()) {
                return false;
            }
            known.value = withEntry(known.value, path, next);
            lastWrites.value.set(path, { before: base, after: next });
            failures.value = withEntry(failures.value, path, undefined);
            for (const listener of listeners) {
                listener(path);
            }
            return true;
        } catch (cause) {
            if (sameSandbox()) {
                failures.value = withEntry(failures.value, path, messageOf(cause));
            }
            return false;
        } finally {
            if (sameSandbox()) {
                setWriting(path, false);
            }
            const left = (counts.get(path) ?? 1) - 1;
            if (left === 0) {
                counts.delete(path);
            } else {
                counts.set(path, left);
            }
        }
    };
    const chains = queues.value;
    const queued = (chains.get(path) ?? Promise.resolve()).then(run, run);
    const settled = queued.catch(() => undefined);
    chains.set(path, settled);
    void settled.then(() => {
        if (chains.get(path) === settled) {
            chains.delete(path);
        }
    });
    return queued;
};

/**
 * The note's prose, as the reader left it: kept as unsaved until it is in the file, so leaving the note (or the whole
 * section) and coming back finds it where it was, and a failed write can be tried again.
 */
export const writeProse = async (path: string, text: string): Promise<boolean> => {
    const sameSandbox = sandboxScopeGuard();
    unsaved.value = withEntry(unsaved.value, path, text);
    const written = await changeNote(path, (file) => setBody(file, text));
    if (written && sameSandbox() && unsaved.value.get(path) === text) {
        unsaved.value = withEntry(unsaved.value, path, undefined);
    }
    return written;
};

/** Tries the note's unsaved prose again; false when there is none, or it was not written this time either. */
export const retryNote = async (path: string): Promise<boolean> => {
    const text = unsaved.value.get(path);
    return text === undefined ? false : await writeProse(path, text);
};
