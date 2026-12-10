import type { ForReadingGitHistory } from "../../app/port/out/reading-git-history.port.js";

/** One commit a branch held in memory holds. */
export interface HeldCommit {
  readonly id: string;
  readonly subject: string;
}

/**
 * Branches held in memory, each a list of commits, the oldest first; a test
 * adds a commit as a session would land one.
 */
export class InMemoryGitHistory implements ForReadingGitHistory {
  readonly commitsByBranchName = new Map<string, HeldCommit[]>();

  #currentBranchName: string | undefined;

  /** On this branch, holding one commit, or on none where it is `null`: a
   *  detached head. */
  constructor(currentBranchName: string | null = "main") {
    this.#currentBranchName = currentBranchName ?? undefined;
    if (currentBranchName !== null) this.commitsByBranchName.set(currentBranchName, [{ id: "c0", subject: "start" }]);
  }

  /** This branch checked out, made where it is not there from the one
   *  checked out now, as `/sdd-finish` leaves a session on the branch it
   *  landed a story into. */
  checkOutBranch(branchName: string): void {
    if (!this.commitsByBranchName.has(branchName))
      this.commitsByBranchName.set(branchName, [
        ...(this.commitsByBranchName.get(this.#currentBranchName ?? "") ?? []),
      ]);
    this.#currentBranchName = branchName;
  }

  /** One commit added on top of this branch. */
  addCommit(branchName: string, subject: string): void {
    const commits = this.commitsByBranchName.get(branchName) ?? [];
    commits.push({ id: `c${commits.length}`, subject });
    this.commitsByBranchName.set(branchName, commits);
  }

  async readCurrentBranchName(): Promise<string | undefined> {
    return this.#currentBranchName;
  }

  async readHeadCommitId(branchName: string): Promise<string | undefined> {
    return this.commitsByBranchName.get(branchName)?.at(-1)?.id;
  }

  async listCommitSubjectsSince(branchName: string, sinceCommitId: string | undefined): Promise<readonly string[]> {
    const commits = this.commitsByBranchName.get(branchName) ?? [];
    const sinceIndex = commits.findIndex((commit) => commit.id === sinceCommitId);
    return commits
      .slice(sinceIndex + 1)
      .map((commit) => commit.subject)
      .reverse();
  }
}
