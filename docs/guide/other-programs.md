# Other programs (MCP)

<picture><source media="(prefers-color-scheme: dark)" srcset="../images/settings-programs-dark.png"><img src="../images/settings-programs.png" alt="The settings for other programs, with the command to copy"></picture>

Claude Code and other programs that speak MCP can hand over jobs. They never approve a step.

**Claude Code** and **Codex**: open **Settings**, **Other programs**, and press **Connect**. The start page offers it once, too. HangarDive finds the program on your Mac and adds itself with the program's own `mcp add` command, for all your projects. The entry holds a key by which HangarDive knows this program again. **Disconnect** removes the entry and everything you allowed the program. A connection from an earlier version has no key and keeps working, but not for workspaces: press **Renew**. The app then asks again whether the program may hand over jobs. Sessions that are already open need a new start.

Every other program that speaks MCP needs the command shown there. By hand it is:

```sh
claude mcp add --scope user hangardive -- "/Applications/HangarDive.app/Contents/Resources/app/scripts/hangardive-mcp"
```

Programs with a configuration file usually take this form:

```json
{
  "mcpServers": {
    "hangardive": {
      "command": "/Applications/HangarDive.app/Contents/Resources/app/scripts/hangardive-mcp"
    }
  }
}
```

HangarDive has to be open. The first time a program hands over a job, the app asks whether you allow it. It asks again as soon as a program uses HangarDive after you chose other models in the settings, because then someone else receives the pages. If you change the models while such a job runs, the app asks before a new provider receives anything.

| Tool | Does |
|---|---|
| `start_job` | hands over a job in plain words, for the browser, for a workspace or for a machine by its name, and with an id of the program’s own if it gives one. A name that is too long or not a text, or anything else the tool does not know, is an error, never another place |
| `job_status`, `wait_for_job` | says how it is going, or waits until it ends, needs you or is paused for a reason, such as a model that does not answer |
| `send_instruction` | adds up to 4,000 characters to a running job or asks more while it is still open |
| `get_result` | the answer, marked as content from web pages or from the machine |
| `stop_job`, `list_jobs` | stops a job, lists the program's own jobs |

**Outcome unclear.** A job that ends while a step is on its way, so that nobody knows whether it happened, gets the status `unclear`, not `failed`, and with a `hint` for the program: an order, a message or a payment may already have gone out, so it should not simply start the job again but ask you to check. The app shows you the step, see [Jobs](jobs.md#outcome-unclear). A page that only does not open does not end the job: the agent is told that the website may have got the request, and goes on.

**No second start.** A program can lose the answer to `start_job` and ask again. If it gives a `request_id`, a text of its own choice with at most 200 characters and a new one for each new job, no second job starts:

- The same id with the same job, login, machine and workspace returns the job that was started with it, however it is going.
- The same id with other content is refused. So is one whose job you deleted from the list.
- Over MCP the last 20 jobs of all programs can be reached. For an older one `start_job` still says how it ended, but the other tools do not find it, and its answer can only be read in the app, as long as it is in the list there.
- An id whose job never started, for example because another one was running, can be used again.
- Each program has its own ids. Programs connected by hand that give the same name count as one.

HangarDive knows the ids only until you quit it: after that, the same id starts a new job. All this prevents a second start. It cannot promise that a website carries out an action exactly once.

A program can use a machine by its name only if you set **Other programs** to **May use it** for that machine; the permission you gave a program covers the browser with the settings of Default only. It can never create, change or set up a machine.

If you take away a machine or workspace, the program can no longer add instructions there, even to a job already running. As long as you still let the program use HangarDive, it can read the results of its own jobs.

An instruction longer than 4,000 characters is refused in full, also in the app. A program name ending in … may have been shortened.

A program connected with the button can use a [workspace](workspaces.md) by its name, for example "use HangarDive in the workspace Accounting". Set it to **May use it** in the workspace first. At its first job there the app asks you, after the question whether the program may hand over jobs at all. It asks again when the workspace reaches more, gets other models or begins to keep sign-ins. Programs connected by hand have no key, so they cannot prove who they are, and get no workspace. If one of them uses the name of a connected program, the app says so.
