import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { FolderAddress, type FolderURL } from "#module/shared/module.js";
import {
  type ForReadingGitHistory,
  MissingGitFault,
  RefusedGitHistoryFault,
} from "../app/port/out/reading-git-history.port.js";

const runGit = promisify(execFile);

/** DRIVEN ADAPTER: the branches' history, as the git everyone already has
 *  keeps it. */
export class GitHistory implements ForReadingGitHistory {
  readonly #repoFolder: FolderURL;

  constructor(
    /** The repository this reads: refused here unless it names a folder
     *  (SDK-FR-010). */
    repoFolder: URL,
  ) {
    this.#repoFolder = FolderAddress.parseFolderUrl(repoFolder);
  }

  /** What git printed for these arguments; git not installed, or refusing
   *  them, is raised in its own words. */
  async #readGitOutput(gitArgs: readonly string[]): Promise<string> {
    try {
      return (await runGit("git", [...gitArgs], { cwd: fileURLToPath(this.#repoFolder) })).stdout;
    } catch (gitError) {
      if ((gitError as NodeJS.ErrnoException).code === "ENOENT")
        throw new MissingGitFault(
          "git is not installed here.",
          '"cw work" needs git: install it, and run this again.',
          {
            internal: false,
            cause: gitError,
          },
        );
      throw new RefusedGitHistoryFault(`${gitError}`, '"cw work" needs a git repository: run it in one.', {
        internal: false,
        cause: gitError,
      });
    }
  }

  async readCurrentBranchName(): Promise<string | undefined> {
    const branchName = (await this.#readGitOutput(["branch", "--show-current"])).trim();
    return branchName === "" ? undefined : branchName;
  }

  async readHeadCommitId(branchName: string): Promise<string | undefined> {
    // A branch with no commit yet is none: git lists every branch that has one.
    const commitId = (
      await this.#readGitOutput(["for-each-ref", "--format=%(objectname)", `refs/heads/${branchName}`])
    ).trim();
    return commitId === "" ? undefined : commitId;
  }

  async listCommitSubjectsSince(branchName: string, sinceCommitId: string | undefined): Promise<readonly string[]> {
    const logText = await this.#readGitOutput([
      "log",
      "--format=%s",
      sinceCommitId === undefined ? `refs/heads/${branchName}` : `${sinceCommitId}..refs/heads/${branchName}`,
    ]);
    return logText.split("\n").filter((commitSubject) => commitSubject !== "");
  }
}
