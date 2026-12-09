# Bookmarks app

## Stack
- TypeScript, ESM. npm workspaces: `server`, `web` (root `package.json`).
- /server: Express 4, better-sqlite3, zod 4. Entry `src/index.ts`; env `PORT` (default 3001), `DB_PATH` (default `data.db`).
- /web: React 18 + Vite 5. Dev proxy sends `/bookmarks` and `/health` to :3001.
- Tests: Vitest (server: supertest; web: jsdom + Testing Library). Playwright E2E in /tests/e2e.

## Layout
- /specs feature specs (PM-owned)
- /contracts openapi.yaml + types.ts (architect-owned)
- /tasks task briefs, one file per task (`TEMPLATE.md`, `blocked.md`)
- /server backend code, /web frontend code, /tests cross-cutting tests

## Commands
- `npm run dev`: server and web together
- `npm run test:server` | `npm run test:web`
- `npm test`: server + web only, no E2E
- `npm run test:e2e`: Playwright (first time: `npm run e2e:install`)
- `npm run build -w web`: tsc + vite build (only typecheck script)

## Rules
- Run the relevant tests before saying a task is done. Paste the result.
- Never change files in /contracts unless you are the architect.
- If a spec or contract is unclear, write the question to tasks/blocked.md and stop.
- Small commits with clear messages; never commit failing tests.

## Gotchas
- DB schema is created on open in `server/src/db.ts`; no migrations folder. Add new columns with ALTER TABLE there (old DB files must keep working).
- E2E starts 3 servers (ports 3001, 3002, 5173) and runs 1 worker. The ports must be free.
- Test output (`reports/results/`, `test-results/`, `playwright-report/`) is gitignored.

## Read on demand
- API shapes, error format: `contracts/openapi.yaml`, `contracts/types.ts`
- Feature behavior, acceptance criteria: `specs/<feature>.md`
- Task format: `tasks/TEMPLATE.md`; UI decisions: `tasks/ui-decisions.md`
- Validation and error helper: `server/src/bookmarks.ts`
- E2E setup: `tests/e2e/playwright.config.ts`, `tests/e2e/helpers.ts`, `tests/e2e/fixtures/`
- Agent roles and pipeline: `.claude/agents/*.md`
