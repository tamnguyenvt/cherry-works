import type { WorkPlan, WorkStory } from "./work-plan.js";

/** Where one story of a run stands when it ends (CORE-FR-253). */
export type WorkStoryState = "done" | "notStarted" | "stopped";

/** The story a run stopped at, the first not done, and why (CORE-FR-252). */
export class StoppedWorkStory {
  constructor(
    readonly id: string,
    readonly stopReason: string,
  ) {}
}

/**
 * One run of `cw work` over a plan: the plan as it was last read, and the
 * story it stopped at, if it stopped (CORE-FR-248 – CORE-FR-253). A story is
 * done where the plan, read again, marks it `Done`; a session that makes no
 * story done stops the run.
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

  /** Whether a next session is started: the run has not stopped, and a story
   *  is not done (CORE-FR-248). */
  get isWorkLeft(): boolean {
    return this.#stoppedStory === undefined && this.#workPlan.findNotDoneStory() !== undefined;
  }

  /**
   * One session over, with the plan read again: where it made no story done
   * and one is still not done, the run stops at the first not done, saying
   * the session's last words (CORE-FR-250, CORE-FR-252).
   */
  checkSessionEnd(workPlan: WorkPlan, lastMessageText: string): void {
    const previouslyDoneStoryIds = this.doneStoryIds;
    this.#workPlan = workPlan;
    if (this.doneStoryIds.some((doneStoryId) => !previouslyDoneStoryIds.includes(doneStoryId))) return;
    const trimmedLastMessageText = lastMessageText.trim();
    this.stopAtFirstNotDoneStory(
      trimmedLastMessageText === ""
        ? "The session stopped with no story made done, and said nothing."
        : trimmedLastMessageText,
    );
  }

  /** The run stopped at the first story not done, for this reason, where one
   *  is not done (CORE-FR-252). */
  stopAtFirstNotDoneStory(stopReason: string): void {
    const notDoneStory = this.#workPlan.findNotDoneStory();
    if (notDoneStory !== undefined) this.#stoppedStory = new StoppedWorkStory(notDoneStory.id, stopReason);
  }

  storyStateOf(story: WorkStory): WorkStoryState {
    if (this.#stoppedStory?.id === story.id) return "stopped";
    return story.isMarkedDone ? "done" : "notStarted";
  }

  /** The id of each story of the plan as last read that is done, in the
   *  plan's order (CORE-FR-260). */
  get doneStoryIds(): string[] {
    return this.#workPlan.stories.filter((story) => story.isMarkedDone).map((story) => story.id);
  }

  /** Every story done, and none stopped the run (CORE-FR-253). */
  get isEveryStoryDone(): boolean {
    return this.#stoppedStory === undefined && this.#workPlan.stories.every((story) => story.isMarkedDone);
  }
}
