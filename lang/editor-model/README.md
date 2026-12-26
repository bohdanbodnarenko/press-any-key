# Headless editor model

`analyzeDocument(text, { language: 'lantern' })` returns `{ tokens, diagnostics, view }`. Use `language: 'assembly'` for the assembly dialect. A diagnostic clears the view so execution highlighting cannot use a stale source map. `highlightTokens(text, language)` scans incomplete input without compiling it.

Tokens carry `kind`, `text`, 1-based `line` and `column`, and zero-based UTF-16 offsets `start` and `end`. Diagnostics carry a message and a range from `column` through exclusive `endColumn` on a 1-based line. `precision` is `token` for a compiler location, `line` when the assembler only reports a line, or `document` for errors without a location.

`executionHighlight(view, pc)` returns `{ address, sourceLine, assemblyLine }` for a mapped instruction address, or null. Runtime instructions generated before or after `main` can have a null source line and a valid assembly line.
