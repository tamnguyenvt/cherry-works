/** What an adapter answering this port raises when git refuses, named again
 *  here so it names this port and nothing behind it. */
export { AdapterFault, MissingGitFault, RefusedGitHistoryFault } from "#module/shared/module.js";

/**
 * DRIVEN PORT — the history of the repository's branches, as version control
 * keeps it: what working a plan reads to tell a story's commit has landed
 * (CORE-FR-250).
 */
export interface ForReadingGitHistory {
  /** The branch checked out, or nothing where none is: a detached head. */
  readCurrentBranchName(): Promise<string | undefined>;

  /** The commit this branch is at now, or nothing where it holds none. */
  readHeadCommitId(branchName: string): Promise<string | undefined>;

  /** The subject of every commit this branch holds that this commit does not,
   *  or every commit it holds where no commit is given, the newest first. */
  listCommitSubjectsSince(branchName: string, sinceCommitId: string | undefined): Promise<readonly string[]>;
}
