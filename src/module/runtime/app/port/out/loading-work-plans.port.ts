import type { RawWorkPlan } from "../../../domain/models/work/raw-work-plan.js";

/** What an adapter answering this port raises when a file is there but cannot
 *  be read, named again here so it names this port and nothing behind it. */
export { UnreadableFileFault } from "#module/shared/module.js";

/** What an adapter answers in, named again here so it imports nothing of the
 *  hexagon but its port. */
export { RawWorkPlan } from "../../../domain/models/work/raw-work-plan.js";

/** Reads the plans of a spec folder, each story's status as its spec marks it. */
export interface ForLoadingWorkPlans {
  /**
   * The plan kept at this path, a spec folder's `plan.json`, with the
   * `spec-*.md` kept beside it as they stand now (CORE-FR-250); none where the
   * plan is not there (CORE-FR-254); a plan there that cannot be read, a
   * folder or a file not readable, is raised.
   */
  loadWorkPlan(planPath: string): Promise<RawWorkPlan | undefined>;
}
