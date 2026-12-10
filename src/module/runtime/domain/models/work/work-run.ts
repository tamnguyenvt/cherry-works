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
 * One run of `cw work` over a plan: the stories checked done so far, and the
 * story it stopped at, if one stopped it (CORE-FR-248 – CORE-FR-253). A story
 * marked done before the run started counts as done; one marked during it
 * counts only once a commit naming it landed on the branch the run started on.
 */
export class WorkRun {
  #workPlan: WorkPlan;
  readonly #checkedDoneIds: Set<string>;
  #stoppedStory: StoppedWorkStory | undefined;

  constructor(
    workPlan: WorkPlan,
    /** The branch the run started on, where each story's commit lands. */
    readonly landingBranchName: string,
  ) {
    this.#workPlan = workPlan;
    this.#checkedDoneIds = new Set(workPlan.stories.filter((story) => story.isMarkedDone).map((story) => story.id));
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

  /** The title of this story in the plan as last read, or its id where the
   *  plan no longer holds it. */
  #storyTitleOf(storyId: string): string {
    return this.#workPlan.stories.find((story) => story.id === storyId)?.title ?? storyId;
  }

  /** The story the next session is given, or nothing once the run stopped or
   *  no story is ready (CORE-FR-248). */
  findNextStory(): WorkStory | undefined {
    return this.#stoppedStory === undefined ? this.#workPlan.findReadyStory() : undefined;
  }

  /**
   * One session over, with the plan read again and the commits landed since
   * the run started: each story newly marked done is checked landed. The
   * story given not done stops the run, saying the session's last words and
   * naming any other story marked Done and not landed; the story given done,
   * the first other not landed stops it (CORE-FR-250, CORE-FR-252).
   */
  checkSessionEnd(
    workPlan: WorkPlan,
    readyStoryId: string,
    landedCommitSubjects: readonly string[],
    lastMessageText: string,
  ): void {
    const readyStoryTitle = this.#storyTitleOf(readyStoryId);
    this.#workPlan = workPlan;
    const unlandedStoryIds: string[] = [];
    for (const markedDoneStory of workPlan.findNewlyMarkedDoneStories(this.#checkedDoneIds))
      if (markedDoneStory.isLandedBy(landedCommitSubjects)) this.#checkedDoneIds.add(markedDoneStory.id);
      else if (markedDoneStory.id !== readyStoryId) unlandedStoryIds.push(markedDoneStory.id);
    const unlandedReasonText = `Marked Done, but no commit of it landed on ${this.landingBranchName}.`;
    const isReadyStoryMarkedDone = workPlan.stories.some((story) => story.id === readyStoryId && story.isMarkedDone);
    // A story checked done before, then set back from Done, counts again only
    // once marked Done again: given back, and left not done, it stops the run.
    if (this.#checkedDoneIds.has(readyStoryId) && isReadyStoryMarkedDone) {
      if (unlandedStoryIds.length > 0)
        this.#stoppedStory = new StoppedWorkStory(
          unlandedStoryIds[0]!,
          this.#storyTitleOf(unlandedStoryIds[0]!),
          unlandedReasonText,
        );
      return;
    }
    const trimmedLastMessageText = lastMessageText.trim();
    // The story given stops the run, naming any other marked Done and not
    // landed, so neither is lost.
    this.#stoppedStory = new StoppedWorkStory(
      readyStoryId,
      readyStoryTitle,
      [
        isReadyStoryMarkedDone ? unlandedReasonText : "",
        trimmedLastMessageText === ""
          ? isReadyStoryMarkedDone
            ? ""
            : "The session stopped with the story not done, and said nothing."
          : trimmedLastMessageText,
        ...unlandedStoryIds.map((unlandedStoryId) => `${unlandedStoryId}: ${unlandedReasonText}`),
      ]
        .filter((stopReasonText) => stopReasonText !== "")
        .join(" "),
    );
  }

  /** No story left ready while some are not done, as a session may leave the
   *  plan: the run stops at the first not done, saying why (CORE-FR-252). */
  stopWhereNoStoryIsReady(): void {
    if (this.#stoppedStory !== undefined || this.#workPlan.findReadyStory() !== undefined) return;
    const notDoneStory = this.#workPlan.stories.find((story) => !story.isMarkedDone);
    if (notDoneStory !== undefined)
      this.stopAtStory(notDoneStory.id, "No story left is ready: each waits on one that is not done.");
  }

  /** The run stopped at this story, for this reason (CORE-FR-252). */
  stopAtStory(storyId: string, stopReason: string): void {
    this.#stoppedStory = new StoppedWorkStory(storyId, this.#storyTitleOf(storyId), stopReason);
  }

  storyStateOf(story: WorkStory): WorkStoryState {
    if (this.#stoppedStory?.id === story.id) return "stopped";
    return story.isMarkedDone && this.#checkedDoneIds.has(story.id) ? "done" : "notStarted";
  }

  /** Every story done, and none stopped the run (CORE-FR-253). */
  get isEveryStoryDone(): boolean {
    return (
      this.#stoppedStory === undefined && this.#workPlan.stories.every((story) => this.storyStateOf(story) === "done")
    );
  }
}
