---
name: code-change-analysis
description: Analyzes the current branch's changes (staged, unstaged, untracked, and commits not on a base ref, main by default) against CLAUDE.md, contracts, and specs. Reports affected components, risks with severity, and recommended tests in a fixed format. Use before review, commit, or PR, or when asked what a change affects or how risky it is.
argument-hint: [base-ref]
allowed-tools: Read, Grep, Glob, Bash(git status:*), Bash(git diff:*), Bash(git log:*), Bash(git show:*), Bash(git merge-base:*)
---
# Code change analysis

## Rules
- Read-only. Never edit, create, or delete files. Never run tests, builds, installs, or scripts.
- Run only `git status`, `git diff`, `git log`, `git show`, and `git merge-base`. Never use `--output` or any command that changes the index, the working tree, refs, or the stash.
- CLAUDE.md is the source of truth for the stack, layout, rules, and gotchas. Apply it; do not restate it in the report.
- Every finding cites evidence as `file:line` or a commit hash. If you cannot cite evidence, mark the finding `Unverified`.
- Report only what the diff shows. Do not suggest refactors outside the change.

## Procedure
1. Pick the base ref. Use the first argument (`$ARGUMENTS`) if given; otherwise use `main`. Call it `<base>`.
   Check it with `git merge-base <base> HEAD`. If it fails, report the error and stop.
2. Collect the changes. Keep the four sources separate:
   - Branch commits: `git log --oneline <base>..HEAD` and `git diff <base>...HEAD`.
   - Staged: `git diff --cached`.
   - Unstaged: `git diff`.
   - Untracked: list with `git status --porcelain` (lines starting with `??`). Use Read on the relevant ones: source, tests, specs, contracts, and config. Skip generated, binary, and lock files, and name them in Scope as skipped.
   If there are no changes, write the report with `No changes found` and stop.
3. Map each changed file to a component, using the layout in CLAUDE.md.
4. Read context only when it is relevant:
   - Contracts: when a route, request or response shape, error format, or shared type changes.
   - Specs: when user-visible behavior changes. Read only `specs/<feature>.md` for the affected feature.
   - Tests: Grep for tests that cover the changed code. Read them only to confirm coverage.
5. Grep callers of changed functions, types, and routes to find indirect impact.
6. Check the change against the CLAUDE.md Rules and Gotchas.
7. Assign a severity to each risk. Then write the report.

## Severity
- **High**: breaks the contract, edits `/contracts` outside the architect role, violates a CLAUDE.md Gotcha, or can lose or corrupt data.
- **Medium**: changes behavior without a test, does not match the spec, or changes error handling.
- **Low**: naming, dead code, missing docs, or a small inconsistency.

## Report format
Use exactly these sections, in this order. Write `None` in an empty section.

```
## Change analysis: <branch> vs <base>

### Scope
| Source | Commits / files |
|--------|-----------------|
| Commits since <base> | ... |
| Staged | ... |
| Unstaged | ... |
| Untracked (read / skipped) | ... |

### Summary
<2-4 sentences: what changes and why it matters>

### Affected components
| Component | Files | Change |
|-----------|-------|--------|

### Risks
| Severity | Risk | Evidence |
|----------|------|----------|

### Recommended tests
| Level (unit / API / E2E) | Scenario | Covers risk |
|--------------------------|----------|-------------|

### Open questions
<Unclear spec or contract points. Suggest an entry for tasks/blocked.md; do not write it.>
```
