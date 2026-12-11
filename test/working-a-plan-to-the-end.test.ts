import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ForLoadingWorkPlans,
  UnreadableFileFault,
} from "../src/module/runtime/app/port/out/loading-work-plans.port.js";
import { FailedAgentCliFault } from "../src/module/runtime/app/port/out/running-agent-sessions.port.js";
import {
  type HeldAgentSessionEnd,
  InMemoryAgentSessions,
} from "../src/module/runtime/infra/in-memory/in-memory-agent-sessions.adapter.js";
import type { ForTellingTime } from "../src/module/shared/app/port/out/telling-time.port.js";
import { InMemoryFileOutput } from "../src/module/shared/infra/in-memory/in-memory-file-output.adapter.js";
import { InMemoryFileReaders } from "../src/module/shared/infra/in-memory/in-memory-file-readers.adapter.js";
import { InMemoryReporter } from "../src/module/shared/infra/in-memory/in-memory-reporter.adapter.js";
import { Commander } from "../src/presentation/cli/cli.commander.js";
import { EXIT_FAILURE, EXIT_OK } from "../src/presentation/cli/commands/command.interface.js";
import { COMMANDS } from "../src/presentation/cli/commands/index.js";
import { authoringCharterOf, commandLineOf, runningCharterOf } from "./use-cases-of.js";

const planUrl = new URL("file:///repo/work/plan.json");

/** A story of the plan as it is listed: where it stands, and whatever else
 *  the plan holds of it. */
interface PlannedStory {
  readonly id: string;
  readonly title?: string;
  readonly status?: string;
  readonly dependsOn?: readonly string[];
}

/** The command the plans of these tests name to build their next story. */
const implementCommand = "/build-next";

const planTextOf = (plannedStories: readonly PlannedStory[]) =>
  `${JSON.stringify({ commands: { implement: implementCommand }, stories: plannedStories }, null, 2)}\n`;

const storyOf = (storyNumber: number, extraFields: Partial<PlannedStory> = {}): PlannedStory => ({
  id: `Story ${storyNumber}`,
  title: `Title ${storyNumber}`,
  status: "Todo",
  ...extraFields,
});

const twoStories: readonly PlannedStory[] = [storyOf(1), storyOf(2)];

/**
 * A folder with no charter holding this plan, and `cw work` over it, each
 * session doing what `workSession` does, told the id of the first story not
 * done as the session starts — the one the implement command would build, or
 * the prompt typed where there is no plan: `markStoryDone` writes a story's
 * status `Done` into the plan, as the command that builds it would, and
 * `reportSessionActivity` tells what the session does.
 */
const workingOver = (
  plannedStories: readonly PlannedStory[],
  workSession: (
    nextStoryId: string,
    markStoryDone: (storyId: string) => void,
    resumedSessionId: string | undefined,
    reportSessionActivity: (sessionActivityText: string) => void,
  ) => HeldAgentSessionEnd | Promise<HeldAgentSessionEnd>,
  {
    isClaudeInstalled = true,
    planText = planTextOf(plannedStories),
    workPlanRepository = undefined as ForLoadingWorkPlans | undefined,
    usageRetryIntervalMs = undefined as number | undefined,
  } = {},
) => {
  const fileReaders = new InMemoryFileReaders({ [planUrl.href]: planText });
  const fileOutput = new InMemoryFileOutput(fileReaders);
  let currentStories = [...plannedStories];
  const markStoryDone = (storyId: string) => {
    currentStories = currentStories.map((story) => (story.id === storyId ? { ...story, status: "Done" } : story));
    fileReaders.writeFile(planUrl, planTextOf(currentStories));
  };
  // The moment it is, moved on at once to each moment the usage is waited
  // for till.
  let currentMoment = new Date("2026-12-10T12:00:00Z");
  const clock: ForTellingTime = { tellTime: () => currentMoment };
  const agentSessions = new InMemoryAgentSessions(
    (prompt, resumedSessionId, reportSessionActivity) =>
      workSession(
        prompt === implementCommand
          ? (currentStories.find((story) => story.status !== "Done")?.id ?? "no story")
          : prompt,
        markStoryDone,
        resumedSessionId,
        reportSessionActivity,
      ),
    isClaudeInstalled,
    (usageRetryMoment) => {
      if (usageRetryMoment > currentMoment) currentMoment = usageRetryMoment;
    },
  );
  const progressReporter = new InMemoryReporter();
  const charterRuntimeApp = runningCharterOf(fileReaders, progressReporter, {
    fileWriter: fileOutput,
    clock,
    agentSessionRunner: agentSessions,
    ...(workPlanRepository === undefined ? {} : { workPlanRepository }),
    ...(usageRetryIntervalMs === undefined ? {} : { usageRetryIntervalMs }),
  });
  const cli = new Commander(
    commandLineOf(
      fileReaders,
      fileOutput,
      { charterAuthoringApp: authoringCharterOf(fileReaders, fileOutput, new InMemoryReporter()), charterRuntimeApp },
      "/repo",
    ),
    COMMANDS,
  );
  return { charterRuntimeApp, agentSessions, cli, fileReaders, progressReporter, clock };
};

/** How a session ended, saying this last. */
const agentSessionEndOf = (lastMessageText = "Finished."): HeldAgentSessionEnd => ({ lastMessageText });

/** How a session stopped for the usage ended, back at this moment where it
 *  names one. */
const usageRunOutEndOf = (resetsAt?: Date): HeldAgentSessionEnd => ({
  lastMessageText: "You've hit your limit.",
  hasEndedInError: true,
  usageLimit: resetsAt === undefined ? {} : { resetsAt },
});

/** What `cw work` printed, and how it exited. */
const runWork = async (cli: Commander, argv: readonly string[]) => {
  const writtenTexts: string[] = [];
  const keptWrite = process.stdout.write;
  const keptErrorWrite = process.stderr.write;
  process.stdout.write = ((text: string | Uint8Array) => {
    writtenTexts.push(String(text));
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((text: string | Uint8Array) => {
    writtenTexts.push(String(text));
    return true;
  }) as typeof process.stderr.write;
  try {
    const exitCode = await cli.runCommandLine(argv);
    return { exitCode, writtenTexts };
  } finally {
    process.stdout.write = keptWrite;
    process.stderr.write = keptErrorWrite;
  }
};

/** The answer of a run over a plan, refused where it is not one. */
const workRunReportOf = async (workingRun: ReturnType<typeof workingOver>, planOrPrompt = "work/plan.json") => {
  const workRunReportDTO = await workingRun.charterRuntimeApp.runWork(planOrPrompt);
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") throw new Error("not a WorkRunReport");
  return workRunReportDTO.data;
};

test("cw work starts one fresh session given the plan's implement command as written, nothing of which story (CORE Story 73 scenario 1, CORE Story 76 scenario 1)", async () => {
  const workingRun = workingOver(
    [storyOf(1, { status: "Done" }), storyOf(2), storyOf(3)],
    (nextStoryId, markStoryDone) => {
      markStoryDone(nextStoryId);
      return agentSessionEndOf();
    },
  );
  await workRunReportOf(workingRun);
  assert.deepEqual(workingRun.agentSessions.prompts, [implementCommand, implementCommand]);
  assert.deepEqual(workingRun.agentSessions.resumedSessionIds, []);
});

test("a session is over only once the subagents it started have stopped: a story they mark done after it stopped is done (CORE Story 73 scenario 2)", async () => {
  const workingRun = workingOver(twoStories, async (nextStoryId, markStoryDone) => {
    // The session has stopped; a subagent it started still runs, and is
    // waited for before the session counts as over.
    await new Promise((resolve) => setTimeout(resolve, 5));
    markStoryDone(nextStoryId);
    return agentSessionEndOf();
  });
  const workRunReport = await workRunReportOf(workingRun);
  assert.equal(workRunReport.isEveryStoryDone, true);
});

test("each story the plan, read again, marks Done starts the next session on the same command, until every story is done (CORE Story 73 scenario 3, CORE Story 76 scenario 2)", async () => {
  const workingRun = workingOver([...twoStories, storyOf(3)], (nextStoryId, markStoryDone) => {
    markStoryDone(nextStoryId);
    return agentSessionEndOf();
  });
  const workRunReport = await workRunReportOf(workingRun);
  assert.equal(workingRun.agentSessions.prompts.length, 3);
  assert.equal(workRunReport.isEveryStoryDone, true);
});

test("a session that ended with no error and left no story newly Done in the plan has done none, and stops the run at the first not done (CORE Story 73 scenario 4, CORE Story 76 scenario 3)", async () => {
  const workingRun = workingOver(twoStories, () => agentSessionEndOf("Blocked on a failing check."));
  const workRunReport = await workRunReportOf(workingRun);
  assert.equal(workingRun.agentSessions.prompts.length, 1);
  assert.equal(workRunReport.isEveryStoryDone, false);
  assert.equal(workRunReport.workStoryReports[0]!.data.state, "stopped");
  assert.equal(workRunReport.workStoryReports[0]!.data.stopReason, "Blocked on a failing check.");
});

test("no dependency is read: which story a session builds is the command's to choose (CORE Story 73 scenario 5)", async () => {
  const workingRun = workingOver(
    [storyOf(1, { dependsOn: ["Story 2"] }), storyOf(2, { dependsOn: [] })],
    (_nextStoryId, markStoryDone) => {
      // The command builds Story 2 first, as the dependency says.
      markStoryDone(workingRun.agentSessions.prompts.length === 1 ? "Story 2" : "Story 1");
      return agentSessionEndOf();
    },
  );
  const workRunReport = await workRunReportOf(workingRun);
  assert.equal(workingRun.agentSessions.prompts.length, 2);
  assert.equal(workRunReport.isEveryStoryDone, true);
  assert.deepEqual(workingRun.progressReporter.reports, [
    "Story 1 starts · 0 of 2 stories done\n",
    "Story 2 done · 1 of 2 stories done\n",
    "Story 1 starts · 1 of 2 stories done\n",
    "Story 1 done · 2 of 2 stories done\n",
  ]);
});

test("a session that makes more than one story Done says each done, and the run goes on (CORE Story 76 scenario 2)", async () => {
  const workingRun = workingOver([...twoStories, storyOf(3)], (nextStoryId, markStoryDone) => {
    if (nextStoryId === "Story 1") {
      markStoryDone("Story 1");
      markStoryDone("Story 2");
    } else markStoryDone(nextStoryId);
    return agentSessionEndOf();
  });
  const workRunReport = await workRunReportOf(workingRun);
  assert.equal(workingRun.agentSessions.prompts.length, 2);
  assert.equal(workRunReport.isEveryStoryDone, true);
  assert.deepEqual(workingRun.progressReporter.reports, [
    "Story 1 starts · 0 of 3 stories done\n",
    "Story 1 done · 2 of 3 stories done\n",
    "Story 2 done · 2 of 3 stories done\n",
    "Story 3 starts · 2 of 3 stories done\n",
    "Story 3 done · 3 of 3 stories done\n",
  ]);
});

test("the implement command is handed over as written, its spaces kept (CORE Story 76 scenario 1, CORE-FR-251)", async () => {
  const workingRun = workingOver(twoStories, () => agentSessionEndOf("Stopped."), {
    planText: '{ "commands": { "implement": "  /build-next --fast\\n" }, "stories": [{ "id": "Story 1" }] }',
  });
  await workRunReportOf(workingRun);
  assert.deepEqual(workingRun.agentSessions.prompts, ["  /build-next --fast\n"]);
});

test("a story with no status is not done, and is built (CORE-FR-250)", async () => {
  const workingRun = workingOver([{ id: "Story 1", title: "Title 1" }], (nextStoryId, markStoryDone) => {
    markStoryDone(nextStoryId);
    return agentSessionEndOf();
  });
  const workRunReport = await workRunReportOf(workingRun);
  assert.equal(workingRun.agentSessions.prompts.length, 1);
  assert.equal(workRunReport.isEveryStoryDone, true);
});

test("a session over whose story is not done stops the run: no other session, the story and why named, a fault status (CORE Story 73 scenario 6)", async () => {
  const { agentSessions, cli } = workingOver(twoStories, () => agentSessionEndOf("A check still fails."));
  const { exitCode, writtenTexts } = await runWork(cli, ["work", "work/plan.json"]);
  assert.equal(exitCode, EXIT_FAILURE);
  assert.equal(agentSessions.prompts.length, 1);
  assert.match(writtenTexts.join(""), /Story 1.*Title 1: stopped[\s\S]*A check still fails\./);
});

test("a session that stopped saying nothing, no story made done, stops the run saying so (CORE Story 73 scenario 6)", async () => {
  const workRunReport = await workRunReportOf(workingOver(twoStories, () => agentSessionEndOf("")));
  assert.equal(
    workRunReport.workStoryReports[0]!.data.stopReason,
    "The session stopped with no story made done, and said nothing.",
  );
});

test("Claude Code failing mid-run stops it at that story, saying why, and the stories done before it are still answered (CORE Story 73 scenario 6, scenario 7)", async () => {
  const workingRun = workingOver(twoStories, (nextStoryId, markStoryDone) => {
    if (nextStoryId === "Story 2")
      throw new FailedAgentCliFault('"claude" could not be started: spawn EACCES', 'Check that "claude" runs here.', {
        internal: false,
      });
    markStoryDone(nextStoryId);
    return agentSessionEndOf();
  });
  const workRunReport = await workRunReportOf(workingRun);
  assert.equal(workingRun.agentSessions.prompts.length, 2);
  assert.equal(workRunReport.isEveryStoryDone, false);
  assert.deepEqual(
    workRunReport.workStoryReports.map(({ data: { state } }) => state),
    ["done", "stopped"],
  );
  assert.match(workRunReport.workStoryReports[1]!.data.stopReason!, /could not be started: spawn EACCES/);
});

test("an internal fault mid-run stops the run at that story in the system's own words, and is logged for whoever runs it (CORE Story 73 scenario 6)", async () => {
  const workingRun = workingOver(twoStories, (nextStoryId, markStoryDone) => {
    if (nextStoryId === "Story 2")
      throw new FailedAgentCliFault("/Users/someone/.claude broke while starting", "Look at the machine.");
    markStoryDone(nextStoryId);
    return agentSessionEndOf();
  });
  const workRunReport = await workRunReportOf(workingRun);
  assert.equal(workRunReport.workStoryReports[1]!.data.stopReason, "Something went wrong on our side.");
  assert.match(workingRun.progressReporter.problems.join(""), /\/Users\/someone\/\.claude broke while starting/);
});

test("a session that takes every story not done out of the plan leaves every story done: the run ends (CORE Story 73 scenario 3)", async () => {
  const workingRun = workingOver(twoStories, () => {
    workingRun.fileReaders.writeFile(planUrl, planTextOf([storyOf(1, { status: "Done" })]));
    return agentSessionEndOf("Took Story 2 out.");
  });
  const workRunReport = await workRunReportOf(workingRun);
  assert.equal(workRunReport.isEveryStoryDone, true);
  assert.deepEqual(
    workRunReport.workStoryReports.map(({ data: { id, state } }) => [id, state]),
    [["Story 1", "done"]],
  );
});

test("a session that leaves the plan unreadable stops the run at its story, saying why, and the stories done before it are still answered (CORE Story 73 scenario 6, scenario 7)", async () => {
  const workingRun = workingOver(twoStories, (nextStoryId, markStoryDone) => {
    if (nextStoryId === "Story 2") workingRun.fileReaders.writeFile(planUrl, "{ not json");
    else markStoryDone(nextStoryId);
    return agentSessionEndOf();
  });
  const workRunReport = await workRunReportOf(workingRun);
  assert.deepEqual(
    workRunReport.workStoryReports.map(({ data: { state } }) => state),
    ["done", "stopped"],
  );
  assert.match(workRunReport.workStoryReports[1]!.data.stopReason!, /cannot be read as a plan: it is no JSON/);
});

test("cw work answers once when it ends, each story done, not started or stopped, and exits 0 only where every story is done (CORE Story 73 scenario 7)", async () => {
  const doneRun = workingOver(twoStories, (nextStoryId, markStoryDone) => {
    markStoryDone(nextStoryId);
    return agentSessionEndOf();
  });
  const doneWork = await runWork(doneRun.cli, ["work", "work/plan.json"]);
  assert.equal(doneWork.exitCode, EXIT_OK);
  const doneAnswerText = doneWork.writtenTexts.join("");
  assert.match(doneAnswerText, /Story 1.*Title 1/);
  assert.match(doneAnswerText, /Story 2.*Title 2/);
  assert.match(doneAnswerText, /Every story is done\./);
  // Nothing printed while it ran but the lines of each session started and
  // each story done.
  assert.deepEqual(doneRun.progressReporter.reports, [
    "Story 1 starts · 0 of 2 stories done\n",
    "Story 1 done · 1 of 2 stories done\n",
    "Story 2 starts · 1 of 2 stories done\n",
    "Story 2 done · 2 of 2 stories done\n",
  ]);

  const stoppedRun = workingOver([...twoStories, storyOf(3)], (nextStoryId, markStoryDone) => {
    if (nextStoryId === "Story 2") return agentSessionEndOf("Stuck.");
    markStoryDone(nextStoryId);
    return agentSessionEndOf();
  });
  const stoppedWork = await runWork(stoppedRun.cli, ["work", "work/plan.json"]);
  assert.equal(stoppedWork.exitCode, EXIT_FAILURE);
  const stoppedAnswerText = stoppedWork.writtenTexts.join("");
  assert.match(stoppedAnswerText, /Story 2.*Title 2: stopped\n {4}Stuck\./);
  assert.match(stoppedAnswerText, /Story 3.*Title 3: not started/);
  assert.match(stoppedAnswerText, /The run stopped before every story was done\./);
});

test("a plan every story of which is done starts no session, and answers that every story is done (CORE Story 73 scenario 8, CORE Story 76 scenario 5)", async () => {
  const workingRun = workingOver([storyOf(1, { status: "Done" }), storyOf(2, { status: "Done" })], () =>
    assert.fail("no session starts"),
  );
  const { exitCode, writtenTexts } = await runWork(workingRun.cli, ["work", "work/plan.json"]);
  assert.equal(exitCode, EXIT_OK);
  assert.match(writtenTexts.join(""), /Every story is done\./);
});

test("cw work is refused, starting no session, naming why: a plan it cannot read, no implement command, an unknown status, a folder, no Claude Code; a plan refused shows one as it is written (CORE Story 73 scenario 9, CORE Story 76 scenario 4)", async () => {
  const noSession = () => assert.fail("no session starts");
  const refusals: readonly [ReturnType<typeof workingOver>, RegExp][] = [
    [workingOver(twoStories, noSession, { planText: "{ not json" }), /cannot be read as a plan: it is no JSON/],
    [
      workingOver(twoStories, noSession, { planText: '{ "commands": { "implement": "/build-next" }, "tasks": [] }' }),
      /holds no "stories" list/,
    ],
    [
      workingOver(twoStories, noSession, {
        planText: '{ "commands": { "implement": "/build-next" }, "stories": [{ "title": "No id" }] }',
      }),
      /a story is not \{ "id" \}/,
    ],
    [
      workingOver(twoStories, noSession, { planText: '{ "stories": [{ "id": "Story 1", "status": "Todo" }] }' }),
      /names no "commands": \{ "implement" \}/,
    ],
    [
      workingOver(twoStories, noSession, {
        planText: '{ "commands": { "implement": " " }, "stories": [{ "id": "Story 1" }] }',
      }),
      /names no "commands": \{ "implement" \}/,
    ],
    [
      workingOver(twoStories, noSession, {
        planText:
          '{ "commands": { "implement": "/build-next" }, "stories": [{ "id": "Story 1", "status": "Finished" }] }',
      }),
      /a story is not \{ "id" \}/,
    ],
    [workingOver(twoStories, noSession, { isClaudeInstalled: false }), /Claude Code's own command line/],
    [
      workingOver(twoStories, noSession, {
        workPlanRepository: {
          loadWorkPlan: async () => {
            throw new UnreadableFileFault("work/plan.json is a folder.", "Name a file.", { internal: false });
          },
        },
      }),
      /work\/plan\.json cannot be read as a plan: work\/plan\.json is a folder\./,
    ],
  ];
  for (const [workingRun, refusalPattern] of refusals) {
    const { exitCode, writtenTexts } = await runWork(workingRun.cli, ["work", "work/plan.json"]);
    assert.equal(exitCode, EXIT_FAILURE);
    assert.match(writtenTexts.join(""), refusalPattern);
    if (!refusalPattern.source.includes("Claude Code"))
      assert.match(
        writtenTexts.join(""),
        /\{ "commands": \{ "implement": "\/build-next-story" \}, "stories": \[\{ "id": "Story 1", "title": "First", "status": "Todo" \}\] \}/,
      );
    assert.deepEqual(workingRun.agentSessions.prompts, []);
  }
});

test("cw work with a prompt runs it, as typed, in one fresh session, asking no one (CORE Story 74 scenario 1)", async () => {
  const workingRun = workingOver([], () => agentSessionEndOf("Wrote the file."));
  const { exitCode, writtenTexts } = await runWork(workingRun.cli, ["work", "Write hello.txt saying hello"]);
  assert.equal(exitCode, EXIT_OK);
  assert.deepEqual(workingRun.agentSessions.prompts, ["Write hello.txt saying hello"]);
  assert.deepEqual(workingRun.agentSessions.resumedSessionIds, []);
  assert.match(writtenTexts.join(""), /Wrote the file\./);
});

test("a prompt's session is answered only once the adapter says it and its subagents have stopped (CORE Story 74 scenario 2)", async () => {
  let isSubagentStopped = false;
  const workingRun = workingOver([], async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    isSubagentStopped = true;
    return agentSessionEndOf("All stopped.");
  });
  const promptRunReportDTO = await workingRun.charterRuntimeApp.runWork("Do it");
  assert.equal(isSubagentStopped, true);
  assert.equal(promptRunReportDTO.type, "PromptRunReport");
});

test("a prompt's session stopped for the usage is waited out and that same session resumed (CORE Story 74 scenario 3)", async () => {
  const usageBackMoment = new Date("2026-12-10T15:00:00Z");
  const workingRun = workingOver([], (_prompt, _markStoryDone, resumedSessionId) =>
    resumedSessionId === undefined ? usageRunOutEndOf(usageBackMoment) : agentSessionEndOf("Done at last."),
  );
  const promptRunReportDTO = await workingRun.charterRuntimeApp.runWork("Do it");
  assert.deepEqual(workingRun.agentSessions.waitedUntilMoments, [usageBackMoment]);
  assert.deepEqual(workingRun.agentSessions.resumedSessionIds, ["session-1"]);
  assert.deepEqual(workingRun.progressReporter.reports, [
    "The prompt starts\n",
    "The prompt waits for usage till 2026-12-10 15:00:00 UTC\n",
    "The prompt resumes, its usage back\n",
  ]);
  assert.equal(promptRunReportDTO.type, "PromptRunReport");
  if (promptRunReportDTO.type !== "PromptRunReport") return;
  assert.deepEqual(promptRunReportDTO.data, { prompt: "Do it", isDone: true, lastMessageText: "Done at last." });
});

test("what a session does is shown under the line of its story, or of the prompt, the last 20 lines alone, cleared once it stops", async () => {
  const workingRun = workingOver(twoStories, (nextStoryId, markStoryDone, _resumedSessionId, reportSessionActivity) => {
    for (let toolNumber = 1; toolNumber <= 22; toolNumber += 1)
      reportSessionActivity(`Read ${nextStoryId}/${toolNumber}`);
    markStoryDone(nextStoryId);
    return agentSessionEndOf();
  });
  await workingRun.charterRuntimeApp.runWork("work/plan.json");
  // Only what each story is said to do stays printed.
  assert.deepEqual(workingRun.progressReporter.reports, [
    "Story 1 starts · 0 of 2 stories done\n",
    "Story 1 done · 1 of 2 stories done\n",
    "Story 2 starts · 1 of 2 stories done\n",
    "Story 2 done · 2 of 2 stories done\n",
  ]);
  const { liveReports } = workingRun.progressReporter;
  assert.equal(liveReports.length, 2 * 23);
  assert.deepEqual(liveReports[0], ["  › Read Story 1/1"]);
  assert.equal(liveReports[19]!.length, 20);
  // Past 20, the first line shown is let go for the newest.
  assert.deepEqual(
    liveReports[21],
    Array.from({ length: 20 }, (_, lineIndex) => `  › Read Story 1/${lineIndex + 3}`),
  );
  assert.deepEqual(liveReports[22], []);
  assert.deepEqual(liveReports.at(-1), []);
  const promptRun = workingOver([], (_prompt, _markStoryDone, _resumedSessionId, reportSessionActivity) => {
    reportSessionActivity("Looking around.");
    return agentSessionEndOf();
  });
  await promptRun.charterRuntimeApp.runWork("Do it");
  assert.deepEqual(promptRun.progressReporter.reports, ["The prompt starts\n"]);
  assert.deepEqual(promptRun.progressReporter.liveReports, [["  › Looking around."], []]);
});

test("a prompt's run answers once with the session's last message, exiting 0 only where it ended with no error (CORE Story 74 scenario 4)", async () => {
  const failedRun = workingOver([], () => ({ lastMessageText: "It broke.", hasEndedInError: true }));
  const { exitCode, writtenTexts } = await runWork(failedRun.cli, ["work", "Do it"]);
  assert.equal(exitCode, EXIT_FAILURE);
  assert.match(writtenTexts.join(""), /It broke\./);
  assert.deepEqual(failedRun.progressReporter.reports, ["The prompt starts\n", "The prompt stopped\n"]);
});

test("cw work with a prompt is refused, starting no session, where Claude Code cannot be started (CORE Story 74 scenario 5)", async () => {
  const workingRun = workingOver([], () => assert.fail("no session starts"), { isClaudeInstalled: false });
  const { exitCode, writtenTexts } = await runWork(workingRun.cli, ["work", "Do it"]);
  assert.equal(exitCode, EXIT_FAILURE);
  assert.match(writtenTexts.join(""), /Claude Code's own command line/);
  assert.deepEqual(workingRun.agentSessions.prompts, []);
});

test("what follows cw work is a plan where it names a .json file there, else a prompt (CORE Story 75 scenario 1)", async () => {
  const workingRun = workingOver(twoStories, (nextStoryId, markStoryDone) => {
    if (nextStoryId.startsWith("Story ")) markStoryDone(nextStoryId);
    return agentSessionEndOf();
  });
  const planRun = await runWork(workingRun.cli, ["work", "work/plan.json"]);
  assert.equal(planRun.exitCode, EXIT_OK);
  assert.deepEqual(workingRun.agentSessions.prompts, [implementCommand, implementCommand]);
  const promptRun = await runWork(workingRun.cli, ["work", "work/nope.json"]);
  assert.equal(promptRun.exitCode, EXIT_OK);
  assert.equal(workingRun.agentSessions.prompts.at(-1), "work/nope.json");
  const dotPlanRun = await runWork(workingRun.cli, ["work", "./work/plan.json"]);
  assert.equal(dotPlanRun.exitCode, EXIT_OK);
  assert.equal(workingRun.agentSessions.prompts.length, 3);
});

test("a session stopped because the usage ran out is not stopped: the run says it waits till the time named, starts nothing before, then resumes that same session (CORE Story 75 scenario 2)", async () => {
  const usageBackMoment = new Date("2026-12-10T15:00:00Z");
  const workingRun = workingOver(twoStories, (nextStoryId, markStoryDone, resumedSessionId) => {
    if (resumedSessionId === undefined && nextStoryId === "Story 1") return usageRunOutEndOf(usageBackMoment);
    // Nothing is resumed or started before the usage comes back.
    assert.ok(workingRun.clock.tellTime() >= usageBackMoment);
    markStoryDone(resumedSessionId === undefined ? nextStoryId : "Story 1");
    return agentSessionEndOf();
  });
  const workRunReport = await workRunReportOf(workingRun);
  assert.equal(workRunReport.isEveryStoryDone, true);
  assert.deepEqual(workingRun.agentSessions.waitedUntilMoments, [usageBackMoment]);
  assert.deepEqual(workingRun.agentSessions.resumedSessionIds, ["session-1"]);
  assert.equal(workingRun.agentSessions.prompts.length, 3);
  assert.equal(
    workingRun.progressReporter.reports[1],
    "Story 1 waits for usage till 2026-12-10 15:00:00 UTC · 0 of 2 stories done\n",
  );
});

test("the usage run out with no time said for its return: the run tries again at intervals, with no limit, until the session goes on (CORE Story 75 scenario 3)", async () => {
  let usageRunOutCount = 0;
  const workingRun = workingOver(twoStories, (nextStoryId, markStoryDone, resumedSessionId) => {
    if (resumedSessionId !== undefined || nextStoryId === "Story 1") {
      // Out three times over: once started, then twice more resumed.
      if (usageRunOutCount < 3) {
        usageRunOutCount += 1;
        return usageRunOutEndOf();
      }
      markStoryDone("Story 1");
      return agentSessionEndOf();
    }
    markStoryDone(nextStoryId);
    return agentSessionEndOf();
  });
  const workRunReport = await workRunReportOf(workingRun);
  assert.equal(workRunReport.isEveryStoryDone, true);
  assert.deepEqual(workingRun.agentSessions.resumedSessionIds, ["session-1", "session-1", "session-1"]);
  // Every 15 minutes from the clock's start.
  assert.deepEqual(
    workingRun.agentSessions.waitedUntilMoments.map((waitedUntilMoment) => waitedUntilMoment.toISOString()),
    ["2026-12-10T12:15:00.000Z", "2026-12-10T12:30:00.000Z", "2026-12-10T12:45:00.000Z"],
  );
  assert.equal(
    workingRun.progressReporter.reports[1],
    "Story 1 waits for usage, which named no time: trying again at 2026-12-10 12:15:00 UTC · 0 of 2 stories done\n",
  );
});

test("a usage limit naming a time already past is tried again one interval from now, saying so (CORE Story 75 scenario 3)", async () => {
  const workingRun = workingOver(twoStories, (nextStoryId, markStoryDone, resumedSessionId) => {
    if (resumedSessionId === undefined && nextStoryId === "Story 1")
      return usageRunOutEndOf(new Date("2026-12-10T11:00:00Z"));
    markStoryDone(resumedSessionId === undefined ? nextStoryId : "Story 1");
    return agentSessionEndOf();
  });
  await workRunReportOf(workingRun);
  assert.deepEqual(workingRun.agentSessions.waitedUntilMoments, [new Date("2026-12-10T12:15:00Z")]);
  assert.equal(
    workingRun.progressReporter.reports[1],
    "Story 1 waits for usage, whose time has passed: trying again at 2026-12-10 12:15:00 UTC · 0 of 2 stories done\n",
  );
});

test("the interval a run tries again at, where the limit named no time, is the one runtime's settings give (CORE-FR-259)", async () => {
  let usageRunOutCount = 0;
  const workingRun = workingOver(
    twoStories,
    (nextStoryId, markStoryDone, resumedSessionId) => {
      if (resumedSessionId === undefined && nextStoryId === "Story 1" && usageRunOutCount === 0) {
        usageRunOutCount += 1;
        return usageRunOutEndOf();
      }
      markStoryDone(resumedSessionId === undefined ? nextStoryId : "Story 1");
      return agentSessionEndOf();
    },
    { usageRetryIntervalMs: 5 * 60 * 1000 },
  );
  await workRunReportOf(workingRun);
  assert.deepEqual(
    workingRun.agentSessions.waitedUntilMoments.map((waitedUntilMoment) => waitedUntilMoment.toISOString()),
    ["2026-12-10T12:05:00.000Z"],
  );
});

test("an interval to try again at that is no whole number of milliseconds above 0 and at most a day is the engine's own fault, refused before any session runs (CORE-FR-259)", async () => {
  for (const usageRetryIntervalMs of [0, -1, Number.NaN, 24 * 60 * 60 * 1000 + 1])
    for (const planOrPrompt of ["work/plan.json", "Do it"]) {
      const workingRun = workingOver(twoStories, () => agentSessionEndOf(), { usageRetryIntervalMs });
      const workRunReportDTO = await workingRun.charterRuntimeApp.runWork(planOrPrompt);
      assert.equal(workRunReportDTO.type, "Fault");
      if (workRunReportDTO.type !== "Fault") return;
      assert.equal(workRunReportDTO.data.name, "InternalFault");
      assert.match(workingRun.progressReporter.problems.join("\n"), /InvalidUsageRetryIntervalFault/);
      assert.deepEqual(workingRun.agentSessions.prompts, []);
    }
});

test("a session resumed is told only that the usage is back and to go on; one that can no longer be resumed is started fresh on the same command (CORE Story 75 scenario 4)", async () => {
  const resumedRun = workingOver(twoStories, (nextStoryId, markStoryDone, resumedSessionId) => {
    if (resumedSessionId === undefined && nextStoryId === "Story 1") return usageRunOutEndOf();
    markStoryDone(resumedSessionId === undefined ? nextStoryId : "Story 1");
    return agentSessionEndOf();
  });
  await workRunReportOf(resumedRun);
  assert.equal(resumedRun.agentSessions.prompts[1], "Your Claude usage has come back. Go on from where you stopped.");

  const goneRun = workingOver(twoStories, (nextStoryId, markStoryDone, resumedSessionId) => {
    if (resumedSessionId !== undefined)
      return {
        lastMessageText: `No conversation found with session ID: ${resumedSessionId}`,
        hasEndedInError: true,
        isSessionGone: true,
      };
    if (nextStoryId === "Story 1" && goneRun.agentSessions.prompts.length === 1) return usageRunOutEndOf();
    markStoryDone(nextStoryId);
    return agentSessionEndOf();
  });
  const workRunReport = await workRunReportOf(goneRun);
  assert.equal(workRunReport.isEveryStoryDone, true);
  assert.deepEqual(goneRun.agentSessions.prompts.slice(2), [implementCommand, implementCommand]);
});

test("the run prints one line each time a story is done, stops, or waits for usage, naming the story and how many are done, then ends on its one answer (CORE Story 75 scenario 5)", async () => {
  const usageBackMoment = new Date("2026-12-10T15:00:00Z");
  const workingRun = workingOver([...twoStories, storyOf(3)], (nextStoryId, markStoryDone, resumedSessionId) => {
    if (resumedSessionId !== undefined) {
      markStoryDone("Story 2");
      return agentSessionEndOf();
    }
    if (nextStoryId === "Story 1") {
      markStoryDone("Story 1");
      return agentSessionEndOf();
    }
    if (nextStoryId === "Story 2") return usageRunOutEndOf(usageBackMoment);
    return agentSessionEndOf("Blocked.");
  });
  await workRunReportOf(workingRun);
  assert.deepEqual(workingRun.progressReporter.reports, [
    "Story 1 starts · 0 of 3 stories done\n",
    "Story 1 done · 1 of 3 stories done\n",
    "Story 2 starts · 1 of 3 stories done\n",
    "Story 2 waits for usage till 2026-12-10 15:00:00 UTC · 1 of 3 stories done\n",
    "Story 2 resumes, its usage back · 1 of 3 stories done\n",
    "Story 2 done · 2 of 3 stories done\n",
    "Story 3 starts · 2 of 3 stories done\n",
    "Story 3 stopped · 2 of 3 stories done\n",
  ]);
});

test("each fresh session over a plan is said as it starts, naming the first story not done and how many are done (CORE Story 77 scenario 1, CORE-SC-081)", async () => {
  const workingRun = workingOver(twoStories, (nextStoryId, markStoryDone) => {
    // The line is printed before the session's work is over.
    assert.equal(
      workingRun.progressReporter.reports.at(-1),
      `${nextStoryId} starts · ${nextStoryId === "Story 1" ? 0 : 1} of 2 stories done\n`,
    );
    markStoryDone(nextStoryId);
    return agentSessionEndOf();
  });
  await workRunReportOf(workingRun);
  assert.equal(workingRun.agentSessions.prompts.length, 2);
});

test("a prompt's session is said as it starts (CORE Story 77 scenario 2)", async () => {
  const workingRun = workingOver([], () => {
    assert.deepEqual(workingRun.progressReporter.reports, ["The prompt starts\n"]);
    return agentSessionEndOf("Done.");
  });
  const promptRunReportDTO = await workingRun.charterRuntimeApp.runWork("Do it");
  assert.equal(promptRunReportDTO.type, "PromptRunReport");
  assert.deepEqual(workingRun.progressReporter.reports, ["The prompt starts\n"]);
});

test("a session resumed once the usage is back, or started afresh where it is gone, is said so, naming the story the wait named (CORE Story 77 scenario 3)", async () => {
  const goneRun = workingOver(twoStories, (nextStoryId, markStoryDone, resumedSessionId) => {
    if (resumedSessionId !== undefined)
      return {
        lastMessageText: `No conversation found with session ID: ${resumedSessionId}`,
        hasEndedInError: true,
        isSessionGone: true,
      };
    if (nextStoryId === "Story 1" && goneRun.agentSessions.prompts.length === 1)
      return usageRunOutEndOf(new Date("2026-12-10T15:00:00Z"));
    markStoryDone(nextStoryId);
    return agentSessionEndOf();
  });
  await workRunReportOf(goneRun);
  assert.deepEqual(goneRun.progressReporter.reports.slice(0, 5), [
    "Story 1 starts · 0 of 2 stories done\n",
    "Story 1 waits for usage till 2026-12-10 15:00:00 UTC · 0 of 2 stories done\n",
    "Story 1 resumes, its usage back · 0 of 2 stories done\n",
    "Story 1 starts afresh, its session gone · 0 of 2 stories done\n",
    "Story 1 done · 1 of 2 stories done\n",
  ]);
});
