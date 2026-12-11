import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { env as runningEnvironment } from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { FolderAddress, type FolderURL } from "#module/shared/module.js";
import {
  type AgentSessionEnd,
  FailedAgentCliFault,
  type ForRunningAgentSessions,
  type ReportSessionActivity,
} from "../../app/port/out/running-agent-sessions.port.js";
import { AgentCli } from "../agent-cli.base.js";

/** The longest step of a wait for the usage: a timer counts no time the
 *  machine sleeps, so the clock is read again at least this often. */
const MAX_WAIT_STEP_MS = 60_000;

/** The `result` message `claude -p` streams last, as far as it is read. */
interface StreamedResultMessage {
  readonly session_id?: unknown;
  readonly result?: unknown;
  readonly is_error?: unknown;
  readonly errors?: unknown;
}

/** One block of an `assistant` message streamed, as far as it is read. */
interface StreamedContentBlock {
  readonly type?: unknown;
  readonly text?: unknown;
  readonly name?: unknown;
  readonly input?: unknown;
}

/** The fields of a tool's input that say what it works on, the first one
 *  present named: a file, a command, a search, a page, or what it was asked. */
const TOOL_TARGET_FIELDS = ["file_path", "notebook_path", "command", "pattern", "path", "url", "query", "description"];

/** What a `rate_limit_event` streamed says of the developer's usage. */
interface StreamedRateLimitInfo {
  readonly status?: unknown;
  readonly resetsAt?: unknown;
}

/**
 * DRIVEN ADAPTER: Claude Code's own command line, `claude -p`, run in the
 * folder `cw work` runs in as one working session, on whatever `claude` is
 * signed in with.
 *
 * Every tool runs with no one asked (`bypassPermissions`); the repository's
 * own hooks still run, and a sensor refusing a call still refuses it, but
 * no sensor refuses a dangerous command: the session judges each itself, as
 * the charter it works under says. The
 * subagents a session starts in the background run inside its process, and
 * `claude -p` waits for them before it answers for as long as
 * `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` lets it, "0 to wait indefinitely", as
 * Claude Code's own command line says of it: so the session ends only once
 * every subagent it started has stopped (CORE-FR-249). Each session runs
 * under an id of its own, which resumes it once the usage it stopped for
 * comes back (CORE-FR-259).
 */
export class ClaudeSessions extends AgentCli implements ForRunningAgentSessions {
  readonly #repoFolder: FolderURL;

  constructor(
    /** The folder each session runs in: refused here unless it names a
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

  async runAgentSession(prompt: string, reportSessionActivity: ReportSessionActivity): Promise<AgentSessionEnd> {
    const sessionId = randomUUID();
    return this.#runClaudeSession(["--session-id", sessionId], sessionId, prompt, reportSessionActivity);
  }

  async waitForUsage(usageRetryMoment: Date): Promise<void> {
    // A long wait is waited in steps, the clock read again after each, so a
    // machine asleep meanwhile does not wait past the moment.
    for (
      let remainingMs = usageRetryMoment.getTime() - Date.now();
      remainingMs > 0;
      remainingMs = usageRetryMoment.getTime() - Date.now()
    )
      await new Promise((resolve) => setTimeout(resolve, Math.min(remainingMs, MAX_WAIT_STEP_MS)));
  }

  async resumeAgentSession(
    sessionId: string,
    prompt: string,
    reportSessionActivity: ReportSessionActivity,
  ): Promise<AgentSessionEnd> {
    return this.#runClaudeSession(["--resume", sessionId], sessionId, prompt, reportSessionActivity);
  }

  /**
   * One `claude -p` run on this prompt, started or resumed under this session
   * id, its stream read once it has stopped: the `result` message's text is
   * its last message; a session that ended in error after a
   * `rate_limit_event` saying `rejected` stopped because the usage ran out,
   * back at that event's `resetsAt`, in seconds, where it names one
   * (CORE-FR-259); a session resumed that `claude` holds none of says so in
   * its own words, "No conversation found with session ID". The
   * `rate_limit_event`, its `rate_limit_info.status` one of `allowed`,
   * `allowed_warning`, `rejected` and its `resetsAt` a whole number of
   * seconds, is as the message schema inside `claude` 2.1.239 declares it
   * and as a real session of it streamed it, `allowed`; `rejected` is not yet
   * seen from a real limit. The words for a session gone are those
   * `claude -p --resume` printed for an unknown id. Each `assistant`
   * message's blocks are told to `reportSessionActivity` as they come: a
   * `tool_use` by its `name` and what its `input` works on, a `text` by its
   * first line that is not blank.
   */
  async #runClaudeSession(
    sessionArgs: readonly string[],
    sessionId: string,
    prompt: string,
    reportSessionActivity: ReportSessionActivity,
  ): Promise<AgentSessionEnd> {
    // Each line is read as it comes, and only the last `result` message and
    // the last `rate_limit_event` are kept: a whole session's stream, every
    // tool result in it, is never held at once.
    let resultMessage: StreamedResultMessage | undefined;
    let rateLimitInfo: StreamedRateLimitInfo | undefined;
    const keepStreamedLine = (streamedLine: string) => {
      let streamedMessage: unknown;
      try {
        streamedMessage = JSON.parse(streamedLine);
      } catch {
        // A line that is no JSON is no message.
        return;
      }
      if (typeof streamedMessage !== "object" || streamedMessage === null) return;
      const { type: messageType } = streamedMessage as { type?: unknown };
      if (messageType === "assistant") {
        const { message: assistantMessage } = streamedMessage as { message?: { content?: unknown } };
        const contentBlocks = Array.isArray(assistantMessage?.content) ? assistantMessage.content : [];
        for (const { type: blockType, text, name, input } of contentBlocks as StreamedContentBlock[]) {
          if (blockType === "text" && typeof text === "string") {
            const firstTextLine = text.split("\n").find((textLine) => textLine.trim() !== "");
            if (firstTextLine !== undefined) reportSessionActivity(firstTextLine.trim());
          } else if (blockType === "tool_use" && typeof name === "string") {
            const toolInput = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
            const toolTargetText = TOOL_TARGET_FIELDS.map((targetField) => toolInput[targetField]).find(
              (targetValue): targetValue is string => typeof targetValue === "string" && targetValue.trim() !== "",
            );
            reportSessionActivity(
              toolTargetText === undefined ? name : `${name} ${toolTargetText.trim().split("\n")[0]}`,
            );
          }
        }
      } else if (messageType === "result") resultMessage = streamedMessage as StreamedResultMessage;
      else if (messageType === "rate_limit_event")
        rateLimitInfo = (streamedMessage as { rate_limit_info?: StreamedRateLimitInfo }).rate_limit_info;
    };
    const { exitCode, stderrText } = await new Promise<{ exitCode: number; stderrText: string }>((resolve, reject) => {
      const claudeProcess = spawn(
        "claude",
        ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "bypassPermissions", ...sessionArgs],
        {
          cwd: fileURLToPath(this.#repoFolder),
          env: { ...runningEnvironment, CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: "0" },
          stdio: ["pipe", "pipe", "pipe"],
        },
      );
      // The end of a line not yet whole.
      let streamedTailText = "";
      let stderrText = "";
      // A character cut between two chunks is joined whole again.
      claudeProcess.stdout.setEncoding("utf8");
      claudeProcess.stderr.setEncoding("utf8");
      claudeProcess.stdout.on("data", (stdoutChunk: string) => {
        const streamedLines = (streamedTailText + stdoutChunk).split("\n");
        streamedTailText = streamedLines.pop() ?? "";
        for (const streamedLine of streamedLines) keepStreamedLine(streamedLine);
      });
      claudeProcess.stderr.on("data", (stderrChunk) => (stderrText += stderrChunk));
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
      claudeProcess.on("close", (closeCode) => {
        keepStreamedLine(streamedTailText);
        resolve({ exitCode: closeCode ?? 1, stderrText });
      });
      // "claude" gone before it read the prompt is said by its status on
      // "close", or by "error" where it never started.
      claudeProcess.stdin.on("error", () => {});
      claudeProcess.stdin.end(prompt);
    });
    // Only a "result" text is an answer: anything else printed leaves its
    // status and error to stand for one.
    const resultText = typeof resultMessage?.result === "string" ? resultMessage.result : undefined;
    const isErrorEnd = exitCode !== 0 || resultMessage?.is_error === true;
    const isSessionGone = [stderrText, ...(Array.isArray(resultMessage?.errors) ? resultMessage.errors : [])].some(
      (errorText) => typeof errorText === "string" && errorText.includes("No conversation found with session ID"),
    );
    const usageResetSeconds = rateLimitInfo?.resetsAt;
    return {
      // The id the stream names, which a resume keeps unless forked.
      sessionId: typeof resultMessage?.session_id === "string" ? resultMessage.session_id : sessionId,
      lastMessageText:
        resultText ?? (exitCode === 0 ? "" : `"claude -p" stopped with status ${exitCode}: ${stderrText.trim()}`),
      ...(isErrorEnd ? { hasEndedInError: true } : {}),
      ...(isErrorEnd && !isSessionGone && rateLimitInfo?.status === "rejected"
        ? {
            usageLimit: typeof usageResetSeconds === "number" ? { resetsAt: new Date(usageResetSeconds * 1000) } : {},
          }
        : {}),
      ...(isSessionGone ? { isSessionGone } : {}),
    };
  }
}
