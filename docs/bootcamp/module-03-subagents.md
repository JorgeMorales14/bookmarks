# Module 03: Subagents case study

## Goal
Show how two specialized subagents work together. `code-reviewer` finds a defect
in the working tree, and `test-engineer` turns that finding into a regression test.
The main session only coordinates: it routes the work and passes findings between them.

## Roles and tools
| Agent | Role | Tools | Model |
|-------|------|-------|-------|
| Main session | Delegates, filters findings, relays results | All | Opus |
| `code-reviewer` | Read-only change analysis; never edits or runs tests | Read, Grep, Glob, Bash | sonnet |
| `test-engineer` | Writes regression tests for the findings it receives | Read, Write, Edit, Bash, Grep, Glob | sonnet |

The agent definitions are in `.claude/agents/code-reviewer.md` and `.claude/agents/test-engineer.md`.

## Isolated context
Each subagent runs in its own context window. It sees only its system prompt,
the project's CLAUDE.md, and the brief that the main session writes for it.
It returns one final report, and the main session never sees its intermediate
tool output. For this reason, the main session must copy each finding into the
next brief word for word, together with its ID, severity and evidence.

## Reused skill
`code-reviewer` preloads the `code-change-analysis` skill (`skills:` in its frontmatter).
The skill fixes the report format: Scope, Summary, Affected components, Risks
(severity + evidence), Recommended tests, and Open questions. In this run, the base ref was `HEAD`, not `main`.

## Controlled defect
One unstaged line in `web/src/search.ts:20` makes `matchesSearch` cut the URL at
the first `#` (`bookmark.url.split("#")[0]`). The comment on that line says the
server does the same (search D3).

## Real findings (code-reviewer, base HEAD)
| ID | Severity | Finding |
|----|----------|---------|
| R1 | High | Contradicts spec D21 / contract v0.5.0: the full stored URL must be searched |
| R2 | High | Comment is false: the server runs `url LIKE %term%` on the full column (`server/src/bookmarks.ts:196-197`) |
| R3 | Medium | Client and server diverge in the post-create keep/clear-search decision (`web/src/Bookmarks.tsx:241`) |
| R4 | Medium | No test in `web/src/search.test.ts` uses a URL with `#` |
| R5 | Low | Trailing whitespace on the changed line |

## Handing off findings and normalizing severity
Only R1 was passed to `test-engineer`. Its input format accepts High and Medium
risks with IDs `R1, R2, ...`, plus the matching row from Recommended tests.
R1 was already High, so its severity did not change. The reviewer's text and evidence were copied unchanged.

By default, `test-engineer` must not write unit tests in `/web`, because they
belong to `frontend-dev`. It also runs `npm test && npm run test:e2e` by default.
For this run, the user explicitly asked for two exceptions, and the brief stated them:
- write the test in `web/src/search.test.ts`;
- run only `npm run test:web`.

## Generated test
```ts
it("R1: matches a substring of the url fragment, since the full stored url is searched (D21)", () => {
  const withFragment = bm("Docs", "https://a.com/p#intro");
  expect(matchesSearch(withFragment, "intro")).toBe(true);
  expect(matchesSearch(withFragment, "#intro")).toBe(true);
  expect(matchesSearch(withFragment, "p#intro")).toBe(true);
});
```

## RED (real test-engineer result, defect present)
```
× matchesSearch (D26: the server's search rules) > R1: matches a substring ... (D21)
  → expected false to be true   (src/search.test.ts:87)
Test Files  1 failed | 2 passed (3)
     Tests  1 failed | 177 passed (178)
```

## GREEN (defect removed)
`web/src/search.ts` was restored to `HEAD`, which removed the defect.
`web/src/search.test.ts` keeps the new R1 test as a permanent regression guard.
On the frontend re-run, the user reported **178 passed, 0 failed, 7.10 seconds**.

## Sequence
```mermaid
sequenceDiagram
  actor U as User
  participant M as Main session
  participant R as code-reviewer
  participant T as test-engineer
  U->>M: Analyze changes vs HEAD
  M->>R: Brief (base HEAD, read-only)
  R->>R: code-change-analysis skill
  R-->>M: Report R1–R5
  U->>M: Delegate only R1
  M->>T: R1 + evidence + recommended test
  T->>T: Add test, run npm run test:web
  T-->>M: RED: 1 failed / 177 passed
  U->>U: Restore search.ts, re-run web tests
  Note over U: GREEN: 178 passed, 0 failed
```

## Limits
- Not run in this case: the server tests (`npm run test:server`) and the E2E tests (`npm run test:e2e`).
- The agent instructions are not a security sandbox. Rules such as "read-only" or
  "write only in /tests" are prompt text. Tool access sets what an agent can do.
  For example, `code-reviewer` has Bash, so it could still change files.
  Permission settings and code review are the real controls.
