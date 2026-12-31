---
'test-anywhere': minor
---

Validate and support options-before-callback overloads for test, it and their modifiers; map native deadlines and cancellation without silently losing test bodies. Use Deno's built-in Node compatibility layer for scoped suites and reliable hooks, report skipped suites, and support visible test/suite skip reasons on every runtime. Document explicit Bun context/signal limitations and update TypeScript declarations.

Fix `expect(fn).toThrow(regexp)` and `.not.toThrow(regexp)` to match the thrown error message or thrown string. String arguments still supply a custom assertion failure message.
