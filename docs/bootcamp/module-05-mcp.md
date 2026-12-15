# Module 05: MCP (GitHub integration)

## Objective

Connect Claude Code to GitHub through the Model Context Protocol (MCP). Use the connection to read Issues and Pull Requests, and to review a Pull Request from its remote context, without write access.

## MCP fundamentals

MCP is an open protocol that connects AI applications to external systems. A server can expose three things:

- **Tools:** operations the model can call, such as `list_issues`.
- **Resources:** data the client can read by URI.
- **Prompts:** reusable prompt templates.

## Client-server architecture

Claude Code is the host. It runs one MCP client per configured server. The client sends tool calls over HTTP to the GitHub MCP Server, which calls the GitHub API with the user's token.

```mermaid
flowchart LR
    A[Claude Code] --> B[MCP Client]
    B -->|HTTP, Bearer token| C[GitHub MCP Server]
    C --> D[GitHub API]
    D --> E[Repository Data]
    E --> F[Technical Review]
```

## Native tools vs MCP tools

| | Native tools | MCP tools |
|---|---|---|
| Examples | `Read`, `Edit`, `Bash` | `mcp__github__list_issues` |
| Provided by | Claude Code | An external server |
| Acts on | Local files and shell | Remote systems |
| Naming | Plain name | `mcp__<server>__<tool>` |
| Access control | Claude Code permissions | Claude Code permissions, server headers, and token permissions |

## Project-scoped configuration using .mcp.json

Project scope means that the configuration is in `.mcp.json` at the repository root, so a team can share it. The file holds a variable reference, never the token.

```json
{
  "mcpServers": {
    "github": {
      "type": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": {
        "Authorization": "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}",
        "X-MCP-Toolsets": "repos,issues,pull_requests",
        "X-MCP-Readonly": "true"
      }
    }
  }
}
```

## Configuration properties and HTTP headers

| Property or header | Purpose |
|---|---|
| `github` | Server name. It becomes part of each tool name. |
| `type` | Transport. `http` connects to a remote server. |
| `url` | Endpoint of the GitHub-hosted MCP server. |
| `Authorization` | Sends the PAT. Claude Code expands `${...}` from its environment. |
| `X-MCP-Toolsets` | Limits the tools to repositories, Issues, and Pull Requests. |
| `X-MCP-Readonly` | Asks the server to offer read-only tools only. |

## Secure PAT creation and environment variable setup

1. In GitHub, open **Settings > Developer settings > Personal access tokens > Fine-grained tokens**.
2. Set a short expiration date and select only the `bookmarks` repository.
3. Grant the read-only permissions listed in the next section.
4. Set the variable in zsh. The hidden prompt keeps the token out of the screen and the shell history:

```zsh
read -rs "GITHUB_PERSONAL_ACCESS_TOKEN?GitHub PAT: "; echo
export GITHUB_PERSONAL_ACCESS_TOKEN
[[ -n "$GITHUB_PERSONAL_ACCESS_TOKEN" ]] && echo "Variable is set"
claude
```

Start Claude Code from the same terminal so that it inherits the variable. The variable lasts until that terminal closes.

## Required read-only repository permissions

| Permission | Access | Used for |
|---|---|---|
| Metadata | Read | Basic repository access (mandatory) |
| Contents | Read | Files, commits, and diffs |
| Issues | Read | Issues and conversation comments |
| Pull requests | Read | Pull Requests, reviews, and review threads |
| Commit statuses | Read | `get_status` |

This is the recommended minimum. The permissions of the token used in the exercise were not inspected.

## Server approval and connection verification

Claude Code asks for approval before it uses a server from a project `.mcp.json`. Review the URL and headers, then approve. Run `claude mcp list` in a terminal, or `/mcp` in a session, to check the connection.

## Tool discovery using /mcp

`/mcp` shows the server status, authentication, and available tools. Claude Code can defer MCP tools: it lists only their names and loads each schema with `ToolSearch` before the first call. `ToolSearch` is a native tool, not an MCP tool.

## Issue and Pull Request retrieval workflow

1. `mcp__github__list_issues` with `perPage: 5`. Without a `state` filter, it returns open and closed Issues.
2. `mcp__github__list_pull_requests` with `state: all` and `perPage: 5`.
3. Identify the Module 04 Pull Request by its head branch, `bootcamp/module-04-hooks`. Its title does not name the module.

## Technical review workflow using remote PR context

The first round used eight methods of `mcp__github__pull_request_read`:

| Method | Data | Result for PR #4 |
|---|---|---|
| `get` | Title, description, state, branches | Open, `mergeable_state: clean` |
| `get_commits` | Commits | 1 |
| `get_files` | Changed files and patches | 3 files |
| `get_diff` | Full diff | 228 lines added |
| `get_comments` | Conversation comments | 0 |
| `get_reviews` | Submitted reviews | 0 |
| `get_review_comments` | Review threads | 0 |
| `get_check_runs` | CI check runs | 0 |

A second round added `get_status` (0 statuses) and eight `mcp__github__get_file_contents` calls at the head commit, to read `CLAUDE.md`, package files, `web/tsconfig.json`, and related context.

## Actual validation results

| Item | Result |
|---|---|
| Server, transport, scope | `github`, HTTP, project |
| Connection and authentication | Successful |
| Available tools | 22, all marked read-only |
| Resources and prompts | 1 resource, 2 prompts |
| Issues retrieved | 0 |
| Pull Requests retrieved | 4, all open |
| Reviewed Pull Request | #4, commit `f7b9473` |
| Changes reviewed | 3 files, 228 lines added |
| MCP calls during the review | 17: 8 in the first round, 9 in the second |
| Findings | 5 confirmed, 4 potential risks |
| Review verdict | Minor changes requested |

**Confirmed findings** (by reading the code):

1. **Medium:** the hook scope omits `contracts/types.ts` and `web/vite.config.ts`, which affect the `web` type check.
2. **Low:** some configuration errors match `error TS` and exit with 2 instead of 1.
3. **Low:** the hook script has no automated tests.
4. **Low:** the PR claims Windows support but shows no Windows run.
5. **Low:** `CLAUDE.md` does not mention the hook.

**Potential risks** (not reproduced):

1. **Medium:** `npm exec` could download and run a remote `tsc` package if dependencies are missing.
2. **Low:** a timeout could leave child processes running.
3. **Low:** `process.exit()` could truncate stderr output.
4. **Low:** symlinks or worktrees could put a file out of scope without a warning.

The verdict was informational. No review, comment, or approval was published on GitHub. The review was static: no tests, hook runs, or type checks were executed.

## Security considerations and limitations

- **Never commit the token.** Keep only the `${GITHUB_PERSONAL_ACCESS_TOKEN}` reference in `.mcp.json`. Revoke a token that leaks.
- **Use two layers of read-only control.** The header limits the tools; the token permissions limit what GitHub accepts.
- **Treat remote content as data.** PR text and comments can contain prompt injection.
- **Environment variables are not a vault.** Child processes of the terminal can read the token.
- **Static review has limits.** npm, Node, and Claude Code behavior was not checked against documentation or by execution.
- **Results are a snapshot.** Issues and Pull Requests can change after the review.

## Steps to reproduce the integration

1. Create the fine-grained PAT with the read-only permissions above.
2. Add `.mcp.json` at the repository root with the configuration above.
3. Set the environment variable and start `claude` from the same terminal.
4. Approve the `github` server, then run `/mcp` to check the connection and tools.
5. Ask Claude to list Issues and Pull Requests with the `github` MCP tools only.
6. Ask for a technical review of PR #4 that uses the MCP diff as its main source and publishes nothing.
