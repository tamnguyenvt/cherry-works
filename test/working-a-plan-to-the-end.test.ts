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
import { InMemoryGitHistory } from "../src/module/runtime/infra/in-memory/in-memory-git-history.adapter.js";
import type { ForTellingTime } from "../src/module/shared/app/port/out/telling-time.port.js";
import { InMemoryFileOutput } from "../src/module/shared/infra/in-memory/in-memory-file-output.adapter.js";
import { InMemoryFileReaders } from "../src/module/shared/infra/in-memory/in-memory-file-readers.adapter.js";
import { InMemoryReporter } from "../src/module/shared/infra/in-memory/in-memory-reporter.adapter.js";
import { Commander } from "../src/presentation/cli/cli.commander.js";
import { EXIT_FAILURE, EXIT_OK } from "../src/presentation/cli/commands/command.interface.js";
import { COMMANDS } from "../src/presentation/cli/commands/index.js";
import { authoringCharterOf, commandLineOf, runningCharterOf } from "./use-cases-of.js";

const planUrl = new URL("file:///repo/specs/plan.json");
const specUrl = new URL("file:///repo/specs/spec-core.md");

/** One primitive of the sdd charter, as `cw charter pull` puts it down. */
const sddPrimitiveFile = (kind: string, id: string) => ({
  [`file:///repo/.cw/charter/sdd/primitive/${kind}/${id}/index.md`]: [
    "---",
    `kind: ${kind}`,
    `id: ${id}`,
    `description: What ${id} is for.`,
    'triggers: ["a request"]',
    "---",
    "",
    "Body.",
    "",
  ].join("\n"),
});

/** A story of the plan as it is listed: done ones carry their evidence. */
interface PlannedStory {
  readonly id: string;
  readonly title: string;
  readonly dependsOn: readonly string[];
  readonly status: "Todo" | "In Progress" | "Done";
}

const planTextOf = (plannedStories: readonly PlannedStory[]) =>
  `${JSON.stringify(
    {
      stories: plannedStories.map(({ id, title, dependsOn, status }) => ({
        id,
        title,
        dependsOn,
        ...(status === "Done" ? { evidence: { summary: "tests pass", date: "2026-12-09" } } : {}),
      })),
    },
    null,
    2,
  )}\n`;

const specTextOf = (plannedStories: readonly PlannedStory[]) =>
  [
    "# Spec: Core",
    "",
    ...plannedStories.flatMap(({ id, title, status }) => [
      `### ${id} - ${title} (Priority: P1)`,
      "",
      `**Status**: ${status}`,
      "",
      "A journey.",
      "",
    ]),
  ].join("\n");

const twoStories: readonly PlannedStory[] = [
  { id: "CORE Story 1", title: "First", dependsOn: [], status: "Todo" },
  { id: "CORE Story 2", title: "Second", dependsOn: ["CORE Story 1"], status: "Todo" },
];

/** Where a session left a story: committed or not, on the branch it landed
 *  it into. */
interface StoryLanding {
  readonly isCommitted?: boolean;
  readonly landingBranchName?: string;
}

/**
 * A repository set up for spec-driven development holding this plan, its
 * charter the sdd charter's two playbooks unless a test leaves one out; and
 * `cw work` over it, each session doing what `workSession` does.
 */
const workingOver = (
  plannedStories: readonly PlannedStory[],
  workSession: (
    prompt: string,
    landStory: (storyId: string, { isCommitted, landingBranchName }?: StoryLanding) => void,
    resumedSessionId: string | undefined,
  ) => HeldAgentSessionEnd | Promise<HeldAgentSessionEnd>,
  {
    charterFiles = { ...sddPrimitiveFile("playbook", "sdd-implement"), ...sddPrimitiveFile("skill", "sdd-finish") },
    isClaudeInstalled = true,
    branchName = "012-phase" as string | null,
    planText = planTextOf(plannedStories),
    specText = specTextOf(plannedStories),
    workPlanRepository = undefined as ForLoadingWorkPlans | undefined,
    usageRetryIntervalMs = undefined as number | undefined,
  } = {},
) => {
  const fileReaders = new InMemoryFileReaders({
    "file:///repo/.cw/settings.json": `${JSON.stringify({ agents: ["claude"] })}\n`,
    [planUrl.href]: planText,
    [specUrl.href]: specText,
    ...charterFiles,
  });
  const fileOutput = new InMemoryFileOutput(fileReaders);
  const gitHistory = new InMemoryGitHistory(branchName);
  let currentStories = [...plannedStories];
  // What /sdd-implement and /sdd-finish leave of one story: its spec marks
  // it Done, the plan holds its evidence, and its commit lands on the branch
  // the session is left on, the one the run started on unless named.
  const landStory = (storyId: string, { isCommitted = true, landingBranchName }: StoryLanding = {}) => {
    currentStories = currentStories.map((story) => (story.id === storyId ? { ...story, status: "Done" } : story));
    fileReaders.writeFile(planUrl, planTextOf(currentStories));
    fileReaders.writeFile(specUrl, specTextOf(currentStories));
    if (landingBranchName !== undefined) gitHistory.checkOutBranch(landingBranchName);
    const committedBranchName = landingBranchName ?? branchName;
    if (isCommitted && committedBranchName !== null)
      gitHistory.addCommit(
        committedBranchName,
        `${storyId}: ${currentStories.find((story) => story.id === storyId)!.title}`,
      );
  };
  // The moment it is, moved on at once to each moment the usage is waited
  // for till.
  let currentMoment = new Date("2026-12-10T12:00:00Z");
  const clock: ForTellingTime = { tellTime: () => currentMoment };
  const agentSessions = new InMemoryAgentSessions(
    (prompt, resumedSessionId) => workSession(prompt, landStory, resumedSessionId),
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
    gitHistoryReader: gitHistory,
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
  return { charterRuntimeApp, agentSessions, cli, gitHistory, fileReaders, progressReporter, clock };
};

/** The id of the story a session was given to implement. */
const storyIdOf = (prompt: string) => /\/sdd-implement (.+?), then/.exec(prompt)![1]!;

/** How a session ended, saying this last. */
const agentSessionEndOf = (lastMessageText = "Finished."): HeldAgentSessionEnd => ({ lastMessageText });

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

test("cw work starts one fresh session for the first story ready, given it to implement and then finish (CORE Story 73 scenario 1)", async () => {
  const { charterRuntimeApp, agentSessions } = workingOver(twoStories, (prompt, landStory) => {
    landStory(storyIdOf(prompt));
    return agentSessionEndOf();
  });
  await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.match(agentSessions.prompts[0]!, /Run \/sdd-implement CORE Story 1, then \/sdd-finish\./);
});

test("a session is over only once the subagents it started have stopped: a story they finish after it stopped is done (CORE Story 73 scenario 2)", async () => {
  const { charterRuntimeApp, agentSessions } = workingOver(twoStories, async (prompt, landStory) => {
    // The session's own turn ends first; its subagent lands the story after.
    await new Promise((resolve) => setTimeout(resolve, 5));
    landStory(storyIdOf(prompt));
    return agentSessionEndOf("Waiting on the subagent.");
  });
  const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") return;
  assert.equal(agentSessions.prompts.length, 2);
  assert.deepEqual(
    workRunReportDTO.data.workStoryReports.map(({ data: { state } }) => state),
    ["done", "done"],
  );
});

test("each story done — marked Done, its evidence in the plan, its commit landed — starts the next session, until every story is done (CORE Story 73 scenario 3)", async () => {
  const { charterRuntimeApp, agentSessions } = workingOver(twoStories, (prompt, landStory) => {
    landStory(storyIdOf(prompt));
    return agentSessionEndOf();
  });
  const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.deepEqual(agentSessions.prompts.map(storyIdOf), ["CORE Story 1", "CORE Story 2"]);
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") return;
  assert.equal(workRunReportDTO.data.isEveryStoryDone, true);
  assert.deepEqual(
    workRunReportDTO.data.workStoryReports.map(({ data: { state } }) => state),
    ["done", "done"],
  );
});

test("a story whose commit is left on a branch other than the one the run started on, a story branch, has not landed: it is not done (CORE Story 73 scenario 4)", async () => {
  const { charterRuntimeApp, agentSessions } = workingOver(twoStories, (prompt, landStory) => {
    landStory(storyIdOf(prompt), { landingBranchName: "task/core-1-first" });
    return agentSessionEndOf("Finished.");
  });
  const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.equal(agentSessions.prompts.length, 1);
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") return;
  assert.equal(workRunReportDTO.data.workStoryReports[0]!.data.state, "stopped");
});

test("a story a session marks Done without being given it is checked as well: not landed, the run stops naming it (CORE Story 73 scenario 4, scenario 6)", async () => {
  const { charterRuntimeApp, agentSessions } = workingOver(twoStories, (prompt, landStory) => {
    landStory(storyIdOf(prompt));
    landStory("CORE Story 2", { isCommitted: false });
    return agentSessionEndOf();
  });
  const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.equal(agentSessions.prompts.length, 1);
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") return;
  assert.equal(workRunReportDTO.data.isEveryStoryDone, false);
  assert.deepEqual(
    workRunReportDTO.data.workStoryReports.map(({ data: { state } }) => state),
    ["done", "stopped"],
  );
  assert.match(
    workRunReportDTO.data.workStoryReports[1]!.data.stopReason!,
    /Marked Done, but no commit of it landed on 012-phase/,
  );
});

test("a story marked Done whose commit has not landed on the branch is not done (CORE Story 73 scenario 4)", async () => {
  const { charterRuntimeApp, agentSessions } = workingOver(twoStories, (prompt, landStory) => {
    landStory(storyIdOf(prompt), { isCommitted: false });
    return agentSessionEndOf("Done, not finished.");
  });
  const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.equal(agentSessions.prompts.length, 1);
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") return;
  assert.equal(workRunReportDTO.data.workStoryReports[0]!.data.state, "stopped");
  assert.equal(
    workRunReportDTO.data.workStoryReports[0]!.data.stopReason,
    "Marked Done, but no commit of it landed on 012-phase. Done, not finished.",
  );
});

test("a commit lands a story wherever its subject names the story's id, but never as the start of a longer id (CORE Story 73 scenario 3, scenario 4)", async () => {
  const oneStory: readonly PlannedStory[] = [{ id: "CORE Story 1", title: "First", dependsOn: [], status: "Todo" }];
  for (const [commitSubject, expectedState] of [
    ["feat: CORE Story 1 First", "done"],
    ["CORE Story 10: Tenth", "stopped"],
  ] as const) {
    const { charterRuntimeApp, gitHistory } = workingOver(oneStory, (prompt, landStory) => {
      landStory(storyIdOf(prompt), { isCommitted: false });
      gitHistory.addCommit("012-phase", commitSubject);
      return agentSessionEndOf();
    });
    const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
    assert.equal(workRunReportDTO.type, "WorkRunReport");
    if (workRunReportDTO.type !== "WorkRunReport") return;
    assert.equal(workRunReportDTO.data.workStoryReports[0]!.data.state, expectedState, commitSubject);
  }
});

test("Claude Code failing mid-run stops it at that story, saying why, and the stories done before it are still answered (CORE Story 73 scenario 6, scenario 7)", async () => {
  const { charterRuntimeApp, agentSessions } = workingOver(twoStories, (prompt, landStory) => {
    if (storyIdOf(prompt) === "CORE Story 2")
      throw new FailedAgentCliFault('"claude" could not be started: spawn EACCES', 'Check that "claude" runs here.', {
        internal: false,
      });
    landStory(storyIdOf(prompt));
    return agentSessionEndOf();
  });
  const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.equal(agentSessions.prompts.length, 2);
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") return;
  assert.equal(workRunReportDTO.data.isEveryStoryDone, false);
  assert.deepEqual(
    workRunReportDTO.data.workStoryReports.map(({ data: { state } }) => state),
    ["done", "stopped"],
  );
  assert.match(workRunReportDTO.data.workStoryReports[1]!.data.stopReason!, /could not be started: spawn EACCES/);
});

test("an internal fault mid-run stops the run at that story in the system's own words, and is logged for whoever runs it (CORE Story 73 scenario 6)", async () => {
  const { charterRuntimeApp, progressReporter } = workingOver(twoStories, (prompt, landStory) => {
    if (storyIdOf(prompt) === "CORE Story 2")
      throw new FailedAgentCliFault("/Users/someone/.claude broke while starting", "Look at the machine.");
    landStory(storyIdOf(prompt));
    return agentSessionEndOf();
  });
  const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") return;
  assert.equal(workRunReportDTO.data.workStoryReports[1]!.data.stopReason, "Something went wrong on our side.");
  assert.match(progressReporter.problems.join(""), /\/Users\/someone\/\.claude broke while starting/);
});

test("a story checked done, then set back from Done by a later session, is given again, and left not done it stops the run (CORE Story 73 scenario 6)", async () => {
  const setBackStories: readonly PlannedStory[] = [
    { ...twoStories[0]!, status: "Todo" },
    { ...twoStories[1]!, status: "Done" },
  ];
  const { charterRuntimeApp, agentSessions, fileReaders } = workingOver(twoStories, (prompt, landStory) => {
    if (agentSessions.prompts.length > 3) assert.fail("no session past the story set back");
    if (storyIdOf(prompt) === "CORE Story 2") {
      landStory("CORE Story 2");
      fileReaders.writeFile(planUrl, planTextOf(setBackStories));
      fileReaders.writeFile(specUrl, specTextOf(setBackStories));
    } else if (agentSessions.prompts.length === 1) landStory(storyIdOf(prompt));
    return agentSessionEndOf("Left it.");
  });
  const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.equal(agentSessions.prompts.length, 3);
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") return;
  assert.equal(workRunReportDTO.data.isEveryStoryDone, false);
  assert.deepEqual(
    workRunReportDTO.data.workStoryReports.map(({ data: { state } }) => state),
    ["stopped", "done"],
  );
  assert.equal(workRunReportDTO.data.workStoryReports[0]!.data.stopReason, "Left it.");
});

test("the story given left not done stops the run naming another story marked Done and not landed, so neither is lost (CORE Story 73 scenario 4, scenario 6)", async () => {
  const { charterRuntimeApp } = workingOver(twoStories, (_prompt, landStory) => {
    landStory("CORE Story 2", { isCommitted: false });
    return agentSessionEndOf("Could not finish.");
  });
  const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") return;
  assert.equal(workRunReportDTO.data.workStoryReports[0]!.data.state, "stopped");
  assert.equal(
    workRunReportDTO.data.workStoryReports[0]!.data.stopReason,
    "Could not finish. CORE Story 2: Marked Done, but no commit of it landed on 012-phase.",
  );
});

test("a session that takes its story out of the plan stops the run, and the story is still answered as stopped, with its title and why (CORE Story 73 scenario 6, scenario 7)", async () => {
  const { charterRuntimeApp, fileReaders } = workingOver(twoStories, () => {
    fileReaders.writeFile(planUrl, planTextOf([twoStories[1]!]));
    return agentSessionEndOf("Split it.");
  });
  const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") return;
  assert.deepEqual(
    workRunReportDTO.data.workStoryReports.map(({ data: { id, title, state, stopReason } }) => [
      id,
      title,
      state,
      stopReason,
    ]),
    [
      ["CORE Story 2", "Second", "notStarted", undefined],
      ["CORE Story 1", "First", "stopped", "Split it."],
    ],
  );
});

test("a session that leaves no story ready while some are not done stops the run at the first not done, saying why (CORE Story 73 scenario 6)", async () => {
  const waitingStories: readonly PlannedStory[] = [
    { ...twoStories[0]!, status: "Done" },
    { id: "CORE Story 2", title: "Second", dependsOn: ["CORE Story 3"], status: "Todo" },
    { id: "CORE Story 3", title: "Third", dependsOn: ["CORE Story 2"], status: "Todo" },
  ];
  const { charterRuntimeApp, agentSessions, fileReaders } = workingOver(twoStories, (prompt, landStory) => {
    landStory(storyIdOf(prompt));
    fileReaders.writeFile(planUrl, planTextOf(waitingStories));
    fileReaders.writeFile(specUrl, specTextOf(waitingStories));
    return agentSessionEndOf();
  });
  const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.equal(agentSessions.prompts.length, 1);
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") return;
  assert.deepEqual(
    workRunReportDTO.data.workStoryReports.map(({ data: { state } }) => state),
    ["done", "stopped", "notStarted"],
  );
  assert.equal(
    workRunReportDTO.data.workStoryReports[1]!.data.stopReason,
    "No story left is ready: each waits on one that is not done.",
  );
});

test("each session is told nobody will answer it: every gate accepted, every q settled by its recommendation into the handoff note (CORE Story 73 scenario 5)", async () => {
  const { agentSessions, cli } = workingOver(twoStories, (prompt, landStory) => {
    landStory(storyIdOf(prompt));
    return agentSessionEndOf();
  });
  const { writtenTexts } = await runWork(cli, ["work", "--non-interactive", "specs/plan.json"]);
  for (const prompt of agentSessions.prompts) {
    assert.match(prompt, /Nobody will answer you in this session/);
    assert.match(prompt, /Work as \/sdd-implement's \*\*User gate disabled\*\* says, whatever the manifest answers/);
    assert.match(prompt, /Take every gate as accepted/);
    assert.match(prompt, /settle every q by its recommendation, writing what you chose to the story's handoff note/);
  }
  // Nothing asked at the terminal: the one answer is all that was written.
  assert.equal(writtenTexts.length, 1);
});

test("a session over whose story is not done stops the run: no other session, the story and why named, a fault status (CORE Story 73 scenario 6)", async () => {
  const { agentSessions, cli } = workingOver(twoStories, () =>
    agentSessionEndOf("The check still fails after three attempts."),
  );
  const { exitCode, writtenTexts } = await runWork(cli, ["work", "--non-interactive", "specs/plan.json"]);
  assert.equal(agentSessions.prompts.length, 1);
  assert.equal(exitCode, EXIT_FAILURE);
  assert.match(writtenTexts.join(""), /CORE Story 1.*First: stopped\n\s+The check still fails after three attempts\./);
});

test("cw work answers once when it ends, each story done, not started or stopped, and exits 0 only where every story is done (CORE Story 73 scenario 7)", async () => {
  const stoppedWorking = workingOver(twoStories, (prompt, landStory) => {
    if (storyIdOf(prompt) === "CORE Story 1") landStory("CORE Story 1");
    return agentSessionEndOf("Blocked.");
  });
  const stoppedRun = await runWork(stoppedWorking.cli, ["work", "--non-interactive", "specs/plan.json"]);
  assert.equal(stoppedRun.exitCode, EXIT_FAILURE);
  assert.equal(stoppedRun.writtenTexts.length, 1);
  assert.match(stoppedRun.writtenTexts[0]!, /CORE Story 1.*First\n/);
  assert.match(stoppedRun.writtenTexts[0]!, /CORE Story 2.*Second: stopped\n\s+Blocked\./);

  const threeStories: readonly PlannedStory[] = [
    ...twoStories,
    { id: "CORE Story 3", title: "Third", dependsOn: ["CORE Story 2"], status: "Todo" },
  ];
  const notStartedWorking = workingOver(threeStories, () => agentSessionEndOf("Blocked."));
  const notStartedRun = await runWork(notStartedWorking.cli, ["work", "--non-interactive", "specs/plan.json"]);
  assert.match(notStartedRun.writtenTexts[0]!, /CORE Story 2.*Second: not started/);
  assert.match(notStartedRun.writtenTexts[0]!, /CORE Story 3.*Third: not started/);

  const doneWorking = workingOver(twoStories, (prompt, landStory) => {
    landStory(storyIdOf(prompt));
    return agentSessionEndOf();
  });
  const doneRun = await runWork(doneWorking.cli, ["work", "--non-interactive", "specs/plan.json"]);
  assert.equal(doneRun.exitCode, EXIT_OK);
  assert.equal(doneRun.writtenTexts.length, 1);
  assert.match(doneRun.writtenTexts[0]!, /Every story is done\./);
});

test("a plan every story of which is done starts no session, and answers that every story is done (CORE Story 73 scenario 8)", async () => {
  const { agentSessions, cli } = workingOver(
    twoStories.map((story) => ({ ...story, status: "Done" as const })),
    () => assert.fail("no session starts"),
  );
  const { exitCode, writtenTexts } = await runWork(cli, ["work", "--non-interactive", "specs/plan.json"]);
  assert.equal(agentSessions.prompts.length, 0);
  assert.equal(exitCode, EXIT_OK);
  assert.match(writtenTexts.join(""), /Every story is done\./);
});

test("a spec written with CRLF line ends is read the same: a plan every story of which is done starts no session (CORE Story 73 scenario 8)", async () => {
  const doneStories = twoStories.map((story) => ({ ...story, status: "Done" as const }));
  const { charterRuntimeApp, agentSessions } = workingOver(doneStories, () => assert.fail("no session starts"), {
    specText: specTextOf(doneStories).replaceAll("\n", "\r\n"),
  });
  const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.equal(agentSessions.prompts.length, 0);
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") return;
  assert.equal(workRunReportDTO.data.isEveryStoryDone, true);
});

test("a session that leaves the plan unreadable stops the run at its story, saying why, and the stories done before it are still answered (CORE Story 73 scenario 6, scenario 7)", async () => {
  const { charterRuntimeApp, fileReaders } = workingOver(twoStories, (prompt, landStory) => {
    if (storyIdOf(prompt) === "CORE Story 2") fileReaders.writeFile(planUrl, "{ not json");
    else landStory(storyIdOf(prompt));
    return agentSessionEndOf();
  });
  const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") return;
  assert.deepEqual(
    workRunReportDTO.data.workStoryReports.map(({ data: { state } }) => state),
    ["done", "stopped"],
  );
  assert.match(workRunReportDTO.data.workStoryReports[1]!.data.stopReason!, /cannot be read as a plan: it is no JSON/);
});

test("cw work is refused, starting no session, naming why: a plan it cannot read, no Claude Code, no /sdd-implement or /sdd-finish, no story ready (CORE Story 73 scenario 9)", async () => {
  const noSession = () => assert.fail("no session starts");
  const refusals: readonly [ReturnType<typeof workingOver>, readonly string[], RegExp][] = [
    [
      workingOver(twoStories, noSession),
      ["work", "--non-interactive", "specs/nope.json"],
      /specs\/nope\.json is not there/,
    ],
    [
      workingOver(twoStories, noSession, { isClaudeInstalled: false }),
      ["work", "--non-interactive", "specs/plan.json"],
      /not installed here/,
    ],
    [
      workingOver(twoStories, noSession, { charterFiles: sddPrimitiveFile("skill", "sdd-finish") }),
      ["work", "--non-interactive", "specs/plan.json"],
      /The charter holds no \/sdd-implement/,
    ],
    [
      workingOver(twoStories, noSession, { charterFiles: sddPrimitiveFile("playbook", "sdd-implement") }),
      ["work", "--non-interactive", "specs/plan.json"],
      /The charter holds no \/sdd-finish/,
    ],
    [
      workingOver(
        [
          { id: "CORE Story 1", title: "First", dependsOn: ["CORE Story 2"], status: "Todo" },
          { id: "CORE Story 2", title: "Second", dependsOn: ["CORE Story 1"], status: "Todo" },
        ],
        noSession,
      ),
      ["work", "--non-interactive", "specs/plan.json"],
      /No story of specs\/plan\.json that is not done can be built/,
    ],
    [
      workingOver(twoStories, noSession, { branchName: null }),
      ["work", "--non-interactive", "specs/plan.json"],
      /No branch is checked out/,
    ],
    [
      workingOver(twoStories, noSession, { planText: "{ not json" }),
      ["work", "--non-interactive", "specs/plan.json"],
      /it is no JSON/,
    ],
    [
      workingOver(twoStories, noSession, {
        // What the repository raises over a folder, as the disk test shows.
        workPlanRepository: {
          loadWorkPlan: () =>
            Promise.reject(new UnreadableFileFault('"/repo/specs" could not be read.', "Check that it can be read.")),
        },
      }),
      ["work", "--non-interactive", "specs"],
      /specs cannot be read as a plan: "\/repo\/specs" could not be read\./,
    ],
    [
      workingOver(twoStories, noSession, { planText: '{ "phases": [] }' }),
      ["work", "--non-interactive", "specs/plan.json"],
      /it holds no "stories" list/,
    ],
    [
      workingOver(twoStories, noSession, { planText: '{ "stories": [{ "id": "CORE Story 1" }] }' }),
      ["work", "--non-interactive", "specs/plan.json"],
      /a story is not \{ "id", "title", "dependsOn" \}/,
    ],
    [
      workingOver(twoStories, noSession, {
        planText: '{ "stories": [{ "id": "CORE Story 1", "title": "First", "dependsOn": [], "evidence": null }] }',
      }),
      ["work", "--non-interactive", "specs/plan.json"],
      /a story is not \{ "id", "title", "dependsOn" \}, with its "evidence" as \{ "summary", "date" \}/,
    ],
    [
      workingOver(twoStories, noSession, {
        charterFiles: {
          ...sddPrimitiveFile("playbook", "sdd-implement"),
          ...sddPrimitiveFile("skill", "sdd-finish"),
          "file:///repo/.cw/charter/sdd/primitive/guide/broken/index.md": "not a primitive at all\n",
        },
      }),
      ["work", "--non-interactive", "specs/plan.json"],
      /No story was worked: 1 file has errors\./,
    ],
  ];
  for (const [{ agentSessions, cli }, argv, refusalPattern] of refusals) {
    const { exitCode, writtenTexts } = await runWork(cli, argv);
    assert.equal(exitCode, EXIT_FAILURE, refusalPattern.source);
    assert.match(writtenTexts.join(""), refusalPattern);
    assert.equal(agentSessions.prompts.length, 0, refusalPattern.source);
  }
});

/** A session that stops because the usage ran out, coming back at this
 *  moment, or saying no time where none is given (CORE-FR-259). */
const usageRunOutEndOf = (resetsAt?: Date): HeldAgentSessionEnd => ({
  lastMessageText: "You've hit your limit",
  usageLimit: resetsAt === undefined ? {} : { resetsAt },
});

test("cw work --non-interactive works the plan; with no --non-interactive what follows is taken as a prompt, never as a plan (CORE Story 75 scenario 1)", async () => {
  const { agentSessions, cli } = workingOver(twoStories, (prompt, landStory) => {
    landStory(storyIdOf(prompt));
    return agentSessionEndOf();
  });
  const promptRun = await runWork(cli, ["work", "specs/plan.json"]);
  assert.equal(promptRun.exitCode, EXIT_FAILURE);
  assert.equal(agentSessions.prompts.length, 0);
  assert.match(promptRun.writtenTexts.join(""), /taken as a prompt/);
  const planRun = await runWork(cli, ["work", "--non-interactive", "specs/plan.json"]);
  assert.equal(planRun.exitCode, EXIT_OK);
  assert.deepEqual(agentSessions.prompts.map(storyIdOf), ["CORE Story 1", "CORE Story 2"]);
});

test("a session stopped because the usage ran out is not stopped: the run says it waits till the time named, starts nothing before, then resumes that same session (CORE Story 75 scenario 2)", async () => {
  const usageBackMoment = new Date("2026-12-10T15:00:00Z");
  const { charterRuntimeApp, agentSessions, clock, progressReporter } = workingOver(
    twoStories,
    (prompt, landStory, resumedSessionId) => {
      if (resumedSessionId === undefined && storyIdOf(prompt) === "CORE Story 1")
        return usageRunOutEndOf(usageBackMoment);
      // Nothing is resumed or started before the usage comes back.
      assert.ok(clock.tellTime() >= usageBackMoment);
      landStory(resumedSessionId === undefined ? storyIdOf(prompt) : "CORE Story 1");
      return agentSessionEndOf();
    },
  );
  const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") return;
  assert.equal(workRunReportDTO.data.isEveryStoryDone, true);
  assert.deepEqual(agentSessions.waitedUntilMoments, [usageBackMoment]);
  assert.deepEqual(agentSessions.resumedSessionIds, ["session-1"]);
  assert.equal(agentSessions.prompts.length, 3);
  assert.match(
    progressReporter.reports[0]!,
    /^CORE Story 1 waits for usage till 2026-12-10 15:00:00 UTC · 0 of 2 stories done\n$/,
  );
});

test("the usage run out with no time said for its return: the run tries again at intervals, with no limit, until the session goes on (CORE Story 75 scenario 3)", async () => {
  let usageRunOutCount = 0;
  const { charterRuntimeApp, agentSessions, clock, progressReporter } = workingOver(
    twoStories,
    (prompt, landStory, resumedSessionId) => {
      if (resumedSessionId !== undefined || storyIdOf(prompt) === "CORE Story 1") {
        // Out three times over: once started, then twice more resumed.
        if (usageRunOutCount < 3) {
          usageRunOutCount += 1;
          return usageRunOutEndOf();
        }
        landStory("CORE Story 1");
        return agentSessionEndOf();
      }
      landStory(storyIdOf(prompt));
      return agentSessionEndOf();
    },
  );
  const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") return;
  assert.equal(workRunReportDTO.data.isEveryStoryDone, true);
  assert.deepEqual(agentSessions.resumedSessionIds, ["session-1", "session-1", "session-1"]);
  // Every 15 minutes from the clock's start.
  assert.deepEqual(
    agentSessions.waitedUntilMoments.map((waitedUntilMoment) => waitedUntilMoment.toISOString()),
    ["2026-12-10T12:15:00.000Z", "2026-12-10T12:30:00.000Z", "2026-12-10T12:45:00.000Z"],
  );
  assert.match(
    progressReporter.reports[0]!,
    /^CORE Story 1 waits for usage, which named no time: trying again at 2026-12-10 12:15:00 UTC · 0 of 2 stories done\n$/,
  );
});

test("the interval a run tries again at, where the limit named no time, is the one runtime's settings give (CORE-FR-259)", async () => {
  let usageRunOutCount = 0;
  const { charterRuntimeApp, agentSessions } = workingOver(
    twoStories,
    (prompt, landStory, resumedSessionId) => {
      if (resumedSessionId === undefined && storyIdOf(prompt) === "CORE Story 1" && usageRunOutCount === 0) {
        usageRunOutCount += 1;
        return usageRunOutEndOf();
      }
      landStory(resumedSessionId === undefined ? storyIdOf(prompt) : "CORE Story 1");
      return agentSessionEndOf();
    },
    { usageRetryIntervalMs: 5 * 60 * 1000 },
  );
  await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.deepEqual(
    agentSessions.waitedUntilMoments.map((waitedUntilMoment) => waitedUntilMoment.toISOString()),
    ["2026-12-10T12:05:00.000Z"],
  );
});

test("an interval to try again at that is no whole number of milliseconds above 0 and at most a day is the engine's own fault, refused before any session runs (CORE-FR-259)", async () => {
  for (const usageRetryIntervalMs of [0, -1, Number.NaN, 24 * 60 * 60 * 1000 + 1]) {
    const { charterRuntimeApp, agentSessions, progressReporter } = workingOver(twoStories, () => agentSessionEndOf(), {
      usageRetryIntervalMs,
    });
    const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
    assert.equal(workRunReportDTO.type, "Fault");
    if (workRunReportDTO.type !== "Fault") return;
    assert.equal(workRunReportDTO.data.name, "InternalFault");
    assert.match(progressReporter.problems.join("\n"), /InvalidUsageRetryIntervalFault/);
    assert.deepEqual(agentSessions.prompts, []);
  }
});

test("a session resumed goes on from the story's handoff note, doing nothing already committed again; one that can no longer be resumed is started fresh for the same story (CORE Story 75 scenario 4)", async () => {
  const resumedWorking = workingOver(twoStories, (prompt, landStory, resumedSessionId) => {
    if (resumedSessionId === undefined && storyIdOf(prompt) === "CORE Story 1") return usageRunOutEndOf();
    landStory(resumedSessionId === undefined ? storyIdOf(prompt) : "CORE Story 1");
    return agentSessionEndOf();
  });
  await resumedWorking.charterRuntimeApp.runPlanStories("specs/plan.json");
  const resumePrompt = resumedWorking.agentSessions.prompts[1]!;
  assert.match(resumePrompt, /Your Claude usage has come back/);
  assert.match(resumePrompt, /Go on with CORE Story 1 from where its handoff note says it stopped/);
  assert.match(resumePrompt, /do again nothing already committed/);
  assert.match(resumePrompt, /Nobody will answer you in this session/);

  const goneWorking = workingOver(twoStories, (prompt, landStory, resumedSessionId) => {
    if (resumedSessionId !== undefined)
      return { lastMessageText: `No conversation found with session ID: ${resumedSessionId}`, isSessionGone: true };
    if (storyIdOf(prompt) === "CORE Story 1" && goneWorking.agentSessions.prompts.length === 1)
      return usageRunOutEndOf();
    landStory(storyIdOf(prompt));
    return agentSessionEndOf();
  });
  const workRunReportDTO = await goneWorking.charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  if (workRunReportDTO.type !== "WorkRunReport") return;
  assert.equal(workRunReportDTO.data.isEveryStoryDone, true);
  assert.deepEqual(goneWorking.agentSessions.prompts.slice(2).map(storyIdOf), ["CORE Story 1", "CORE Story 2"]);
});

test("the run prints one line each time a story is done, stops, or waits for usage, naming the story and how many are done, then ends on its one answer (CORE Story 75 scenario 5)", async () => {
  const usageBackMoment = new Date("2026-12-10T15:00:00Z");
  const { charterRuntimeApp, progressReporter } = workingOver(
    [...twoStories, { id: "CORE Story 3", title: "Third", dependsOn: ["CORE Story 2"], status: "Todo" }],
    (prompt, landStory, resumedSessionId) => {
      if (resumedSessionId !== undefined) {
        landStory("CORE Story 2");
        return agentSessionEndOf();
      }
      if (storyIdOf(prompt) === "CORE Story 1") {
        landStory("CORE Story 1");
        return agentSessionEndOf();
      }
      if (storyIdOf(prompt) === "CORE Story 2") return usageRunOutEndOf(usageBackMoment);
      return agentSessionEndOf("Blocked.");
    },
  );
  const workRunReportDTO = await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.equal(workRunReportDTO.type, "WorkRunReport");
  assert.deepEqual(progressReporter.reports, [
    "CORE Story 1 done · 1 of 3 stories done\n",
    "CORE Story 2 waits for usage till 2026-12-10 15:00:00 UTC · 1 of 3 stories done\n",
    "CORE Story 2 done · 2 of 3 stories done\n",
    "CORE Story 3 stopped · 2 of 3 stories done\n",
  ]);
});

test("a usage limit naming a time already past is tried again one interval from now, saying so (CORE Story 75 scenario 3)", async () => {
  const { charterRuntimeApp, agentSessions, progressReporter } = workingOver(
    twoStories,
    (prompt, landStory, resumedSessionId) => {
      if (resumedSessionId === undefined && storyIdOf(prompt) === "CORE Story 1")
        return usageRunOutEndOf(new Date("2026-12-10T11:00:00Z"));
      landStory(resumedSessionId === undefined ? storyIdOf(prompt) : "CORE Story 1");
      return agentSessionEndOf();
    },
  );
  await charterRuntimeApp.runPlanStories("specs/plan.json");
  assert.deepEqual(agentSessions.waitedUntilMoments, [new Date("2026-12-10T12:15:00Z")]);
  assert.equal(
    progressReporter.reports[0],
    "CORE Story 1 waits for usage, whose time has passed: trying again at 2026-12-10 12:15:00 UTC · 0 of 2 stories done\n",
  );
});
