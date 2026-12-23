# intentic-knowledge

Installs as **`intentic.knowledge`**, from the registry (Extensions → Browse) or by repository URL at a commit. A
first-party intentic extension that is LISTED rather than baked into the sandbox: a sandbox is itself without it,
so it arrives only where someone reaches for it. Moved out of the monorepo at `intentic/intentic@41f72ba4aae6`
(`_extensions/knowledge` there; this repository is where it lives now).

A folder of markdown notes that is also a typed graph: the people, projects, decisions and words this work
happens among, which agents look up with the `kb` command.

It draws no screen. Until 2.0.0 it had a page of its own under Settings, with a list, a graph and an editor. Hardly
anybody opened it, while agents opened notes most days, so the sandbox lists the notes now, beside the instruction
files every turn reads.

## Responsibilities

- Read a workspace folder of markdown notes (`knowledge/` by default) and resolve it into a graph: what each
  note IS, what it connects to, and what connects to it.
- Answer questions about that graph through the `kb` CLI: search, filter by kind or tag, neighbourhood, backlinks,
  and what is unfinished about the knowledge base as a whole.
- Tell agents when to look something up and when to write something down (the `knowledge` skill).
- Declare the folder as notes (`contributes.notes`), which is all the sandbox needs to list them under Agent ▸
  Instructions, count which conversations opened each, show a note under the answer that wrote it, and remove the
  ones nobody opens.
- Connect the owner's own **Obsidian** vault (the `obsidian` capability card), and carry notes between it and
  the workspace folder in both directions: reading the vault's notes with this same parser, so a note means
  one thing whichever side it is on.

## The format, in four rules

A note is markdown with a YAML-ish header. `type:` makes the note a **thing**; a `[[link]]` inside a header
field is a **named relationship**; a `[[link]]` in the prose is an ordinary connection; `tags:` and `aliases:`
work as they do in any knowledge base. Links resolve by title, alias, filename or path, case-insensitively.

That is the whole ontology, and it is why there is no sidecar and no schema: a markdown knowledge base could already
express a typed graph, so this reads the one it was already expressing.

## Key files

- [src/notes/frontmatter.ts](src/notes/frontmatter.ts): the header's flat subset and its total parser.
  Deliberately not YAML; the header says why at length.
- [src/notes/note.ts](src/notes/note.ts), what one note is: title, kind, tags, facts, links, and which of
  those links is typed.
- [src/notes/index-notes.ts](src/notes/index-notes.ts), the pile of files becoming a graph: link resolution,
  backlinks, and what is unfinished about the whole knowledge base.
- [src/notes/query.ts](src/notes/query.ts): search (an explainable tier ladder, not a scoring formula) and the
  neighbourhood around one note.
- [src/notes/vocabulary.ts](src/notes/vocabulary.ts): the words the knowledge base has adopted, and the drift report
  that keeps them a habit rather than a gate.
- [src/notes/read-notes.ts](src/notes/read-notes.ts): the only file-touching module, so everything above it
  stays pure.
- [src/cli/kb.ts](src/cli/kb.ts): the `kb` CLI (`contributes.bin`), built to `dist/bin/kb`.
- [src/cli/obsidian.ts](src/cli/obsidian.ts), the `obsidian` CLI beside it, built to `dist/bin/obsidian`: the
  owner's live vault, and `pull`/`push` between it and the workspace folder.
- [src/obsidian/connection.ts](src/obsidian/connection.ts): which vaults this shell is carrying, read off the
  environment the daemon injects. A half-filled card is a connection with a problem, not an absent one.
- [src/obsidian/rest.ts](src/obsidian/rest.ts): the Local REST API calls, and the two facts about that
  transport that are not incidental: the host is `host.docker.internal`, and the certificate is self-signed.
- [skills/obsidian/SKILL.md](skills/obsidian/SKILL.md), the card's cheatsheet: which knowledge base to look in
  first, and that writing to somebody's vault is off until they turn it on.
- [plugin/skills/knowledge/SKILL.md](plugin/skills/knowledge/SKILL.md): when the agent reads the knowledge base and
  when it writes to it.

## How it fits

Agents carry `AGENTS.md` into every turn whether they need it or not. A note costs nothing until somebody looks it up,
which is why what is only sometimes needed belongs here. The sandbox shows the two as neighbours for the same reason.

**What keeps it from only growing** is split in two. The sandbox removes a note no conversation opened in 60 days of
work, sooner when the folder is over 150 KB, through the workspace trash; `keep: true` in a note's header exempts it.
This package stops the other half at the door: `kb new` refuses a second note on a subject that has one, and `kb
remove` deletes one.

## Conventions & gotchas

- **The notes are files, not a database.** That is what makes them greppable, git-able, openable in Obsidian,
  and editable by the agent that wrote them without a write API in between.
- **`kb read` prints the note's path alone on its first line, and nothing else does.** That line is how the sandbox
  knows a conversation opened the note (`contributes.notes.reader`), so a listing puts the title on the path's line. A
  search that offered a note is not somebody opening it.
- **A search matches words, not a phrase.** Until 2.0.0 the whole query was one literal string, and most searches of
  several words found nothing, some of them for a note that was there.
- **The index is built per run and never cached.** The folder is edited out of band constantly: by the agent's file
  tools, by `kb`, by whatever syncs a knowledge base in. A few hundred short notes parse in milliseconds.
- **The vocabulary is a habit, not a gate.** An undeclared kind works immediately and is reported as drift.
  Enforcing it would fail a capture at the exact moment the fact was in hand, which is the moment the whole
  feature exists to survive.
- **`contributes.bin` needs the exec bit.** The daemon puts the directory on PATH; PATH resolution skips a file
  without it. The image chmods `dist/bin`: before that was true, three shipped extension CLIs were announced
  to the agent and could not be run.
- **The vault is a copy, never a sync.** `obsidian pull` and `obsidian push` move bytes once, in the direction
  asked for. Nothing watches and nothing merges, because a two-way merge of somebody's personal notes has no
  safe default and the failure mode is silent loss of a paragraph they wrote. The workspace folder stays the
  knowledge base that is always there; the vault only answers while Obsidian is open on the owner's machine.
- **The card's skill lives in `skills/`, not `plugin/`.** Everything under `plugin/` is loaded every turn; a
  capability's `skill` is read from the checkout when the card is connected and written per instance. A vault
  cheatsheet under `plugin/` would be context spent, every turn, on a tool most sandboxes have not connected.
- **`envSuffix` comes from `@intentic/sandbox-contract/capability-env`, the leaf module.** The package barrel is
  the whole wire contract; importing it for that one naming rule pulled every oRPC route and zod into the CLI
  bundle: 376 kB against 34 kB. Deep-import the leaf, as `./tunnel-ids` and `./session-names` exist to allow.

## Building and publishing

```sh
pnpm install     # pnpm, not npm: pnpm-workspace.yaml carries the build approvals the install needs
pnpm build       # dist/bin, the CLIs contributes.bin puts on the agent's PATH
pnpm typecheck
pnpm test        # the source (vitest), then the manifest and the BUILT commands (node --test)
```

`dist/` **is committed**: there is no build step at install time, so the sha you publish is literally the code
that runs on the agent's PATH. Build before the commit, or a stale `dist` publishes stale behaviour under a sha whose
source says otherwise; `test/kb.test.mjs` runs `dist/bin/kb`, never `src/`, for that reason.

Publishing is a commit on `main` and a pull request against
[`intentic/registry`](https://github.com/intentic/registry) moving this extension's listing to the new sha. The
listing pins a commit, so fixing the code and leaving the listing is the one failure that reaches nobody but the
installer: **bumping `engines` means opening the listing pull request in the same sitting.**
