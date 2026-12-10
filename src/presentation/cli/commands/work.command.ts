import {
  type Command,
  type Context,
  EXIT_FAILURE,
  EXIT_OK,
  type OptionSpec,
  type Options,
  type Outcome,
} from "./command.interface.js";
import { formatHeading, formatMention, formatStatusLine, printProblem, reportFault } from "./helper.js";

/** What `cw work` takes: the plan to work, typed where it is written. */
const OPTIONS = {
  planPath: {
    type: "string",
    describe: 'The plan.json of a spec folder, from where cw runs: "specs/plan.json"',
  },
} as const satisfies OptionSpec;

/**
 * `cw work <planPath>`: every story of a plan worked to the end, one fresh
 * session of Claude Code per story, asking no one (CORE-FR-248 –
 * CORE-FR-253).
 *
 * Nothing is printed while it runs: one answer when it ends, each story of
 * the plan done, not started, or stopped and why; it exits 0 only where every
 * story is done. With `--json`, which every command takes, the report as it
 * was answered (CORE-FR-241).
 */
export class WorkCommand implements Command<typeof OPTIONS> {
  readonly name = "work <planPath>";
  readonly summary = "Work every story of a plan to the end, one Claude Code session per story, asking no one";
  readonly options = OPTIONS;

  async runCommand(
    { charterRuntimeApp }: Context,
    { planPath: typedPlanPath }: Options<typeof OPTIONS>,
  ): Promise<Outcome> {
    const workRunReportDTO = await charterRuntimeApp.runPlanStories((typedPlanPath ?? "").replace(/^\.\//, ""));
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
