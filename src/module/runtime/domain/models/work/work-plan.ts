import { z } from "#module/shared/module.js";

/** What a plan file must hold for `cw work` to work it: the command that
 *  builds its next story, written once, and each story's id, and where it has
 *  them, its title and its status; whatever else it holds is not read
 *  (CORE-FR-248, CORE-FR-250, CORE-FR-254). */
const WorkPlanSchema = z.object({
  commands: z.object({ implement: z.string().refine((implementCommand) => implementCommand.trim() !== "") }),
  stories: z.array(
    z.object({
      id: z.string(),
      title: z.string().optional(),
      status: z.enum(["Todo", "In Progress", "Done"]).optional(),
    }),
  ),
});

/** One story of a plan: its id and title, and whether the plan marks it
 *  `Done` (CORE-FR-250). */
export class WorkStory {
  constructor(
    readonly id: string,
    readonly title: string,
    readonly isMarkedDone: boolean,
  ) {}
}

/** One plan: the command each session is given, and every story it lists,
 *  in the file's order (CORE-FR-248). */
export class WorkPlan {
  static get schema(): typeof WorkPlanSchema {
    return WorkPlanSchema;
  }

  /** A plan file as it is written, shown where one cannot be read
   *  (CORE-FR-254). */
  static readonly exampleText =
    '{ "commands": { "implement": "/build-next-story" }, "stories": [{ "id": "Story 1", "title": "First", "status": "Todo" }] }';

  constructor(
    /** The command that builds the next story, handed to each session as
     *  written (CORE-FR-248, CORE-FR-251). */
    readonly implementCommand: string,
    readonly stories: readonly WorkStory[],
  ) {}

  /** The first story in the file's order not marked done, or nothing where
   *  every one is (CORE-FR-252). */
  findNotDoneStory(): WorkStory | undefined {
    return this.stories.find((story) => !story.isMarkedDone);
  }
}
