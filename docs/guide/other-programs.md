# Other programs (MCP)

<picture><source media="(prefers-color-scheme: dark)" srcset="../images/settings-programs-dark.png"><img src="../images/settings-programs.png" alt="The settings for other programs, with the command to copy"></picture>

Claude Code and other programs that speak MCP can hand over jobs. They never approve a step.

The settings show a command. For Claude Code:

```sh
claude mcp add hangardive -- "/Applications/HangarDive.app/Contents/Resources/app/scripts/hangardive-mcp"
```

HangarDive has to be open. The first time a program hands over a job, the app asks whether you allow it. It asks again as soon as a program uses HangarDive after you chose other models in the settings, because then someone else receives the pages. If you change the models while such a job runs, the app asks before a new provider receives anything.

| Tool | Does |
|---|---|
| `start_job` | hands over a job in plain words, for the browser or for a machine by its name |
| `job_status`, `wait_for_job` | says how it is going, or waits until it ends or needs you |
| `send_instruction` | adds to a running job |
| `get_result` | the answer, marked as content from web pages or from the machine |
| `stop_job`, `list_jobs` | stops a job, lists the program's own jobs |

A program can use a machine by its name only if you set **Other programs** to **May use it** for that machine; the permission you gave a program covers the browser only. It can never create, change or set up a machine.
