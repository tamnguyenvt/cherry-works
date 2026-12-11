import { InvalidUsageRetryIntervalFault } from "../runtime.fault.js";

/** When `cw work` tries again a session stopped because the usage ran out:
 *  at the time the limit named, else one interval on, the interval how long
 *  it waits where the limit named no time, or a time already past
 *  (CORE-FR-259). */
export class UsageRetryPolicy {
  /** The interval where none is given. */
  static readonly defaultMs = 15 * 60 * 1000;
  /** The longest interval, so the moment it gives is one a date holds. */
  static readonly maxMs = 24 * 60 * 60 * 1000;

  private constructor(readonly intervalMs: number) {}

  /** The policy of this interval, the default where none is given.
   *  Whoever composes runtime sets it, never the developer: a wrong one is
   *  the system's own fault. */
  static of(givenIntervalMs: number | undefined): UsageRetryPolicy {
    const intervalMs = givenIntervalMs ?? UsageRetryPolicy.defaultMs;
    if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0 || intervalMs > UsageRetryPolicy.maxMs)
      throw new InvalidUsageRetryIntervalFault(
        `An interval to try a session again at is a whole number of milliseconds above 0 and at most a day, and ${intervalMs} is not.`,
        "Give runtime's settings a usageRetryIntervalMs of one, as in 900000 for 15 minutes, or leave it out.",
        { internal: true },
      );
    return new UsageRetryPolicy(intervalMs);
  }

  /** When a session stopped for the usage is tried again: at the time the
   *  limit named, where it is still ahead, else one interval from now. */
  retryMomentOf(resetsAt: Date | undefined, currentMoment: Date): Date {
    return resetsAt !== undefined && resetsAt > currentMoment
      ? resetsAt
      : new Date(currentMoment.getTime() + this.intervalMs);
  }
}
