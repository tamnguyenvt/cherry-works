import type { ForReadingFiles } from "../../shared/module.js";
import { type ForLoadingWorkPlans, RawWorkPlan } from "../app/port/out/loading-work-plans.port.js";

/** Reads the plans kept as files: a `plan.json`, and the `spec-*.md` beside it. */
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
    if (planText === undefined) return undefined;
    const specFolderPath = planPath.includes("/") ? planPath.slice(0, planPath.lastIndexOf("/")) : "";
    const specTexts: string[] = [];
    for (const { path: specPath } of await this.#fileReader.listFiles(specFolderPath))
      if (/(?:^|\/)spec-[^/]+\.md$/.test(specPath))
        specTexts.push((await this.#fileReader.readIfThere(specPath)) ?? "");
    return new RawWorkPlan(planText, specTexts);
  }
}
