import type { ForCheckingAgentCli } from "./running-agent-cli.port.js";

/** What an adapter answering this port raises when the command line cannot be
 *  started, named again here so it names this port and nothing behind it. */
export { AdapterFault, FailedAgentCliFault } from "#module/shared/module.js";

/**
 * DRIVEN PORT — an agent's own command line, run headless in the repository
 * as a whole working session: one prompt handed over, every tool the session
 * reaches for run with no one asked, and the session answered once it has
 * stopped and every subagent it started has stopped (CORE-FR-248,
 * CORE-FR-249).
 */
export interface ForRunningAgentSessions extends ForCheckingAgentCli {
  /** One session run in the repository on this prompt, to its end. */
  runAgentSession(prompt: string): Promise<AgentSessionEnd>;
}

/** How one session ended, as the command line reports it. */
export interface AgentSessionEnd {
  /** The session's last message, or what the command line said of its error. */
  readonly lastMessageText: string;
}
