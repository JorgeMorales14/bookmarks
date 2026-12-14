# Module 04: Hooks (PostToolUse type checking)

## Objective

Run a TypeScript type check automatically each time Claude Code edits a frontend source file. Report type errors to Claude without manual commands.

## Claude Code execution lifecycle

Claude Code fires hook events at fixed points: `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, and others. A `PostToolUse` hook runs after a tool call succeeds, before Claude takes its next step. Its result goes back to Claude, so Claude can react to it in the same turn.

## PostToolUse event and Edit/Write matcher

The matcher `Edit|Write` limits the hook to the two file-changing tools. Read, Bash, and other tools do not trigger it.

## Hooks configuration in settings.json

`.claude/settings.json` (project scope):

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [
          { "type": "command",
            "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/validate-code.mjs\"",
            "timeout": 120 }
        ]
      }
    ]
  }
}
```

## Validation script responsibilities

`.claude/hooks/validate-code.mjs`:

- Reads the hook event from stdin.
- Decides whether the changed file is in scope.
- Runs `npm exec -w web -- tsc --noEmit` from the project root.
- Reports the result through its exit code, stdout, and stderr.
- Only reports errors. It never fixes or reverts code.

## JSON input through stdin

Claude Code sends the event as JSON on stdin. The script reads `tool_input.file_path` and uses `cwd` as a fallback root when `CLAUDE_PROJECT_DIR` is not set. Invalid JSON is an infrastructure error. A missing `file_path` exits with 0.

## File scope and execution constraints

- In scope: `.ts` and `.tsx` files under `web/src/`. Every other file exits with 0 and does not run `tsc`.
- `tsc` timeout: 100 s. It stays below the 120 s hook timeout.
- Output is capped at 20,000 characters.
- The check covers the whole `web` workspace, not only the edited file.

## Exit codes 0, 1 and 2

| Code | Meaning | Effect |
|------|---------|--------|
| 0 | Check passed, or file out of scope | Non-blocking. Stdout is not shown to Claude. |
| 1 | Infrastructure error: bad stdin, npm missing, timeout, signal, or non-zero exit without `error TS` lines | Non-blocking. Stderr is shown to the user only. |
| 2 | TypeScript errors | Stderr is sent to Claude as a blocking error. |

## Windows and macOS compatibility design

- The hook runs through `node`, not a shell script. The same command works on both systems.
- The script normalizes paths to forward slashes before the scope check.
- On Windows, `npm` is `npm.cmd`, so `spawnSync` uses `shell: true` only when `process.platform === 'win32'`.
- `windowsHide: true` stops a console window from opening on Windows.

## Exercise flow

```mermaid
flowchart TD
    A[Claude calls Edit on web/src/search.ts] --> B[Edit writes the file]
    B --> C[PostToolUse fires, matcher Edit or Write]
    C --> D[validate-code.mjs reads JSON from stdin]
    D --> E{.ts or .tsx under web/src?}
    E -- No --> F[Exit 0, no check]
    E -- Yes --> G[npm exec -w web -- tsc --noEmit]
    G --> H{tsc result}
    H -- Pass --> I[Exit 0, nothing shown to Claude]
    H -- error TS lines --> J[Exit 2, errors on stderr]
    H -- Infrastructure failure --> K[Exit 1, non-blocking]
    J --> L[Claude receives a blocking error]
    L --> M[The edit stays on disk. Claude decides what to do next.]
```

## Results

1. **Initial TypeScript validation:** exit code 0.
2. **Controlled error introduced:** line 20 of `web/src/search.ts` was changed with Edit from `const url = foldAscii(bookmark.url);` to `const url: number = foldAscii(bookmark.url);`.
3. **Automatic hook execution:** the hook ran without a manual command and reported:

   ```
   [validate-code] TypeScript check FAILED after change to web/src/search.ts
   Command: npm exec -w web -- tsc --noEmit

   src/search.ts(20,9): error TS2322: Type 'string' is not assignable to type 'number'.
   src/search.ts(25,42): error TS2339: Property 'includes' does not exist on type 'number'.
   ```

   - **TS2322** is the error we added on purpose: `foldAscii` returns a `string`, but the annotation asks for a `number`.
   - **TS2339** follows from TS2322: `url.includes(...)` does not exist on a `number`.
4. **Application code restoration:** the original line was restored with Edit. The hook reported no error after the restoration.
5. **Final independent TypeScript validation:** exit code 0.
6. **Final state:** no application code changes remain.

No unit, integration, or E2E tests were run in this exercise. The only check was the TypeScript type check.

## Lessons learned and limitations

- **PostToolUse detects, it does not prevent.** The hook runs after the edit is written. It reports the error, but it does not block or revert the change. The broken line stayed on disk until a second Edit restored it. To stop an edit before it is written, use `PreToolUse`.
- **Success is silent to Claude.** On exit 0, the script writes a pass message to stdout, but Claude Code does not show PostToolUse stdout to Claude. After the restoration, Claude saw only the normal Edit confirmation. The final result was confirmed with an independent `tsc` run, not by a hook message.
- **Exit code 2 is the feedback channel.** Only errors on stderr with exit 2 reach Claude automatically.
- **One error can cause more errors.** TS2339 came from TS2322. Read the first error first.
- **Cost:** each in-scope edit type-checks the whole `web` workspace. Many small edits mean many `tsc` runs.
- **Scope gaps:** `server/` and test files outside `web/src/` are not checked by this hook.
