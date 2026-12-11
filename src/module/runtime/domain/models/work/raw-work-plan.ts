/** A plan as it is kept, before the engine reads it: the text of its JSON
 *  file. */
export class RawWorkPlan {
  constructor(readonly planText: string) {}
}
