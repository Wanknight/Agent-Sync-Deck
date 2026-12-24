import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const TAIL_READ_BYTES = 256 * 1024;
const HEAD_READ_BYTES = 192 * 1024;
const MAX_MESSAGE_CHARS = 280;
const MAX_MESSAGES_PER_ROLE = 3;

const REDACT_REGEXES = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/gi,
  /\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|secret|password|passwd)\s*[:=]\s*["']?[^\s"'`]{8,}/gi,
  /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g,
];

function redactSnippet(text) {
  let out = String(text || "");
  let redacted = 0;
  for (const re of REDACT_REGEXES) {
    re.lastIndex = 0;
    out = out.replace(re, () => {
      redacted += 1;
      return "[已脱敏]";
    });
  }
  return { text: out, redacted };
}

function normalizePathForCompare(p) {
  return resolve(String(p || "")).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function cleanMessageText(raw) {
  const text = String(raw || "")
    .replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, "")
    .replace(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/gi, "$1")
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  // Skip internal tool/boilerplate lines
  if (/^(?:# AGENTS\.md|The following is a <SYSTEM_MESSAGE>|You are )/i.test(text)) return "";
  return text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS)}…` : text;
}

function readSlice(filePath, start, length) {
  const fd = openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(length);
    const bytesRead = readSync(fd, buf, 0, length, start);
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

function extractTextFromContent(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part?.type === "text" || part?.type === "input_text" || part?.type === "output_text") {
          return part.text || "";
        }
        return "";
      })
      .filter(Boolean)
      .join(" ");
  }
  return "";
}

function listFilesByMtime(root, filterFn, limit = 30) {
  if (!existsSync(root)) return [];
  const results = [];
  function walk(dir) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && filterFn(entry.name)) {
        try {
          results.push({ path: full, mtimeMs: statSync(full).mtimeMs, size: statSync(full).size });
        } catch {
          // Ignore disappeared file.
        }
      }
    }
  }
  walk(root);
  return results.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, limit);
}

function parseCodexSession(fileInfo, targetNormPath) {
  const head = readSlice(fileInfo.path, 0, Math.min(HEAD_READ_BYTES, fileInfo.size));
  const headLines = head.split(/\r?\n/).filter(Boolean);
  let matched = false;
  for (const line of headLines.slice(0, 10)) {
    try {
      const obj = JSON.parse(line);
      if (obj.type === "session_meta" && obj.payload) {
        const candidates = [
          obj.payload.cwd,
          ...(Array.isArray(obj.payload.runtime_workspace_roots) ? obj.payload.runtime_workspace_roots : []),
        ].filter(Boolean);
        if (candidates.some((p) => normalizePathForCompare(p) === targetNormPath)) {
          matched = true;
          break;
        }
        // Only reject once we actually parsed session_meta.
        if (candidates.length > 0) return null;
      }
      if (obj.cwd && normalizePathForCompare(obj.cwd) === targetNormPath) {
        matched = true;
        break;
      }
    } catch {
      // Ignore partial line.
    }
  }
  if (!matched) return null;

  const startOffset = Math.max(0, fileInfo.size - TAIL_READ_BYTES);
  const tail = readSlice(fileInfo.path, startOffset, fileInfo.size - startOffset);
  const lines = tail.split(/\r?\n/);
  if (startOffset > 0) lines.shift(); // Drop potentially truncated first line.

  const userMessages = [];
  const assistantMessages = [];
  let redactedCount = 0;

  for (const line of lines) {
    if (!line.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const role = obj.payload?.role || obj.message?.role || obj.role || null;
    const rawContent =
      obj.payload?.content ??
      obj.payload?.message ??
      obj.message?.content ??
      obj.content ??
      null;
    if (!role || !rawContent) continue;

    if (obj.type === "response_item" || obj.type === "event_msg" || obj.type === "message" || obj.role) {
      const cleaned = cleanMessageText(extractTextFromContent(rawContent));
      if (!cleaned) continue;
      const { text, redacted } = redactSnippet(cleaned);
      redactedCount += redacted;
      if (role === "user") userMessages.push(text);
      else if (role === "assistant") assistantMessages.push(text);
    }
  }

  return {
    source: "codex-session",
    mtimeMs: fileInfo.mtimeMs,
    userMessages: userMessages.slice(-MAX_MESSAGES_PER_ROLE),
    assistantMessages: assistantMessages.slice(-MAX_MESSAGES_PER_ROLE),
    redactedCount,
  };
}

function parseClaudeSession(fileInfo, targetNormPath) {
  const startOffset = Math.max(0, fileInfo.size - TAIL_READ_BYTES);
  const tail = readSlice(fileInfo.path, startOffset, fileInfo.size - startOffset);
  const lines = tail.split(/\r?\n/);
  if (startOffset > 0) lines.shift();

  let matchedCwd = false;
  const userMessages = [];
  const assistantMessages = [];
  let redactedCount = 0;

  for (const line of lines) {
    if (!line.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj.cwd && normalizePathForCompare(obj.cwd) === targetNormPath) {
      matchedCwd = true;
    }
    const role = obj.message?.role || obj.type;
    if (role !== "user" && role !== "assistant") continue;
    const cleaned = cleanMessageText(extractTextFromContent(obj.message?.content ?? obj.content));
    if (!cleaned) continue;
    const { text, redacted } = redactSnippet(cleaned);
    redactedCount += redacted;
    if (role === "user") userMessages.push(text);
    else assistantMessages.push(text);
  }

  if (!matchedCwd) return null;
  return {
    source: "claude-session",
    mtimeMs: fileInfo.mtimeMs,
    userMessages: userMessages.slice(-MAX_MESSAGES_PER_ROLE),
    assistantMessages: assistantMessages.slice(-MAX_MESSAGES_PER_ROLE),
    redactedCount,
  };
}

function countPathBoundaryMatches(text, normPath) {
  const escaped = normPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`${escaped}(?:/|\\\\|\"|'|$|\\s)`, "gi");
  const matches = text.match(re);
  return matches ? matches.length : 0;
}

function parseAntigravitySession(fileInfo, targetNormPath) {
  const head = readSlice(fileInfo.path, 0, Math.min(HEAD_READ_BYTES, fileInfo.size));
  const headLines = head.split(/\r?\n/).filter(Boolean);
  let matched = false;

  // 1. Explicit Active Workspaces block in a USER_INPUT record
  for (const line of headLines.slice(0, 5)) {
    try {
      const obj = JSON.parse(line);
      if (obj.type === "USER_INPUT" && typeof obj.content === "string" && /Active Workspaces:/i.test(obj.content)) {
        const wsBlock = obj.content.match(/Active Workspaces:\s*([\s\S]{0,600}?)(?:Command Working Directory|Files relating|$)/i)?.[1] || "";
        const wsNorm = wsBlock.replace(/\\\\/g, "/").replace(/\\/g, "/").toLowerCase();
        if (wsNorm.includes(targetNormPath)) {
          matched = true;
        } else {
          return null;
        }
        break;
      }
    } catch {
      // Ignore partial line.
    }
  }

  // 2. Otherwise inspect ONLY PLANNER_RESPONSE tool_calls (ignore GENERIC directory listings!)
  //    and match only if targetNormPath is the dominant repo referenced by the conversation.
  if (!matched) {
    const repoCounts = new Map();
    const fullScan = fileInfo.size <= 1024 * 1024
      ? readSlice(fileInfo.path, 0, fileInfo.size)
      : head + "\n" + readSlice(fileInfo.path, Math.max(0, fileInfo.size - TAIL_READ_BYTES), Math.min(TAIL_READ_BYTES, fileInfo.size));
    const parentNorm = targetNormPath.slice(0, Math.max(0, targetNormPath.lastIndexOf("/")));
    const siblingRegex = parentNorm
      ? new RegExp(`${parentNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/([a-z0-9._-]+)(?:/|\\\\|\"|'|$|\\s)`, "gi")
      : null;

    for (const line of fullScan.split(/\r?\n/)) {
      if (!line.trim() || !line.includes("tool_calls")) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }
      if (obj.type !== "PLANNER_RESPONSE" || !Array.isArray(obj.tool_calls)) continue;
      const callStr = JSON.stringify(obj.tool_calls).replace(/\\\\/g, "/").replace(/\\/g, "/").toLowerCase();
      if (siblingRegex) {
        siblingRegex.lastIndex = 0;
        let m;
        while ((m = siblingRegex.exec(callStr)) !== null) {
          const siblingPath = `${parentNorm}/${m[1].toLowerCase()}`;
          repoCounts.set(siblingPath, (repoCounts.get(siblingPath) || 0) + 1);
        }
      } else {
        const c = countPathBoundaryMatches(callStr, targetNormPath);
        if (c > 0) repoCounts.set(targetNormPath, (repoCounts.get(targetNormPath) || 0) + c);
      }
    }

    if (repoCounts.size === 0) return null;
    const sorted = [...repoCounts.entries()].sort((a, b) => b[1] - a[1]);
    const [topRepo, topCount] = sorted[0];
    if (topRepo !== targetNormPath || topCount < 2) return null;
    matched = true;
  }

  if (!matched) return null;

  const startOffset = Math.max(0, fileInfo.size - TAIL_READ_BYTES);
  const tail = readSlice(fileInfo.path, startOffset, fileInfo.size - startOffset);
  const lines = tail.split(/\r?\n/);
  if (startOffset > 0) lines.shift();

  const userMessages = [];
  const assistantMessages = [];
  let redactedCount = 0;

  for (const line of lines) {
    if (!line.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj.type === "USER_INPUT" && obj.source === "USER_EXPLICIT" && obj.content) {
      const cleaned = cleanMessageText(extractTextFromContent(obj.content));
      if (!cleaned) continue;
      const { text, redacted } = redactSnippet(cleaned);
      redactedCount += redacted;
      userMessages.push(text);
    } else if (obj.type === "PLANNER_RESPONSE" && obj.content) {
      const cleaned = cleanMessageText(extractTextFromContent(obj.content));
      if (!cleaned) continue;
      const { text, redacted } = redactSnippet(cleaned);
      redactedCount += redacted;
      assistantMessages.push(text);
    }
  }

  return {
    source: "antigravity-session",
    mtimeMs: fileInfo.mtimeMs,
    userMessages: userMessages.slice(-MAX_MESSAGES_PER_ROLE),
    assistantMessages: assistantMessages.slice(-MAX_MESSAGES_PER_ROLE),
    redactedCount,
  };
}

function listAntigravityTranscripts(brainRoot, limit = 40) {
  if (!existsSync(brainRoot)) return [];
  const results = [];
  let convs;
  try {
    convs = readdirSync(brainRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const conv of convs) {
    if (!conv.isDirectory()) continue;
    const tf = join(brainRoot, conv.name, ".system_generated", "logs", "transcript.jsonl");
    if (!existsSync(tf)) continue;
    try {
      const s = statSync(tf);
      results.push({ path: tf, mtimeMs: s.mtimeMs, size: s.size });
    } catch {
      // Ignore disappeared file.
    }
  }
  return results.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, limit);
}

/**
 * Strictly local-only, read-only session draft extractor.
 * Never returns raw JSONL, never persists session paths, always redacts secrets.
 */
export function extractLatestSessionDraft(repoPath, options = {}) {
  if (!repoPath) return null;
  const home = options.homeDir || homedir();
  const targetNormPath = normalizePathForCompare(repoPath);
  const candidates = [];

  const codexDir = join(home, ".codex", "sessions");
  for (const fileInfo of listFilesByMtime(codexDir, (name) => name.endsWith(".jsonl"), 30)) {
    const parsed = parseCodexSession(fileInfo, targetNormPath);
    if (parsed && (parsed.userMessages.length || parsed.assistantMessages.length)) {
      candidates.push(parsed);
      break;
    }
  }

  const claudeDir = join(home, ".claude", "projects");
  for (const fileInfo of listFilesByMtime(claudeDir, (name) => name.endsWith(".jsonl"), 30)) {
    const parsed = parseClaudeSession(fileInfo, targetNormPath);
    if (parsed && (parsed.userMessages.length || parsed.assistantMessages.length)) {
      candidates.push(parsed);
      break;
    }
  }

  const antiBrainDir = join(home, ".gemini", "antigravity", "brain");
  for (const fileInfo of listAntigravityTranscripts(antiBrainDir, 40)) {
    const parsed = parseAntigravitySession(fileInfo, targetNormPath);
    if (parsed && (parsed.userMessages.length || parsed.assistantMessages.length)) {
      candidates.push(parsed);
      break;
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const best = candidates[0];

  const lastUser = best.userMessages[best.userMessages.length - 1] || "";
  const lastAssistant = best.assistantMessages[best.assistantMessages.length - 1] || "";

  return {
    source: best.source,
    updatedAt: new Date(best.mtimeMs).toISOString(),
    goalDraft: lastUser,
    progressDraft: lastAssistant,
    recentUserMessages: best.userMessages,
    recentAssistantMessages: best.assistantMessages,
    redactedCount: best.redactedCount,
  };
}
