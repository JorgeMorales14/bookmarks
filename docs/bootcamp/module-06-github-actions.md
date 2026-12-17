# Module 06: GitHub Actions (continuous integration)

## Objective

Check every Pull Request automatically on GitHub: type-check, build, unit and API tests, and E2E tests. Show the result on the Pull Request before it is merged.

## Continuous integration fundamentals

Continuous integration (CI) runs the same checks on every change, on a clean machine. It finds problems early and does not depend on what is installed on a developer's computer. This workflow is CI only: it does not deploy anything.

## Architecture

```mermaid
flowchart TD
    A[PR opened, updated, or reopened] --> B[ci.yml starts]
    B --> C{Older run active for this PR?}
    C -- Yes --> D[Cancel the older run]
    C -- No --> E
    D --> E[checks job]
    E --> F[npm ci]
    F --> G[Type-check server]
    G --> H[Type-check and build web]
    H --> I[Test server]
    I --> J[Test web]
    J --> K{checks passed?}
    K -- No --> L[e2e is skipped, run fails]
    K -- Yes --> M[e2e job on a new runner]
    M --> N[npm ci, install Chromium]
    N --> O[Run Playwright]
    O --> P[Upload results as an artifact]
    P --> Q[Result shown on the PR]
```

## Workflow YAML structure

GitHub reads workflows from `.github/workflows/`. This project has one: `ci.yml`.

| Key | Purpose |
|---|---|
| `name` | Name shown in the Actions tab |
| `on` | Events that start the workflow |
| `permissions` | Access given to `GITHUB_TOKEN` |
| `concurrency` | Controls overlapping runs |
| `jobs` | Work to do, grouped by runner |

## Triggers

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened]
```

- `opened`: a Pull Request is created.
- `synchronize`: new commits are pushed to its branch.
- `reopened`: a closed Pull Request is opened again.

There is no `branches` filter, so the workflow also runs on stacked Pull Requests whose base is not `main`. It does not run on direct pushes to `main`.

## Jobs, steps, and runners

- A **job** is a set of steps that run on one machine. This workflow has two: `checks` and `e2e`.
- A **step** is one command or one action. Steps run in order and share the file system of their job.
- A **runner** is the machine that runs a job. Both jobs use `ubuntu-latest`, a GitHub-hosted virtual machine.

Each job starts on a new runner. Files do not pass from `checks` to `e2e`, so both jobs check out the code and install dependencies. `timeout-minutes` stops a blocked job: 15 minutes for `checks`, 20 for `e2e`.

## uses, with, and run

```yaml
- name: Set up Node.js
  uses: actions/setup-node@v4
  with:
    node-version: 20
    cache: npm

- name: Install dependencies
  id: install
  run: npm ci
```

| Key | Purpose |
|---|---|
| `uses` | Runs a reusable action at a given version |
| `with` | Passes inputs to that action |
| `run` | Runs a shell command |
| `id` | Names a step so that other steps can read its result |

## Variables and contexts

GitHub replaces `${{ ... }}` expressions with values from contexts. The workflow uses these:

| Expression | Value |
|---|---|
| `github.event.pull_request.number` | Pull Request number |
| `github.run_attempt` | Attempt number, which increases on each re-run |
| `steps.install.outcome` | Result of the `install` step |

The workflow defines no `env` block and no repository variables. GitHub sets `CI=true` on its runners. `playwright.config.ts` uses it in `forbidOnly: !!process.env.CI`, so a forgotten `test.only` fails the run in CI.

## Secrets and GITHUB_TOKEN

Secrets are encrypted values that a workflow reads with `${{ secrets.NAME }}`. This workflow uses none, because the tests run against local servers and temporary databases.

`GITHUB_TOKEN` is different: GitHub creates it automatically for each job, and it expires when the job ends. `actions/checkout` uses it by default to read the repository. It is not the `GITHUB_PERSONAL_ACCESS_TOKEN` from Module 05, which stays on the developer's machine.

## Permissions

```yaml
permissions:
  contents: read
```

The token can read the code. Permissions that are not listed are set to none, except metadata, which is always readable. The workflow cannot push commits, comment on Pull Requests, or create releases.

## npm ci and the dependency cache

`npm ci` installs the exact versions in `package-lock.json`. It deletes `node_modules` first and fails if the lock file does not match `package.json`. `npm install` can change the lock file, so it is less suitable for CI.

`cache: npm` stores npm's download cache, not `node_modules`. The cache key includes a hash of the lock file. `npm ci` still runs every time, but it can reuse downloaded packages.

## Concurrency

```yaml
concurrency:
  group: ci-pr-${{ github.event.pull_request.number }}
  cancel-in-progress: true
```

Each Pull Request has its own group. A new push cancels the older run of the same Pull Request and does not affect others.

## Job dependencies with needs

```yaml
e2e:
  needs: checks
```

Without `needs`, jobs run in parallel. Here, `e2e` waits for `checks` and is skipped if `checks` fails. The slower job does not start when a faster check has already found a problem.

## Static analysis

| Step | Command | Checks |
|---|---|---|
| Type-check server | `npx --no -- tsc -p server/tsconfig.json` | Server types; `noEmit` is set in the config |
| Type-check and build web | `npm run build -w web` | Runs `tsc && vite build` |

`npx --no` uses the installed `tsc` and refuses to download a package. The project has no linter, so type checking is the only static analysis.

## Tests

| Step | Command | Tools |
|---|---|---|
| Test server | `npm run test:server` | Vitest, supertest |
| Test web | `npm run test:web` | Vitest, jsdom, Testing Library |
| Run E2E tests | `npm run test:e2e` | Playwright, Chromium |

The four checks in the `checks` job use this condition:

```yaml
if: ${{ !cancelled() && steps.install.outcome == 'success' }}
```

By default, a failed step skips the steps after it. With this condition, each check runs if the installation succeeded, so one run reports every problem. The job still fails if any check fails.

The E2E job installs the browser first:

```yaml
- name: Install Chromium and system dependencies
  run: npm run e2e:install -- --with-deps
```

`--` passes `--with-deps` to `playwright install chromium`, which also installs the Linux libraries that Chromium needs. Playwright then starts its three servers on ports 3001, 3002, and 5173.

## Artifacts

```yaml
- name: Upload Playwright results
  if: ${{ !cancelled() }}
  uses: actions/upload-artifact@v4
  with:
    name: playwright-pr-${{ github.event.pull_request.number }}-attempt-${{ github.run_attempt }}
    path: |
      playwright-report/
      reports/results/playwright.json
      test-results/
    if-no-files-found: ignore
    retention-days: 14
```

- A runner is deleted after its job. Artifacts keep selected files after that.
- `!cancelled()` uploads the results even when tests fail, which is when they are most useful.
- The attempt number keeps names unique across re-runs.
- `if-no-files-found: ignore` means that a successful upload step does not prove that an artifact exists. Check the artifact list of the run.

## Exit codes

A `run` step passes when its command exits with 0 and fails with any other code. The result moves up: a failed step fails its job, and a failed job fails the run.

| Source | Exit code 0 | Non-zero exit code |
|---|---|---|
| `npm ci` | Dependencies installed | Lock file mismatch or install error |
| `tsc` | No type errors | Type errors |
| `vitest run` | All tests passed | A test failed |
| `playwright test` | All tests passed | A test failed or a server did not start |

This differs from Module 04, where exit code 2 had a special meaning for Claude Code hooks. GitHub Actions only separates zero from non-zero.

## Results

### Local results

Run on macOS with Node v24.16.0, at commit `a65330d`:

| Check | Result | Exit code |
|---|---|---|
| Type-check server | Passed | 0 |
| Type-check and build web | Passed | 0 |
| `npm run test:server` | 215 passed | 0 |
| `npm run test:web` | 178 passed | 0 |
| `npm run test:e2e` | 39 passed, 97 failed | 1 |

All 97 E2E failures had the same cause: `browserType.launch: Executable doesn't exist`. The Chromium revision that Playwright 1.65.0 needs was not installed on that machine. These tests never opened a page, so the failures say nothing about the application. `npm run e2e:install` installs the missing browser. A local E2E run after that installation was not recorded.

### GitHub results

[Run 49862667455](https://github.com/JorgeMorales14/bookmarks/actions/runs/49862667455), the first run of the workflow, on PR #6 at commit `a65330d`:

| Job | Result | Duration |
|---|---|---|
| `checks` | Success | 33 s |
| `e2e` | Success | 93 s |

Every step in both jobs succeeded. "Run E2E tests" took 64 s and passed on a runner that had installed Chromium in an earlier step.

The run has one artifact, confirmed in its artifact list:

| Property | Value |
|---|---|
| Name | `playwright-pr-6-attempt-1` |
| Size | 340,322 bytes |
| Expires | 2026-12-30 |

Not verified: the job logs were not read, so this document gives no test counts for GitHub. The artifact was not downloaded, so its contents were not inspected.

### Actions v4 runtime warning

Both jobs succeeded with a warning. This is the text from the `e2e` job:

```
Node.js 20 is deprecated. The following actions target Node.js 20 but are being forced to run on Node.js 24: actions/checkout@v4, actions/setup-node@v4, actions/upload-artifact@v4.
```

The `checks` job shows the same warning for `actions/checkout@v4` and `actions/setup-node@v4`.

- The warning is about the Node.js version that runs the **actions**. It is not about `node-version: 20`, which sets the version for the **project** commands. Changing `node-version` does not remove it.
- It did not fail the run: GitHub ran the actions on Node.js 24.
- To remove it, move to action versions that target Node.js 24, after reading their release notes. This module does not make that change.

See the [GitHub announcement](https://github.blog/changelog/2025-09-19-deprecation-of-node-20-on-github-actions-runners/).

## Security considerations

- **Least privilege:** the token is read-only, and the workflow uses no secrets.
- **Safe event:** the workflow runs Pull Request code, so it uses `pull_request`. Do not replace it with `pull_request_target`, which can give untrusted code access to secrets and a token with more permissions.
- **No untrusted text in shell commands:** no `run` step inserts a Pull Request title, body, or branch name. Those values could inject commands.
- **Dependencies run code:** `npm ci` runs install scripts from packages. Review changes to `package-lock.json`.
- **Action versions are tags:** `@v4` can move to a different commit. Pinning to a full commit SHA is stricter.
- **Artifacts can be downloaded:** people with read access to the repository can get them. Do not put private data in test fixtures.

## Limitations

- A failed run does not block a merge by itself. `checks` and `e2e` must be required in the branch rules. That setting was not checked.
- Direct pushes to `main` are not checked.
- CI covers one system and one browser: Ubuntu and Chromium.
- CI uses Node 20, but the local results come from Node 24. The versions are not aligned.
- There is no linting, coverage report, or dependency audit.
- The results come from one successful run. Cancellation, a skipped `e2e` job, and an upload after a failure were not exercised.

## Steps to reproduce

1. Use Node 20 to match CI. Make sure that ports 3001, 3002, and 5173 are free.
2. Run the same checks locally:

   ```bash
   npm ci
   npx --no -- tsc -p server/tsconfig.json
   npm run build -w web
   npm run test:server
   npm run test:web
   npm run e2e:install
   npm run test:e2e
   ```

   On Linux, use `npm run e2e:install -- --with-deps` if system libraries are missing.
3. Push a branch that contains `.github/workflows/ci.yml` and open a Pull Request.
4. Open the **Checks** tab of the Pull Request. Confirm that `e2e` starts only after `checks` passes.
5. Open the run summary. Read the annotations, and confirm that the artifact is in the list before you report it.
6. Download the artifact, extract it, and run `npx playwright show-report <folder>/playwright-report`.
