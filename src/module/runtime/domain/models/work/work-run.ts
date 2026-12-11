import type { WorkPlan, WorkStory } from "./work-plan.js";

/** Where one story of a run stands when it ends (CORE-FR-253). */
export type WorkStoryState = "done" | "notStarted" | "stopped";

/** The story a run stopped at, its title as the plan last named it, and why
 *  (CORE-FR-252). */
export class StoppedWorkStory {
  constructor(
    readonly id: string,
    readonly title: string,
    readonly stopReason: string,
  ) {}
}

/**
 * One run of `cw work` over a plan: the plan as it was last read, and the
 * story it stopped at, if one stopped it (CORE-FR-248 – CORE-FR-253). A story
 * is done where the plan, read again, marks it `Done`.
 */
export class WorkRun {
  #workPlan: WorkPlan;
  #stoppedStory: StoppedWorkStory | undefined;

  constructor(workPlan: WorkPlan) {
    this.#workPlan = workPlan;
  }

  /** The plan as it was last read. */
  get workPlan(): WorkPlan {
    return this.#workPlan;
  }

  get stoppedStory(): StoppedWorkStory | undefined {
    return this.#stoppedStory;
  }

  /** The story stopped at, where the plan as last read no longer holds it: a
   *  session took it out, or renamed it, and it is still answered
   *  (CORE-FR-252). */
  get stoppedStoryOutOfPlan(): StoppedWorkStory | undefined {
    const stoppedStory = this.#stoppedStory;
    return stoppedStory !== undefined && !this.#workPlan.stories.some((story) => story.id === stoppedStory.id)
      ? stoppedStory
      : undefined;
  }

  /** The story the next session is given, or nothing once the run stopped or
   *  every story is done (CORE-FR-248). */
  findNextStory(): WorkStory | undefined {
    return this.#stoppedStory === undefined ? this.#workPlan.findNotDoneStory() : undefined;
  }

  /**
   * One session over, with the plan read again: the story given, not marked
   * `Done` there, stops the run, saying the session's last words
   * (CORE-FR-250, CORE-FR-252).
   */
  checkSessionEnd(workPlan: WorkPlan, givenStory: WorkStory, lastMessageText: string): void {
    this.#workPlan = workPlan;
    if (workPlan.stories.some((story) => story.id === givenStory.id && story.isMarkedDone)) return;
    const trimmedLastMessageText = lastMessageText.trim();
    this.#stoppedStory = new StoppedWorkStory(
      givenStory.id,
      workPlan.stories.find((story) => story.id === givenStory.id)?.title ?? givenStory.title,
      trimmedLastMessageText === ""
        ? "The session stopped with the story not done, and said nothing."
        : trimmedLastMessageText,
    );
  }

  /** The run stopped at this story, for this reason (CORE-FR-252). */
  stopAtStory(givenStory: WorkStory, stopReason: string): void {
    this.#stoppedStory = new StoppedWorkStory(givenStory.id, givenStory.title, stopReason);
  }

  storyStateOf(story: WorkStory): WorkStoryState {
    if (this.#stoppedStory?.id === story.id) return "stopped";
    return story.isMarkedDone ? "done" : "notStarted";
  }

  /** The id of each story of the plan as last read that is done, in the
   *  plan's order (CORE-FR-260). */
  get doneStoryIds(): string[] {
    return this.#workPlan.stories.filter((story) => this.storyStateOf(story) === "done").map((story) => story.id);
  }

  /** Every story done, and none stopped the run (CORE-FR-253). */
  get isEveryStoryDone(): boolean {
    return (
      this.#stoppedStory === undefined && this.#workPlan.stories.every((story) => this.storyStateOf(story) === "done")
    );
  }
}
