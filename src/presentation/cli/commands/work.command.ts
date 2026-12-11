import {
  type Command,
  type Context,
  EXIT_FAILURE,
  EXIT_OK,
  type OptionSpec,
  type Options,
  type Outcome,
} from "./command.interface.js";
import { formatHeading, formatMention, formatStatusLine, printProblem, refuseCommand, reportFault } from "./helper.js";

/** What `cw work` takes: a prompt, or with `--non-interactive` the plan to
 *  work, typed where it is written. */
const OPTIONS = {
  planOrPrompt: {
    type: "string",
    describe:
      'With --non-interactive, the plan.json of a spec folder, from where cw runs: "specs/plan.json"; else a prompt',
  },
  "non-interactive": {
    type: "boolean",
    describe: "Work the plan named to the end, asking no one",
    default: false,
  },
} as const satisfies OptionSpec;

/**
 * `cw work --non-interactive <plan>`: every story of a plan worked to the
 * end, one fresh session of Claude Code per story, asking no one, a session
 * stopped for the usage waited out and resumed (CORE-FR-248 – CORE-FR-254,
 * CORE-FR-258, CORE-FR-259). With no `--non-interactive`, what follows is a
 * prompt, never a plan, and working one is refused until CORE Story 74 builds
 * it.
 *
 * While it runs, one line each time a story is done, stops, or waits for
 * usage (CORE-FR-260); then one answer, each story of the plan done, not
 * started, or stopped and why; it exits 0 only where every story is done.
 * With `--json`, which every command takes, the report as it was answered
 * (CORE-FR-241).
 */
export class WorkCommand implements Command<typeof OPTIONS> {
  readonly name = "work <planOrPrompt>";
  readonly summary =
    "Work every story of a plan to the end with --non-interactive, one Claude Code session per story, asking no one";
  readonly options = OPTIONS;

  async runCommand(
    { charterRuntimeApp }: Context,
    { planOrPrompt: typedPlanOrPrompt, "non-interactive": isNonInteractive }: Options<typeof OPTIONS>,
  ): Promise<Outcome> {
    if (!isNonInteractive)
      return reportFault(
        refuseCommand(
          "UnbuiltPromptWorkFault",
          'With no --non-interactive, what follows "cw work" is taken as a prompt, and working a prompt is not built yet (CORE Story 74).',
          'To work a plan, run "cw work --non-interactive <plan.json>".',
        ),
      );
    const workRunReportDTO = await charterRuntimeApp.runPlanStories((typedPlanOrPrompt ?? "").replace(/^\.\//, ""));
    if (workRunReportDTO.type === "Fault") return reportFault(workRunReportDTO);
    if (workRunReportDTO.type === "FaultsByFile") {
      const faultyFileCount = Object.keys(workRunReportDTO.data.files).length;
      return {
        exitCode: EXIT_FAILURE,
        problemText: printProblem(
          `No story was worked: ${faultyFileCount} file${faultyFileCount === 1 ? " has" : "s have"} errors.`,
          'Run "cw doctor" to see what is wrong with them.',
        ),
        answerDTO: workRunReportDTO,
      };
    }

    const {
      data: { planPath, isEveryStoryDone, workStoryReports },
    } = workRunReportDTO;
    return {
      exitCode: isEveryStoryDone ? EXIT_OK : EXIT_FAILURE,
      resultText: [
        formatHeading(`Stories of ${formatMention(planPath)}`),
        ...workStoryReports.map(({ data: { id, title, state: storyState, stopReason } }) =>
          storyState === "done"
            ? formatStatusLine("good", `${formatMention(id)}  ${title}`)
            : storyState === "stopped"
              ? `${formatStatusLine("fault", `${formatMention(id)}  ${title}: stopped`)}\n    ${stopReason ?? ""}`
              : formatStatusLine("todo", `${formatMention(id)}  ${title}: not started`),
        ),
        isEveryStoryDone ? "Every story is done." : "The run stopped before every story was done.",
        "",
      ].join("\n"),
      answerDTO: workRunReportDTO,
    };
  }
}
