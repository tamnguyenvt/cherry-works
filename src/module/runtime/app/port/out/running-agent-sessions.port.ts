import type { ForCheckingAgentCli } from "./running-agent-cli.port.js";

/** What an adapter answering this port raises when the command line cannot be
 *  started, named again here so it names this port and nothing behind it. */
export { AdapterFault, FailedAgentCliFault } from "#module/shared/module.js";

/**
 * DRIVEN PORT — an agent's own command line, run headless in the folder
 * `cw work` runs in as a whole working session: one prompt handed over as
 * written, every tool the session reaches for run with no one asked, and the
 * session answered once it has stopped and every subagent it started has
 * stopped (CORE-FR-248, CORE-FR-249, CORE-FR-255); a session stopped for the
 * usage waited out and resumed by its id (CORE-FR-259).
 */
export interface ForRunningAgentSessions extends ForCheckingAgentCli {
  /** One fresh session run in the repository on this prompt, to its end,
   *  each tool it calls and each text it writes told to
   *  `reportSessionActivity` as it comes. */
  runAgentSession(prompt: string, reportSessionActivity: ReportSessionActivity): Promise<AgentSessionEnd>;
  /** Answered once this moment has come, however far off it is, at once
   *  where it is past: the usage a session stopped for waited out. */
  waitForUsage(usageRetryMoment: Date): Promise<void>;
  /** The session of this id run on again, on this prompt, to its end, told
   *  as it goes as a fresh one is. */
  resumeAgentSession(
    sessionId: string,
    prompt: string,
    reportSessionActivity: ReportSessionActivity,
  ): Promise<AgentSessionEnd>;
}

/** Told one line as a session works: a tool it calls, by its name and what it
 *  works on, or the first line of a text it writes. */
export type ReportSessionActivity = (sessionActivityText: string) => void;

/** How one session ended, as the command line reports it. */
export interface AgentSessionEnd {
  /** What it is resumed by. */
  readonly sessionId: string;
  /** The session's last message, or what the command line said of its error. */
  readonly lastMessageText: string;
  /** Where the command line said the session ended in error (CORE-FR-255). */
  readonly hasEndedInError?: boolean;
  /** Where it stopped because the developer's usage ran out: when the usage
   *  comes back, where the limit named it (CORE-FR-259). */
  readonly usageLimit?: UsageLimit;
  /** Where it was asked to go on, and the command line holds no session of
   *  that id to resume. */
  readonly isSessionGone?: boolean;
}

/** The developer's usage run out, as the command line said it. */
export interface UsageLimit {
  /** When it comes back; none where the limit named no time. */
  readonly resetsAt?: Date;
}
