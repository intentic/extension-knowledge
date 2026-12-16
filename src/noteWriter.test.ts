import type { IntenticApi } from "@intentic/extension-api";
import { resetSandboxScope } from "@intentic/extension-api";
import { beforeEach, expect, test, vi } from "vitest";

// A note's writes outlive the pane that made them: the prose flushes once more as the note's document goes, which is when
// the reader is leaving. What a write left behind (the file as it now stands, prose that did not reach it, why) is the
// module's, so the next pane, and the list beside it, read it.

interface Put {
    readonly path: string;
    readonly content: string;
    readonly resolve: () => void;
    readonly reject: (cause: Error) => void;
}

const fakeHost = () => {
    const puts: Put[] = [];
    const api = {
        backend: {
            json: (path: string, init?: RequestInit) =>
                new Promise((resolve, reject) => {
                    expect(path).toBe(`note`);
                    const body = JSON.parse(String(init?.body)) as { path: string; content: string };
                    puts.push({ ...body, resolve: () => resolve({ ok: true }), reject });
                }),
        },
    };
    return { api: api as unknown as IntenticApi, puts };
};

// This module as a window loads it: a fresh copy, bound to its own host.
const load = async (api: IntenticApi) => {
    vi.resetModules();
    const { bindHost } = await import(`./host`);
    bindHost(api);
    return await import(`./noteWriter`);
};

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const NOTE = `people/ada.md`;
const FILE = `---\ntitle: Ada\n---\nFirst words.\n`;

beforeEach(resetSandboxScope);

test(`prose whose write fails after its pane has gone is kept, with why, for the next pane and the list, and is written again`, async () => {
    const { api, puts } = fakeHost();
    const writer = await load(api);
    writer.seenNote(NOTE, FILE);

    // The document's flush as the pane unmounts: nothing of the pane is involved from here on.
    const written = writer.writeProse(NOTE, `Second words.\n`);
    await flush();
    expect(writer.isWriting(NOTE)).toBe(true);
    puts[0]?.reject(new Error(`the disk is full`));
    expect(await written).toBe(false);

    // What a pane mounted on the note later, and the list beside it, read.
    expect(writer.unsavedProse(NOTE)).toBe(`Second words.\n`);
    expect(writer.noteFailure(NOTE)).toBe(`the disk is full`);
    expect(writer.failedNotes()).toEqual([{ path: NOTE, failure: `the disk is full` }]);
    expect(writer.isWriting(NOTE)).toBe(false);

    const again = writer.retryNote(NOTE);
    await flush();
    expect(puts[1]?.content).toBe(`---\ntitle: Ada\n---\nSecond words.\n`);
    puts[1]?.resolve();
    expect(await again).toBe(true);
    expect(writer.unsavedProse(NOTE)).toBeUndefined();
    expect(writer.noteFailure(NOTE)).toBeUndefined();
    expect(writer.knownNote(NOTE)).toBe(`---\ntitle: Ada\n---\nSecond words.\n`);
});

test(`a note's changes are written one after another, each on the file the one before left`, async () => {
    const { api, puts } = fakeHost();
    const writer = await load(api);
    writer.seenNote(NOTE, FILE);

    const first = writer.changeNote(NOTE, (file) => file.replace(`Ada`, `Ada Lovelace`));
    const second = writer.writeProse(NOTE, `Second words.\n`);
    await flush();
    expect(puts).toHaveLength(1);
    // The server's copy, read while both are on their way, does not stand in for the first's write.
    writer.seenNote(NOTE, FILE);
    puts[0]?.resolve();
    await first;
    await flush();
    expect(puts[1]?.content).toBe(`---\ntitle: Ada Lovelace\n---\nSecond words.\n`);
    puts[1]?.resolve();
    expect(await second).toBe(true);
});

test(`a pane mounted later reads the note from the cache as it was before the write, which does not undo the write`, async () => {
    const { api, puts } = fakeHost();
    const writer = await load(api);
    writer.seenNote(NOTE, FILE);
    const written = writer.writeProse(NOTE, `Second words.\n`);
    await flush();
    puts[0]?.resolve();
    await written;

    writer.seenNote(NOTE, FILE);
    expect(writer.knownNote(NOTE)).toBe(`---\ntitle: Ada\n---\nSecond words.\n`);
    // A change made elsewhere since (an agent's write) is taken as it is.
    writer.seenNote(NOTE, `---\ntitle: Ada\n---\nThe agent's words.\n`);
    expect(writer.knownNote(NOTE)).toBe(`---\ntitle: Ada\n---\nThe agent's words.\n`);
});

test(`a sandbox switch drops what was held, and a change still queued is not written into the next sandbox's notes`, async () => {
    const { api, puts } = fakeHost();
    const writer = await load(api);
    writer.seenNote(NOTE, FILE);
    const first = writer.writeProse(NOTE, `Second words.\n`);
    const queued = writer.writeProse(NOTE, `Third words.\n`);
    await flush();

    resetSandboxScope();
    writer.seenNote(NOTE, `---\ntitle: Somebody else\n---\n`);
    puts[0]?.resolve();
    expect(await first).toBe(false);
    expect(await queued).toBe(false);
    expect(puts).toHaveLength(1);
    expect(writer.unsavedProse(NOTE)).toBeUndefined();
    expect(writer.knownNote(NOTE)).toBe(`---\ntitle: Somebody else\n---\n`);
});
