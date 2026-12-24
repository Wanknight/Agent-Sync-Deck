import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const CANDIDATE_FILES = [
  "HANDOFF.md",
  "handoff.md",
  join("docs", "HANDOFF.md"),
  join("docs", "handoff.md"),
];

function extractListSection(lines, headingRegex) {
  const start = lines.findIndex((line) => headingRegex.test(line.trim()));
  if (start === -1) return [];
  const items = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (/^#{1,4}\s+/.test(trimmed)) break;
    if (/^[-*]\s+/.test(trimmed)) {
      items.push(trimmed.replace(/^[-*]\s+/, "").trim());
    } else if (/^\d+\.\s+/.test(trimmed)) {
      items.push(trimmed.replace(/^\d+\.\s+/, "").trim());
    } else if (trimmed && items.length === 0) {
      items.push(trimmed);
    }
  }
  return items.filter(Boolean);
}

function extractInlineOrSectionText(lines, labelRegex, headingRegex) {
  const inline = lines.find((line) => labelRegex.test(line.trim()));
  if (inline) {
    return inline.trim().replace(labelRegex, "").trim();
  }
  const section = extractListSection(lines, headingRegex);
  return section.join("；");
}

export function findLatestHandoffFile(repoPath) {
  const candidates = [];

  const handoffDir = join(repoPath, ".agent-deck", "handoffs");
  if (existsSync(handoffDir)) {
    try {
      for (const name of readdirSync(handoffDir)) {
        if (name.toLowerCase().endsWith(".md")) {
          candidates.push(join(handoffDir, name));
        }
      }
    } catch {
      // Ignore unreadable handoff directory.
    }
  }

  for (const rel of CANDIDATE_FILES) {
    const full = join(repoPath, rel);
    if (existsSync(full)) candidates.push(full);
  }

  if (candidates.length === 0) return null;
  candidates.sort();
  return candidates[candidates.length - 1];
}

export function parseHandoffMarkdown(rawText, sourceRelPath = "HANDOFF.md") {
  const lines = String(rawText || "").replace(/^\uFEFF/, "").split(/\r?\n/);
  const headingLine = lines.find((line) => /^#\s+/.test(line.trim()));
  const title = headingLine ? headingLine.trim().replace(/^#\s+/, "").trim() : "";

  const goal = extractInlineOrSectionText(
    lines,
    /^(?:[-*]\s*)?(?:goal|目标|任务目标)\s*[:：]\s*/i,
    /^#{1,4}\s*(?:goal|目标|任务目标)/i,
  );
  const progress = extractInlineOrSectionText(
    lines,
    /^(?:[-*]\s*)?(?:progress|status|进度|当前进度|现状)\s*[:：]\s*/i,
    /^#{1,4}\s*(?:progress|status|进度|当前进度|现状|已完成)/i,
  );
  const nextAction = extractInlineOrSectionText(
    lines,
    /^(?:[-*]\s*)?(?:next(?:\s+action|\s+steps?)?|下一步|待办)\s*[:：]\s*/i,
    /^#{1,4}\s*(?:next(?:\s+action|\s+steps?)?|下一步|待办)/i,
  );
  const decisions = extractListSection(lines, /^#{1,4}\s*(?:decisions?|关键决策|决策)/i);
  const blockers = extractListSection(lines, /^#{1,4}\s*(?:blockers?|risks?|阻塞|阻塞项|风险)/i);

  return {
    source: sourceRelPath.replace(/\\/g, "/"),
    title,
    goal,
    progress,
    decisions,
    blockers,
    nextAction,
    hasStructuredContent: Boolean(goal || progress || nextAction || decisions.length || blockers.length),
  };
}

export function loadProjectHandoff(repoPath) {
  const filePath = findLatestHandoffFile(repoPath);
  if (!filePath) return null;
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = parseHandoffMarkdown(raw, relative(repoPath, filePath));
    return parsed.hasStructuredContent || parsed.title ? parsed : null;
  } catch {
    return null;
  }
}
