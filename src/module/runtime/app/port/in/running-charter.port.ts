import type { AgentProviderName } from "../../../../charter/module.js";
import type { FaultDTOs } from "../../../../shared/module.js";
import type { RuntimeDTOs } from "./runtime.dto.js";

/** What a repository configured itself with that runtime runs by, handed by
 *  whoever composes it, which keeps it (CORE-FR-231). */
export interface RuntimeSettings {
  /** Which agents the repository chose: what an evaluation picks its
   *  agent among (EVAL-FR-036). */
  readonly agents: readonly string[];
  /** How long `cw work` waits before trying a session again where the usage
   *  ran out naming no time it comes back, or a time already past: a whole
   *  number of milliseconds above 0 and at most a day; 15 minutes where none
   *  is given (CORE-FR-259). */
  readonly usageRetryIntervalMs?: number | undefined;
}

/**
 * DRIVER PORT — running what the charter built: the sensors of a signal, the
 * calls forwarded to the mcp origins, the evaluations against the real agent
 * and their log, the main context counted exactly, and the agents' sessions
 * kept on this machine (CORE-FR-222). What it needs of the charter it asks
 * charter's applications, in DTOs (CORE-FR-229).
 *
 * Every answer is a DTO, told apart from the others it may be by its `type`;
 * whatever stops an operation is among them, a `FaultDTOs.Fault`, and never
 * thrown (SDK-FR-004, SDK-FR-017, SDK-FR-018).
 */
export interface ForRunningCharter {
  /** The sensors of one signal, run as one hook, each to its end whatever the
   *  others do (CORE-FR-176 – CORE-FR-179), for the agent named, or for none
   *  named: the engine assumes none (CORE-FR-233). */
  runSensors(
    signal: string,
    stdin: string,
    agentProviderName: AgentProviderName | undefined,
  ): Promise<RuntimeDTOs.SensorRunOutcome | FaultDTOs.Fault>;

  /** One call forwarded to the mcp origin serving it, reached for this call
   *  alone and let go once it has answered (EVAL-FR-031, FR-154). */
  callTool(
    servedToolName: string,
    toolArguments: Readonly<Record<string, unknown>>,
  ): Promise<RuntimeDTOs.ToolAnswer | FaultDTOs.Fault>;

  /** What the agent named is sent of the charter when a session opens,
   *  counted exactly by its own command line, beside its estimate, and
   *  whether the two totals are further apart than EVAL-SC-002 allows
   *  (EVAL-FR-004). Refused for an agent it cannot count through, one the
   *  repository did not choose, or one whose command line is not
   *  installed. */
  countMainContext(
    agentProviderName: AgentProviderName,
  ): Promise<RuntimeDTOs.MainContext | FaultDTOs.FaultsByFile | FaultDTOs.Fault>;

  /**
   * The agent named, which the repository must have chosen, or the one agent
   * it chose; where it chose several and none is named, the driver picks one
   * before anything runs.
   *
   * Every case kept beside the charter as the store holds it now, committed or
   * not, each handed once to promptfoo, which puts it to the agent, run
   * headless in a worktree of the last commit kept under the log with the
   * charter as it stands built into it, and grades it; and
   * how each came out (EVAL-FR-020). promptfoo is installed first where it is
   * not on the machine yet, saying so (EVAL-FR-032). Every worktree is removed,
   * and the working tree is left as it was (EVAL-FR-021). A charter with an
   * error, an evaluation file that does not read, and a case naming what the
   * charter does not hold are given back as faults, with no case run
   * (EVAL-FR-026). Every charter's cases, or the named charter's alone, each at
   * the repository's root; a charter named that the charter does not hold is
   * refused naming those it does, and nothing runs (VENDOR-FR-025,
   * VENDOR-FR-026).
   */
  evaluateCharter(
    namedAgentProviderName?: string,
    charterName?: string,
  ): Promise<RuntimeDTOs.EvalRunReport | FaultDTOs.FaultsByFile | FaultDTOs.Fault>;

  /** What promptfoo logged of an evaluation, the last one where no log is
   *  named, read back. */
  analyzeEvalLog(logFilePath?: string): Promise<RuntimeDTOs.EvalLogAnalysis | FaultDTOs.Fault>;

  /**
   * The sessions kept, summed up by day and by session, in tokens, over the
   * days from `since` to `until`, both counted in and each `YYYY-MM-DD`: the
   * last 31 days where neither is given (EVAL-FR-030). No session kept is an
   * answer rather than a failure.
   */
  summarizeSessions(since?: string, until?: string): Promise<RuntimeDTOs.SessionReviewOutcome | FaultDTOs.Fault>;

  /**
   * Every story of the plan at this path from the repository worked to the
   * end, one fresh session of Claude Code per story, in the plan's order, each
   * the first not done whose dependencies are: given that story to implement
   * and then finish, asking no one (CORE-FR-248, CORE-FR-251). A session is
   * over once it and every subagent it started have stopped; only then is its
   * story checked done — marked `Done` by its spec, its evidence in the plan,
   * and a commit naming it landed, since the run started, on the branch the
   * run started on (CORE-FR-249, CORE-FR-250). A story not done, Claude Code
   * or git failing, or the plan left unreadable stops the run there
   * (CORE-FR-252). Refused, with no session started, where the plan does not
   * read, Claude Code is not installed, the charter holds no `/sdd-implement`
   * or no `/sdd-finish`, no branch is checked out, or stories are not done and
   * none is ready (CORE-FR-254); a charter with faults is answered with them.
   */
  runPlanStories(planPath: string): Promise<RuntimeDTOs.WorkRunReport | FaultDTOs.FaultsByFile | FaultDTOs.Fault>;
}
