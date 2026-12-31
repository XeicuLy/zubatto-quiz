# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

ズバッとクイズ (ズバクイ) is a real-time multiple-choice quiz app where players score on both correctness and answer speed. It is a pnpm workspace on Cloudflare's free plan, all TypeScript except the practice Go API.

| Folder              | What it is                                                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `apps/api`          | API Worker (Hono) and one Durable Object (DO) per room                                                                        |
| `apps/api-go`       | Practice API in Go, not used in production. If its replies differ, fix Go, never the screen or `packages/protocol` (ADR 0021) |
| `apps/web`          | SPA (TanStack Router) and the Worker that forwards `/api/*` to the API                                                        |
| `packages/protocol` | WebSocket messages and HTTP shapes, shared by both                                                                            |
| `packages/scoring`  | Points and ranks, shared by both                                                                                              |
| `tools/`            | `docs-check` (config and workflow tests), `release` (next version and notes), `loadtest` (bots), `contract` (contract tests)  |
| `e2e/`              | Playwright, through the whole game                                                                                            |

## Read first

- Start from [docs/README.md](docs/README.md): the map of the documents, the ADR list and the glossary.
- [The requirements](docs/requirements/zubatto-quiz.md) and [the ADRs](docs/README.md#adr-の一覧) are the source of truth. `plan.md` is only the first idea; they win over it.
- How things work: [backend](docs/architecture/backend.md), [frontend](docs/architecture/frontend.md) ([code map](apps/web/src/README.md)), [testing](docs/architecture/testing.md), [operations](docs/architecture/operations.md).
- This file lists only the rules that break silently or span areas. Tests and lint hold the rest. When a rule changes, update the section it links to as well.

## Commands

`make` lists the everyday targets; the pnpm scripts in `package.json` are the source, so write `pnpm …` in the documents.

- `make check` runs fmt, lint, tsc and tests. `make test P=<project>` runs one project. `make e2e` runs Playwright.
- `make e2e`, `make guide-shots` and `make e2e-serve` share port 4173: stop `e2e-serve` before the other two.
- Hooks run `oxfmt` after edits, so don't format by hand.
- A new make target needs `## description` and must run on macOS's GNU Make 3.81 and BSD awk. Never put a command that writes to production in the Makefile, and never expand `ZUBAKUI_HOST_COOKIE` with make's `$(…)`: make prints it.

## Never do (production and secrets)

- **Deploy only through `deploy.yaml`**, never a local `wrangler deploy`, and never during an event: it can drop every room's WebSocket ([deploy.md](docs/runbooks/deploy.md)).
- **Never run a command that writes to production unasked**: `deploy:*`, `db:migrate:remote`, `host-data:scrub`.
- **Secrets** go in with `wrangler secret put --env=""`, never in a workflow, `vars`, a log or an argument.
- **Test login and Swagger UI never enter the production entry**, not even behind an env flag. They live only in `apps/api/test/` ([why](docs/architecture/testing.md#テスト専用のログイン)).
- **Never edit a deployed migration** (`apps/api/migrations/`, `ROOM_MIGRATIONS`). Generate D1 ones with `db:generate`, and only add.
- **Never edit by hand** `actions.lock` (run `gh actions-lock`), `ws.schema.json` and `openapi.json` (run `make schema`), `routeTree.gen.ts`.
- **Tags, Releases and the CHANGELOG PR** are written only by the `release` job; [release.md](docs/runbooks/release.md) has the one exception. Merge that PR only after its Release exists.
- **Log only fixed keys**: never secrets, names, message bodies or rate-limit keys. Room IDs never go in a page title or a load-test log.

## Backend rules

- **Every D1 access to question sets and rooms is scoped by `owner_id`.** Another host's set or room looks missing (404, 4404) ([why](docs/architecture/backend.md#問題セットと部屋を作る)).
- **Correct answers and choice comments never leave the DO before the deadline**, not even to the host. Send only through `room/send.ts` ([why](docs/architecture/backend.md#進行と採点)).
- **The room DO is the only source of room state.** Play never reads D1, the DO never touches D1, and results are rebuilt, not stored.
- **Points and ranks come only from `packages/scoring`.** Change values only in its `config.ts`.
- **After an `await` in the DO, check again** that the socket is open and who it belongs to. Count against a cap and accept with no `await` in between ([why](docs/architecture/backend.md#同時に起きる処理の約束)).
- **`participantId` comes from the socket's attachment, never the message.** The player secret goes only in the first WebSocket message, never a URL or a log.
- **Refuse a room's WebSocket by accepting it, then closing with an app code** (`refuseConnection`). Only a foreign `Origin` (403), a non-upgrade (426) and a logged-out host (401) get an HTTP status. Check `Origin` before any cookie.
- **HTTP guards** stay in `http/guards.ts`'s `apiGuards`, before every route ([why](docs/architecture/backend.md#http-の守り)). Host routers that change state use `.use(csrf(), requireHost)`, then `requireAdmin` if needed, then `throttleHostWrites` last.
- **A new deadline joins `scheduleAlarm`'s list**; nothing else calls `setAlarm`.
- **Never rewrite `host_allowlist.created_at`**: it decides which sessions are still valid.
- **A field added to a server message gets a `.default()`**, because an open page can be older or newer than the API. Keep the message spec free of platform details: a Go server will speak it too.
- **A new D1 table** that must survive goes into the export list in [backup-restore.md](docs/runbooks/backup-restore.md).
- Don't add Hono RPC or `@hono/zod-openapi` (ADR 0011).

## Frontend rules

- **User input never becomes elements**: no `innerHTML`-style API, no Markdown. No inline script, style or event handler in `index.html`, because the CSP blocks them ([why](docs/architecture/frontend.md#xss-を防ぐ)).
- **No library that injects a `<style>`** (Radix's Dialog, `sonner`): the CSP blocks it only in the real build. Build parts from shadcn on Base UI ([parts](docs/architecture/frontend.md#ui-の部品)).
- **Open the room socket from routing and user actions, never from `useEffect`** ([why](docs/architecture/frontend.md#接続を開く場所)).
- **Results show ranks, ties, points and times as they arrive.** Never recompute them on the page.
- **Save the player secret before connecting**, and clear it only on the closes `player-room.ts` picks.
- **While sending, pass a button `pending`, never `disabled`**: `disabled` drops the focus. jsdom doesn't show this, so check `aria-disabled`.
- **After a host command, focus the new heading, never the primary button** ([why](docs/architecture/frontend.md#ホストの進行とフォーカス)). Move initial focus with a ref, never `autoFocus`.
- **Announce with `useAnnouncement`.** Text that appears together with its screen never gets `role="status"` ([why](docs/architecture/frontend.md#読み上げ)).
- **Toasts are for success only** (`notify()`). Failures stay near their cause: `ActionError`, `LoadErrorCard`.
- **Choose colours and sizes by role** (`bg-primary`, `text-title`). Add a new colour pair to `test/contrast.test.ts`. Write class names in full, never in a constant.
- **Don't write `useMemo`, `useCallback` or `memo`**: React Compiler does it.
- **Every route sets a title with `head`**, without room IDs or names.
- Host pages check the login on every visit, but only the API protects data. Only `src/api/auth-client.ts` imports Better Auth. Use `queryClient.query`, not the deprecated `fetchQuery` family.
- After changing a screen, check it in the real app, players at 390×844 ([how](docs/architecture/frontend.md#画面を実際に確かめる)). If `/guide` shows it, rerun `make guide-shots`.

## Tests

- Add a test only when a break would go unnoticed and do real harm. Don't test documents or copy config values ([criteria](docs/architecture/testing.md#テストを書く基準)).
- `apps/api` tests run on the Workers runtime. Never pass a DO stub's promise straight to `expect(…).rejects`; wrap it in an async function.
- E2E runs against `vite build` and `vite preview`, never `vite dev`, because only they apply `_headers`. Run `vite build` again before any web deploy: an E2E build rewrites the deploy target.
- Contract tests read only the exported JSON, never protocol's TypeScript. Always set `CONTRACT_ORIGIN`, or they skip and pass.
- Write invisible characters as escapes (`'\u200D'`). The Write tool turns them into the character, so check the file afterwards.

## CI, workflows and dependencies

- **Keep `environment: production` on the one `deploy` job**, and never write `always()` in its `if`: it would reach the approval after a failed `verify-ci`, and no test checks an `if`.
- **The Cloudflare token goes only to the three `wrangler` steps**; the build runs earlier without it ([why](docs/architecture/operations.md#トークンを-wrangler-だけに渡す)).
- **The `release` job installs no npm package**, so what it runs in `tools/release` imports none.
- **Keep the required job names** `ci`, `e2e`, `pr-title`, and never add a bypass to the `main` ruleset. The JSON files in `docs/runbooks/` match GitHub.
- **Pin exact versions.** Never weaken pnpm's release age in `pnpm-workspace.yaml`, use `pnpm update -L`, or auto-merge updates. Write `uses:` as a full version tag, then run `gh actions-lock` ([dependencies.md](docs/runbooks/dependencies.md)).
- **One tool per version**: Dependabot owns npm and `uses:`; Renovate owns only what Dependabot can't read (`.github/renovate.json`). Never let their targets overlap.
- `wrangler.jsonc` is the only production IaC. What it can't express goes in a runbook, updated in the same change; dashboard-only settings also go in [dashboard-settings.md](docs/runbooks/dashboard-settings.md).
- When you add, move or rename a defense or its test, update [the threat model](docs/security/threat-model.md).

## Commits

- Conventional Commits: the type in English, the subject in plain-form Japanese, for example `docs: 1部屋の WebSocket 接続に100本の上限を設ける`. Split code and docs.
- PRs are squash-merged, so **the PR title becomes the commit on `main` and its CHANGELOG line**. Only `feat`, `fix` and `perf` bump the version; `!` marks a breaking change. Translate Dependabot's and Renovate's titles into Japanese.
- Don't mention the target event or its deadline.

## Writing docs and ADRs

- Docs are written in plain, jargon-light Japanese. Say "確かめる" rather than "検証する".
- Write JSDoc for the caller in 1–3 lines: only what the name and types don't say (what a return value means, preconditions, cautions). Put implementation reasons in `//` inside the function, next to the line they protect, and drop comments that restate a name or type.
- Comments and test names carry no reference IDs: requirements (`S1`), review findings (`所見 A6`), ADR options (`Z1`), tasks (`T5`) or Issues (`#342`). Write the reason in words instead; keep an ADR number only where the reason is too long to write out. `apps/api/src/question-sets/repository.ts` is the model.
- `docs/architecture/` is for first-time readers: per section, a mermaid diagram or a few lines of overview, with details left to the code and the ADRs. One diagram says one thing in about 10 boxes, with no limit values or function names. Leave out history, rejected options, check dates and what the tests do ([model](docs/architecture/backend.md#問題セットと部屋を作る)).
- Before cutting a reason from a document, open the code, test or ADR that should hold it and check it says why; if none does, add a `//` next to the code it protects.
- ADRs use the MADR format at `docs/adr/NNNN-<slug>.md`. The title is the decision itself. Use the `tech-adr:adr-writer` skill. ADR 0015 was withdrawn; don't reuse its number.
- Decision drivers are `DD1`, `DD2`…. Option IDs must not reuse requirement prefixes (`F`/`P`/`S`/`A`/`SC`/`M`/`C`/`O`).
- When a decision changes a requirement, update `docs/requirements/zubatto-quiz.md` in the same change.
- Check service limits, pricing and API behavior against current docs (context7 MCP first) and state the date checked.
