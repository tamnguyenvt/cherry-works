import {
  type Command,
  type Context,
  EXIT_FAILURE,
  EXIT_OK,
  type OptionSpec,
  type Options,
  type Outcome,
} from "./command.interface.js";
import { formatHeading, formatMention, formatStatusLine, reportFault } from "./helper.js";

/** What `cw work` takes: a plan, where it names a JSON file there, typed
 *  where it is written; else a prompt. */
const OPTIONS = {
  planOrPrompt: {
    type: "string",
    describe:
      'A JSON file naming "commands": { "implement" } and its "stories", from where cw runs: "specs/plan.json"; else a prompt, worked as typed',
  },
} as const satisfies OptionSpec;

/**
 * `cw work <plan or prompt>`: every story of a plan, by its one implement
 * command, or one prompt, worked to the end, one fresh session of Claude Code
 * at a time, asking no one and knowing
 * no charter, a session stopped for the usage waited out and resumed
 * (CORE-FR-248 – CORE-FR-255, CORE-FR-258, CORE-FR-259).
 *
 * While it runs, one line each time a story is done, stops, or waits for
 * usage (CORE-FR-260); then one answer: for a plan, each story done, not
 * started, or stopped and why, exiting 0 only where every story is done; for
 * a prompt, its session's last message, exiting 0 only where it ended with no
 * error. With `--json`, which every command takes, the report as it was
 * answered (CORE-FR-241).
 */
export class WorkCommand implements Command<typeof OPTIONS> {
  readonly name = "work <planOrPrompt>";
  readonly summary =
    "Work every story of a plan, or one prompt, to the end, one Claude Code session each, asking no one";
  readonly options = OPTIONS;

  async runCommand(
    { charterRuntimeApp }: Context,
    { planOrPrompt: typedPlanOrPrompt }: Options<typeof OPTIONS>,
  ): Promise<Outcome> {
    const workRunReportDTO = await charterRuntimeApp.runWork(typedPlanOrPrompt ?? "");
    if (workRunReportDTO.type === "Fault") return reportFault(workRunReportDTO);
    if (workRunReportDTO.type === "PromptRunReport") {
      const {
        data: { isDone, lastMessageText },
      } = workRunReportDTO;
      return {
        exitCode: isDone ? EXIT_OK : EXIT_FAILURE,
        resultText: `${lastMessageText.trim()}\n`,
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
