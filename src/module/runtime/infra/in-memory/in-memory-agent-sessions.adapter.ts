import type { AgentSessionEnd, ForRunningAgentSessions } from "../../app/port/out/running-agent-sessions.port.js";

/**
 * An agent's working sessions held in memory: installed or not, as a test
 * says, each session doing what the test's `workSession` does with its
 * prompt — writing the files and the commits a real one would — and ending as
 * it answers. Every prompt is kept, in order.
 */
export class InMemoryAgentSessions implements ForRunningAgentSessions {
  readonly prompts: string[] = [];

  constructor(
    private readonly workSession: (prompt: string) => AgentSessionEnd | Promise<AgentSessionEnd>,
    private readonly isAgentCliInstalled: boolean = true,
  ) {}

  async isInstalled(): Promise<boolean> {
    return this.isAgentCliInstalled;
  }

  async runAgentSession(prompt: string): Promise<AgentSessionEnd> {
    this.prompts.push(prompt);
    return this.workSession(prompt);
  }
}
