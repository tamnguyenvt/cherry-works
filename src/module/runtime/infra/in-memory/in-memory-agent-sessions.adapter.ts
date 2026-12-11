import type {
  AgentSessionEnd,
  ForRunningAgentSessions,
  ReportSessionActivity,
} from "../../app/port/out/running-agent-sessions.port.js";

/** How a session held in memory ends: its id is the twin's to give. */
export type HeldAgentSessionEnd = Omit<AgentSessionEnd, "sessionId">;

/**
 * An agent's working sessions held in memory: installed or not, as a test
 * says, each session doing what the test's `workSession` does with its
 * prompt — writing the files and the commits a real one would, and telling
 * what it does as a real one would — and ending as it answers, told the id of the session it resumes where it resumes one.
 * Each session started is `session-<n>`, counted from 1; every prompt is
 * kept, in order, the id of every session resumed, and every moment waited
 * for, each told to `passTime` at once in place of being waited for.
 */
export class InMemoryAgentSessions implements ForRunningAgentSessions {
  readonly prompts: string[] = [];
  readonly resumedSessionIds: string[] = [];
  readonly waitedUntilMoments: Date[] = [];
  #startedSessionCount = 0;

  constructor(
    private readonly workSession: (
      prompt: string,
      resumedSessionId: string | undefined,
      reportSessionActivity: ReportSessionActivity,
    ) => HeldAgentSessionEnd | Promise<HeldAgentSessionEnd>,
    private readonly isAgentCliInstalled: boolean = true,
    private readonly passTime: (usageRetryMoment: Date) => void = () => {},
  ) {}

  async isInstalled(): Promise<boolean> {
    return this.isAgentCliInstalled;
  }

  async runAgentSession(prompt: string, reportSessionActivity: ReportSessionActivity): Promise<AgentSessionEnd> {
    this.prompts.push(prompt);
    this.#startedSessionCount += 1;
    return {
      sessionId: `session-${this.#startedSessionCount}`,
      ...(await this.workSession(prompt, undefined, reportSessionActivity)),
    };
  }

  async waitForUsage(usageRetryMoment: Date): Promise<void> {
    this.waitedUntilMoments.push(usageRetryMoment);
    this.passTime(usageRetryMoment);
  }

  async resumeAgentSession(
    sessionId: string,
    prompt: string,
    reportSessionActivity: ReportSessionActivity,
  ): Promise<AgentSessionEnd> {
    this.prompts.push(prompt);
    this.resumedSessionIds.push(sessionId);
    return { sessionId, ...(await this.workSession(prompt, sessionId, reportSessionActivity)) };
  }
}
