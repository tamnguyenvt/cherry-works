import { UnreadablePlanFault } from "../runtime.fault.js";
import { StoryStatus, type StoryStatusName } from "./story-status.value-object.js";
import { WorkPlan, WorkStory } from "./work-plan.js";

/** Makes the plan `cw work` works out of what the spec folder keeps. */
export class WorkPlanFactory {
  /**
   * The plan as `plan.json` lists its stories, each with the status its
   * heading's spec marks it with right under it. A plan that is no JSON, or
   * lists its stories other than as `WorkPlan.schema` says, is raised
   * (CORE-FR-254).
   */
  static create(planFilePath: string, planText: string, specTexts: readonly string[]): WorkPlan {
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
          ? 'a story is not { "id", "title", "dependsOn" }, with its "evidence" as { "summary", "date" }'
          : 'it holds no "stories" list',
      );
    const statusByStoryId = new Map<string, StoryStatus>();
    for (const specText of specTexts)
      for (const statusMatch of specText.matchAll(
        new RegExp(`^### (.+?) - .*\\r?\\n\\r?\\n\\*\\*Status\\*\\*: (${StoryStatus.names.join("|")})\\s*$`, "gm"),
      ))
        statusByStoryId.set(statusMatch[1]!, StoryStatus.of(statusMatch[2] as StoryStatusName));
    return new WorkPlan(
      workPlanParse.data.stories.map(
        ({ id, title, dependsOn, evidence }) =>
          new WorkStory(id, title, dependsOn, statusByStoryId.get(id), evidence !== undefined),
      ),
    );
  }

  /** The plan at this path refused, saying why it cannot be read. */
  static #unreadablePlanFaultOf(planFilePath: string, reason: string): UnreadablePlanFault {
    return new UnreadablePlanFault(
      `${planFilePath} cannot be read as a plan: ${reason}.`,
      'Run "/sdd-analyze", or name the plan.json of a spec folder.',
      { internal: false },
    );
  }

  private constructor() {}
}
