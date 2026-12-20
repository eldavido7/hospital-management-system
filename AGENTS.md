<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Backend implementation behavior contract

- Preserve the application's existing roles, permissions, workflow rules, and user-facing behavior when adding the backend.
- Treat the legacy Zustand stores and current screens as the behavior reference. Correct implementation quirks and reliability problems without redesigning the product or silently changing business rules.
- If a backend requirement appears to conflict with existing behavior, inspect the relevant store and screen, then document the discrepancy and resolve it in a way that preserves the established behavior.

## Reporting and verification responses

- Whenever the user asks for a report, audit, verification breakdown, diff summary, table, or checklist, always output the full detailed content directly in the final response. Never collapse a requested report into a one-line "Task completed" summary.

## Backend implementation behavior contract

- Preserve the application's existing roles, permissions, workflow rules, and user-facing behavior when adding the backend.
- Treat the legacy Zustand stores and current screens as the behavior reference. Correct implementation quirks and reliability problems without redesigning the product or silently changing business rules.
- If a backend requirement appears to conflict with existing behavior, inspect the relevant store and screen, then document the discrepancy and resolve it in a way that preserves the established behavior.
