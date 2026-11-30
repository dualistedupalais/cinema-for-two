# Decision files

`DECISIONS.md` is the legacy master specification. It is kept for history and full reference, but agents must not load it by default.

Read one file according to the task:

| Task | File |
|---|---|
| Scope, constraints, project structure, risks | `project.md` |
| Room, links, seats, transport, DO, storage, security | `network.md` |
| Clock, protocol, server rules, reconciler | `sync.md` |
| PlayerAdapter, VK, YouTube, HTML5, local files | `players.md` |
| Mobile behavior, acceptance, roadmap, device tests | `mobile.md` |

If a task spans multiple areas, read the smallest two relevant files and state why.
