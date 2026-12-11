import { z } from "#module/shared/module.js";

/** What a plan file must hold for `cw work` to work it: each story's id, and
 *  where it has them, its title, the prompt that builds it and its status;
 *  whatever else a story holds is not read (CORE-FR-248, CORE-FR-250). */
const WorkPlanSchema = z.object({
  stories: z.array(
    z.object({
      id: z.string(),
      title: z.string().optional(),
      prompt: z.string().optional(),
      status: z.string().optional(),
    }),
  ),
});

/** One story of a plan that `cw work` works: its id and title, the prompt
 *  that builds it, and whether the plan marks it `Done` (CORE-FR-248,
 *  CORE-FR-250). */
export class WorkStory {
  constructor(
    readonly id: string,
    readonly title: string,
    readonly prompt: string,
    readonly isMarkedDone: boolean,
  ) {}
}

/** Every story of one plan that holds a prompt, in the file's order: the
 *  order they are worked in (CORE-FR-248). */
export class WorkPlan {
  static get schema(): typeof WorkPlanSchema {
    return WorkPlanSchema;
  }

  /** A plan file as it is written, shown where one cannot be read
   *  (CORE-FR-254). */
  static readonly exampleText =
    '{ "stories": [{ "id": "Story 1", "title": "First", "prompt": "Build Story 1", "status": "Todo" }] }';

  constructor(readonly stories: readonly WorkStory[]) {}

  /** The first story in the file's order not marked done, or nothing where
   *  every one is (CORE-FR-248). */
  findNotDoneStory(): WorkStory | undefined {
    return this.stories.find((story) => !story.isMarkedDone);
  }
}
