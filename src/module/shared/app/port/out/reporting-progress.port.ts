/**
 * DRIVEN PORT — recipient. The application reports and forgets.
 *
 * Named for what the application wants, not for what carries it: a terminal
 * today, a window in the later interface, a CI log tomorrow. None of that is
 * the application's business.
 */
export interface ForReportingProgress {
  /** A result the user asked for. */
  reportProgress(text: string): void;
  /** A problem, and the next move after it (CORE-FR-012, SC-003). */
  reportProblem(text: string): void;
  /** The lines of what is still under way, each call in place of the last,
   *  none clearing them: a recipient that cannot redraw shows none. */
  reportLiveProgress?(liveLines: readonly string[]): void;
}
