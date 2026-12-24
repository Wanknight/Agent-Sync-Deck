---
name: agent-deck-handoff
description: Summarize the current in-progress task (even without git commits), save a structured checkpoint and optional temporary workspace snapshot via Agent-Deck so work can resume on another device or Agent.
---

# Agent-Deck Handoff

Use this skill whenever the user wants to pause, switch computers, switch Agents, or save half-finished work **even if nothing has been committed to Git yet**.

## Procedure

1. Gather real progress from the **current conversation context** (not just `git diff`):
   - **title**: concise task name
   - **goal**: what problem we are solving
   - **progress**: what is completed vs half-done right now
   - **decisions**: key choices made and why
   - **blockers**: open questions, failing checks, or risks
   - **nextAction**: exact first step when resuming
2. **Never include** API keys, tokens, passwords, cookies, `.env` values, raw chat logs, or internal hostnames.
3. Save via Agent-Deck:
   - **Preferred (if `agent-deck-continuity` MCP is connected)**: call `agent_deck_save_checkpoint` with `repoPath`, `title`, `goal`, `progress`, `decisions`, `blockers`, `nextAction`, `includeWorkspaceSnapshot: true`, `publishToRemote: true`.
   - **Fallback (CLI)**:
     ```bash
     node <Agent-Deck-install-dir>/app/cli.mjs checkpoint save \
       --repo "<repoPath>" \
       --title "<title>" \
       --goal "<goal>" \
       --progress "<progress>" \
       --next "<nextAction>" \
       --publish
     ```
   - Also optionally write a concise `HANDOFF.md` only if the user asks for a repo-local note.
4. Report clearly: checkpoint ID, whether the workspace snapshot was saved or skipped, whether it was pushed to the private sync repo, and print the continuation prompt.
