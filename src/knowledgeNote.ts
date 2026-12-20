// Wiki links in a note's rendered prose turned into clickable anchors, plus the icon vocabulary the list and pane
// share: a kind is said by its glyph, not a colour, since a tag's colour says how a thing stands (StatusBadge). Pure
// apart from the DOM fragment it's handed; unit-tested in knowledgeNote.test.ts.

import type { IconName } from "@intentic/extension-ui";

// `[[target]]` or `[[target|label]]`; the same syntax the engine and memory notes use.
const WIKI_LINK = /\[\[([^\][|]+)(?:\|([^\]]+))?\]\]/g;

// Resolution isn't redone here: the caller supplies the lookup the backend already resolved. A missing target means an
// unwritten note, drawn as such; anchors carry `data-kb`, not an href, a selection, not a URL.
export const linkifyNoteRefs = (fragment: DocumentFragment, resolve: (target: string) => string | undefined): void => {
    // Collected before rewriting: replacing a node mid-walk breaks the walker; skips text in a link or code span.
    const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
    const pending: Text[] = [];
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const text = node as Text;
        if (text.parentElement?.closest(`a, code, pre`) != null) {
            continue;
        }
        WIKI_LINK.lastIndex = 0;
        if (WIKI_LINK.test(text.data)) {
            pending.push(text);
        }
    }

    for (const text of pending) {
        const replacement = document.createDocumentFragment();
        let cursor = 0;
        WIKI_LINK.lastIndex = 0;
        for (let match = WIKI_LINK.exec(text.data); match !== null; match = WIKI_LINK.exec(text.data)) {
            replacement.append(text.data.slice(cursor, match.index));
            const target = (match[1] ?? ``).trim();
            const path = resolve(target);
            const anchor = document.createElement(`a`);
            anchor.append(match[2]?.trim() ?? target);
            if (path === undefined) {
                // An unwritten note's link is deliberate, the kb's own to-do; shown unfinished, not clickable.
                anchor.className = `text-subtle underline decoration-dotted underline-offset-2`;
                anchor.title = `No note for "${target}" yet`;
            } else {
                anchor.dataset[`kb`] = path;
                anchor.className = `md-file-link`;
            }
            replacement.append(anchor);
            cursor = match.index + match[0].length;
        }
        replacement.append(text.data.slice(cursor));
        text.replaceWith(replacement);
    }
};

// One icon per starter kind, `file` otherwise; matched case-insensitively (frontmatter isn't always lowercase).
const TYPE_ICONS: Record<string, IconName> = {
    person: `user`,
    project: `folder`,
    company: `globe`,
    decision: `check-square`,
    meeting: `users`,
    term: `book`,
    source: `link`,
    vocabulary: `sitemap`,
};

export const iconOfType = (type: string | undefined): IconName => {
    if (type === undefined || type === ``) {
        return `file`;
    }
    return TYPE_ICONS[type.toLowerCase()] ?? `file`;
};
