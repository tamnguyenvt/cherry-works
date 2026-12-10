/** A plan as it is kept, before the engine reads it: the text of a spec
 *  folder's `plan.json`, and of each `spec-*.md` kept beside it. */
export class RawWorkPlan {
  constructor(
    readonly planText: string,
    readonly specTexts: readonly string[],
  ) {}
}
