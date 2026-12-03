Better Inline Diff turns `edit` tool rows in Paseo chat mode into clickable inline diff panels styled to match Better Paseo.

Click any edit row to expand or collapse a unified diff inline with old/new line numbers, soft green/red line highlights, intraline change emphasis, line-wrap toggling, and one-click diff or path copying. Non-edit tool rows pass through untouched so Better Paseo or native Paseo continues rendering them.

## Setup and compatibility

Paseo 0.18.2 or later is required. No external runtime dependencies, accounts, or tokens are needed. Because Paseo evaluates timeline transformers in plugin ID order (`better-inline-diff` sorts ahead of `better-paseo`), Better Inline Diff handles `edit` rows even when Better Paseo chat mode is enabled, while leaving all other tool types to Better Paseo or native Paseo.

## Settings

Open Settings -> Plugins -> Better Inline Diff to toggle the plugin on or off, choose whether diffs start expanded or collapsed, optionally show the Edit text label beside the icon, show or hide line numbers, wrap long lines by default, and enable intraline character highlights.

## Data access

The plugin reads displayed `tool_call` timeline items (`filePath`, `oldString`, `newString`, `unifiedDiff`, and `ReplacementChunks`), the active agent's working directory (`cwd`) to shorten displayed paths, and its own host-scoped settings. It makes no external network requests and executes no shell commands.
