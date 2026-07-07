import { exec } from "node:child_process";
import { promisify } from "node:util";

const execAsync = promisify(exec);

function createEmptySummary() {
  return {
    total: 0,
    planned: 0,
    executed: 0,
    succeeded: 0,
    failed: 0,
    verified: 0,
    verifyFailed: 0,
    skipped: 0,
  };
}

function canAutoExecute(step) {
  return (
    step.status === "missing" &&
    step.capabilityType === "installable" &&
    step.executionClass === "auto-safe" &&
    Boolean(step.command)
  );
}

function skipReason(step, approved) {
  if (!approved) return "Skipped because batch approval was not granted.";
  if (step.status !== "missing") return `Skipped because status ${step.status} is not executable.`;
  if (step.capabilityType !== "installable") return `Skipped because capability type ${step.capabilityType} is not auto-executable.`;
  if (step.executionClass !== "auto-safe") return `Skipped because execution class ${step.executionClass} requires separate handling.`;
  if (!step.command) return "Skipped because no install command is available.";
  return "Skipped.";
}

async function defaultRunCommand(command) {
  try {
    const { stdout, stderr } = await execAsync(command, {
      windowsHide: true,
      timeout: 10 * 60 * 1000,
    });
    return { exitCode: 0, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (error) {
    return {
      exitCode: typeof error.code === "number" ? error.code : 1,
      stdout: String(error.stdout || "").trim(),
      stderr: String(error.stderr || error.message || "").trim(),
    };
  }
}

export async function createInstallRun(plan, options = {}) {
  const approved = Boolean(options.approved);
  const execute = Boolean(options.execute);
  const now = options.now || (() => new Date().toISOString());
  const runCommand = options.runCommand || defaultRunCommand;
  const summary = createEmptySummary();
  const steps = [];

  for (const step of plan?.steps || []) {
    summary.total += 1;
    if (!approved || !canAutoExecute(step)) {
      summary.skipped += 1;
      steps.push({
        id: step.id,
        label: step.label,
        command: step.command || null,
        status: "skipped",
        reason: skipReason(step, approved),
      });
      continue;
    }

    if (!execute) {
      summary.planned += 1;
      steps.push({
        id: step.id,
        label: step.label,
        command: step.command,
        status: "planned",
        reason: "Dry run only; command was not executed.",
      });
      continue;
    }

    summary.executed += 1;
    const startedAt = now();
    const result = await runCommand(step.command, step);
    const finishedAt = now();
    const succeeded = result.exitCode === 0;
    let verify = null;
    if (succeeded && step.verifyCommand?.command) {
      verify = await runCommand(step.verifyCommand.command, { ...step, verify: true });
    }
    const verified = verify ? verify.exitCode === 0 : null;
    if (!succeeded) {
      summary.failed += 1;
    } else if (verified === false) {
      summary.verifyFailed += 1;
    } else {
      summary.succeeded += 1;
      if (verified === true) summary.verified += 1;
    }
    steps.push({
      id: step.id,
      label: step.label,
      command: step.command,
      status: !succeeded ? "failed" : verified === false ? "verify-failed" : "succeeded",
      exitCode: result.exitCode,
      stdout: result.stdout || "",
      stderr: result.stderr || "",
      verified,
      verifyCommand: step.verifyCommand?.command || null,
      verifyExitCode: verify?.exitCode ?? null,
      verifyStdout: verify?.stdout || "",
      verifyStderr: verify?.stderr || "",
      startedAt,
      finishedAt,
    });
  }

  return {
    generatedAt: now(),
    mode: "install-run",
    approved,
    execute,
    summary,
    steps,
  };
}
