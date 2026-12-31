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
| `start_job` | hands over a job in plain words, for the browser, for a workspace or for a machine by its name |
| `job_status`, `wait_for_job` | says how it is going, or waits until it ends, needs you or is paused for a reason, such as a model that does not answer |
| `send_instruction` | adds up to 4,000 characters to a running job or asks more while it is still open |
| `get_result` | the answer, marked as content from web pages or from the machine. From the browser also the [quotes](jobs.md#where-an-answer-comes-from) with their address, marked the same way, and for each step with an effect whether it was carried out and whether the website confirmed it, or that this is open |
| `stop_job`, `list_jobs` | stops a job, lists the program's own jobs |

A program can use a machine by its name only if you set **Other programs** to **May use it** for that machine; the permission you gave a program covers the browser with the settings of Default only. It can never create, change or set up a machine.

If you take away a machine or workspace, the program can no longer add instructions there, even to a job already running. As long as you still let the program use HangarDive, it can read the results of its own jobs.

An instruction longer than 4,000 characters is refused in full, also in the app. A program name ending in … may have been shortened.

A program connected with the button can use a [workspace](workspaces.md) by its name, for example "use HangarDive in the workspace Accounting". Set it to **May use it** in the workspace first. At its first job there the app asks you, after the question whether the program may hand over jobs at all. It asks again when the workspace reaches more, gets other models or begins to keep sign-ins. Programs connected by hand have no key, so they cannot prove who they are, and get no workspace. If one of them uses the name of a connected program, the app says so.
