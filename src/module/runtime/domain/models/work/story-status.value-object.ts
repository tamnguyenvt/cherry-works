/** The statuses a spec marks a story with, right under its heading. */
const STORY_STATUS_NAMES = ["Todo", "In Progress", "Done"] as const;

/** One of them, as a spec writes it. */
export type StoryStatusName = (typeof STORY_STATUS_NAMES)[number];

/** Where a story stands, as its spec marks it: a value, one per name. */
export class StoryStatus {
  static readonly TODO = new StoryStatus("Todo");
  static readonly IN_PROGRESS = new StoryStatus("In Progress");
  static readonly DONE = new StoryStatus("Done");

  private constructor(readonly name: StoryStatusName) {}

  /** The status this name writes, as a spec writes it. */
  static of(statusName: StoryStatusName): StoryStatus {
    return [StoryStatus.TODO, StoryStatus.IN_PROGRESS, StoryStatus.DONE].find(
      (storyStatus) => storyStatus.name === statusName,
    )!;
  }

  toString(): StoryStatusName {
    return this.name;
  }

  /** Every name, in the order a story moves through them. */
  static get names(): typeof STORY_STATUS_NAMES {
    return STORY_STATUS_NAMES;
  }
}
