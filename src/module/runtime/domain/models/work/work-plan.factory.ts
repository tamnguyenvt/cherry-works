import { UnreadablePlanFault } from "../runtime.fault.js";
import { WorkPlan, WorkStory } from "./work-plan.js";

/** Makes the plan `cw work` works out of the file it is kept in. */
export class WorkPlanFactory {
  /**
   * The plan as its file names its implement command and lists its stories,
   * each done where its status reads `Done`. A plan that is no JSON, names no
   * implement command, or lists its stories other than as `WorkPlan.schema`
   * says, is raised (CORE-FR-248, CORE-FR-254).
   */
  static create(planFilePath: string, planText: string): WorkPlan {
    let planJson: unknown;
    try {
      planJson = JSON.parse(planText);
    } catch {
      throw WorkPlanFactory.#unreadablePlanFaultOf(planFilePath, "it is no JSON");
    }
    const workPlanParse = WorkPlan.schema.safeParse(planJson);
    if (!workPlanParse.success) {
      const planIssuePaths = workPlanParse.error.issues.map((planIssue) => planIssue.path);
      throw WorkPlanFactory.#unreadablePlanFaultOf(
        planFilePath,
        planIssuePaths.some((planIssuePath) => planIssuePath[0] === "commands")
          ? 'it names no "commands": { "implement" } to build its next story'
          : // An issue past the list itself is one story's.
            planIssuePaths.some((planIssuePath) => planIssuePath.length > 1)
            ? 'a story is not { "id" }, with its "title" as text and its "status" one of "Todo", "In Progress", "Done" where it has them'
            : 'it holds no "stories" list',
      );
    }
    return new WorkPlan(
      workPlanParse.data.commands.implement,
      workPlanParse.data.stories.map(({ id, title, status }) => new WorkStory(id, title ?? id, status === "Done")),
    );
  }

  /** The plan at this path refused, saying why it cannot be read. */
  static #unreadablePlanFaultOf(planFilePath: string, reason: string): UnreadablePlanFault {
    return new UnreadablePlanFault(
      `${planFilePath} cannot be read as a plan: ${reason}.`,
      `Name a JSON file written as ${WorkPlan.exampleText}`,
      { internal: false },
    );
  }

  private constructor() {}
}
