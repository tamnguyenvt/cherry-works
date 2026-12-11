import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execPath, env as testEnvironment } from "node:process";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { ClaudeSessions } from "../src/module/runtime/infra/claude/claude-sessions.adapter.js";
import { FileWorkPlanRepository } from "../src/module/runtime/infra/file-work-plan.repository.js";
import { ConsoleReporter } from "../src/module/shared/infra/console-reporter.adapter.js";
import { FileReaders } from "../src/module/shared/infra/file-readers.adapter.js";

/**
 * A `claude` of the test's own, put first on the PATH: it answers `--version`;
 * given a prompt, it writes how it was run — its arguments, its folder and
 * the ceiling on waiting for subagents — into the folder it was put in, and
 * prints the lines `claude -p --output-format stream-json` prints, the
 * prompt `fail` stopping it with status 3, the prompt `null` printing only
 * `null`, the prompts `limit` and `limit-untimed` stopping it as the usage
 * running out does, with and without the time it comes back, the prompt
 * `warned` only warned of it, the prompt `long` streaming 2000 lines before
 * its result, the prompt `busy` streaming what a session does — texts and
 * tool calls — before it, a session `forked` resumed going on under another id, and a
 * session `gone` resumed stopping it as a
 * session it holds none of does.
 */
const FAKE_CLAUDE = `#!/usr/bin/env node
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { argv, env, cwd, exit, stdin, stdout, stderr } = require("node:process");
if (argv.includes("--version")) { console.log("9.9.9 (Claude Code)"); exit(0); }
const givenSessionId = argv[argv.indexOf(argv.includes("--resume") ? "--resume" : "--session-id") + 1];
const sessionId = givenSessionId === "forked" ? "forked-anew" : givenSessionId;
const printLine = (message) => stdout.write(JSON.stringify(message) + "\\n");
let prompt = "";
stdin.on("data", (chunk) => (prompt += chunk));
stdin.on("end", () => {
  writeFileSync(join(env.CW_FAKE_CLAUDE_FOLDER, "run.json"), JSON.stringify({ args: argv.slice(2), folder: cwd(), ceiling: env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS }));
  if (argv.includes("--resume") && sessionId === "gone") {
    stderr.write("No conversation found with session ID: gone\\n");
    printLine({ type: "result", subtype: "error_during_execution", is_error: true, session_id: "gone", errors: ["No conversation found with session ID: gone"] });
    exit(1);
  }
  if (prompt === "fail") { stderr.write("boom"); exit(3); }
  if (prompt === "null") { stdout.write("null"); return; }
  printLine({ type: "system", subtype: "init", session_id: sessionId });
  if (prompt === "limit" || prompt === "limit-untimed") {
    printLine({ type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "five_hour", ...(prompt === "limit" ? { resetsAt: 1765378800 } : {}) }, session_id: sessionId });
    printLine({ type: "result", subtype: "success", is_error: true, result: "You've hit your limit", session_id: sessionId });
    exit(1);
  }
  if (prompt === "long") for (let lineNumber = 0; lineNumber < 2000; lineNumber += 1) printLine({ type: "user", message: { content: "x".repeat(500) }, session_id: sessionId });
  if (prompt === "busy") {
    printLine({ type: "assistant", message: { content: [{ type: "text", text: "\\n  Reading the plan first.\\nThen the code." }, { type: "tool_use", name: "Read", input: { file_path: "/repo/specs/plan.json" } }] }, session_id: sessionId });
    printLine({ type: "user", message: { content: [{ type: "tool_result", content: "the plan" }] }, session_id: sessionId });
    printLine({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "pnpm test\\necho done", description: "Run the tests" } }, { type: "tool_use", name: "TodoWrite", input: { todos: [] } }, { type: "text", text: "   " }] }, session_id: sessionId });
  }
  if (prompt === "warned") printLine({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning", resetsAt: 1765378800 }, session_id: sessionId });
  printLine({ type: "result", subtype: "success", is_error: false, result: "Finished: " + prompt, session_id: sessionId });
});
`;

/** Run what follows with the test's own `claude` first on the PATH, and the
 *  PATH as it was again afterwards. */
const withFakeClaude = async (workWithFakeClaude: (fakeFolder: string) => Promise<void>) => {
  const fakeFolder = await mkdtemp(join(tmpdir(), "cw-fake-claude-"));
  await writeFile(join(fakeFolder, "claude"), FAKE_CLAUDE);
  await chmod(join(fakeFolder, "claude"), 0o755);
  const keptPath = testEnvironment.PATH;
  testEnvironment.PATH = `${fakeFolder}:${dirname(execPath)}:/bin:/usr/bin`;
  testEnvironment.CW_FAKE_CLAUDE_FOLDER = fakeFolder;
  try {
    await workWithFakeClaude(fakeFolder);
  } finally {
    testEnvironment.PATH = keptPath;
    delete testEnvironment.CW_FAKE_CLAUDE_FOLDER;
    await rm(fakeFolder, { recursive: true, force: true });
  }
};

test("a working session runs claude -p in the repository, every tool run with no one asked, with no ceiling on waiting for its subagents (CORE Story 73 scenario 1, scenario 2, CORE Story 74 scenario 2)", async () => {
  await withFakeClaude(async (fakeFolder) => {
    const repoFolder = await realpath(await mkdtemp(join(tmpdir(), "cw-work-repo-")));
    try {
      const agentSessionEnd = await new ClaudeSessions(pathToFileURL(`${repoFolder}/`)).runAgentSession(
        "work",
        () => {},
      );
      const { args, folder, ceiling } = JSON.parse(await readFile(join(fakeFolder, "run.json"), "utf8"));
      // Each session is started under an id of cw's own, which resumes it.
      const sessionId = args[args.indexOf("--session-id") + 1];
      assert.match(sessionId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      assert.deepEqual(agentSessionEnd, { sessionId, lastMessageText: "Finished: work" });
      assert.equal(args[0], "-p");
      assert.deepEqual(args.slice(args.indexOf("--permission-mode"), args.indexOf("--permission-mode") + 2), [
        "--permission-mode",
        "bypassPermissions",
      ]);
      assert.equal(folder, repoFolder);
      assert.equal(ceiling, "0");
    } finally {
      await rm(repoFolder, { recursive: true, force: true });
    }
  });
});

test("a working session tells each tool it calls, by what it works on, and the first line of each text it writes, as they come", async () => {
  await withFakeClaude(async () => {
    const sessionActivityTexts: string[] = [];
    const agentSessionEnd = await new ClaudeSessions(pathToFileURL(`${tmpdir()}/`)).runAgentSession(
      "busy",
      (sessionActivityText) => sessionActivityTexts.push(sessionActivityText),
    );
    assert.deepEqual(sessionActivityTexts, [
      "Reading the plan first.",
      "Read /repo/specs/plan.json",
      "Bash pnpm test",
      "TodoWrite",
    ]);
    assert.equal(agentSessionEnd.lastMessageText, "Finished: busy");
  });
});

test("a working session that stops with an error ends saying the error, and that it ended in error (CORE Story 73 scenario 6, CORE Story 74 scenario 4)", async () => {
  await withFakeClaude(async () => {
    const failedAgentSessionEnd = await new ClaudeSessions(pathToFileURL(`${tmpdir()}/`)).runAgentSession(
      "fail",
      () => {},
    );
    assert.match(failedAgentSessionEnd.lastMessageText, /stopped with status 3: boom/);
    assert.equal(failedAgentSessionEnd.hasEndedInError, true);
    // JSON that is no object with a "result" text is no answer either.
    const nullAgentSessionEnd = await new ClaudeSessions(pathToFileURL(`${tmpdir()}/`)).runAgentSession(
      "null",
      () => {},
    );
    assert.equal(nullAgentSessionEnd.lastMessageText, "");
  });
});

test("a working session stopped because the usage ran out says so, and when it comes back where the limit named it; a warning alone is no stop (CORE Story 75 scenario 2, scenario 3)", async () => {
  await withFakeClaude(async () => {
    const claudeSessions = new ClaudeSessions(pathToFileURL(`${tmpdir()}/`));
    const timedAgentSessionEnd = await claudeSessions.runAgentSession("limit", () => {});
    assert.equal(timedAgentSessionEnd.lastMessageText, "You've hit your limit");
    assert.deepEqual(timedAgentSessionEnd.usageLimit, { resetsAt: new Date(1765378800 * 1000) });
    assert.deepEqual((await claudeSessions.runAgentSession("limit-untimed", () => {})).usageLimit, {});
    // A stream read line by line as it comes, however long, keeps the last
    // result.
    assert.equal((await claudeSessions.runAgentSession("long", () => {})).lastMessageText, "Finished: long");
    const warnedAgentSessionEnd = await claudeSessions.runAgentSession("warned", () => {});
    assert.equal(warnedAgentSessionEnd.usageLimit, undefined);
    assert.equal(warnedAgentSessionEnd.lastMessageText, "Finished: warned");
  });
});

test("the usage is waited out till the moment named, and not at all for one past (CORE Story 75 scenario 2)", async () => {
  const claudeSessions = new ClaudeSessions(pathToFileURL(`${tmpdir()}/`));
  const waitStartMs = Date.now();
  await claudeSessions.waitForUsage(new Date(waitStartMs + 50));
  assert.ok(Date.now() >= waitStartMs + 50);
  const pastWaitStartMs = Date.now();
  await claudeSessions.waitForUsage(new Date(pastWaitStartMs - 60_000));
  assert.ok(Date.now() - pastWaitStartMs < 200);
});

test("a working session is resumed by its id; one claude holds no session of is gone (CORE Story 75 scenario 2, scenario 4)", async () => {
  await withFakeClaude(async (fakeFolder) => {
    const claudeSessions = new ClaudeSessions(pathToFileURL(`${tmpdir()}/`));
    const resumedAgentSessionEnd = await claudeSessions.resumeAgentSession("kept", "go on", () => {});
    const { args } = JSON.parse(await readFile(join(fakeFolder, "run.json"), "utf8"));
    assert.deepEqual(args.slice(args.indexOf("--resume"), args.indexOf("--resume") + 2), ["--resume", "kept"]);
    assert.equal(args.includes("--session-id"), false);
    assert.deepEqual(resumedAgentSessionEnd, { sessionId: "kept", lastMessageText: "Finished: go on" });
    // The id the stream names is the one answered, where it names another.
    assert.equal((await claudeSessions.resumeAgentSession("forked", "go on", () => {})).sessionId, "forked-anew");
    const goneAgentSessionEnd = await claudeSessions.resumeAgentSession("gone", "go on", () => {});
    assert.equal(goneAgentSessionEnd.isSessionGone, true);
    assert.equal(goneAgentSessionEnd.usageLimit, undefined);
  });
});

test("Claude Code counts as installed only where `claude` runs here (CORE Story 73 scenario 9)", async () => {
  const claudeSessions = new ClaudeSessions(pathToFileURL(`${tmpdir()}/`));
  await withFakeClaude(async () => assert.equal(await claudeSessions.isInstalled(), true));
  const keptPath = testEnvironment.PATH;
  testEnvironment.PATH = "/no-such-folder";
  try {
    assert.equal(await claudeSessions.isInstalled(), false);
  } finally {
    testEnvironment.PATH = keptPath;
  }
});

test("a plan path that names a folder is raised as a file that cannot be read, naming it, and a missing plan is none (CORE Story 73 scenario 9)", async () => {
  const repoFolder = await mkdtemp(join(tmpdir(), "cw-work-plan-"));
  try {
    await mkdir(join(repoFolder, "specs"));
    const workPlanRepository = new FileWorkPlanRepository(new FileReaders(pathToFileURL(`${repoFolder}/`)));
    await assert.rejects(workPlanRepository.loadWorkPlan("specs"), {
      name: "UnreadableFileFault",
      message: /specs" could not be read\./,
    });
    assert.equal(await workPlanRepository.loadWorkPlan("specs/plan.json"), undefined);
  } finally {
    await rm(repoFolder, { recursive: true, force: true });
  }
});

test("the lines of what a session does are drawn on a terminal alone, each over the ones before, cut to its width", () => {
  const writtenTexts: string[] = [];
  const keptWrite = process.stdout.write;
  const keptIsTty = process.stdout.isTTY;
  const keptColumns = process.stdout.columns;
  process.stdout.write = ((text: string) => {
    writtenTexts.push(text);
    return true;
  }) as typeof process.stdout.write;
  try {
    process.stdout.isTTY = false;
    new ConsoleReporter().reportLiveProgress(["  › Read a"]);
    assert.deepEqual(writtenTexts, []);
    process.stdout.isTTY = true;
    process.stdout.columns = 10;
    const consoleReporter = new ConsoleReporter();
    consoleReporter.reportLiveProgress(["  › Read a", "  › Bash pnpm test"]);
    consoleReporter.reportLiveProgress([]);
    // Progress printed between is never drawn over.
    consoleReporter.reportLiveProgress(["  › Edit b"]);
    consoleReporter.reportProgress("Story 1 done\n");
    consoleReporter.reportLiveProgress(["  › Read c"]);
    assert.deepEqual(writtenTexts, [
      "  › Read \n  › Bash \n",
      "\x1b[2F\x1b[J",
      "  › Edit \n",
      "Story 1 done\n",
      "  › Read \n",
    ]);
  } finally {
    process.stdout.write = keptWrite;
    process.stdout.isTTY = keptIsTty;
    process.stdout.columns = keptColumns;
  }
});
