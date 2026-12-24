import { existsSync } from "node:fs";
import { join } from "node:path";
import readline from "node:readline";

import {
  autoSummarizeProject,
  captureWorkspaceSnapshot,
  createCheckpointPayload,
  discoverWorkspaceProjects,
  generateContinuationPrompt,
  listRemoteContinuityBundles,
  publishContinuityBundle,
} from "./continuity.mjs";
import { openStateStore, resolveDefaultAppDataDir } from "./state-store.mjs";

const TOOLS = [
  {
    name: "agent_deck_list_projects",
    description: "Discover Git projects in the local workspace with branch, HEAD, and uncommitted change counts (read-only).",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Workspace root directory to scan (optional)." },
      },
    },
  },
  {
    name: "agent_deck_save_checkpoint",
    description: "Save a structured task progress checkpoint (and optional uncommitted workspace temp snapshot) into Agent-Deck so work can continue on another device or Agent. Never creates project Git commits and blocks secrets.",
    inputSchema: {
      type: "object",
      required: ["repoPath"],
      properties: {
        repoPath: { type: "string", description: "Absolute path to the local Git repository." },
        title: { type: "string", description: "Short task title." },
        goal: { type: "string", description: "Task goal." },
        progress: { type: "string", description: "Current progress including half-done uncommitted work." },
        decisions: { type: "array", items: { type: "string" }, description: "Key decisions and reasons." },
        blockers: { type: "array", items: { type: "string" }, description: "Open blockers or risks." },
        nextAction: { type: "string", description: "Concrete next step when resuming." },
        includeWorkspaceSnapshot: { type: "boolean", default: true },
        publishToRemote: { type: "boolean", default: true },
      },
    },
  },
  {
    name: "agent_deck_get_latest_checkpoint",
    description: "Retrieve the latest saved task checkpoint and continuation prompt (optionally pulling from the connected private Git sync repo).",
    inputSchema: {
      type: "object",
      properties: {
        projectKey: { type: "string", description: "Optional projectKey filter." },
        pullRemote: { type: "boolean", default: true },
      },
    },
  },
];

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function callTool(name, args = {}) {
  const appDataDir = process.env.AGENT_DECK_DATA_DIR || resolveDefaultAppDataDir();
  const store = openStateStore({ dbPath: join(appDataDir, "state.db") });
  try {
    const getBinding = () =>
      store.listStorageBindings().find((b) => b.status === "active") ||
      store.listStorageBindings()[0] ||
      null;

    if (name === "agent_deck_list_projects") {
      const roots = args.root ? [args.root] : existsSync("F:\\work\\AI\\workspace") ? ["F:\\work\\AI\\workspace"] : [];
      const projects = await discoverWorkspaceProjects(roots);
      return { projects };
    }

    if (name === "agent_deck_save_checkpoint") {
      const auto = await autoSummarizeProject(args.repoPath, { includeSessionDraft: false });
      if (!auto) throw new Error(`Not a Git repository: ${args.repoPath}`);

      let snapshot = null;
      if (args.includeWorkspaceSnapshot !== false) {
        const snapRes = await captureWorkspaceSnapshot({ repoPath: auto.project.localPath });
        if (!snapRes.ok) {
          return {
            ok: false,
            error: snapRes.error,
            message: snapRes.message,
            findings: snapRes.findings,
          };
        }
        snapshot = snapRes.snapshot;
      }

      const cpRes = createCheckpointPayload({
        project: auto.project,
        title: args.title || auto.title,
        goal: args.goal || auto.goal,
        progress: args.progress || auto.progress,
        decisions: args.decisions?.length ? args.decisions : auto.decisions,
        blockers: args.blockers?.length ? args.blockers : auto.blockers,
        nextAction: args.nextAction || auto.nextAction,
        filesTouched: auto.filesTouched,
        workspaceSnapshotId: snapshot?.snapshotId || null,
        sourceDeviceId: store.getDevice()?.deviceId || null,
      });
      if (!cpRes.ok) return cpRes;

      store.upsertProjectMapping({
        projectKey: auto.project.projectKey,
        projectName: auto.project.projectName,
        repoUrl: auto.project.repoUrl,
        localPath: auto.project.localPath,
      });
      store.saveTaskCheckpoint(cpRes.checkpoint);

      let publishResult = null;
      if (args.publishToRemote !== false) {
        const binding = getBinding();
        if (binding) {
          publishResult = await publishContinuityBundle({
            syncWorkDir: join(appDataDir, "sync-repos", binding.bindingId),
            remoteUrl: binding.destination,
            branch: binding.branch || "main",
            checkpoint: cpRes.checkpoint,
            snapshot,
          });
        }
      }

      return {
        ok: true,
        checkpoint: cpRes.checkpoint,
        snapshotId: snapshot?.snapshotId || null,
        publishResult,
        prompt: generateContinuationPrompt(cpRes.checkpoint, { localPath: auto.project.localPath }),
      };
    }

    if (name === "agent_deck_get_latest_checkpoint") {
      const binding = getBinding();
      let remoteCps = [];
      if (binding && args.pullRemote !== false) {
        const pulled = await listRemoteContinuityBundles({
          syncWorkDir: join(appDataDir, "sync-repos", binding.bindingId),
          remoteUrl: binding.destination,
          branch: binding.branch || "main",
        });
        remoteCps = pulled.checkpoints || [];
      }
      const all = [...store.listTaskCheckpoints(args.projectKey || null), ...remoteCps]
        .filter((c) => !args.projectKey || c.projectKey === args.projectKey)
        .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
      const latest = all[0] || null;
      return {
        ok: true,
        checkpoint: latest,
        prompt: latest ? generateContinuationPrompt(latest) : null,
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  } finally {
    store.close();
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = req;

  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "agent-deck-continuity", version: "0.3.2" },
      },
    });
    return;
  }
  if (method === "notifications/initialized") return;
  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    return;
  }
  if (method === "tools/call") {
    try {
      const result = await callTool(params?.name, params?.arguments || {});
      send({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] },
      });
    } catch (err) {
      send({
        jsonrpc: "2.0",
        id,
        result: { isError: true, content: [{ type: "text", text: err.message }] },
      });
    }
    return;
  }
  if (id !== undefined) {
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
});
