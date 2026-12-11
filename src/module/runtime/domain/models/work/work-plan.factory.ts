import { UnreadablePlanFault } from "../runtime.fault.js";
import { WorkPlan, WorkStory } from "./work-plan.js";

/** Makes the plan `cw work` works out of the file it is kept in. */
export class WorkPlanFactory {
  /**
   * The plan as its file lists its stories, keeping only those holding a
   * prompt, each done where its status reads `Done`. A plan that is no JSON,
   * or lists its stories other than as `WorkPlan.schema` says, is raised
   * (CORE-FR-248, CORE-FR-254).
   */
  static create(planFilePath: string, planText: string): WorkPlan {
    let planJson: unknown;
    try {
      planJson = JSON.parse(planText);
    } catch {
      throw WorkPlanFactory.#unreadablePlanFaultOf(planFilePath, "it is no JSON");
    }
    const workPlanParse = WorkPlan.schema.safeParse(planJson);
    if (!workPlanParse.success)
      throw WorkPlanFactory.#unreadablePlanFaultOf(
        planFilePath,
        // An issue past the list itself is one story's.
        workPlanParse.error.issues.some((planIssue) => planIssue.path.length > 1)
          ? 'a story is not { "id" }, with its "title", "prompt" and "status" as text where it has them'
          : 'it holds no "stories" list',
      );
    return new WorkPlan(
      workPlanParse.data.stories
        .filter(({ prompt }) => prompt !== undefined && prompt.trim() !== "")
        .map(({ id, title, prompt, status }) => new WorkStory(id, title ?? id, prompt!, status === "Done")),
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
