# Module 07: Automated Validation and Quality Gates

## Objective

Turn the Module 06 CI workflow into a quality gate. Every Pull Request run must:

- Record the outcome of each validation step.
- Write machine-readable test reports (JUnit XML and Playwright JSON).
- Keep the reports as artifacts.
- Publish a readable execution summary on the run page.
- Block the merge into `main` when a required check fails.

The module also proves the gate with a controlled failure, and then recovers from it with `git revert`.

## Evidence at a glance

| Item | Link |
|---|---|
| Official implementation | [PR #7](https://github.com/miguelmuuklabs/bookmarks/pull/7): `bootcamp/module-07-quality-gates` into `bootcamp/module-06-github-actions` |
| Fault injection and recovery | [PR #8](https://github.com/miguelmuuklabs/bookmarks/pull/8): `bootcamp/m07-fault-injection` into `main` |
| Successful execution (PR #7) | [Run 50078919767](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50078919767) |
| Controlled failure (PR #8) | [Run 50081451695](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50081451695) |
| Recovery (PR #8) | [Run 50082067689](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50082067689) |

## Automated validation fundamentals

Automated validation means that a machine runs the same checks on every change and reports a result that a person or a rule can act on. Module 06 added the checks. Module 07 adds three things on top of them:

| Need | Module 06 | Module 07 |
|---|---|---|
| Run the checks | Yes | Yes |
| Record each step outcome | No | Yes, with step `id` and `steps.<id>.outcome` |
| Machine-readable reports | Playwright JSON only | JUnit XML (server, web) and Playwright JSON |
| Keep the reports | Playwright artifact only | JUnit artifact and Playwright artifact |
| Human-readable summary | No | Yes, in `GITHUB_STEP_SUMMARY` |
| Stop a bad merge | No | Yes, with branch protection on `main` |

A check that runs but cannot stop anything is only information. A check that a branch rule requires is a gate.

## Quality gates: definition and purpose

A **quality gate** is a condition that a change must meet before it can move to the next stage. In this project, the stage is "merged into `main`", and the condition is:

> The `checks` job and the `e2e` job both report success on the latest commit of the Pull Request, and the branch is up to date with `main`.

Purpose:

- **Consistency:** the same rule applies to every Pull Request and every person, including administrators.
- **Early feedback:** the cheap job (`checks`) runs first. The slow job (`e2e`) runs only if `checks` passes.
- **Evidence:** each run leaves reports, artifacts, and a summary that explain the decision.

## Pipeline architecture and job dependencies

```mermaid
flowchart TD
    A[PR opened, synchronize, or reopened] --> B[ci.yml]
    B --> C[checks job]
    C --> C1[install: npm ci]
    C1 --> C2[typecheck_server]
    C1 --> C3[build_web]
    C1 --> C4[test_server: Vitest + JUnit]
    C1 --> C5[test_web: Vitest + JUnit]
    C2 & C3 & C4 & C5 --> C6[Write execution summary]
    C6 --> C7[Upload JUnit reports]
    C7 --> D{checks result}
    D -- failure --> E[e2e: skipped]
    D -- success --> F[e2e job, new runner]
    F --> F1[npm ci, install Chromium]
    F1 --> F2[e2e: Playwright]
    F2 --> F3[Upload Playwright results]
    F3 --> F4[Write execution summary]
    E --> G{Branch protection on main}
    F4 --> G
    G -- checks and e2e success --> H[Merge allowed]
    G -- any required check not success --> I[Merge blocked]
```

The four validation steps of `checks` do not depend on each other. Each one runs if the installation succeeded:

```yaml
- name: Type-check server
  id: typecheck_server
  if: ${{ !cancelled() && steps.install.outcome == 'success' }}
  run: npx --no -- tsc -p server/tsconfig.json
```

The dependency between jobs is `needs`:

```yaml
e2e:
  needs: checks
```

| Job | Runner | Timeout | Depends on | Artifact |
|---|---|---|---|---|
| `checks` | `ubuntu-latest` | 15 min | none | `junit-pr-<n>-attempt-<a>` |
| `e2e` | `ubuntu-latest` | 20 min | `checks` | `playwright-pr-<n>-attempt-<a>` |

## Execution statuses

GitHub Actions gives each step and each job one of four results. The workflow reads them in the summary steps.

| Status | Meaning | How it happens in `ci.yml` |
|---|---|---|
| `success` | The step or job finished with exit code 0 | All commands passed |
| `failure` | A command exited with a non-zero code | A type error, a failed test, or `exit 1` |
| `skipped` | The `if` condition was false, or a needed job did not succeed | `npm ci` failed, so the checks were skipped; or `checks` failed, so `e2e` was skipped |
| `cancelled` | The run was stopped | A new push to the same PR (`cancel-in-progress: true`), a manual cancel, or a timeout |

The summary script maps each value to a label. An unexpected value is not hidden:

```js
const LABELS = {
  success: "✅ success",
  failure: "❌ failure",
  skipped: "⏭️ skipped",
  cancelled: "🚫 cancelled",
};
const status = (o) => LABELS[o] ?? `⚠️ unknown (${o || "no outcome"})`;
```

### Status functions in `if`

| Expression | True when |
|---|---|
| `success()` (default when `if` is absent) | All earlier steps succeeded |
| `!cancelled()` | The run was not cancelled, even if an earlier step failed |
| `always()` | Always, also after a cancel |

The workflow uses `!cancelled()`, not `always()`. A cancelled run does not try to write a summary or upload reports.

## Step identifiers and outcomes

A step with an `id` exposes its result as `steps.<id>.outcome`. The `checks` job gives an `id` to every step that the summary reports:

| Step | `id` | Summary label |
|---|---|---|
| Install dependencies | `install` | Install dependencies |
| Type-check server | `typecheck_server` | Backend type-check |
| Type-check and build web | `build_web` | Frontend type-check and build |
| Test server | `test_server` | Backend tests |
| Test web | `test_web` | Frontend tests |
| Run E2E tests (job `e2e`) | `e2e` | Run E2E tests |

The outcomes go to the script through `env`, not through `${{ }}` inside the script text:

```yaml
env:
  OUTCOME_INSTALL: ${{ steps.install.outcome }}
  OUTCOME_TYPECHECK_SERVER: ${{ steps.typecheck_server.outcome }}
  OUTCOME_BUILD_WEB: ${{ steps.build_web.outcome }}
  OUTCOME_TEST_SERVER: ${{ steps.test_server.outcome }}
  OUTCOME_TEST_WEB: ${{ steps.test_web.outcome }}
```

`outcome` is the result before `continue-on-error`. `conclusion` is the result after it. The workflow uses no `continue-on-error`, so both values are the same here.

## npm argument forwarding and reporters

Vitest writes JUnit XML when it gets the `junit` reporter. The flags must reach `vitest run`, so the workflow calls the workspace script directly:

```yaml
- name: Test server
  id: test_server
  if: ${{ !cancelled() && steps.install.outcome == 'success' }}
  run: >-
    npm test -w server --
    --reporter=default
    --reporter=junit
    --outputFile.junit="$GITHUB_WORKSPACE/reports/results/junit-server.xml"
```

| Command | What reaches Vitest |
|---|---|
| `npm run test:server -- --reporter=junit` | Nothing. The root script runs `npm test -w server`, and that inner npm keeps the unknown flags for itself. |
| `npm test -w server -- --reporter=junit` | `vitest run --reporter=junit`. Everything after `--` goes to the workspace `test` script. |

- `--reporter=default` keeps the normal console output in the log.
- `--reporter=junit` adds the XML report.
- `--outputFile.junit=...` sets the report path for the `junit` reporter only.
- The path uses `$GITHUB_WORKSPACE`, so it does not depend on the working directory of the workspace.

The same `--` rule applies in the E2E job: `npm run e2e:install -- --with-deps` sends `--with-deps` to `playwright install chromium`.

## JUnit XML reporting

JUnit XML is a common test report format. CI tools, IDEs, and test dashboards can read it. Each file has a root `<testsuites>` element and one `<testsuite>` per test file:

```xml
<testsuites name="vitest tests" tests="215" failures="0" errors="0" time="...">
  <testsuite name="src/bookmarks.test.ts" tests="..." failures="0" errors="0" skipped="0" ...>
    <testcase classname="..." name="..." time="..."/>
  </testsuite>
</testsuites>
```

The XML above shows the shape only. It is not a copy of a real report.

The summary step reads the totals with these rules:

- `tests`, `failures`, and `errors` come from the root `<testsuites>` element.
- `skipped` is summed from each `<testsuite>`, because Vitest does not write it on the root.
- A missing file shows `not available: report not found`.
- A file without the expected attributes shows `not available: report could not be parsed`.
- If any report is missing, the total row is `not available`. The script never shows a partial total as complete.

Vitest's JUnit reporter always writes `errors="0"`. It counts errors as failures.

| Report | Path | Written by |
|---|---|---|
| Backend | `reports/results/junit-server.xml` | `test_server` |
| Frontend | `reports/results/junit-web.xml` | `test_web` |

## Playwright reporting

Playwright reporters are set in `tests/e2e/playwright.config.ts`, not in the workflow:

```ts
reporter: [
  ["list"],
  ["html", { open: "never", outputFolder: join(repoRoot, "playwright-report") }],
  ["json", { outputFile: join(repoRoot, "reports/results/playwright.json") }],
],
```

| Reporter | Output | Use |
|---|---|---|
| `list` | Job log | Read the run line by line |
| `html` | `playwright-report/` | Open with `npx playwright show-report` |
| `json` | `reports/results/playwright.json` | Read by the E2E summary step |

Failure evidence goes to `test-results/` (`trace: "retain-on-failure"`, `screenshot: "only-on-failure"`).

The E2E summary reads `stats` from the JSON report:

| Field | Meaning |
|---|---|
| `expected` | Tests that had the expected result (passed) |
| `unexpected` | Tests that failed |
| `flaky` | Tests that failed and then passed on retry. `retries: 0`, so this is normally 0 |
| `skipped` | Tests that did not run |

`report.errors` counts errors outside tests, for example a web server that did not start. The summary shows that line only when the count is not zero.

## Artifacts and retention policies

| Artifact | Job | Contents | `if-no-files-found` | Retention |
|---|---|---|---|---|
| `junit-pr-<n>-attempt-<a>` | `checks` | `junit-server.xml`, `junit-web.xml` | `warn` | 14 days |
| `playwright-pr-<n>-attempt-<a>` | `e2e` | `playwright-report/`, `playwright.json`, `test-results/` | `ignore` | 14 days |

```yaml
- name: Upload JUnit reports
  if: ${{ !cancelled() }}
  uses: actions/upload-artifact@v4
  with:
    name: junit-pr-${{ github.event.pull_request.number }}-attempt-${{ github.run_attempt }}
    path: |
      reports/results/junit-server.xml
      reports/results/junit-web.xml
    if-no-files-found: warn
    retention-days: 14
```

- **Naming:** the PR number and the attempt number make each name unique. A re-run does not overwrite an older artifact.
- **`!cancelled()`:** reports are uploaded after a failure too. That is when they are most useful.
- **`warn` vs `ignore`:** a missing JUnit file is unexpected, so it gives a warning annotation. Missing Playwright files are normal (for example, no `test-results/` when all tests pass).
- **Retention:** `retention-days: 14` deletes the artifacts after two weeks. The value cannot be longer than the maximum set for the repository or organization. Short retention limits storage and the time that test data can be downloaded.
- **Count:** a run with both jobs has 2 artifacts. A run where `e2e` is skipped has 1.

## Execution summary and GITHUB_STEP_SUMMARY

`GITHUB_STEP_SUMMARY` is an environment variable that contains a file path. Markdown appended to that file appears on the run's **Summary** page. Each job has its own summary section.

```js
fs.appendFileSync(env.GITHUB_STEP_SUMMARY, lines.join("\n"));
```

The `checks` summary has three tables:

1. **Context:** PR number, head commit, tested merge commit, execution ID with a link to the attempt.
2. **Step outcomes:** one row per validation step.
3. **JUnit totals:** backend, frontend, and total (tests, failures, errors, skipped).

The `e2e` summary has the context, the outcome of `Run E2E tests`, the artifact name, and the Playwright `stats`.

Design rules:

- **The summary reports; it never decides.** The step always exits 0 unless the script itself crashes. The job result comes from the validation steps.
- **Head commit vs merge commit.** On `pull_request`, `github.sha` is the temporary merge commit of the PR branch and its base. `github.event.pull_request.head.sha` is the last commit of the PR branch. The summary shows both.
- **Inline Node.js.** The script uses only `node:fs` and runs with the Node.js that `setup-node` installed. It needs no extra dependency.

## Pipeline and branch protection configuration

### Status checks vs required status checks

| | Status check | Required status check |
|---|---|---|
| What it is | A result that a job reports on a commit | A status check that a branch rule names |
| Where it shows | PR **Checks** tab and commit status | PR merge box |
| Effect of failure | Red mark, information only | Merge button disabled |
| Set by | The workflow | Branch protection on the target branch |

The check names are the job IDs, because the jobs have no `name:` key: `checks` and `e2e`. If a job is renamed, the rule must be updated. Otherwise the PR waits for a check that never reports.

### Branch protection rules

Configuration on `main` (**Settings → Branches → Branch protection rules**):

| Setting | Value | Effect |
|---|---|---|
| Require a pull request before merging | Enabled | No direct push to `main` |
| Require approvals | Disabled | No reviewer is needed; the gate is CI only |
| Require status checks to pass | Enabled | Required checks must succeed |
| Required checks | `checks`, `e2e` | Both jobs must report success |
| Require branches to be up to date | Enabled | The PR branch must contain the latest `main`; the checks run on that state |
| Do not allow bypassing the above settings | Enabled | Administrators follow the same rules |
| Allow force pushes | Disabled | History of `main` cannot be rewritten |
| Allow deletions | Disabled | `main` cannot be deleted |

### Why a skipped `e2e` job does not block the merge by itself

GitHub reports a job that is skipped as a passing state for branch protection. A skipped required check does not block a merge.

In the fault-injection run, the merge was blocked because `checks` was **failure**, and `checks` is required. The skipped `e2e` job did not add to the block. If `checks` were not required, a failed `checks` and a skipped `e2e` could leave the merge button enabled. For this reason, both jobs are required, and `checks` is the one that carries the block when it fails.

```mermaid
flowchart LR
    A[checks: failure] --> B[e2e: skipped]
    A --> C{checks required?}
    C -- Yes --> D[Merge blocked]
    C -- No --> E[skipped e2e does not block]
```

## Controlled fault injection

### Why two Pull Requests

| | PR #7 | PR #8 |
|---|---|---|
| Source | `bootcamp/module-07-quality-gates` | `bootcamp/m07-fault-injection` |
| Target | `bootcamp/module-06-github-actions` | `main` |
| Purpose | Permanent implementation of Module 07 | Experiment: prove the merge block and the recovery |
| Branch protection applies | No, the target is not `main` | Yes |
| Contains the fault | No | Yes, then reverted |

The bootcamp branches are stacked, so PR #7 targets the Module 06 branch. The workflow has no `branches` filter, so CI runs on PR #7. But the protection rule exists only on `main`, so PR #7 cannot show a blocked merge. PR #8 targets `main` to test the gate under the real rule. The fault never goes into the official branch.

### What was injected

The failure was added to the **workflow**, not to the application or its tests. A new last step in the `checks` job, after the JUnit upload:

```yaml
# Module 07 fault injection: fails the job on purpose to prove the quality gate blocks the merge.
- name: Controlled quality gate failure
  run: |
    echo "::error::Intentional quality gate failure"
    exit 1
```

This snippet comes from the fault-injection commit in the local clone (see [Verified evidence and limitations](#verified-evidence-and-limitations) for the commit ID).

Why a workflow fault and not a broken test:

- It does not touch application code, tests, or contracts.
- It is one isolated step, so the revert is exact and easy to check.
- It fails `checks` in a known way, so the expected result can be stated before the run.

### Exit codes and error annotations

| Line | Effect |
|---|---|
| `echo "::error::Intentional quality gate failure"` | A workflow command. GitHub turns it into an error annotation on the run and on the PR |
| `exit 1` | Non-zero exit code. The step fails, so the `checks` job fails |

The step has no `if`, so it uses the default `success()`. It runs only when all earlier steps succeeded. In the fault-injection run, they did.

### Why the JUnit reports show success when the workflow fails

The fault step runs **after** both test steps, after the summary, and after the upload. The tests ran and passed, and the reports recorded that. The failure came from a later step that is not a test. So:

- The JUnit reports and the summary show 215 + 178 passed tests.
- The `checks` job is **failure**, because one of its steps exited with 1.

A green test report does not mean a green job. The gate uses the job result, not the report.

### Fault-injection sequence

```mermaid
sequenceDiagram
    participant Dev as Developer
    participant PR as PR #8 (to main)
    participant CI as ci.yml
    participant BP as Branch protection
    Dev->>PR: Push fault commit
    PR->>CI: synchronize
    CI->>CI: checks: tests pass, summary, JUnit upload
    CI->>CI: Controlled quality gate failure: exit 1
    CI-->>PR: checks = failure
    CI-->>PR: e2e = skipped
    PR->>BP: Required checks?
    BP-->>PR: Merging is blocked
    Dev->>PR: git revert --no-edit, push
    PR->>CI: synchronize
    CI-->>PR: checks = success, e2e = success
    BP-->>PR: Merge button enabled
```

## Recovery using git revert

```bash
git revert --no-edit 88290eb
git push
```

- `git revert` creates a new commit that undoes the fault commit. History is not rewritten, so no force push is needed. Force pushes are disabled on `main` anyway.
- `--no-edit` keeps the default message: `Revert "<original subject>"`.
- The push triggers `synchronize`, and a new run starts on the same PR.

Compare with the alternatives:

| Method | Rewrites history | Needs force push | Keeps a record of the fault |
|---|---|---|---|
| `git revert` | No | No | Yes |
| `git reset` + push | Yes | Yes | No |
| Delete the step by hand | No | No | Yes, but the link to the fault commit is lost |

## Real execution evidence

### Successful execution: PR #7

[Run 50078919767](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50078919767)

| Job | Result | Duration |
|---|---|---|
| `checks` | Success | 36 s |
| `e2e` | Success | 2 min 6 s |

| Suite | Passed |
|---|---|
| Backend (Vitest, JUnit) | 215 |
| Frontend (Vitest, JUnit) | 178 |
| E2E (Playwright) | 136 |
| **Total** | **529** |

Artifacts: 2.

### Controlled failure: PR #8

[Run 50081451695](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50081451695), commit `88290eb`

| Item | Value |
|---|---|
| Backend | 215 passed |
| Frontend | 178 passed |
| `checks` | Failure |
| `e2e` | Skipped |
| Artifacts | 1 |
| Total duration | 27 s |
| Merge | Blocked |

GitHub showed:

```
Merging is blocked due to failing merge requirements.
```

Only one artifact exists because `e2e` did not run. The JUnit artifact was uploaded before the fault step.

### Recovery: PR #8

[Run 50082067689](https://github.com/miguelmuuklabs/bookmarks/actions/runs/50082067689)

| Item | Value |
|---|---|
| `checks` | Success |
| `e2e` | Success |
| Playwright | 136 expected, 0 unexpected, 0 flaky, 0 skipped |
| Artifacts | 2 |
| Total duration | 2 min 12 s |
| Merge button | Enabled |

### Comparison of the three runs

| | Official (PR #7) | Fault (PR #8) | Recovery (PR #8) |
|---|---|---|---|
| Target | `bootcamp/module-06-github-actions` | `main` | `main` |
| `checks` | Success | Failure | Success |
| `e2e` | Success | Skipped | Success |
| Backend / Frontend | 215 / 178 | 215 / 178 | Not recorded |
| Playwright | 136 passed | Did not run | 136 expected, 0 unexpected |
| Artifacts | 2 | 1 | 2 |
| Duration | `checks` 36 s, `e2e` 2 min 6 s | 27 s total | 2 min 12 s total |
| Merge | Not applicable (no rule on target) | Blocked | Enabled |

### Actions runtime deprecation warning

Module 06 recorded this warning on its runs:

```
Node.js 20 is deprecated. The following actions target Node.js 20 but are being forced to run on Node.js 24: actions/checkout@v4, actions/setup-node@v4, actions/upload-artifact@v4.
```

Module 07 uses the same actions at the same versions, and `checks` now also uses `actions/upload-artifact@v4`. The same warning applies.

There are two different Node.js versions in a run:

| Node.js | Set by | Runs | Affected by the warning |
|---|---|---|---|
| Actions runtime | The action's own metadata (`runs.using`) and GitHub | `checkout`, `setup-node`, `upload-artifact` | Yes |
| Project runtime | `node-version: 20` in `setup-node` | `npm ci`, `tsc`, Vitest, Playwright, the summary scripts | No |

Changing `node-version` does not remove the warning. Moving to action versions that target Node.js 24 does. The warning did not fail any run. This module does not change the action versions.

## Security considerations

- **Read-only token:** `permissions: contents: read`. The workflow cannot push, comment, or change settings.
- **Safe event:** `pull_request`, not `pull_request_target`. PR code does not get secrets or a write token.
- **No untrusted text in scripts:** the summary scripts get only IDs, SHAs, and step outcomes through `env`. No PR title, body, or branch name goes into a shell command or into the Markdown.
- **Gate without bypass:** "Do not allow bypassing" applies the rule to administrators too.
- **No force push or deletion on `main`:** the history that the gate protects cannot be removed.
- **Artifacts are readable:** people with read access can download them. Test fixtures must not contain private data. Retention is 14 days.
- **Fault injection is isolated:** it lives in a separate branch and PR, and it was removed with a revert. It never reached the official branch.

## Limitations of the gate

- **No approvals required:** one person can merge their own PR when CI is green. The gate checks the code automatically, but it does not replace code review.
- **Skipped means passing:** a required job that is skipped does not block a merge. The block depends on the failed job being required.
- **Tag-pinned actions:** `@v4` can move to another commit. Pinning to a full SHA is stricter.
- **Regex-based XML reading:** the summary does not use an XML parser. If Vitest changes its attribute layout, the summary shows `not available` instead of wrong numbers.
- **Coverage:** one OS (Ubuntu) and one browser (Chromium). No linter, coverage report, or dependency audit.
- **Direct pushes:** blocked on `main` by the rule. Other branches have no protection.

## Verified evidence and limitations

| Claim | Status | Source |
|---|---|---|
| Workflow content (steps, `id`s, reporters, artifacts, summaries) | Verified | `.github/workflows/ci.yml` in this repository |
| Fault step content (`::error::` and `exit 1`) | Verified | Local commit `e6e2e21` "test: inject controlled quality gate failure" |
| Revert of the fault step | Verified | Local commit `13861af` `Revert "test: inject controlled quality gate failure"` |
| Run results, test counts, durations, artifact counts | Reported | Execution evidence given for this module, not read again for this document |
| Merge-block message and enabled merge button | Reported | Execution evidence given for this module |
| Branch protection settings | Reported | Configuration given for this module, not read from the GitHub API |
| Contents of downloaded artifacts | Not verified | The artifacts were not downloaded or inspected for this document |
| Error annotation text on the PR | Not verified | Expected from `::error::`; not captured |
| Recovery run backend and frontend counts | Not recorded | Only `checks: success` was given |
| Deprecation warning text for the Module 07 runs | Not captured | The text above comes from Module 06; the same actions are used |

Open discrepancies:

- The evidence names commit `88290eb` and repository `miguelmuuklabs/bookmarks`. In the local clone, the fault commit is `e6e2e21`, and `origin` is `JorgeMorales14/bookmarks`. The links in this document use the repository given in the evidence. They were not opened from this machine.
- No tests were run for this document.

## Step-by-step reproduction guide

1. **Configure branch protection on `main`.** In **Settings → Branches**, add a rule for `main` with the settings in [Branch protection rules](#branch-protection-rules). The `checks` and `e2e` names appear in the search box only after the workflow has run at least once.
2. **Open the official PR.** Push `bootcamp/module-07-quality-gates` and open a PR into its base branch.
3. **Check the successful run.** In the run page:
   - Both jobs are green.
   - The **Summary** page shows the `checks` tables and the `e2e` table.
   - The artifact list shows 2 artifacts.
4. **Create the fault branch from the implementation.**

   ```bash
   git switch bootcamp/module-07-quality-gates
   git switch -c bootcamp/m07-fault-injection
   ```

5. **Add the fault step** at the end of the `checks` job in `.github/workflows/ci.yml`:

   ```yaml
   - name: Controlled quality gate failure
     run: |
       echo "::error::Intentional quality gate failure"
       exit 1
   ```

6. **Commit, push, and open a PR into `main`.**

   ```bash
   git add .github/workflows/ci.yml
   git commit -m "test: inject controlled quality gate failure"
   git push -u origin bootcamp/m07-fault-injection
   ```

7. **Check the failed run.**
   - `checks` is failure; `e2e` is skipped.
   - The JUnit counts in the summary are all passed.
   - The artifact list shows 1 artifact.
   - The PR merge box says "Merging is blocked due to failing merge requirements."
8. **Recover with a revert.**

   ```bash
   git revert --no-edit <fault-commit-sha>
   git push
   ```

9. **Check the recovery run.** Both jobs are green, the artifact list shows 2 artifacts, and the merge button is enabled. Do not merge the experimental PR; close it.
10. **Inspect the artifacts (optional).** Download them from the run page, extract them, and run:

    ```bash
    npx playwright show-report <folder>/playwright-report
    ```

    Open the JUnit XML files in any JUnit viewer, or read the root `<testsuites>` attributes.

## Final deliverables

| Deliverable | Location |
|---|---|
| Quality-gate workflow | `.github/workflows/ci.yml` (PR #7) |
| JUnit reports for backend and frontend | Artifact `junit-pr-<n>-attempt-<a>` |
| Playwright HTML, JSON, and failure evidence | Artifact `playwright-pr-<n>-attempt-<a>` |
| Execution summaries | Run **Summary** page, one section per job |
| Branch protection on `main` | Repository settings |
| Proof of merge block and recovery | PR #8, runs 50081451695 and 50082067689 |
| This document | `docs/bootcamp/module-07-quality-gates.md` |

## Conclusions

- CI becomes a quality gate only when branch protection requires its checks. Module 06 had checks; Module 07 makes them block.
- Step `id`s, JUnit XML, Playwright JSON, and `GITHUB_STEP_SUMMARY` explain each decision without opening the logs.
- The gate uses job results, not report contents. A run can have only passed tests and still fail.
- A skipped job counts as passing for branch protection. The block must come from a required job that fails.
- `git revert` is the safe recovery on a protected branch: no history rewrite, no force push, and a clear record of the fault.
