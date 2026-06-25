# Agent-Deck

Agent-Deck is a desktop-first GUI concept for restoring an AI Agent workbench on a new machine.

The current implementation is a static, runnable UI prototype focused on the new-machine restore flow. It intentionally leaves real restore actions for later.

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
- Environment readiness page
- Account login orchestration page
- Deck resource browser
- Restore plan preview
- Continuity handoff page
- Health check page
