# Reference

Detailed commands, agent mappings and configuration for Cherry Works.
For a first rule, start with [Writing a charter](writing-a-charter.md).

## Charter → agent outputs

Choose one with `cw init --agent claude` or `cw init --agent codex`. To choose
both, set `"agents": ["claude", "codex"]` in `.cw/settings.json`, then run `cw build`.
Every primitive also has a shared compiled document under `.cw/out/<kind>/<id>/`,
with its mixins and assets.

| Charter primitive | Claude Code | Codex |
|---|---|---|
| `guide`, no `globs` | `.claude/rules/<name>.md`, importing the compiled guide | Body embedded in root `AGENTS.md` |
| `guide`, with `globs` | `.claude/rules/<name>.md` with `paths` | Body embedded in directory `AGENTS.md` files; `src/**/*.ts` → `src/AGENTS.md`, with the file condition retained |
| `sensor` | `.claude/settings.json` hook → `cw run sensor <signal> --agent claude` | `.codex/config.toml` hook → `cw run sensor <signal> --agent codex` |
| `skill` | `.claude/skills/<name>/SKILL.md`; invoke with `/<name>` | `.agents/skills/<name>/SKILL.md`; invoke with `$<name>` or choose through `/skills` |
| `playbook` | `.claude/skills/<name>/SKILL.md`, sequencing other skills | `.agents/skills/<name>/SKILL.md`, sequencing other skills |
| `agent` | `.claude/agents/<name>.md`, with `tools` and optional Claude model | `.codex/agents/<name>.toml`, with feature restrictions and optional Codex model; remaining tools inherit the parent scope |
| `posture`, file permissions | `permissions.allow` / `permissions.deny` in `.claude/settings.json` | Native `cw` permissions profile in `.codex/config.toml`: `read`, `write`, `deny` |
| `posture`, command permissions | `permissions.allow` / `permissions.deny` in `.claude/settings.json` | Literal `Bash(...:*)` prefixes → `.codex/rules/cw.rules`, with `allow` / `forbidden`; applies outside the sandbox |
| `corpus` | Shared compiled document, read when cited | Shared compiled document, read when cited |
| `mixin` | Body included in the primitives that use it | Body included in the primitives that use it |
| `mcp` | `.mcp.json` starts `cw run mcp` | `.codex/config.toml` starts `cw run mcp` |
| `script` | Compiled assets under `.cw/out/script/<id>/`, run by references or sensors | Same shared assets |
| `template` | Compiled document under `.cw/out/template/<id>/`, read when referenced | Same shared document |

`<name>` is the primitive id with `/` replaced by `-`. The entry sections in
`CLAUDE.md` and `AGENTS.md` point to `.cw/out/CHARTER.md` and their own
catalogues: `catalogue.json` holds primitives supporting every known provider,
while `catalogue.<provider>.json` holds only primitives restricted to that
provider. Each agent reads both files; shared
entries are not duplicated in provider catalogues. Entries have no
`agent-provider` field.

| Skill / playbook header | Claude Code | Codex |
|---|---|---|
| `disable-user-invocation: true` | `user-invocable: false`; model invocation remains available | Kept in the catalogue and entry instructions, outside native skills; no documented native flag hides only explicit invocation |
| `disable-model-invocation: true` | `disable-model-invocation: true`; explicit invocation remains available | `agents/openai.yaml` → `policy.allow_implicit_invocation: false` |

The main differences between agents:

- **Guide scope:** Codex discovers nested `AGENTS.md` along root → cwd. Root
  instructions retain glob pointers; file-specific conditions remain in the
  embedded text. Builds preserve user sections and retire stamped generated
  sections. The generated config sets `project_doc_max_bytes` to 1 MiB;
  compilation does not read or size existing instruction files.
- **Permissions:** Codex's file profile extends `:workspace`. Bare file paths map
  to write grants or denies; `Read` maps to read, `Write`/`Edit` to write. Denying
  `Read` blocks both reads and writes; denying `Write`/`Edit` makes the path read-only.
  Legacy sandbox settings can override profiles. Unsupported mappings produce warnings.
- **Hooks and agents:** Sensors receive their agent's event JSON; scripts that
  assume Claude payloads need adaptation. Unsupported Codex events produce build
  warnings; new hooks require trust through `/hooks`. Subagent feature flags
  restrict capability groups, not exact tool or MCP whitelists.

| Measurement / evaluation | Claude Code | Codex |
|---|---|---|
| `cw context` | Offline estimate | Offline estimate |
| `cw context --agent=<agent>` | Supported | Not implemented |
| Session token logging | Supported | Not implemented; Claude's built-in token counter is excluded from Codex hooks |
| `cw eval` | Supported | Supported |

## Commands

`cw --help` lists them in two sections: authoring the charter, and running it.

### Authoring the charter

| Command | What it does |
|---|---|
| `cw init [--agent]` | Set the repository up under a charter, and build it |
| `cw build [--preview]` | Compile the charter, or show what a build would write |
| `cw list [--kind] [--charter] [--min]` | List what the charter holds, or one charter's primitives alone |
| `cw kinds [kind]` | List the kinds, or the fields one of them requires |
| `cw add <kind> <id> [--charter] [--header k=v …]` | Write a new primitive |
| `cw edit <id>` | Open a primitive's file in your editor |
| `cw remove <id> [--yes]` | Delete a primitive this repository authored |
| `cw explain <id>` | Show which file declares an id, what it pulls in and which tests name it |
| `cw doctor` | Check the agents, the charter and the compiled output |
| `cw context [--agent=<agent>]` | Say how many tokens the charter puts into the agent's context when a session opens |
| `cw sessions [--since] [--until]` | Sum up the tokens of the sessions kept on this machine, by day and by session |
| `cw test [--charter]` | Run every case in each charter's `.cw/charter/<charter>/test/`, or one charter's, against the charter |
| `cw eval [--agent] [--charter]` | Put every case in each charter's `.cw/charter/<charter>/eval/`, or one charter's, to the real agent under promptfoo |
| `cw eval-analyze [--log]` | Read an evaluation's results, its tool evidence and the agents' session paths, running no agent |
| `cw work <plan or prompt>` | Work every story of a plan to the end — a JSON file naming once, as `commands.implement`, the command that builds its next story, and listing its `stories` with their `status` — one Claude Code session at a time on that command as written, until every story is `Done`; or, given anything but a JSON file there, one prompt in one session. Asks no one and knows no charter; a session that makes no story `Done` stops the run. Waits out a Claude usage limit and resumes the session it stopped; prints one line as each session starts or resumes and as each story is done, stops or waits for usage, and answers once, when it ends. Every session runs with every tool allowed, as the charter of the folder judges: run it only on a plan you trust |
| `cw suite add \| edit \| remove [--charter]` | Manage test files, in the charter named or the one this repository authored |
| `cw charter` | List every charter this repository holds, authored or installed, an installed one with its source and version |
| `cw charter create <name>` | Make an empty charter of your own |
| `cw charter pull <source> [--ref] [--charter] [--as] [--fork]` | Install, or bring up to date, the charters a source holds, each with the charters it includes; with `--fork`, copy them in as your own, to edit |
| `cw charter update --charter=<name> \| --all` | Pull installed charters again from their source, at the newest version |
| `cw charter remove --charter=<name> \| --all` | Delete a charter, authored or installed, or every one |
| `cw mcp auth [id] [--status]` | Sign in, as yourself, to every mcp origin the charter reaches, or to one again |

Every command above takes `--json`: its standard output is then one JSON
document, the answer the engine made, faults included, with no colour and no
layout; it exits as it does without the flag, and asks nothing, as with no
terminal to ask at.

### Running it

| Command | What it does |
|---|---|
| `cw run mcp` | Serve every mcp origin the charter reaches to your agent, over stdio |
| `cw run sensor <signal> [--agent]` | Run every sensor of a signal, as the agent's one hook for it |
| `cw run portal [--port]` | Open the charter in a browser on this machine |

`cw mcp serve`, `cw sensor run` and `cw portal` are deprecated: each still runs
as its new name does until the next major release. Run `cw build` once you
upgrade, and every agent's files name only the new ones.

`cw doctor` exits with a failure status when the charter has an error, or when
the compiled output no longer matches the charter. That makes it a gate you can run in CI.

## The portal

For a walkthrough, see [Using the portal](use-portal.md).

If you would rather not remember commands and field names, run the portal from
inside a governed repository:

```bash
cw run portal               # serves on port 9927, or the next free port
cw run portal --port 8080
```

It prints an address such as `http://127.0.0.1:9927/?t=…`. Open that address in
your browser. The page has four tabs:

![The Repo Charter tab: kind chips, and the guides of a repository with their globs, rationale and mixins](images/portal-charter.png)

- **Repo Charter** lists every primitive of this repository by kind, with the
  engine's own line on when that kind comes up. From here you can create a
  primitive, then open it to edit its fields and its markdown body, or delete
  it. The form is built from what the kind requires, so it asks only for the
  fields that kind takes. The **?** on a row explains the primitive: when it
  comes up, what it pulls in, what cites it and which tests name it.

  | Editing a primitive | Explaining it |
  |---|---|
  | ![The form for guide:no-any, with its globs, rationale, mixins and markdown body](images/portal-edit.png) | ![The explanation of guide:no-any: when it comes up, what it pulls in and the test that names it](images/portal-explain.png) |
- **Installed** lists the charters you installed and their primitives, which
  are read-only. You can add a charter source by its git address and a
  version, or remove an installed charter.
- **Test** lists the test files in each charter's `.cw/charter/<charter>/test/`. You can create, edit and delete
  them, and run every case to see which pass and why a failing one failed.

  ![The Test tab after a run: 4 of 5 cases pass, and the failing case says why](images/portal-tests.png)

**Context** lists the estimated session-opening tokens per agent and primitive,
with file-scoped guides listed separately.

The header has a search that finds any primitive in any layer, and two buttons:
**Build**, which shows what a build would write before it writes anything, and
**Doctor**, which runs the health check and offers a build when the output is
behind.

The portal drives the same engine as the command line and adds no behaviour of
its own. What it shows is what the engine answered, and everything it does has
a command-line equivalent. When the engine refuses a change, the portal shows
the refusal in the engine's words and writes nothing. It listens only on
`127.0.0.1`, and every request needs the token in the printed address. Stop it
with Ctrl+C.

## Testing a charter

A test file in a charter's `.cw/charter/<charter>/test/` describes situations and what must come up in each
one:

```json
{
  "description": "The TypeScript guide comes up on source files.",
  "cases": [
    { "do": { "touchFile": "src/one.ts" }, "expect": { "activate": "no-any" } },
    { "when": "Stop", "expect": { "run": "lint" } },
    { "do": { "touchFile": ".env" }, "expect": { "allow": false } }
  ]
}
```

`cw test` resolves each case against the charter and reports the ones that no
longer hold. It runs no agent and costs nothing, so it fits in CI.

## Evaluating against the real agent

`cw test` proves what the charter says; `cw eval` proves what the agent does
with it. A file in a charter's `.cw/charter/<charter>/eval/` holds prompts and what is expected of each:

```json
{
  "description": "Planning goes through the planning skill.",
  "cases": [
    { "prompt": "plan this feature: export a report as PDF", "expect": { "invoke": "sdd-plan", "maxTokens": 200000 } },
    { "prompt": "add a function that totals an invoice", "expect": { "follow": "no-single-word-naming" } }
  ]
}
```

Each case expects at least one of:

| Expectation | Passes when |
|---|---|
| `invoke: <id>` | the agent invoked that skill or playbook |
| `follow: <id>` | a model judge finds the agent followed that guide |
| `read: <path>` | tool evidence shows a successful read of that repository-relative file |
| `maxTokens: <n>` | the case used no more than that many tokens |

For a workflow exposed through `AGENTS.md` rather than a public `SKILL.md`,
expect its instructions to be read instead of asking `skill-used` to recognize it:

```json
{ "prompt": "verify changes on this branch", "expect": { "read": ".cw/out/skill/sdd-verify/index.md" } }
```

`read` accepts a nonempty repository-relative file path, without `.` or `..`
segments. It checks provider tool evidence, never the final answer. Currently
supported evidence is a completed Codex `cat` command with exit code zero
(including literal shell wrappers and multiple files), or a successful Claude
`Read` call with a returned result. Compound shell commands, other readers,
and missing or unsupported trace formats fail with an explanation. A read
proves that instructions were loaded; it does not prove the workflow succeeded.
`invoke` keeps its existing meaning and behavior.

```bash
cw eval
cw eval --agent=codex
```

Every case is handed to [promptfoo](https://www.promptfoo.dev), which puts its
prompt to the agent you name or pick, run headless, in a worktree of your last commit with the
charter built, so your working tree is never touched. You never write a
promptfoo configuration. Name `claude` or `codex` with `--agent`. Without
that option, the one agent the repository chose is used; where it chose several,
you are asked to pick one. Without an interactive terminal, pass `--agent`. Missing
settings, an agent the repository did not choose, or an unavailable agent CLI stops the run.
The first run installs promptfoo, the Claude Agent SDK and the Codex SDK under `~/.cherry-works/promptfoo/`, and later runs reuse them.

The report gives each case's outcome and tokens, and the run's total. A case
that misses what it expects fails the run, with what the agent did instead.
It runs on that agent's sign-in, or its API key when set, and spends real tokens: commit before you run it, and keep the cases
few.

### Saved evaluation logs

Each new case retains a private `run-*` folder under `.cw/log/eval/runs/`,
in the log version control ignores, with `promptfooconfig.json`, the raw
promptfoo `output.json` when produced, `stdout.log`, `stderr.log`, and a
`case.json` manifest. `cw eval` prints the manifest path beside each case,
including failed cases. Process errors preserve diagnostics too.

When the provider returns a session ID, the manifest records it and links to
the existing local Codex or Claude session JSONL if found. An unavailable
session is reported explicitly; the raw promptfoo output remains the primary
artifact. Case worktrees are still removed, while these logs are retained
until you delete their `run-*` folders.

```bash
cw eval-analyze                         # latest twenty saved cases for this repo
cw eval-analyze --log /path/to/case.json # one case, including failures and tool evidence
cw eval-analyze --log /path/to/case.json --json
```

This command runs offline and spends no tokens. It shows the agent answer,
assertion failures, tool evidence, artifact paths, and the agent session ID
and local session path when available. Long tool entries are abbreviated in
terminal output; `--json` and the raw artifact keep them complete. A failed
evaluation remains marked as failed in the report, but reading its log exits
successfully. A missing or malformed explicit log is an error. Without
`--log`, logs from other repositories are excluded. Older evaluations whose
artifacts were deleted cannot be reconstructed by this command.

## What the charter costs

Everything the charter loads when a session opens — always-on guides, every
skill's description, every subagent's — is paid for on every turn.

```bash
cw context                 # each primitive's tokens, the largest first, estimated for every agent
cw context --agent=claude  # estimated and counted through claude's own command line, side by side
```

With `--agent`, each primitive is listed with its estimate, the exact count and
how far apart they are, then the totals; a warning is printed when the totals
differ by more than 15%, and the command still succeeds. Where the agent cannot
be counted through — no exact count for it yet, one the repository did not
choose, or its command line is not installed — the command is refused, and
`cw context` with no agent named still estimates, needing nothing.

A guide with `globs` is listed apart: it is loaded only when a file it names is
touched. `cw build` prints the total in one line, the portal shows the same
list, and `cw doctor` warns once the total passes `mainContextCeiling` in
`.cw/settings.json` (20,000 tokens unless you set it).

Once a session runs, the engine's own Stop hook counts what it has used, its
subagents included, each time the agent stops. It keeps one line per stop
under `~/.cherry-works/` (or the folder `sessionAnalysisFolder` names), never in
the repository, and tells you in one line each time a session crosses another
`sessionContextMark` tokens (100,000 unless you set it). The model is never
sent that line.

```bash
cw sessions                          # the last 31 days, by day and by session
cw sessions --since 2026-10-01       # 31 days from that day at most
cw sessions --since 2026-10-01 --until 2026-10-05 --json
```

Both limits are set in `.cw/settings.json`; leave one out to keep its default:

```json
{
  "agents": ["claude"],
  "mainContextCeiling": 20000,
  "sessionContextMark": 100000
}
```

- `mainContextCeiling` — the tokens a session may open with before `cw doctor`
  warns. Raise it when your charter is meant to be large.
- `sessionContextMark` — every how many tokens a running session tells you what
  it has used so far.

Each is a whole number above 0. Run `cw build` after changing either, then
`cw doctor` to check.

## Charter sources

To publish rules or skills for other repositories to install, follow
[Creating a charter source](creating-a-charter-source.md).

```bash
cw charter pull git@github.com:your-org/charter-baseline.git --ref v1.2.0
```

A charter source is a git repository every charter it holds can be pulled from, each
under `.cw/charter/<charter>/`: author them, test them, and push. Each charter
installed is copied whole — its primitives, its test cases and its eval cases —
into your own `.cw/charter/<charter>/`, beside a `cw-package.json` naming the
charter, the source and the version installed: the ref you chose, or the
commit fetched where you chose none. It is left unstaged for you to read and
commit, whatever else you have in hand. What a build of the source writes is
never installed. An installed charter is read-only; to differ from one, write
your own primitive under a new id.

```bash
cw charter pull git@github.com:acme/charters.git                       # every charter it holds
cw charter pull git@github.com:acme/charters.git --charter=baseline --charter=sdd
cw charter pull git@github.com:acme/charters.git --charter=sdd --as=acme-sdd
```

`--charter` names a charter the source holds, and can be given more than
once; with none, every charter it holds is installed. A charter named that the
source does not hold stops the install and names the charters it does hold.
Every other charter of the source that a charter installed names an id of — in
its body, its mixins, its rationale, an agent's tools or a sensor's run — is
installed with it. A charter the source itself installed is taken as one it
authored, copied as it stands, its `cw-package.json` written here naming the
source you pulled; no other source is reached. `--as` holds the one charter named under another name.

Run `cw charter pull` again to bring an installed charter to the version you
name: a name held by a charter installed from the same source is replaced
whole; one held by a charter you authored, or installed from another source,
is refused, suggesting `--as`. `cw charter update --charter=<name>`, or
`--all`, pulls installed charters again from the source each
`cw-package.json` names, at the newest version; every source is fetched
before anything is written, so one that cannot be reached changes nothing.
`cw charter` names each charter, an installed one with its source and
version, and `cw charter remove --charter=<name>`, or `--all`, takes charters
away, authored or installed, leaving them gone in the working tree for you to
commit. Pulling needs git on the machine to reach a source, and none of these
needs the folder to be a repository. Run `cw build` after each.

`cw charter pull --fork` copies the charters named, and those they include, as
`cw charter pull` does, but writes no `cw-package.json`: from then on they are
your own, to edit and delete. A charter name or an id you already hold is
refused, naming both, and nothing is written.

## MCP origins outside the repository

Much of what an agent needs to know is kept elsewhere: another service's code,
an issue tracker, a wiki. An `mcp` primitive declares one such mcp origin, an MCP
server, and the tools of it your agent may use:

```markdown
---
kind: mcp
id: mfbs/billing
description: Billing service code and pull requests.
endpoint: https://api.githubcopilot.com/mcp/
path: moneyforward/billing-service
auth: ["oauth", "token"]
tools: ["get_file_contents", "search_code", "list_pull_requests"]
---

The billing service. Look here before changing anything that charges a customer.
```

An mcp origin is either an `endpoint` reached over HTTP, or a `command` with its
`args` that `cw` starts as a local process; a local one takes a token only, in
the environment variable its `tokenEnv` names. Any primitive points the agent
at an mcp origin by naming it in its body as `[[mfbs/billing]]`.

```bash
cw mcp auth         # sign in to every mcp origin the charter declares that you are not signed in to yet
cw build            # asks each mcp origin for its tools; adds one entry, cw run mcp, to your agent's .mcp.json
cw mcp auth --status
```

Sign in before you build: the build reaches each mcp origin under your
credential, and stops on one you are not signed in to. Every developer signs in
as themselves, by browser where the mcp origin offers OAuth or with a token
typed at a hidden prompt. GitHub's MCP server does not let `cw` register for
OAuth, so sign in there with a personal access token. Credentials are kept in the operating
system's credential store, never in the repository, and renewed without asking
where the mcp origin allows it. `cw run mcp` is the one MCP server your agent is
given: it serves the tools each mcp origin declares and forwards every call under
your own credential. An mcp origin that is down or not signed in to loses only its own
tools.

The build asks each mcp origin for its tools once and keeps them beside the
charter, and turns your agent's own tool search on: a session opens with each
tool's name and no schema, and the agent looks up the one it needs. `cw run
mcp` lists the kept tools without reaching any mcp origin, and reaches one
only for a call. A tool an `mcp` declares that its mcp origin does not list
stops the build.

A subagent reaches only the mcp origins it lists under `tools`: `[[<id>]]` for every
tool of an mcp origin, or `[[<id>]]:<tool>` for one of them.

## The engine as a library

`cherry-works` is also a library for TypeScript and JavaScript integrators, on Node.js
22 or later. It exports only what an integrator needs: `composeApplications` and the
types it takes and answers (`EngineAdapters`, `ComposedApplications`,
`ComposedEngine`); the four driver ports it answers through
(`ForAuthoringCharter`, `ForBuildingCharter`, `ForRunningCharter`,
`ForManagingWorkspace`) and their DTOs (`CharterDTOs`, `RuntimeDTOs`,
`WorkspaceDTOs`, `FaultDTOs`); `VERSION`, the package version, the one
`cw --version` prints; and the port of each adapter you may replace, with the
values crossing it. The package is ESM and bundles every library it uses,
their types included: installing it adds nothing else.

```ts
import { composeApplications, VERSION } from "cherry-works";
import type { EngineAdapters, ForReadingFiles, ForWritingFiles, ForReportingProgress } from "cherry-works";
```

`composeApplications(repoFolder, homeFolder, adapters?)` composes the
workspace and the engine as `cw` does. It answers `workspaceApp`, which keeps
a repository's settings, and `engineApp`, whose applications are authoring
the charter (`charterAuthoringApp`: its primitives, installed charters, test files,
the tests, and signing in to its mcp origins), building it for each agent
(`charterBuildingApp`: the build, the health check, the context, and the sensors
and tools it lists) and running it (`charterRuntimeApp`: running the sensors,
forwarding calls to the mcp origins, the evaluations and reviewing the sessions). A driver port answers DTOs
alone, never a model of the domain. The engine is composed for the settings
the repository holds when it is composed: compose again after setting a
repository up.

Hand only the adapters you replace, as a `Partial<EngineAdapters>`; every
other one is `cw`'s own. They are `agentProvider` (each agent's projection,
`ForManagingLocalAgentOutput`, and command line, `ForCheckingAgentCli`, under
the agent's name), `charterRepository` (`ForManagingCharter`), `sourceFetcher`
(`ForFetchingCharterSources`), `fileReader` (`ForReadingFiles`), `fileWriter`
(`ForWritingFiles`), `worktreeKeeper` (`ForKeepingWorktrees`), `oauthAuthorizer`
(`ForAuthorizingOAuthClients`), `mcpServerCaller` (`ForCallingMcpServers`),
`tokenCounter` (`ForCountingTokens`), `clock` (`ForTellingTime`), `shell`
(`ForRunningShellCommands`), `progressReporter` (`ForReportingProgress`),
`promptfooRunner` (`ForRunningPromptfoo`), `credentialsRepository`
(`ForStoringCredentials`), `workspaceSettingsRepository`
(`ForStoringWorkspaceSettings`), `sessionAnalysisRepository`
(`ForLoadingSessionAnalysis`) and `localOutput` (`ForManagingLocalOutput`). The agents a repository may be set up for are the
keys of `agentProvider`. Where you hand no store or projection, `cw`'s own are
set up over the `fileReader` and `fileWriter` handed: hand file adapters over
memory, at a `memory:` address, and a charter is authored and built with no
disk. `cw`'s own `promptfooRunner` needs the developer's home at a `file:`
address: elsewhere, hand one of your own. `cw`'s own adapters and their
abstract bases (`AgentProjection`, `AgentCli`) are exported for you to extend,
with the models the charter's store and the projections speak in.

A `ForReportingProgress` is where a use case logs an internal failure for
whoever runs the integrator. A use case takes no address: every path it hands a
driven port is from the repository's root, such as `.cw/settings.json`, and
the empty path is the root itself. Set your adapters up on the repository's
address; an address must have a hierarchical path ending in `/`, and its
scheme belongs to your adapters. A credential store is handed, and hands
back, `McpCredential`, which holds an `McpClientRegistration`, both classes
exported; a sign-in answers an `OAuthGrant` holding an `OAuthClientRegistration`,
both exported as types. Builtin primitives and
their assets are embedded in the package.

A use case never throws for a failure of what it was asked: every answer is a
DTO, read by its `type`. Validation findings come back as data grouped by file.
A fault that stops a use case comes back as a `Fault` DTO carrying `name`,
`message`, `fix` and `severity`; no fault class is needed to read it.

A fault is the system's own unless raised with `{ internal: false }`. Your
adapters raise `AdapterFault`, and an mcp client `UnauthorizedMcpFault` where
an mcp origin refuses its credential: mark the ones the person using your integrator can act on with
`{ internal: false }`. Anything else a port raises, an internal fault
included, is logged through `ForReportingProgress.reportProblem` — its stack and
causes, never the arguments of the call — and answered as `InternalFault`,
in the system's own words. An internal fault's message and every cause under
it are logged as they are, so an adapter puts no secret in either.

Only the root exports and the file-adapter duties below are the public contract.
Internal paths cannot be imported. The contract follows semantic versioning from
the first public release, 1.0.0, read conservatively: removing an exported name
or changing an existing declaration in any way, even adding an optional member to
it, is at least a minor version, a major one being the maintainer's choice;
adding a newly named declaration is a minor version; a
change to comments or layout alone does not change the contract. No release
judges whether a change to a declaration is compatible.

A file adapter must read back a completed write on any later read, preserve the
order of writes to one file, and allow deletes to be asked at once. Reading or
deleting a missing file succeeds; an empty file remains a file. Every listed
file is at a URL under the requested folder, with names escaped as URLs escape
them, and `findFileAddress` names a file's address as the reader was set up on it. Binary reads and writes preserve every byte. Builds are not atomic: a
failed write leaves earlier writes in place.

From the repository root, run `pnpm build`, then `npm pack` to build and pack a
local tarball holding both `cw` and the library.

## Development

### Install from a local checkout

You need Node.js 22+ and pnpm 10+:

```bash
git clone https://github.com/tamnguyenvt/cherry-works.git
cd cherry-works
pnpm install
pnpm build
pnpm link --global
cw --version
```

If you already have the checkout, run the commands from `pnpm install` onward
inside it. The global `cw` command points to that checkout. Run `pnpm build`
after changing the source to update the CLI and portal it serves.

To remove the global link, run `pnpm uninstall --global cherry-works`.

### Run checks

```bash
pnpm install
pnpm exec playwright install chromium   # once per machine, for the portal's browser tests
pnpm test                               # dependency rules, build, then every test
pnpm typecheck
pnpm cw <command>                       # run the CLI from source, without building
```

A release is `pnpm release <version>`, run from a clean `develop` level with
`origin/develop`. It releases `cherry-works` — `cw` and the library — at one
version, the first one under the library's contract 1.0.0, and refuses an npm
account that does not maintain it. It updates the version in `package.json`
and the README's **Current version** line, runs the tests, then installs and
checks the exact tarball it would publish: `cw` on a fresh repository, and the
library by importing its `VERSION`. A refused check names itself, and nothing
is then published.

The library's built declarations, `dist/index.d.ts`, are compared with
`contract/` at the repository's root, the contract the last release recorded
as a declarations file per module of the engine and the entry `index.d.ts`,
read as one: declaration by declaration, whichever file holds it, and token
by token, so comments and
layout are no change. The policy is conservative: an exported name removed or
a declaration changed in any way, even by an optional member added to it,
in a patch is refused, naming each removal and each change apart and the
minor to release; a newly named declaration added in a patch is refused too.
Whether a change to a declaration is compatible is never judged. A release that
breaks the contract, minor or major, must name each changed declaration under its `## <version>` heading in
`CHANGELOG.md`. The file-adapter duties in
[The engine as a library](#the-engine-as-a-library) are not compared: whoever
changes them versions the change and names it in the changelog by hand.
`contract/` is generated by the release, each declaration laid in the file of
the module that declares it; do not edit it. An older release's contract is
`git show v<version>:contract/<file>`, or `git checkout v<version> -- contract/`
to put it back whole.

Only after the checks pass does it write the contract, commit it with
`package.json` and the README, tag `v<version>`, push `develop` and the tag,
then publish `cherry-works` under npm's tag `next`: `npm install -g
cherry-works@next` installs it, while `npm install -g cherry-works` still
installs the stable version, which the README's **Stable version** line
names and a release leaves as it is. `pnpm release <version> --dry-run` runs every
check and restores all three files. A failed check also restores them, and is
reported as `Release refused:`, naming the check; nothing is then published.
If push fails, nothing is published. Once a push is attempted, the release
commit and tag are kept, including when publishing fails.

A publish that fails is reported as `Release failed during publication:`,
saying nothing was published and how to publish at the same version from the
release commit. Since npm can fail after the registry took a package, it first
asks you to confirm what is on npm with `npm view cherry-works@<version>
version`, which prints the version only where it is published. A plain
`npm publish` is refused.

`pnpm release <version> --stable` makes a published version the stable one:
it refuses a version not published, above `package.json`'s, or already
stable, and `--dry-run` beside it; then it writes the README's **Stable
version** line, commits it, pushes `develop`, and moves npm's tag `latest` to
that version, what `npm install -g cherry-works` installs. A push or a tag
move that fails is reported as `Release failed during publication:`, the
commit kept, naming the commands that finish it.

The engine follows a hexagonal layout of two modules. `src/module/charter/`
keeps, tests and builds the charter; `src/module/runtime/` runs what it
built — its sensors, its mcp calls, its evaluations — and reads the agents'
sessions, asking the charter only through its applications. Each holds
`app/` (use cases and ports), `domain/` and `infra/` (the adapters for files,
git, YAML and the agents' command lines); `src/module/shared/` holds what
both use; `src/module/workspace/` keeps `.cw/settings.json` and sets a
repository up. `src/presentation/` holds the CLI and the portal that drive it.
What it must do is written in [specs/spec.md](../specs/spec.md).

This repository is governed by its own charter under [.cw/charter/](../.cw/charter/).
