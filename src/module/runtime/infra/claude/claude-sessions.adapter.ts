import { execFile, spawn } from "node:child_process";
import { env as runningEnvironment } from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { FolderAddress, type FolderURL } from "#module/shared/module.js";
import {
  type AgentSessionEnd,
  FailedAgentCliFault,
  type ForRunningAgentSessions,
} from "../../app/port/out/running-agent-sessions.port.js";
import { AgentCli } from "../agent-cli.base.js";

/**
 * DRIVEN ADAPTER: Claude Code's own command line, `claude -p`, run in the
 * repository as one working session, on whatever `claude` is signed in with.
 *
 * Every tool runs with no one asked (`bypassPermissions`); the repository's
 * own hooks still run, and a sensor refusing a call still refuses it, but
 * no sensor refuses a dangerous command: the session judges each itself, as
 * the charter it works under says. The
 * subagents a session starts in the background run inside its process, and
 * `claude -p` waits for them before it answers for as long as
 * `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` lets it, "0 to wait indefinitely", as
 * Claude Code's own command line says of it: so the session ends only once
 * every subagent it started has stopped (CORE-FR-249).
 */
export class ClaudeSessions extends AgentCli implements ForRunningAgentSessions {
  readonly #repoFolder: FolderURL;

  constructor(
    /** The repository each session runs in: refused here unless it names a
     *  folder (SDK-FR-010). */
    repoFolder: URL,
  ) {
    super();
    this.#repoFolder = FolderAddress.parseFolderUrl(repoFolder);
  }

  async isInstalled(): Promise<boolean> {
    try {
      await promisify(execFile)("claude", ["--version"]);
      return true;
    } catch {
      return false;
    }
  }

  async runAgentSession(prompt: string): Promise<AgentSessionEnd> {
    const { exitCode, stdout, stderr } = await new Promise<{ exitCode: number; stdout: string; stderr: string }>(
      (resolve, reject) => {
        const claudeProcess = spawn(
          "claude",
          ["-p", "--output-format", "json", "--permission-mode", "bypassPermissions"],
          {
            cwd: fileURLToPath(this.#repoFolder),
            env: { ...runningEnvironment, CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: "0" },
            stdio: ["pipe", "pipe", "pipe"],
          },
        );
        let stdout = "";
        let stderr = "";
        // A character cut between two chunks is joined whole again.
        claudeProcess.stdout.setEncoding("utf8");
        claudeProcess.stderr.setEncoding("utf8");
        claudeProcess.stdout.on("data", (chunk) => (stdout += chunk));
        claudeProcess.stderr.on("data", (chunk) => (stderr += chunk));
        claudeProcess.on("error", (spawnError) =>
          reject(
            new FailedAgentCliFault(
              `"claude" could not be started: ${spawnError.message}`,
              'Check that "claude" runs here.',
              {
                internal: false,
                cause: spawnError,
              },
            ),
          ),
        );
        claudeProcess.on("close", (closeCode) => resolve({ exitCode: closeCode ?? 1, stdout, stderr }));
        // "claude" gone before it read the prompt is said by its status on
        // "close", or by "error" where it never started.
        claudeProcess.stdin.on("error", () => {});
        claudeProcess.stdin.end(prompt);
      },
    );
    let printedJson: unknown = {};
    try {
      printedJson = JSON.parse(stdout);
    } catch {
      // What it printed is no answer: its error stands for one.
    }
    // Only an object with a "result" text is an answer: anything else printed
    // leaves its status and error to stand for one.
    const resultText =
      typeof printedJson === "object" &&
      printedJson !== null &&
      typeof (printedJson as { result?: unknown }).result === "string"
        ? (printedJson as { result: string }).result
        : undefined;
    return {
      lastMessageText:
        resultText ?? (exitCode === 0 ? "" : `"claude -p" stopped with status ${exitCode}: ${stderr.trim()}`),
    };
  }
}
