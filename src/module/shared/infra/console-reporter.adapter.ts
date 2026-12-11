import type { ForReportingProgress } from "../app/port/out/reporting-progress.port.js";

/** DRIVEN ADAPTER: the terminal. Results on stdout, problems on stderr, so a
 *  pipeline can separate what it asked for from what went wrong. Lines of
 *  what is under way are drawn only on a terminal, over the ones drawn before
 *  them, each cut to its width so it stays one line. */
export class ConsoleReporter implements ForReportingProgress {
  /** How many lines of what is under way are on the screen now. */
  #liveLineCount = 0;

  reportProgress(text: string): void {
    // Progress printed below the live lines leaves them where they are.
    this.#liveLineCount = 0;
    process.stdout.write(text);
  }

  reportLiveProgress(liveLines: readonly string[]): void {
    if (!process.stdout.isTTY) return;
    const columnCount = process.stdout.columns ?? 80;
    // Back to the first line drawn before, and the screen cleared from there.
    process.stdout.write(
      `${this.#liveLineCount > 0 ? `\x1b[${this.#liveLineCount}F\x1b[J` : ""}${liveLines
        .map((liveLine) => `${liveLine.slice(0, columnCount - 1)}\n`)
        .join("")}`,
    );
    this.#liveLineCount = liveLines.length;
  }

  reportProblem(text: string): void {
    process.stderr.write(text);
  }
}
