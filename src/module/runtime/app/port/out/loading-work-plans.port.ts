import type { RawWorkPlan } from "../../../domain/models/work/raw-work-plan.js";

/** What an adapter answering this port raises when a file is there but cannot
 *  be read, named again here so it names this port and nothing behind it. */
export { UnreadableFileFault } from "#module/shared/module.js";

/** What an adapter answers in, named again here so it imports nothing of the
 *  hexagon but its port. */
export { RawWorkPlan } from "../../../domain/models/work/raw-work-plan.js";

/** Reads the plans `cw work` works, each kept as a JSON file. */
export interface ForLoadingWorkPlans {
  /**
   * The plan kept at this path, as it stands now (CORE-FR-250); none where
   * no file is there, so what names it is a prompt (CORE-FR-258); a file
   * there that cannot be read, a folder or a file not readable, is raised.
   */
  loadWorkPlan(planPath: string): Promise<RawWorkPlan | undefined>;
}
