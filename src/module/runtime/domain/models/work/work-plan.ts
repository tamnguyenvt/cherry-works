import { z } from "#module/shared/module.js";
import { StoryStatus } from "./story-status.value-object.js";

/** What `plan.json` must hold for `cw work` to work it: each story's id,
 *  title and the stories it waits on, and the evidence that proved it, where
 *  it is done (CORE-FR-248, CORE-FR-250). */
const WorkPlanSchema = z.object({
  stories: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      dependsOn: z.array(z.string()),
      evidence: z.object({ summary: z.string(), date: z.string() }).optional(),
    }),
  ),
});

/** One story of a plan, as `cw work` reads it: its id and title, the stories
 *  it waits on, its status as its spec marks it, and whether the plan holds
 *  the evidence that proved it (CORE-FR-250). */
export class WorkStory {
  constructor(
    readonly id: string,
    readonly title: string,
    readonly dependsOnIds: readonly string[],
    /** Nothing where no spec holds it. */
    readonly status: StoryStatus | undefined,
    readonly hasEvidence: boolean,
  ) {}

  /** Marked `Done` by its spec, with its evidence in the plan; whether its
   *  commit landed is version control's to say (CORE-FR-250). */
  get isMarkedDone(): boolean {
    return this.status === StoryStatus.DONE && this.hasEvidence;
  }

  /** Whether one of these commits lands it: `/sdd-finish` names the story's
   *  id in the subject of the commit it lands, wherever the manifest's
   *  **Message** puts it — never as the start of a longer id (CORE-FR-250). */
  isLandedBy(commitSubjects: readonly string[]): boolean {
    const storyIdPattern = new RegExp(`(^|\\W)${this.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\W|$)`);
    return commitSubjects.some((commitSubject) => storyIdPattern.test(commitSubject));
  }
}

/** Every story of one plan, in the order it is to be built (CORE-FR-248). */
export class WorkPlan {
  static get schema(): typeof WorkPlanSchema {
    return WorkPlanSchema;
  }

  constructor(readonly stories: readonly WorkStory[]) {}

  get isEveryStoryMarkedDone(): boolean {
    return this.stories.every((story) => story.isMarkedDone);
  }

  /** The first story in the plan's order not marked done whose every
   *  dependency is, or nothing where none is ready (CORE-FR-248). */
  findReadyStory(): WorkStory | undefined {
    const doneIds = new Set(this.stories.filter((story) => story.isMarkedDone).map((story) => story.id));
    return this.stories.find(
      (story) => !story.isMarkedDone && story.dependsOnIds.every((dependsOnId) => doneIds.has(dependsOnId)),
    );
  }

  /** The stories marked done that are not yet among those checked done: what
   *  a session marked, the one it was given or another (CORE-FR-250). */
  findNewlyMarkedDoneStories(checkedDoneIds: ReadonlySet<string>): readonly WorkStory[] {
    return this.stories.filter((story) => story.isMarkedDone && !checkedDoneIds.has(story.id));
  }
}
