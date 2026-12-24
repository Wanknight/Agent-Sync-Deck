import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  autoSummarizeProject,
  captureWorkspaceSnapshot,
  createCheckpointPayload,
  generateContinuationPrompt,
  publishContinuityBundle,
} from "./continuity.mjs";
import { openStateStore, resolveDefaultAppDataDir } from "./state-store.mjs";

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[key] = true;
      } else {
        if (args[key] === undefined) args[key] = next;
        else if (Array.isArray(args[key])) args[key].push(next);
        else args[key] = [args[key], next];
        i += 1;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const [group, action] = args._;
  const appDataDir = args["data-dir"] || resolveDefaultAppDataDir();
  const store = openStateStore({ dbPath: join(appDataDir, "state.db") });

  try {
    if (group === "checkpoint" && action === "save") {
      const repoPath = args.repo || process.cwd();
      if (!existsSync(repoPath)) {
        console.error(JSON.stringify({ ok: false, error: "repo_not_found", repoPath }));
        process.exit(1);
      }
      const auto = await autoSummarizeProject(repoPath, {
        includeSessionDraft: Boolean(args["from-session"]),
      });
      if (!auto) {
        console.error(JSON.stringify({ ok: false, error: "not_git_repo", repoPath }));
        process.exit(1);
      }

      let snapshot = null;
      if (args.snapshot !== false && !args["no-snapshot"]) {
        const snapRes = await captureWorkspaceSnapshot({ repoPath: auto.project.localPath });
        if (!snapRes.ok) {
          console.error(JSON.stringify(snapRes, null, 2));
          process.exit(2);
        }
        snapshot = snapRes.snapshot;
      }

      const cpRes = createCheckpointPayload({
        project: auto.project,
        taskId: args["task-id"] || null,
        title: args.title || auto.title,
        status: args.status || "in_progress",
        goal: args.goal || auto.goal,
        progress: args.progress || auto.progress,
        decisions: args.decisions ? (Array.isArray(args.decisions) ? args.decisions : [args.decisions]) : auto.decisions,
        blockers: args.blockers ? (Array.isArray(args.blockers) ? args.blockers : [args.blockers]) : auto.blockers,
        nextAction: args.next || auto.nextAction,
        filesTouched: auto.filesTouched,
        workspaceSnapshotId: snapshot?.snapshotId || null,
        sourceDeviceId: store.getDevice()?.deviceId || null,
      });
      if (!cpRes.ok) {
        console.error(JSON.stringify(cpRes, null, 2));
        process.exit(2);
      }

      store.upsertProjectMapping({
        projectKey: auto.project.projectKey,
        projectName: auto.project.projectName,
        repoUrl: auto.project.repoUrl,
        localPath: auto.project.localPath,
      });
      store.saveTaskCheckpoint(cpRes.checkpoint);

      let publishResult = null;
      if (args.publish) {
        const binding = store.listStorageBindings().find((b) => b.status === "active") || store.listStorageBindings()[0];
        if (!binding) {
          console.error(JSON.stringify({ ok: false, error: "no_binding", message: "Connect a private Git sync repo in Agent-Deck first." }));
          process.exit(3);
        }
        publishResult = await publishContinuityBundle({
          syncWorkDir: join(appDataDir, "sync-repos", binding.bindingId),
          remoteUrl: binding.destination,
          branch: binding.branch || "main",
          checkpoint: cpRes.checkpoint,
          snapshot,
        });
      }

      console.log(
        JSON.stringify(
          {
            ok: true,
            summarySource: auto.summarySource,
            checkpointId: cpRes.checkpoint.checkpointId,
            taskId: cpRes.checkpoint.taskId,
            snapshotId: snapshot?.snapshotId || null,
            published: Boolean(publishResult?.ok),
            prompt: generateContinuationPrompt(cpRes.checkpoint, { localPath: auto.project.localPath }),
          },
          null,
          2,
        ),
      );
      return;
    }

    if (group === "checkpoint" && action === "latest") {
      const list = store.listTaskCheckpoints();
      const latest = list[0] || null;
      console.log(
        JSON.stringify(
          {
            ok: true,
            checkpoint: latest,
            prompt: latest ? generateContinuationPrompt(latest) : null,
          },
          null,
          2,
        ),
      );
      return;
    }

    console.log(
      [
        "Agent-Deck CLI",
        "  node app/cli.mjs checkpoint save --repo <path> [--title <t>] [--goal <g>] [--progress <p>] [--next <n>] [--decisions <d>] [--blockers <b>] [--from-session] [--no-snapshot] [--publish]",
        "  node app/cli.mjs checkpoint latest",
      ].join("\n"),
    );
  } finally {
    store.close();
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: "cli_error", message: err.message }));
  process.exit(1);
});
