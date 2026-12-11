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
  MissingWorkBranchFault,
  MissingWorkPlaybookFault,
  NoReadyStoryFault,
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
import { WorkPlanFactory } from "../domain/models/work/work-plan.factory.js";
import type { WorkPlan } from "../domain/models/work/work-plan.js";
import { WorkRun } from "../domain/models/work/work-run.js";
import { EvaluationAgentService } from "../domain/services/evaluation-agent.service.js";
import type { ForRunningCharter, RuntimeSettings } from "./port/in/running-charter.port.js";
import { RuntimeDTOs } from "./port/in/runtime.dto.js";
import type { ForKeepingWorktrees } from "./port/out/keeping-worktrees.port.js";
import type { ForLoadingSessionAnalysis } from "./port/out/loading-session-analysis.port.js";
import { type ForLoadingWorkPlans, type RawWorkPlan, UnreadableFileFault } from "./port/out/loading-work-plans.port.js";
import { AdapterFault, type ForReadingGitHistory } from "./port/out/reading-git-history.port.js";
import type { ForCheckingAgentCli, ForRunningAgentCli, PromptUsage } from "./port/out/running-agent-cli.port.js";
import type { AgentSessionEnd, ForRunningAgentSessions } from "./port/out/running-agent-sessions.port.js";
import type { ForRunningPromptfoo, PromptfooAssertion } from "./port/out/running-promptfoo.port.js";
import type { ForRunningShellCommands } from "./port/out/running-shell-commands.port.js";

/** How long one mcp origin has to answer when the server starts (FR-154). */
const CONNECT_TIMEOUT_MS = 10_000;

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
  readonly #charterAuthoringApp: Pick<ForAuthoringCharter, "getAccessToken" | "listEvalSuites" | "explainPrimitive">;
  readonly #charterBuildingApp: ForBuildingCharter;
  readonly #fileReader: ForReadingFiles;
  readonly #agentCliByProvider: Readonly<Partial<Record<AgentProviderName, ForCheckingAgentCli | ForRunningAgentCli>>>;
  readonly #shell: ForRunningShellCommands;
  readonly #worktreeKeeper: ForKeepingWorktrees;
  readonly #promptfooRunner: ForRunningPromptfoo;
  readonly #agentSessionRunner: ForRunningAgentSessions;
  readonly #gitHistoryReader: ForReadingGitHistory;
  readonly #workPlanRepository: ForLoadingWorkPlans;
  readonly #sessionAnalysisRepository: ForLoadingSessionAnalysis;
  readonly #clock: ForTellingTime;
  readonly #runtimeSettings: RuntimeSettings;
  readonly #mcpServerCaller: ForCallingMcpServers | undefined;

  constructor(
    /** Charter authoring's application: the developer's token to an mcp
     *  origin, renewed where it has expired, and the evaluation files kept. */
    charterAuthoringApp: Pick<ForAuthoringCharter, "getAccessToken" | "listEvalSuites" | "explainPrimitive">,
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
     *  story of a plan worked (CORE-FR-248). */
    agentSessionRunner: ForRunningAgentSessions,
    /** The branches' history, which tells a story's commit landed
     *  (CORE-FR-250). */
    gitHistoryReader: ForReadingGitHistory,
    /** Where the plans of a spec folder are read, each story's status off its
     *  spec (CORE-FR-250). */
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
    this.#gitHistoryReader = gitHistoryReader;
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

  async runPlanStories(
    planPath: string,
  ): Promise<RuntimeDTOs.WorkRunReport | FaultDTOs.FaultsByFile | FaultDTOs.Fault> {
    return this.answerWithFaultDTO("RunningCharter.runPlanStories", async () => {
      const workPlan = await this.#loadWorkPlan(planPath);
      for (const playbookId of ["sdd-implement", "sdd-finish"]) {
        const explanationDTO = await this.#charterAuthoringApp.explainPrimitive(playbookId);
        if (explanationDTO.type === "ExplanationOutcome") continue;
        // A charter with faults, or one that cannot be read, is answered as it is.
        if (explanationDTO.type !== "Fault" || explanationDTO.data.name !== "UnknownIdFault") return explanationDTO;
        throw new MissingWorkPlaybookFault(
          `The charter holds no /${playbookId}, which each session of "cw work" runs.`,
          'Pull the sdd charter with "cw charter pull", build, and run this again.',
          { internal: false },
        );
      }
      if (!(await this.#agentSessionRunner.isInstalled()))
        throw new MissingAgentCliFault(
          `"cw work" runs Claude Code's own command line, and it is not installed here.`,
          'Install Claude Code, sign in with "claude", and run this again.',
          { internal: false },
        );
      const startBranchName = await this.#gitHistoryReader.readCurrentBranchName();
      if (startBranchName === undefined)
        throw new MissingWorkBranchFault(
          "No branch is checked out here, so a story's commit has nowhere to land.",
          "Check out the phase branch, and run this again.",
          { internal: false },
        );
      if (!workPlan.isEveryStoryMarkedDone && workPlan.findReadyStory() === undefined)
        throw new NoReadyStoryFault(
          `No story of ${planPath} that is not done can be built: each waits on one that is not done.`,
          'Run "/sdd-status" to see what each waits on.',
          { internal: false },
        );
      // What the branch held before the run: a commit landed on it since,
      // whose subject names a story's id, lands that story; a commit
      // left on any other branch, a story branch among them, does not
      // (CORE-FR-250).
      const startCommitId = await this.#gitHistoryReader.readHeadCommitId(startBranchName);
      const workRun = new WorkRun(
        workPlan,
        startBranchName,
        this.#runtimeSettings.usageRetryIntervalMs ?? WorkRun.defaultUsageRetryIntervalMs,
      );
      // One line each time a story is done, stops, or waits for usage,
      // naming it and how many of the plan are done (CORE-FR-260).
      const reportWorkLine = (storyId: string, storyEventText: string) =>
        this.progressReporter.reportProgress(
          `${storyId} ${storyEventText} · ${workRun.doneStoryIds.length} of ${workRun.workPlan.stories.length} stories done\n`,
        );
      // One fresh session at a time, until every story is done or one stops
      // the run (CORE-FR-248, CORE-FR-252). A session ends only once every
      // subagent it started has stopped too, so its story is checked no
      // sooner (CORE-FR-249).
      for (let readyStory = workRun.findNextStory(); readyStory !== undefined; readyStory = workRun.findNextStory()) {
        const readyStoryId = readyStory.id;
        const previouslyDoneStoryIds = workRun.doneStoryIds;
        const nobodyAnswersLines = [
          "Nobody will answer you in this session, and nobody reads it while it runs.",
          "Work as /sdd-implement's **User gate disabled** says, whatever the manifest answers for **User gate**.",
          "Take every gate as accepted, and settle every q by its recommendation, writing what you chose to the story's handoff note.",
        ];
        const storyPrompt = [
          ...nobodyAnswersLines,
          `Run /sdd-implement ${readyStoryId}, then /sdd-finish. Stop once the story is finished.`,
        ].join("\n");
        let agentSessionEnd: AgentSessionEnd;
        let landedCommitSubjects: readonly string[];
        let sessionWorkPlan: WorkPlan;
        try {
          agentSessionEnd = await this.#agentSessionRunner.runAgentSession(storyPrompt);
          // The usage run out stops no story: the run waits, as long as it
          // takes, till it comes back — the time the limit named, else
          // trying again at intervals — then resumes that same session, or
          // starts a fresh one for the story where it is gone (CORE-FR-259).
          while (agentSessionEnd.usageLimit !== undefined) {
            const { resetsAt } = agentSessionEnd.usageLimit;
            const usageRetryMoment = workRun.usageRetryMomentOf(resetsAt, this.#clock.tellTime());
            const usageRetryIsoText = usageRetryMoment.toISOString();
            const usageRetryText = `${usageRetryIsoText.slice(0, 10)} ${usageRetryIsoText.slice(11, 19)} UTC`;
            reportWorkLine(
              readyStoryId,
              resetsAt !== undefined && usageRetryMoment.getTime() === resetsAt.getTime()
                ? `waits for usage till ${usageRetryText}`
                : resetsAt === undefined
                  ? `waits for usage, which named no time: trying again at ${usageRetryText}`
                  : `waits for usage, whose time has passed: trying again at ${usageRetryText}`,
            );
            await this.#agentSessionRunner.waitForUsage(usageRetryMoment);
            const resumedAgentSessionEnd = await this.#agentSessionRunner.resumeAgentSession(
              agentSessionEnd.sessionId,
              [
                "Your Claude usage has come back.",
                ...nobodyAnswersLines,
                `Go on with ${readyStoryId} from where its handoff note says it stopped, and do again nothing already committed; then /sdd-finish. Stop once the story is finished.`,
              ].join("\n"),
            );
            agentSessionEnd = resumedAgentSessionEnd.isSessionGone
              ? await this.#agentSessionRunner.runAgentSession(storyPrompt)
              : resumedAgentSessionEnd;
          }
          // A branch with no commit before the run holds only what landed since.
          landedCommitSubjects = await this.#gitHistoryReader.listCommitSubjectsSince(startBranchName, startCommitId);
          sessionWorkPlan = await this.#loadWorkPlan(planPath);
        } catch (raisedValue) {
          // Claude Code or git failing mid-run, or a session leaving the plan
          // unreadable or gone, stops the run at this story; the stories done
          // before it are still answered (CORE-FR-252, CORE-FR-253).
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
          this.reportInternalFault("RunningCharter.runPlanStories", raisedValue);
          workRun.stopAtStory(
            readyStoryId,
            raisedValue.internal ? this.internalFaultDTO.data.message : raisedValue.message,
          );
          break;
        }
        workRun.checkSessionEnd(sessionWorkPlan, readyStoryId, landedCommitSubjects, agentSessionEnd.lastMessageText);
        for (const doneStoryId of workRun.doneStoryIds)
          if (!previouslyDoneStoryIds.includes(doneStoryId)) reportWorkLine(doneStoryId, "done");
      }
      workRun.stopWhereNoStoryIsReady();
      if (workRun.stoppedStory !== undefined) reportWorkLine(workRun.stoppedStory.id, "stopped");
      const stoppedStoryOutOfPlan = workRun.stoppedStoryOutOfPlan;
      return RuntimeDTOs.WorkRunReport.of({
        planPath,
        isEveryStoryDone: workRun.isEveryStoryDone,
        workStoryReports: [
          ...workRun.workPlan.stories.map((story) => {
            const storyState = workRun.storyStateOf(story);
            return RuntimeDTOs.WorkStoryReport.of(
              storyState === "stopped"
                ? { id: story.id, title: story.title, state: storyState, stopReason: workRun.stoppedStory!.stopReason }
                : { id: story.id, title: story.title, state: storyState },
            );
          }),
          ...(stoppedStoryOutOfPlan === undefined
            ? []
            : [
                RuntimeDTOs.WorkStoryReport.of({
                  id: stoppedStoryOutOfPlan.id,
                  title: stoppedStoryOutOfPlan.title,
                  state: "stopped",
                  stopReason: stoppedStoryOutOfPlan.stopReason,
                }),
              ]),
        ],
      });
    });
  }

  /** The plan at this path, each story's status as its spec marks it now. */
  async #loadWorkPlan(planPath: string): Promise<WorkPlan> {
    let rawWorkPlan: RawWorkPlan | undefined;
    try {
      rawWorkPlan = await this.#workPlanRepository.loadWorkPlan(planPath);
    } catch (raisedValue) {
      // A folder, or a file not readable, named where the plan or a spec
      // beside it should be is the person's to fix, so it is refused naming
      // the file that could not be read (CORE-FR-254).
      if (!(raisedValue instanceof UnreadableFileFault)) throw raisedValue;
      throw new UnreadablePlanFault(
        `${planPath} cannot be read as a plan: ${raisedValue.message}`,
        "Name the plan.json of a spec folder.",
        { internal: false, cause: raisedValue },
      );
    }
    if (rawWorkPlan === undefined)
      throw new MissingPlanFault(`${planPath} is not there.`, "Name the plan.json of a spec folder.", {
        internal: false,
      });
    return WorkPlanFactory.create(planPath, rawWorkPlan.planText, rawWorkPlan.specTexts);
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
