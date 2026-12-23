import assert from "node:assert/strict";
import { access, constants, readFile, stat } from "node:fs/promises";
import { test } from "node:test";
import { ExtensionManifestSchema, extensionIdOf } from "@intentic/extension-manifest";

/* The manifest against the rules the daemon enforces at install time, with the published schema, not a copy of it. */

const here = (path) => new URL(`../${path}`, import.meta.url);
const manifest = JSON.parse(await readFile(here(`intentic-extension.json`), `utf8`));

test(`parses with the published schema and installs under the identity the listing names`, () => {
    const parsed = ExtensionManifestSchema.parse(manifest);
    assert.equal(extensionIdOf(parsed), `intentic.knowledge`);
    assert.match(parsed.engines.intentic, /^\^2\./u, `a caret range on a major the host has never heard of is refused silently`);
});

/* Since 2.0.0 it ships no code the host runs: the sandbox lists, counts and tidies the notes this declares. */
test(`declares its notes and ships neither a UI nor a backend`, () => {
    assert.equal(manifest.entry, undefined);
    assert.equal(manifest.server, undefined);
    const { notes, settings } = manifest.contributes;
    const pointing = settings.find((setting) => setting.key === notes.setting);
    assert.equal(pointing?.type, `string`, `the setting that points the notes elsewhere is one of its own`);
    assert.equal(pointing.default, notes.folder, `the folder kb writes to is the folder the sandbox tidies`);
    assert.equal(notes.reader, `kb read`);
});

test(`every path the manifest promises exists`, async () => {
    const promised = [];
    for (const card of manifest.contributes?.capabilities ?? []) {
        promised.push(card.skill);
    }
    for (const path of promised) {
        await access(here(path), constants.R_OK).catch(() => assert.fail(`${path} is missing: run \`pnpm build\` before publishing`));
    }
});

/* The daemon only prepends the directory to PATH, so a mode-644 file is a command that cannot run. */
test(`every shipped tool is executable`, async (t) => {
    const bin = manifest.contributes?.bin;
    if (bin === undefined) {
        t.skip(`no bin contribution`);
        return;
    }
    const { readdir } = await import(`node:fs/promises`);
    const tools = await readdir(here(bin));
    assert.ok(tools.length > 0, `${bin} ships no tools`);
    for (const tool of tools) {
        const mode = (await stat(here(`${bin}/${tool}`))).mode;
        assert.ok(mode & 0o111, `${tool} is not executable`);
        assert.match(await readFile(here(`${bin}/${tool}`), `utf8`), /^#!\/usr\/bin\/env node\n/u);
    }
});

/* The Agent SDK recognises a plugin by this file alone; a directory without it installs clean and teaches nothing. */
test(`the agent contribution is a Claude Code plugin`, async (t) => {
    const plugin = manifest.contributes?.agent?.path;
    if (plugin === undefined) {
        t.skip(`no agent contribution`);
        return;
    }
    await access(here(`${plugin}/.claude-plugin/plugin.json`), constants.R_OK);
});
