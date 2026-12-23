import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/* The BUILT command, as an agent runs it: what it prints is what the sandbox counts an opened note by. */

const KB = fileURLToPath(new URL(`../dist/bin/kb`, import.meta.url));
const workspace = await mkdtemp(join(tmpdir(), `kb-built-`));
const kb = (...args) =>
    new Promise((resolve) => {
        const env = { ...process.env, WORKSPACE_ROOT: workspace };
        delete env.KB_FOLDER;
        execFile(process.execPath, [KB, ...args], { env }, (error, stdout) => resolve({ code: error?.code ?? 0, lines: stdout.trimEnd().split(`\n`) }));
    });

const TEA = `knowledge/decision/tea-over-coffee.md`;
/* The sandbox's own test for a printed note path (notes/note-touches.ts there): a line that is a path and nothing else. */
const alone = (lines) => lines.map((line) => line.trim()).filter((line) => /^[^\s:*?"'`<>|]+\.md$/iu.test(line));

test(`a note is written, found by its words, and only reading it prints its path alone`, async () => {
    const wrote = await kb(`new`, `Tea over coffee`, `--type`, `decision`, `--body`, `The kitchen stocks green tea.`);
    assert.deepEqual([wrote.code, wrote.lines], [0, [`wrote ${TEA}`]]);
    const found = await kb(`find`, `kitchen`, `coffee`);
    assert.equal(found.code, 0);
    assert.ok(found.lines[0].startsWith(`${TEA}  Tea over coffee`));
    const read = await kb(`read`, `tea over coffee`);
    assert.deepEqual([read.lines[0], alone(read.lines)], [TEA, [TEA]]);
    for (const listing of [found, await kb(`list`), await kb(`graph`, TEA), await kb(`check`)]) {
        assert.deepEqual(alone(listing.lines), []);
    }
});

test(`a second note on a subject is refused by name, and written when asked for anyway`, async () => {
    const refused = await kb(`new`, `Coffee over tea`, `--type`, `decision`);
    assert.equal(refused.code, 2);
    assert.ok(refused.lines.some((line) => line.includes(TEA)), refused.lines.join(`\n`));
    assert.equal((await kb(`new`, `Coffee over tea`, `--type`, `decision`, `--anyway`)).code, 0);
    assert.equal((await readdir(join(workspace, `knowledge/decision`))).length, 2);
});

test(`a field is set without touching the rest, and a removed note says what still links to it`, async () => {
    await kb(`link`, `coffee over tea`, `replaces`, `tea over coffee`);
    assert.match(await readFile(join(workspace, `knowledge/decision/coffee-over-tea.md`), `utf8`), /replaces: "?\[\[Tea over coffee\]\]"?/u);
    const removed = await kb(`remove`, TEA);
    assert.deepEqual(removed.lines, [`removed ${TEA}  Tea over coffee`, `still linked from:`, `  knowledge/decision/coffee-over-tea.md  Coffee over tea`]);
    assert.equal((await kb(`read`, `tea over coffee`)).code, 1);
});
