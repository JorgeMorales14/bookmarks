#!/usr/bin/env node
// PostToolUse hook for Edit and Write.
// Type-checks the web workspace after Claude changes a .ts or .tsx file under web/src.
//
// Exit codes:
//   0 - type check passed, or the file is out of scope
//   1 - infrastructure error (bad input, npm missing, timeout); non-blocking
//   2 - TypeScript errors; they are written to stderr so Claude sees them
//
// The hook only reports errors. It never fixes them.

import path from 'node:path';
import { spawnSync } from 'node:child_process';

const TAG = '[validate-code]';
// Must stay below the hook timeout in .claude/settings.json (120 s).
const TSC_TIMEOUT_MS = 100_000;
const MAX_OUTPUT_CHARS = 20_000;

function fail(message) {
  process.stderr.write(`${TAG} Infrastructure error: ${message}\n`);
  process.exit(1);
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

let event;
try {
  event = JSON.parse(await readStdin());
} catch (err) {
  fail(`could not parse hook event from stdin (${err.message})`);
}

const filePath = event?.tool_input?.file_path;
if (typeof filePath !== 'string' || filePath.length === 0) {
  // Nothing to validate (for example, an unexpected tool payload).
  process.exit(0);
}

const root = process.env.CLAUDE_PROJECT_DIR || event.cwd;
if (!root) fail('neither CLAUDE_PROJECT_DIR nor event.cwd is set');

// Normalize to forward slashes so the check is the same on Windows and macOS.
const relative = path
  .relative(root, path.resolve(root, filePath))
  .split(path.sep)
  .join('/');

const inScope = relative.startsWith('web/src/') && /\.tsx?$/.test(relative);
if (!inScope) process.exit(0);

// On Windows npm is npm.cmd, and Node only runs .cmd files through a shell.
const result = spawnSync('npm', ['exec', '-w', 'web', '--', 'tsc', '--noEmit'], {
  cwd: root,
  encoding: 'utf8',
  shell: process.platform === 'win32',
  timeout: TSC_TIMEOUT_MS,
  maxBuffer: 10 * 1024 * 1024,
  windowsHide: true,
});

if (result.error) {
  if (result.error.code === 'ETIMEDOUT') {
    fail(`tsc did not finish within ${TSC_TIMEOUT_MS / 1000} s`);
  }
  fail(`could not run npm (${result.error.message})`);
}
if (result.signal) fail(`tsc was stopped by signal ${result.signal}`);

if (result.status === 0) {
  process.stdout.write(`${TAG} TypeScript check passed after change to ${relative}\n`);
  process.exit(0);
}

// tsc prints diagnostics on stdout; npm may add context on stderr.
let output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
if (!/error TS\d+/.test(output)) {
  // A non-zero exit without TypeScript diagnostics means npm or tsc itself failed.
  fail(`command exited with code ${result.status} without TypeScript errors\n${output}`);
}
if (output.length > MAX_OUTPUT_CHARS) {
  output = `${output.slice(0, MAX_OUTPUT_CHARS)}\n... (output truncated)`;
}

process.stderr.write(
  `${TAG} TypeScript check FAILED after change to ${relative}\n` +
    `Command: npm exec -w web -- tsc --noEmit\n\n${output}\n`,
);
process.exit(2);
