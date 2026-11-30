# AGENTS.md — Context and test policy

## Goal

Keep the existing subagents (`build`, `@ui`, `@qa`, and other explicitly configured agents), but prevent every agent from loading the whole project and rerunning the full test suite for small changes.

## Mandatory context

Always read only:

- `AGENTS.md`
- `STATUS.md`
- the files listed in the task

Do **not** read these by default:

- `PROGRESS.md`
- `DECISIONS.md`
- `AUDIT.md`
- `TEST-MATRIX.md`
- `archive/**`

`PROGRESS.md` is historical. `DECISIONS.md` is a legacy master specification. Use one relevant file from `decisions/` instead.

## Decision files

- General scope and constraints → `decisions/project.md`
- Room, WebSocket, Durable Object, storage, security → `decisions/network.md`
- Clock, protocol, reconciler, sync → `decisions/sync.md`
- PlayerAdapter, VK, YouTube, HTML5/local files → `decisions/players.md`
- Mobile, device matrix, roadmap and acceptance → `decisions/mobile.md`

Read only the decision file relevant to the current task. Do not load all decision files.

## Subagents

Subagents remain enabled. Delegate only when the task needs a separate role:

- `@ui` — UI/CSS/components only
- `@qa` — tests, regression checks, and test design only
- `build` — integration, architecture, Worker, protocol, and final merge

Every delegated task must include:

1. exact files or directories in scope;
2. one relevant file from `decisions/`;
3. the expected verification command;
4. an instruction not to read the whole repository or historical logs.

Do not delegate a one-file documentation change. Do not run multiple agents on the same file at the same time.

## File discovery

Start with:

```bash
git status --short
git diff --name-only
git diff -- <files-in-scope>
```

Do not run `find`, `rg`, or `cat` over the whole repository unless the task explicitly requires repository-wide discovery. Do not paste full command logs into the conversation; return the exit code and the last relevant lines.

## Test policy

Run the smallest sufficient check:

| Change | Required check |
|---|---|
| Markdown/docs only | `git diff --check` |
| One pure module | `npx vitest run tests/<related>.test.ts` |
| UI-only change | `npm run typecheck` + related tests |
| `src/client/sync`, `src/worker`, protocol or shared contracts | targeted tests first; full suite before merge/deploy |
| Adapter/reconciler change | related adapter/reconciler tests; full suite before merge/deploy |
| Before merge/deploy | `npm test`, `npm run typecheck`, build/deploy checks as applicable |

`npm test` is **not** required after every change. Run the full suite only before merge/deploy or when a change crosses multiple layers and targeted tests are insufficient.

When a full suite is required, write its output to a log and return a summary:

```bash
npm test > .agent-test.log 2>&1
code=$?
tail -n 40 .agent-test.log
exit $code
```

## Status updates

Update `STATUS.md` with only:

- current task;
- changed files;
- targeted verification;
- current blockers;
- next step.

Do not append long historical narratives to `STATUS.md`. Historical details belong in `PROGRESS.md` and must not be loaded by default.
