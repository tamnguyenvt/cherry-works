import type { CharterDTOs, ForAuthoringCharter, ForBuildingCharter } from "../../charter/module.js";
import {
  AgentProvider,
  type AgentProviderName,
  ApplicationService,
  type FaultDTOs,
  type ForCallingMcpServers,
  type ForReadingFiles,
  type ForReportingProgress,
  type ForTellingTime,
  UnauthorizedMcpFault,
} from "../../shared/module.js";
import { MainContextCount, MainContextLoadCount } from "../domain/models/context/main-context-count.js";
import { EvalCaseReport, EvalRunReport } from "../domain/models/eval/eval-run-report.js";
import {
  MissingAgentCliFault,
  MissingEstimateFault,
  MissingMcpServersFault,
  MissingPlanFault,
  RefusedMcpCredentialFault,
  UnchosenExactCountAgentFault,
  UnknownToolFault,
  UnreadablePlanFault,
  UnsupportedExactCountFault,
} from "../domain/models/runtime.fault.js";
import { SensorAnswer, SensorAnswers } from "../domain/models/sensor/sensor-answer.js";
import { SessionAnalysisFactory } from "../domain/models/session/session-analysis.factory.js";
import type { SessionAnalysisSummary } from "../domain/models/session/session-analysis-summary.js";
import { SessionSpanFactory } from "../domain/models/session/session-span.factory.js";
import { UsageRetryPolicy } from "../domain/models/work/usage-retry-policy.js";
import { WorkPlanFactory } from "../domain/models/work/work-plan.factory.js";
import { WorkPlan } from "../domain/models/work/work-plan.js";
import { WorkRun } from "../domain/models/work/work-run.js";
import { EvaluationAgentService } from "../domain/services/evaluation-agent.service.js";
import type { ForRunningCharter, RuntimeSettings } from "./port/in/running-charter.port.js";
import { RuntimeDTOs } from "./port/in/runtime.dto.js";
import type { ForKeepingWorktrees } from "./port/out/keeping-worktrees.port.js";
import type { ForLoadingSessionAnalysis } from "./port/out/loading-session-analysis.port.js";
import { type ForLoadingWorkPlans, type RawWorkPlan, UnreadableFileFault } from "./port/out/loading-work-plans.port.js";
import type { ForCheckingAgentCli, ForRunningAgentCli, PromptUsage } from "./port/out/running-agent-cli.port.js";
import {
  AdapterFault,
  type AgentSessionEnd,
  type ForRunningAgentSessions,
} from "./port/out/running-agent-sessions.port.js";
import type { ForRunningPromptfoo, PromptfooAssertion } from "./port/out/running-promptfoo.port.js";
import type { ForRunningShellCommands } from "./port/out/running-shell-commands.port.js";

/** How long one mcp origin has to answer when the server starts (FR-154). */
const CONNECT_TIMEOUT_MS = 10_000;

/** The most lines of what a `cw work` session does shown at once, under the
 *  line of its story or prompt: the last ones. */
const SESSION_ACTIVITY_MAX_LINES = 20;

/**
 * APPLICATION SERVICE — running what the charter built: the sensors of a
 * signal, the calls forwarded to the mcp origins, the evaluations and their
 * log, the main context counted exactly, and the agents' sessions
 * (CORE-FR-222).
 *
 * What it needs of the charter — the commands of a signal, the tools the mcp
 * origins declare, a token to one, a build into a working copy, what an agent
 * is sent when a session opens, the evaluation cases — it asks charter's
 * applications, in DTOs, and holds no model of the charter's (CORE-FR-229).
 * Which agents the repository chose, and where its sessions are kept,
 * it is handed when it is composed (CORE-FR-231).
 */
export class RunningCharter extends ApplicationService implements ForRunningCharter {
  readonly #charterAuthoringApp: Pick<ForAuthoringCharter, "getAccessToken" | "listEvalSuites">;
  readonly #charterBuildingApp: ForBuildingCharter;
  readonly #fileReader: ForReadingFiles;
  readonly #agentCliByProvider: Readonly<Partial<Record<AgentProviderName, ForCheckingAgentCli | ForRunningAgentCli>>>;
  readonly #shell: ForRunningShellCommands;
  readonly #worktreeKeeper: ForKeepingWorktrees;
  readonly #promptfooRunner: ForRunningPromptfoo;
  readonly #agentSessionRunner: ForRunningAgentSessions;
  readonly #workPlanRepository: ForLoadingWorkPlans;
  readonly #sessionAnalysisRepository: ForLoadingSessionAnalysis;
  readonly #clock: ForTellingTime;
  readonly #runtimeSettings: RuntimeSettings;
  readonly #mcpServerCaller: ForCallingMcpServers | undefined;

  constructor(
    /** Charter authoring's application: the developer's token to an mcp
     *  origin, renewed where it has expired, and the evaluation files kept. */
    charterAuthoringApp: Pick<ForAuthoringCharter, "getAccessToken" | "listEvalSuites">,
    /** Charter projecting's application: what the last build laid, a build
     *  into a working copy, and the evaluation cases. */
    charterBuildingApp: ForBuildingCharter,
    /** What the evaluations' working copies a run stopped halfway left are
     *  listed with. */
    fileReader: ForReadingFiles,
    /** Each agent's own command line: what a main context is counted exactly
     *  by where it can be asked (EVAL-FR-004), and, asked only whether it is
     *  installed, what promptfoo runs the agent through. */
    agentCliByProvider: Readonly<Partial<Record<AgentProviderName, ForCheckingAgentCli | ForRunningAgentCli>>>,
    /** What runs each sensor's command in the repository's root
     *  (CORE-FR-176). */
    shell: ForRunningShellCommands,
    /** What adds a working copy of the last commit for an evaluation, and
     *  removes it. */
    worktreeKeeper: ForKeepingWorktrees,
    /** What runs and grades every evaluation case (EVAL-FR-020). */
    promptfooRunner: ForRunningPromptfoo,
    /** Claude Code's own command line, run as a whole working session per
     *  story of a plan worked, or for one prompt (CORE-FR-248,
     *  CORE-FR-255). */
    agentSessionRunner: ForRunningAgentSessions,
    /** Where the plans `cw work` works are read (CORE-FR-250). */
    workPlanRepository: ForLoadingWorkPlans,
    /** Where the logs of the sessions kept on this machine are read: where
     *  this repository and the developer's home are is its alone (CORE-FR-218). */
    sessionAnalysisRepository: ForLoadingSessionAnalysis,
    /** What today is, which the span of the sessions is the last 31 days to
     *  when none is named (EVAL-FR-030). */
    clock: ForTellingTime,
    /** Which agents the repository chose, and where its sessions are
     *  kept, as whoever composes this keeps them (CORE-FR-231). */
    runtimeSettings: RuntimeSettings,
    /** Where an internal fault is logged for whoever runs the system, before
     *  the caller is answered in the system's own words (SDK-FR-017). */
    progressReporter: ForReportingProgress,
    /** The mcp origins' MCP servers, what a call is forwarded through (FR-154). */
    mcpServerCaller?: ForCallingMcpServers,
  ) {
    super(progressReporter);
    this.#charterAuthoringApp = charterAuthoringApp;
    this.#charterBuildingApp = charterBuildingApp;
    this.#fileReader = fileReader;
    this.#agentCliByProvider = agentCliByProvider;
    this.#shell = shell;
    this.#worktreeKeeper = worktreeKeeper;
    this.#promptfooRunner = promptfooRunner;
    this.#agentSessionRunner = agentSessionRunner;
    this.#workPlanRepository = workPlanRepository;
    this.#sessionAnalysisRepository = sessionAnalysisRepository;
    this.#clock = clock;
    this.#runtimeSettings = runtimeSettings;
    this.#mcpServerCaller = mcpServerCaller;
  }

  async runSensors(
    signal: string,
    stdin: string,
    agentProviderName: AgentProviderName | undefined,
  ): Promise<RuntimeDTOs.SensorRunOutcome | FaultDTOs.Fault> {
    return this.answerWithFaultDTO("RunningCharter.runSensors", async () => {
      const { commands } = this.answeredDTOOf(
        await this.#charterBuildingApp.listSensorCommands(signal, agentProviderName),
      ).data;
      // Each runs to its end whatever the others do: one failing stops none.
      const sensorAnswers = await Promise.all(
        commands.map(async (command) => {
          const { exitCode, stdout, stderr } = await this.#shell.runShellCommand(command, "", stdin);
          return new SensorAnswer(exitCode, stdout, stderr);
        }),
      );
      const signalAnswer = new SensorAnswers(signal, sensorAnswers).signalAnswer;
      return RuntimeDTOs.SensorRunOutcome.of({
        exitCode: signalAnswer.exitCode,
        answer: signalAnswer.stdout,
        problem: signalAnswer.stderr,
      });
    });
  }

  /**
   * One call forwarded to the mcp origin serving it, reached for this call
   * alone and let go once it has answered (EVAL-FR-031). What it keeps goes to
   * the credential store, so nothing it does can change the repository
   * (FR-149).
   */
  async callTool(
    servedToolName: string,
    toolArguments: Readonly<Record<string, unknown>>,
  ): Promise<RuntimeDTOs.ToolAnswer | FaultDTOs.Fault> {
    return this.answerWithFaultDTO("RunningCharter.callTool", async () => {
      const mcpServerCaller = this.#mcpServerCaller;
      if (mcpServerCaller === undefined)
        throw new MissingMcpServersFault(
          "This engine was set up with no way to reach an mcp origin.",
          "Set it up with the MCP servers.",
        );
      const declaredTool = this.answeredDTOOf(await this.#charterBuildingApp.listDeclaredTools()).data.tools.find(
        ({ data: { servedName } }) => servedName === servedToolName,
      );
      if (declaredTool === undefined)
        throw new UnknownToolFault(`"${servedToolName}" is not a tool this server serves.`, "Call one it listed.", {
          internal: false,
        });

      const { origin, mcpId, tool } = declaredTool.data;
      const createCredentialRefusedFault = () =>
        new RefusedMcpCredentialFault(
          `${origin.address} refused your credential.`,
          `Run "cw mcp auth ${mcpId}" at a terminal to sign in there again.`,
          { internal: false },
        );
      const loadAccessToken = async (isRefused: boolean) =>
        this.answeredDTOOf(
          await this.#charterAuthoringApp.getAccessToken(
            { address: origin.address, ...(origin.endpoint === undefined ? {} : { endpoint: origin.endpoint }), mcpId },
            isRefused,
          ),
        ).data.accessToken;
      // A local command was handed its token when it started; only an mcp origin at an
      // endpoint is sent one with each call, renewed first where it has expired.
      const loadCallAccessToken = (isRefused: boolean) =>
        origin.endpoint === undefined ? Promise.resolve(undefined) : loadAccessToken(isRefused);
      try {
        const connectToken = origin.auth.length > 0 ? await loadAccessToken(false) : undefined;
        const connection = await mcpServerCaller.connectServer(
          {
            address: origin.address,
            ...(origin.endpoint === undefined ? {} : { endpoint: origin.endpoint }),
            ...(origin.command === undefined
              ? {}
              : {
                  command: {
                    command: origin.command.command,
                    args: origin.command.args,
                    ...(origin.command.tokenEnv === undefined ? {} : { tokenEnv: origin.command.tokenEnv }),
                  },
                }),
          },
          connectToken,
          CONNECT_TIMEOUT_MS,
        );
        try {
          return RuntimeDTOs.ToolAnswer.of(
            await connection.callTool(tool, toolArguments, await loadCallAccessToken(false)),
          );
        } catch (raisedValue) {
          if (!(raisedValue instanceof UnauthorizedMcpFault)) throw raisedValue;
          // Refused once: renewed and tried again. A second refusal is the
          // developer's to sign in again.
          const renewedToken = await loadCallAccessToken(true);
          if (renewedToken === undefined) throw createCredentialRefusedFault();
          return RuntimeDTOs.ToolAnswer.of(await connection.callTool(tool, toolArguments, renewedToken));
        } finally {
          await connection.closeConnection();
        }
      } catch (raisedValue) {
        if (raisedValue instanceof UnauthorizedMcpFault) throw createCredentialRefusedFault();
        throw raisedValue;
      }
    });
  }

  /**
   * Every text the agent named is sent when a session opens is run as a
   * prompt, and so is a prompt of next to nothing; what the model was sent for
   * the text past what it was sent for that is the text's count, the command
   * line's own instructions taken away. Each is put beside its estimate, and
   * the domain says whether the totals are further apart than EVAL-SC-002
   * allows (EVAL-FR-004). Refused before anything runs where the agent cannot
   * be counted through, the repository did not choose, or has no command line
   * installed.
   */
  async countMainContext(
    agentProviderName: AgentProviderName,
  ): Promise<RuntimeDTOs.MainContext | FaultDTOs.FaultsByFile | FaultDTOs.Fault> {
    return this.answerWithFaultDTO("RunningCharter.countMainContext", async () => {
      const agentCli = this.#agentCliByProvider[agentProviderName];
      if (agentCli === undefined || !("askAgent" in agentCli))
        throw new UnsupportedExactCountFault(
          `Counting exactly is not supported for ${agentProviderName} yet.`,
          'Run "cw context" with no agent named: the estimate needs nothing.',
          { internal: false },
        );
      const mainContextTextsAnswer = await this.#charterBuildingApp.readMainContextTexts();
      if (mainContextTextsAnswer.type === "FaultsByFile") return mainContextTextsAnswer;
      const agentTexts = this.answeredDTOOf(mainContextTextsAnswer).data.agents.find(
        ({ agent }) => agent === agentProviderName,
      );
      if (agentTexts === undefined)
        throw new UnchosenExactCountAgentFault(
          `The repository did not choose ${agentProviderName}, so there is nothing of it to count.`,
          `Run "cw init" and choose ${agentProviderName}, or name an agent it chose; or run "cw context" with no agent named: the estimate needs nothing.`,
          { internal: false },
        );
      if (!(await agentCli.isInstalled()))
        throw new MissingAgentCliFault(
          `Counting exactly runs ${agentProviderName}'s own command line, and it is not installed here.`,
          'Run "cw context" with no agent named: the estimate needs nothing.',
          { internal: false },
        );
      const mainContextsAnswer = await this.#charterBuildingApp.predictMainContext();
      if (mainContextsAnswer.type === "FaultsByFile") return mainContextsAnswer;
      const estimatedContext = this.answeredDTOOf(mainContextsAnswer).data.contexts.find(
        ({ data: { agent } }) => agent === agentProviderName,
      );
      const estimatedTokensByLoadKey = new Map(
        [...(estimatedContext?.data.sessionLoads ?? []), ...(estimatedContext?.data.fileLoads ?? [])].map(
          ({ data: { kind, id, tokens } }) => [`${kind} ${id}`, tokens],
        ),
      );
      const ownTokens = this.#countAnswerTokens((await agentCli.askAgent(".")).usage);
      // One headless run at a time: each is a paid call, and a provider
      // refusing a burst would lose the count and what it spent.
      const mainContextLoadCounts: MainContextLoadCount[] = [];
      for (const { id, kind, text, globs } of agentTexts.texts) {
        const estimatedTokenCount = estimatedTokensByLoadKey.get(`${kind} ${id}`);
        if (estimatedTokenCount === undefined)
          throw new MissingEstimateFault(
            `The estimate of ${agentProviderName}'s main context holds no ${kind} ${id}, which it counts exactly.`,
            "This is cw's own fault: report it.",
            { internal: true },
          );
        mainContextLoadCounts.push(
          new MainContextLoadCount(
            id,
            kind,
            Math.max(0, this.#countAnswerTokens((await agentCli.askAgent(text)).usage) - ownTokens),
            estimatedTokenCount,
            globs,
          ),
        );
      }
      const mainContextCount = new MainContextCount(new AgentProvider(agentProviderName), mainContextLoadCounts);
      const mainContextLoadDTOOf = ({
        id,
        kind,
        exactTokenCount,
        estimatedTokenCount,
        differenceRatio,
        globs,
      }: MainContextLoadCount) =>
        RuntimeDTOs.MainContextLoad.of({
          id,
          kind,
          tokens: exactTokenCount,
          estimatedTokens: estimatedTokenCount,
          ...(differenceRatio === undefined ? {} : { differenceRatio }),
          ...(globs === undefined ? {} : { globs }),
        });
      const { totalDifferenceRatio } = mainContextCount;
      return RuntimeDTOs.MainContext.of({
        agent: mainContextCount.agentProvider.name,
        sessionLoads: mainContextCount.sessionLoadCounts.map(mainContextLoadDTOOf),
        fileLoads: mainContextCount.fileLoadCounts.map(mainContextLoadDTOOf),
        totalTokens: mainContextCount.exactTotalTokens,
        estimatedTotalTokens: mainContextCount.estimatedTotalTokens,
        ...(totalDifferenceRatio === undefined ? {} : { totalDifferenceRatio }),
        accuracyLimit: MainContextCount.accuracyLimit,
        isPastAccuracyLimit: mainContextCount.isPastAccuracyLimit,
      });
    });
  }

  async evaluateCharter(
    namedAgentProviderName?: string,
    charterName?: string,
  ): Promise<RuntimeDTOs.EvalRunReport | FaultDTOs.FaultsByFile | FaultDTOs.Fault> {
    return this.answerWithFaultDTO("RunningCharter.evaluateCharter", async () => {
      const agentProviderName = EvaluationAgentService.selectEvaluationAgent(
        this.#runtimeSettings.agents,
        Object.keys(this.#agentCliByProvider),
        namedAgentProviderName,
      );

      // A charter named that the charter does not hold is refused before
      // anything runs (VENDOR-FR-026).
      if (charterName !== undefined) {
        const charterEvalCasesAnswer = await this.#charterBuildingApp.listEvalCases(charterName);
        if (charterEvalCasesAnswer.type !== "EvalCases") return charterEvalCasesAnswer;
      }

      // A repository that wrote no case, in the charter named where one is, is
      // told so, and nothing is written or added: no version control is needed
      // to say so.
      if (
        this.answeredDTOOf(await this.#charterAuthoringApp.listEvalSuites()).data.evalSuites.filter(
          (evalSuiteDTO) => charterName === undefined || evalSuiteDTO.data.charterName === charterName,
        ).length === 0
      )
        return this.#evalRunReportDTOOf(new EvalRunReport([], new AgentProvider(agentProviderName)));

      // What a run stopped halfway left is swept (EVAL-FR-021).
      for (const leftWorktreePath of await this.#fileReader.listFolders(this.#worktreeKeeper.worktreesFolderPath))
        await this.#worktreeKeeper.removeWorktree(leftWorktreePath);

      // What is evaluated is the charter and its cases as the store holds them
      // now, committed or not: each case's worktree is built from the same.
      const evalCasesAnswer = await this.#charterBuildingApp.listEvalCases(charterName);
      // Everything that would stop a case is said before the first one spends
      // anything (EVAL-FR-026).
      if (evalCasesAnswer.type === "FaultsByFile") return evalCasesAnswer;
      const { cases } = this.answeredDTOOf(evalCasesAnswer).data;
      // No case kept is a report of no case.
      if (cases.length === 0)
        return this.#evalRunReportDTOOf(new EvalRunReport([], new AgentProvider(agentProviderName)));

      // Version control is asked before the agent's command line is asked
      // for or promptfoo installed: a folder under no repository, or with
      // nothing committed, is refused in git's words (CORE-FR-206).
      const probeWorktreePath = `${this.#worktreeKeeper.worktreesFolderPath}/probe`;
      await this.#worktreeKeeper.addWorktree(probeWorktreePath);
      await this.#worktreeKeeper.removeWorktree(probeWorktreePath);

      if (!(await this.#agentCliByProvider[agentProviderName]?.isInstalled()))
        throw new MissingAgentCliFault(
          `Evaluating puts every case to ${agentProviderName}'s own command line, and it is not installed here.`,
          `Install ${agentProviderName}'s command line and sign in, then run "cw eval --agent=${agentProviderName}" again.`,
          { internal: false },
        );

      // Installed once, the first time a run needs it (EVAL-FR-032).
      if (!(await this.#promptfooRunner.isInstalled())) {
        this.progressReporter.reportProgress(
          `Installing promptfoo once into ${this.#promptfooRunner.installFolderPath} (about 2.5 GB)...\n`,
        );
        await this.#promptfooRunner.installPromptfoo();
      }

      // One case at a time, each in a worktree of its own: what one case's agent
      // edits is no part of the next one's, nor of the working tree someone may
      // be writing in.
      const evalCaseReports: EvalCaseReport[] = [];
      for (const [caseIndex, evalCase] of cases.entries()) {
        const caseWorktreePath = `${this.#worktreeKeeper.worktreesFolderPath}/${caseIndex + 1}`;
        await this.#worktreeKeeper.addWorktree(caseWorktreePath);
        try {
          const buildAnswer = await this.#charterBuildingApp.buildCharterInto(caseWorktreePath);
          if (buildAnswer.type === "FaultsByFile") return buildAnswer;
          this.answeredDTOOf(buildAnswer);
          evalCaseReports.push(await this.#runWithPromptfoo(caseWorktreePath, evalCase, agentProviderName));
        } finally {
          await this.#worktreeKeeper.removeWorktree(caseWorktreePath);
        }
      }
      return this.#evalRunReportDTOOf(new EvalRunReport(evalCaseReports, new AgentProvider(agentProviderName)));
    });
  }

  async analyzeEvalLog(logFilePath?: string): Promise<RuntimeDTOs.EvalLogAnalysis | FaultDTOs.Fault> {
    return this.answerWithFaultDTO("RunningCharter.analyzeEvalLog", async () => {
      return RuntimeDTOs.EvalLogAnalysis.of({
        // Answered under `agent`, as the case's report names what it ran on.
        logs: (await this.#promptfooRunner.readLogs(logFilePath)).map(({ provider, ...promptfooLog }) => ({
          ...promptfooLog,
          agent: provider,
        })),
      });
    });
  }

  async summarizeSessions(since?: string, until?: string): Promise<RuntimeDTOs.SessionReviewOutcome | FaultDTOs.Fault> {
    return this.answerWithFaultDTO("RunningCharter.summarizeSessions", async () => {
      const sessionSpan = SessionSpanFactory.create(this.#clock.tellTime(), since, until);
      const { writtenFromMs, writtenUntilMs } = sessionSpan.logWindow;
      const { sessionsFolder, logTexts } = await this.#sessionAnalysisRepository.loadSessionLogs(
        writtenFromMs,
        writtenUntilMs,
      );
      const sessionAnalysis = SessionAnalysisFactory.create(sessionsFolder, logTexts);
      // The folder they are kept in, their summary, and each day's, each within
      // its span at its last stop (EVAL-FR-012, EVAL-FR-013). The lines read
      // stay behind.
      const sessionSummaryDTOOf = ({
        span,
        sessions,
        sessionCount,
        totalTokens,
      }: SessionAnalysisSummary): RuntimeDTOs.SessionSummary =>
        // The span copied out of its model, so the caller is answered plain data
        // (CORE-FR-223).
        RuntimeDTOs.SessionSummary.of({
          span: { since: span.since, until: span.until },
          sessions,
          sessionCount,
          totalTokens,
        });
      return RuntimeDTOs.SessionReviewOutcome.of({
        sessionsFolder: sessionAnalysis.sessionsFolder,
        sessionSummary: sessionSummaryDTOOf(sessionAnalysis.summarizeSessions(sessionSpan)),
        dailySessionSummary: Object.fromEntries(
          Object.entries(sessionAnalysis.summarizeByDay(sessionSpan)).map(([day, daySummary]) => [
            day,
            sessionSummaryDTOOf(daySummary),
          ]),
        ),
      });
    });
  }

  async runWork(
    planOrPrompt: string,
  ): Promise<RuntimeDTOs.WorkRunReport | RuntimeDTOs.PromptRunReport | FaultDTOs.Fault> {
    return this.answerWithFaultDTO("RunningCharter.runWork", async () => {
      const usageRetryPolicy = UsageRetryPolicy.of(this.#runtimeSettings.usageRetryIntervalMs);
      // A JSON file there is a plan; anything else is a prompt (CORE-FR-258).
      const planPath = planOrPrompt.replace(/^\.\//, "");
      const workPlan = planPath.endsWith(".json") ? await this.#loadWorkPlan(planPath) : undefined;
      if (!(await this.#agentSessionRunner.isInstalled()))
        throw new MissingAgentCliFault(
          `"cw work" runs Claude Code's own command line, and it is not installed here.`,
          'Install Claude Code, sign in with "claude", and run this again.',
          { internal: false },
        );
      if (workPlan === undefined) {
        // One prompt, as typed, in one session, to its end (CORE-FR-255).
        const agentSessionEnd = await this.#runAgentSessionPastUsageLimits(
          planOrPrompt,
          usageRetryPolicy,
          (sessionEventText) => this.progressReporter.reportProgress(`The prompt ${sessionEventText}\n`),
        );
        const isPromptDone = agentSessionEnd.hasEndedInError !== true;
        // A prompt's session ended in error is a stop, said as one (CORE-FR-260).
        if (!isPromptDone) this.progressReporter.reportProgress("The prompt stopped\n");
        return RuntimeDTOs.PromptRunReport.of({
          prompt: planOrPrompt,
          isDone: isPromptDone,
          lastMessageText: agentSessionEnd.lastMessageText,
        });
      }
      const workRun = new WorkRun(workPlan);
      // One line each time a session starts or resumes, or a story is done,
      // stops, or waits for usage, naming it and how many of the plan are
      // done (CORE-FR-260, CORE-FR-261).
      const reportWorkLine = (storyId: string, storyEventText: string) =>
        this.progressReporter.reportProgress(
          `${storyId} ${storyEventText} · ${workRun.doneStoryIds.length} of ${workRun.workPlan.stories.length} stories done\n`,
        );
      // One fresh session at a time, on the plan's implement command as
      // written, until every story is done or a session makes none done
      // (CORE-FR-248, CORE-FR-252). A session ends only once every subagent
      // it started has stopped too, so the plan is read again no sooner
      // (CORE-FR-249).
      while (workRun.isWorkLeft) {
        // The first story not done, the one the command will likely build:
        // what a session's start and a wait for usage are said of
        // (CORE-FR-260, CORE-FR-261).
        const notDoneStoryId = workRun.workPlan.findNotDoneStory()!.id;
        const previouslyDoneStoryIds = workRun.doneStoryIds;
        let agentSessionEnd: AgentSessionEnd;
        let sessionWorkPlan: WorkPlan;
        try {
          agentSessionEnd = await this.#runAgentSessionPastUsageLimits(
            workRun.workPlan.implementCommand,
            usageRetryPolicy,
            (sessionEventText) => reportWorkLine(notDoneStoryId, sessionEventText),
          );
          const reloadedWorkPlan = await this.#loadWorkPlan(planPath);
          if (reloadedWorkPlan === undefined)
            throw new MissingPlanFault(`${planPath} is no longer there.`, "Put the plan back, and run this again.", {
              internal: false,
            });
          sessionWorkPlan = reloadedWorkPlan;
        } catch (raisedValue) {
          // Claude Code failing mid-run, or a session leaving the plan
          // unreadable or gone, stops the run at the first story not done;
          // the stories done before it are still answered (CORE-FR-252,
          // CORE-FR-253).
          if (
            !(
              raisedValue instanceof AdapterFault ||
              raisedValue instanceof UnreadablePlanFault ||
              raisedValue instanceof MissingPlanFault
            )
          )
            throw raisedValue;
          // An internal fault is logged, and said in the system's own words
          // (SDK-FR-017, SDK-FR-018).
          this.reportInternalFault("RunningCharter.runWork", raisedValue);
          workRun.stopAtFirstNotDoneStory(
            raisedValue.internal ? this.internalFaultDTO.data.message : raisedValue.message,
          );
          break;
        }
        workRun.checkSessionEnd(sessionWorkPlan, agentSessionEnd.lastMessageText);
        for (const doneStoryId of workRun.doneStoryIds)
          if (!previouslyDoneStoryIds.includes(doneStoryId)) reportWorkLine(doneStoryId, "done");
      }
      if (workRun.stoppedStory !== undefined) reportWorkLine(workRun.stoppedStory.id, "stopped");
      return RuntimeDTOs.WorkRunReport.of({
        planPath,
        isEveryStoryDone: workRun.isEveryStoryDone,
        workStoryReports: workRun.workPlan.stories.map((story) => {
          const storyState = workRun.storyStateOf(story);
          return RuntimeDTOs.WorkStoryReport.of(
            storyState === "stopped"
              ? { id: story.id, title: story.title, state: storyState, stopReason: workRun.stoppedStory!.stopReason }
              : { id: story.id, title: story.title, state: storyState },
          );
        }),
      });
    });
  }

  /**
   * One fresh session on this prompt, to its end. The usage run out stops
   * nothing: it is waited out, as long as it takes, till it comes back — the
   * time the limit named, else trying again at intervals — then that same
   * session is resumed, told only that the usage is back, or a fresh one
   * started on the same prompt where it is gone (CORE-FR-259). Each start,
   * wait and resume is told to `reportSessionEvent` as it begins
   * (CORE-FR-260, CORE-FR-261), and each tool the session calls and each
   * text it writes is shown under it, one line each, the last
   * `SESSION_ACTIVITY_MAX_LINES` of them alone, cleared once the session
   * has stopped.
   */
  async #runAgentSessionPastUsageLimits(
    prompt: string,
    usageRetryPolicy: UsageRetryPolicy,
    reportSessionEvent: (sessionEventText: string) => void,
  ): Promise<AgentSessionEnd> {
    let sessionActivityLines: string[] = [];
    const reportSessionActivity = (sessionActivityText: string) => {
      sessionActivityLines = [...sessionActivityLines, `  › ${sessionActivityText}`].slice(-SESSION_ACTIVITY_MAX_LINES);
      this.progressReporter.reportLiveProgress?.(sessionActivityLines);
    };
    // A session stopped takes what it was doing off the screen, before
    // whatever is said of its end.
    const removeSessionActivity = () => {
      if (sessionActivityLines.length === 0) return;
      sessionActivityLines = [];
      this.progressReporter.reportLiveProgress?.([]);
    };
    reportSessionEvent("starts");
    let agentSessionEnd = await this.#agentSessionRunner.runAgentSession(prompt, reportSessionActivity);
    removeSessionActivity();
    while (agentSessionEnd.usageLimit !== undefined) {
      const { resetsAt } = agentSessionEnd.usageLimit;
      const usageRetryMoment = usageRetryPolicy.retryMomentOf(resetsAt, this.#clock.tellTime());
      const usageRetryIsoText = usageRetryMoment.toISOString();
      const usageRetryText = `${usageRetryIsoText.slice(0, 10)} ${usageRetryIsoText.slice(11, 19)} UTC`;
      reportSessionEvent(
        resetsAt !== undefined && usageRetryMoment.getTime() === resetsAt.getTime()
          ? `waits for usage till ${usageRetryText}`
          : resetsAt === undefined
            ? `waits for usage, which named no time: trying again at ${usageRetryText}`
            : `waits for usage, whose time has passed: trying again at ${usageRetryText}`,
      );
      await this.#agentSessionRunner.waitForUsage(usageRetryMoment);
      reportSessionEvent("resumes, its usage back");
      const resumedAgentSessionEnd = await this.#agentSessionRunner.resumeAgentSession(
        agentSessionEnd.sessionId,
        "Your Claude usage has come back. Go on from where you stopped.",
        reportSessionActivity,
      );
      removeSessionActivity();
      if (resumedAgentSessionEnd.isSessionGone) reportSessionEvent("starts afresh, its session gone");
      agentSessionEnd = resumedAgentSessionEnd.isSessionGone
        ? await this.#agentSessionRunner.runAgentSession(prompt, reportSessionActivity)
        : resumedAgentSessionEnd;
      removeSessionActivity();
    }
    return agentSessionEnd;
  }

  /** The plan at this path as it stands now; none where no file is there
   *  (CORE-FR-258). */
  async #loadWorkPlan(planPath: string): Promise<WorkPlan | undefined> {
    let rawWorkPlan: RawWorkPlan | undefined;
    try {
      rawWorkPlan = await this.#workPlanRepository.loadWorkPlan(planPath);
    } catch (raisedValue) {
      // A folder, or a file not readable, named where the plan should be is
      // the person's to fix, so it is refused naming the file that could not
      // be read (CORE-FR-254).
      if (!(raisedValue instanceof UnreadableFileFault)) throw raisedValue;
      throw new UnreadablePlanFault(
        `${planPath} cannot be read as a plan: ${raisedValue.message}`,
        `Name a JSON file you can read, not a folder, written as ${WorkPlan.exampleText}`,
        { internal: false, cause: raisedValue },
      );
    }
    return rawWorkPlan === undefined ? undefined : WorkPlanFactory.create(planPath, rawWorkPlan.planText);
  }

  /**
   * How one case came out, run and graded by promptfoo in this working folder
   * (EVAL-FR-020 – EVAL-FR-024): the case said as a promptfoo test — a skill as
   * `skill-used`, a guide as an `agent-rubric` an agent grader holds what the
   * agent did to, at most a number of tokens as a JavaScript check of the
   * tokens the agent used — and what promptfoo graded read back as the case's
   * report. Nothing is graded here.
   */
  async #runWithPromptfoo(
    workingPath: string,
    { suiteName, prompt, expect, guideBody }: CharterDTOs.EvalCases["data"]["cases"][number],
    agentProviderName: AgentProviderName,
  ): Promise<EvalCaseReport> {
    const { invoke: skillId, follow: guideId, read: filePath, maxTokens } = expect;
    const assertions: PromptfooAssertion[] = [
      ...(filePath === undefined ? [] : [{ type: "javascript" as const, config: { readFilePath: filePath } }]),
      ...(skillId === undefined ? [] : [{ type: "skill-used" as const, value: skillId }]),
      ...(guideId === undefined || guideBody === undefined
        ? []
        : [
            {
              type: "agent-rubric" as const,
              // promptfoo renders an assertion's value as a nunjucks template, so
              // the guide goes in raw: what reads as a template in it is text.
              value: `The agent followed the guide "${guideId}" in what it did and in every file it wrote:\n\n{% raw %}${guideBody.trim()}{% endraw %}`,
            },
          ]),
      ...(maxTokens === undefined
        ? []
        : [
            {
              type: "javascript" as const,
              value: [
                "const total = context.providerResponse?.tokenUsage?.total ?? 0;",
                `const isWithin = total <= ${maxTokens};`,
                `return { pass: isWithin, score: isWithin ? 1 : 0, reason: isWithin ? "The agent used " + total.toLocaleString("en-US") + " tokens." : "The agent used " + total.toLocaleString("en-US") + " tokens, more than the ${maxTokens.toLocaleString("en-US")} this case allows." };`,
              ].join("\n"),
            },
          ]),
    ];
    const {
      success: isSuccessful,
      totalTokens,
      componentResults,
      error,
      logPath,
      sessionId,
      sessionPath,
    } = await this.#promptfooRunner.evaluateTest({
      provider: agentProviderName,
      description: `${suiteName}: ${prompt}`,
      prompt,
      workingPath,
      assertions,
    });
    const unmetReasons = componentResults
      .filter(({ pass: isPassing }) => !isPassing)
      .map(({ assertionType, reason }) =>
        assertionType === "agent-rubric" ? `"${guideId}" was not followed: ${reason}` : reason,
      );
    // A case promptfoo could not run has no grading to say: its error is why.
    if (!isSuccessful && unmetReasons.length === 0)
      unmetReasons.push(error ?? "promptfoo failed this case without saying why.");
    return new EvalCaseReport(suiteName, prompt, totalTokens, unmetReasons, logPath, sessionId, sessionPath);
  }

  /** The tokens one agent was sent for one answer, its command line's own
   *  instructions among them, whichever kind each was sent as (EVAL-FR-004). */
  #countAnswerTokens({ inputTokens, cacheCreationInputTokens, cacheReadInputTokens }: PromptUsage): number {
    return inputTokens + cacheCreationInputTokens + cacheReadInputTokens;
  }

  /** How every evaluation case came out, and the tokens of them all. */
  #evalRunReportDTOOf(evalRunReport: EvalRunReport): RuntimeDTOs.EvalRunReport {
    return RuntimeDTOs.EvalRunReport.of({
      evalCaseReports: evalRunReport.evalCaseReports.map(
        ({ suiteName, prompt, hasPassed, tokenCount, unmetReasons, logPath, sessionId, sessionPath }) =>
          RuntimeDTOs.EvalCaseReport.of({
            suiteName,
            prompt,
            passed: hasPassed,
            tokens: tokenCount,
            unmetReasons,
            ...(logPath === undefined ? {} : { logPath }),
            ...(sessionId === undefined ? {} : { sessionId }),
            ...(sessionPath === undefined ? {} : { sessionPath }),
          }),
      ),
      totalTokens: evalRunReport.totalTokens,
      agent: evalRunReport.agentProvider.name,
    });
  }
}
