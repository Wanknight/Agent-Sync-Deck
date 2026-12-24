# Agent-Deck

[产品路线图](docs/ROADMAP.md) · [第一轮 · 资源与快照](docs/superpowers/plans/iteration-01-inventory.md) · [第二轮 · 双向同步](docs/superpowers/plans/iteration-02-sync.md)

Agent-Deck is a desktop-first GUI concept for assembling and restoring an AI Agent workbench on a new machine.

The current local prototype supports detection, restore planning, Deck profile export/import preview and continuity handoff generation. A guarded install executor exists behind the planning UI. Cross-device sync and restore execution are planned.

## Run the UI

From this directory:

```powershell
node app/server.mjs
```

Then open:

```text
http://localhost:4173
```

## Current Scope

- Desktop-style GUI shell
- New-machine restore overview
- Read-only environment readiness API and page
- Deployment plan preview for missing foundation tools
- Deck resource browser backed by local profile scanning
- Deck profile export/import preview for source-to-destination transfer
- Restore plan preview with safe, manual, blocked, conflict, and excluded items
- Continuity handoff page and continuation prompt generation
- Health check page

## Local APIs

- `GET /api/readiness`
- `GET /api/deployment-plan`
- `GET /api/deck-profile`
- `GET /api/deck-profile-export`
- `GET /api/deck-profile-import`
- `GET /api/deck-profile-import?path=<encoded-local-json-path>`
- `GET /api/restore-plan`
- `GET /api/continuity`

The export/import APIs return inspectable JSON only. `deck-profile-export` wraps the scanned Deck profile with source-machine provenance. `deck-profile-import?path=...` reads a local exported JSON file, validates its schema, and reports provenance before any restore planning.

They do not copy login state, tokens, raw sessions, caches, or opaque application databases.

## P1 Install Queue Preview

`GET /api/deployment-plan` now exposes P1 install queue metadata for supported tools. Each tool step can include:

- `toolCategory`
- `capabilityType`
- `executionClass`
- `authorization`
- `lifecycle`
- `verifyCommand`
- `recommendedCommand`
- `fallbackCommands`

The readiness API also reports package manager availability (`winget` on Windows, `homebrew` on macOS) so the deployment plan can show whether package-manager-backed install commands are currently usable.

The dashboard and local APIs still default to planning and authorization preview. The P1 install executor is test-covered and only runs `auto-safe` + `installable` + `missing` steps when a caller provides explicit batch approval and execution intent. `manual-download`, `manual-config`, `detect-only`, privileged, PATH-mutating, shell-profile-mutating, GUI, login, token, and API-key steps stay outside automatic execution.
