# Better Inline Diff (`better-inline-diff`)

Paseo plugin that replaces `edit` tool rows in chat mode with a Better Paseo-styled inline expandable file diff viewer.

## Features

- **Better Paseo cohesive styling**: Matches Better Paseo's row height (`26px`), icon slot alignment, relative monospace paths, soft `diffAdd`/`diffDel` stats (`+N −M`), and borderless `outputBg` diff containers.
- **Inline expand / collapse**: Click any `edit` task row in chat mode to toggle the file diff inline.
- **Unified diff & fallback diffing**: Parses `unifiedDiff` / `apply_patch` directly, and computes line-level hunks from `oldString` / `newString` or `ReplacementChunks`.
- **Native + Better Paseo compatible**: Plugin ID `better-inline-diff` sorts ahead of `better-paseo` in Paseo's plugin catalog, intercepts only `edit` tool calls, and returns `undefined` for all other tool calls.

## Development

```bash
npm install
npm run typecheck
npm test
paseo plugin add /Users/likai/dev/AIWorkspace/paseo-inline-edit-diff
```

After editing files locally, reload the plugin in Paseo:

```bash
paseo plugin reload better-inline-diff
```
