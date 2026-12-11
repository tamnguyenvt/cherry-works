import type { ForReadingFiles } from "../../shared/module.js";
import { type ForLoadingWorkPlans, RawWorkPlan } from "../app/port/out/loading-work-plans.port.js";

/** Reads the plans kept as files: a JSON file each. */
export class FileWorkPlanRepository implements ForLoadingWorkPlans {
  readonly #fileReader: ForReadingFiles;

  constructor(
    /** What reads the repository's files. */
    fileReader: ForReadingFiles,
  ) {
    this.#fileReader = fileReader;
  }

  async loadWorkPlan(planPath: string): Promise<RawWorkPlan | undefined> {
    const planText = await this.#fileReader.readIfThere(planPath);
    return planText === undefined ? undefined : new RawWorkPlan(planText);
  }
}
