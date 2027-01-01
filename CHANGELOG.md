# Changes

## Unreleased

- Before a new version is released, the one that is out now updates itself to it on a fresh Mac, and only a version that arrives that way is released
- The app ignores the two debugging switches with which another program could start it to read and click in its windows
- **Shared folders**: share several folders with a workspace or a machine, and say for each what jobs may do there: **Add new files**, **Read** or **Read and write**. In the browser a job can look up a file by its name and give it to a website, after your yes with the file, the folder and the website, and downloads can go into a folder of yours by themselves. A machine that may only add gets an empty folder in place of yours; its new files come to you once it is closed, marked as downloaded. Folders you shared with a machine before stay as they were. Another program you allowed for the browser before needs a new yes once a folder there is shared or opened further
- **Linux desktop**: its programs also say which buttons and fields are on the screen and where the keyboard goes. The agent gets that beside the picture, also for signs without words, and you are asked if the keyboard seems to be somewhere else than where the agent types. It never saves a question, and the text in fields is not asked for. For a new Linux desktop, which is built again for it. Under Settings, Machines, **Names of buttons and fields** switches it off
- **Windows computers over Remote Desktop**: a Windows computer or virtual machine that exists already can be connected like one with VNC, under Settings, Machines, with kind **Windows (RDP)**. Every step asks you there, too. HangarDive shows the fingerprint of its certificate, and neither the user name nor the password is sent before you confirm it. With another certificate a job stops. It signs in only with Network Level Authentication; clipboard, drives, printers and sound stay off. Text with ä or € arrives as it is. Not tried with a real Windows yet. See [Connected computers](docs/guide/computers.md#windows-over-remote-desktop)
- On a screen with Windows the rules know PowerShell and the Command Prompt, commands that delete there, the Run window, the Recycle Bin, and the question for administrator rights, which needs Touch ID or your password. Delete needs it there as well

## 0.6.0 (2027-01-01)

- You can give a new job in the browser files with **+** or by dropping them onto the field, up to 10 and 100 MB. Before a website gets one, the app asks with the file name and the website. The browser machine is built again after this update
- **Activity** shows what happened, with times: for one job or for all jobs that are kept. The steps with who or what let each one run, your approvals and refusals, saved logins by name, contacted sites, models, takeovers and how a job ended. It also shows which other program called which tool, and whether that was allowed. It can be filtered and searched, and the log of one job can be saved as text. What you type while you are in control is not recorded, though the agent can repeat what a page shows. The log is encrypted like the jobs and goes with its job; of a deleted job only when and why it went and who had started it stay, for 90 days. Contacted sites are now kept with a job
- On a connected computer the agent no longer takes a text for still being there while the next picture is on its way
- If a machine sends no picture any more, or the text recognition gives no answer, the job pauses after a while and says so. Before, it waited until you pressed Stop
- If a connected computer refuses the connection, HangarDive says so in its own words. What the computer wrote as the reason, which can hold its VNC password, went into the outcome of the job before
- If you pause, change or delete a schedule right before you quit, HangarDive waits up to three seconds until that is saved. Before, it could close at once and the change was lost
- If a file is saved while its job runs and that cannot be noted in the list, the app keeps its own copy. Before, a file could be listed as not saved after a crash and be gone
- While a new version loads, a bar shows how much is there and about how long it still takes, in Settings, Updates and in the window, and Cancel stops it. If nothing arrives for 30 seconds, HangarDive says so and offers Try Again. After the restart a note says that the new version is there, and how far the browser is if it is set up again. The bar is there from the next update on, as this one is still loaded by the version you have

## 0.5.0 (2026-12-31)

- Schedules: a template can start once a week, while HangarDive is open and your Mac is awake. You confirm once what it may do without asking; nothing is approved because you are away, a missed time is skipped and shown, and a run without your answer ends after 24 hours. See [Schedules](docs/guide/jobs.md#schedules)
- Templates: save a job with fields such as {provider} and start it again with its place and models. It can name the columns of a table as the result, and the app marks what is missing. Three examples come with the app.
- A computer that exists already can be connected over VNC, under Settings, Machines: a real one, or a virtual machine that another program runs. It is not isolated and cannot be reset, so HangarDive says so before the first connection, every step of the agent asks you, and nothing is allowed for the rest of a job. If the connection is lost before the answer is there, the job pauses. It repeats nothing by itself. Connections that are not encrypted are named as that. Other programs cannot use such a computer. See [Connected computers](docs/guide/computers.md)
- A job shows the tokens and the estimated cost of its two models, and pauses after 500 requests or at a limit in money that you set.
- What a job downloads in the browser stands with the answer, with name, type, size and website, and **Save…** brings it to a folder you choose, marked as downloaded from the internet. Nothing reaches your folders without your click. A PDF that a page only shows is not listed. The browser machine is built again after this update
- The jobs under Next can be moved up and down, and the list can be paused. You choose whether the next job starts right after an answer or the page stays open until you press Finish. If the outcome of a job is unclear, no other job starts by itself until you have checked it, and the program that handed it over cannot start another one either. HangarDive asks before you quit while jobs are waiting
- A job that has ended can be moved to an archive below the list, which can be searched. Archived jobs stay until you delete them
- A job that runs is written down, so it is still in the list if HangarDive ends before it does, with the step that was on its way. Keys and tokens of common forms are replaced in what is kept and in results for other programs. A program can no longer reach a job that is no longer among those kept
- On a busy Mac a picture of the machine that arrives late no longer counts as a still screen, so a password field that opens just after a key is not missed
- You can speak a job or an instruction: a button at the field records, and the words appear there for you to send. Choose under Settings, Voice: Parakeet on this Mac (a 483 MB download), Apple's recognition (macOS 26), or a provider such as OpenAI or OpenRouter, after the app has asked. A list of words helps with names.

Safety:

- The rules that ask before paying, sending or deleting, and the check that keeps a login out of an address, also look at a button or link around the one that is clicked, and at the button it is the label of. The question names it under Also presses

## 0.4.0 (2026-12-31)

- A workspace can ask before text goes to a new website. The question shows the website and the whole text; allow it once, for the job, or for good in the list “May receive text”. It is off at first, under Settings, Workspaces. The app cannot see where scripts or redirects send a text
- An answer from the browser shows where it comes from: up to three short quotes with their address. The app looks each one up in the text it got from the pages, and if there is none, the answer says so. Steps with an effect, such as sending or ordering, stand below: carried out, confirmed by the website with its words, or open. Other programs get the same with the result
- A copy of the browser’s machine that stayed behind after a crash is deleted at the next start, unless something still uses it or that cannot be told. Settings, Machines shows what takes space, what you can remove, and copies that are still there
- Bank and card numbers in the text of a page are hidden from the models: IBANs and card numbers are replaced before a model gets the page, and you still see them. It is a help, not a guarantee, pictures can still show them. For jobs that need such a number, switch it off under Settings, Workspaces
- A short failure of the model no longer ends a job: with too many requests, an error at the provider, no answer in time or a lost connection the agent asks again up to five times, with growing pauses. If that does not help, or waiting cannot, as with a refused key, the job pauses, keeps its machine and says why. Continue then tries again, also with another model. Programs that wait for the job hear of it at once
- The Linux desktop is built from one fixed version of Debian, whose checksum the app knows, so another file on the server is refused. While it is built it also gets the newer packages Debian has. The ready desktop counts as old after this update and is built again for the next new machine. The machines you have stay as they are
- If a job ends while a step is on its way, such as an order or a payment, nobody knows whether it happened. The job now ends as Outcome unclear and no longer as Failed or Stopped. The app shows that step and asks you to check it. Programs that hand over jobs get `unclear` as a status of its own, with the advice not to simply start the job again
- Other programs can give a job an id of their own, `request_id`. If the answer gets lost and they ask again, they get the same job and no second one starts. This counts until you quit the app
- The app no longer says that a model at an address on your Mac runs there. It cannot see whether a gateway passes anything on, says so, and also asks when such an address is new during a job. Ollama’s cloud models are named as what they are. Other programs you allowed with a model at such an address ask you once more
- Umlauts, accents and € can be typed on the ready Linux desktop, by you while you are in control and by the agent: in the text editor, LibreOffice and Firefox. Not while a terminal is open, or a field that the app recognises as one for a password is on the screen. Where it does not work, the app says so
- The two chosen models are still chosen after a restart. Before, the choice was gone at every start unless both models ran on your Mac
- The list of the last 30 jobs stays when you quit the app, encrypted on your Mac
- Jobs that have ended can be deleted from the list, with × beside their name
- Finish, which ends a job after its answer and deletes its machine, is easy to find now: beside the arrow for sending, and in the list of jobs. Stop is in the same places. A virtual machine that no longer answers is ended by force
- You can write the next jobs while one runs. They wait under Next and start one after the other. What is typed for one job stays with it when you look at another
- If setting up the browser’s machine or the Linux desktop fails, Show Log opens what the machine wrote, for the desktop under Settings, Machines
- With Only these, an address that a job in the browser was refused can be added to its workspace right from the list below the live view, for this host and port and from the next job on. The app shows the rule first, and which programs could then reach it too. The list names the port of what was refused
- Installation disks use the same cache mode as the other disks
- The arrow in the lists to choose from no longer sticks to the edge
- A new version is offered, in the window and under Settings, Updates: Download & Install or Skip, and a restart once it is loaded. Nothing is loaded by itself anymore
- Help, Report a Problem shows what we need to know about a problem, with the lines of the log that say most, and opens the form on GitHub filled in. Or it saves a file. The app itself sends nothing
- Paste, beside Give Back, types the text from the clipboard of your Mac into the page or the machine while you are in control
- A link that is only a picture no longer asks just because it has no name, if it leads to another page of the same website and the second model finds it harmless. Questions about steps without a name say so
- If no login is saved for a website, you can enter one right in the job. It goes into your Keychain, and the agent goes on with it at once
- For developers: 20 fixed jobs measure whether whole jobs end with the right result, for each pair of models. See [Run and test](docs/development/testing.md#whole-jobs)
- Logins from Apple’s Passwords app can be imported from the file it exports. You choose which ones
- Saved logins can be edited: name, websites and, for those in the Keychain, user name, password and setup key
- Other programs can look with `check_job` whether a job could start, before they hand one over: a wrong name, no model chosen, busy, or to be allowed in the app. It starts nothing and asks you nothing

Safety:

- If you take back **Signs in without asking** while a job signs in, the rest of that sign-in asks you
- An approved sign-in also ends when the agent goes on to something else before the form was sent
- A password or code that was filled in is hidden from the models in your own instructions and in the history, too
- Settings that lost how much jobs ask, or your words that always ask, count as damaged, and jobs ask
- Two workspaces with the same name in the settings file count as damage, too, and the sign-ins that were kept stay
- A broken escape in an address, or letters of another alphabet that look like ours, no longer hide a word from the rules
- What the virtual machine adds to the description of an element is left out
- On a machine the second model gets up to 12,000 characters of the screen instead of 3,000. With more on it, the step asks
- Another program that names a machine, workspace or login in a wrong way gets an error, instead of a job in another place

## 0.3.1 (2026-12-30)

- Setting up the browser’s machine or the Linux desktop shows the step, how far it is and, for the download, about how long it still takes
- If a setup goes wrong, the app notices it soon, tries once more by itself with a fresh disk where that can help, and then says what the reason was. Try Again, or Get for the desktop, starts it once more
- The disks of the machines use another cache mode, which avoids read and write errors that Linux can meet on Apple silicon
- A login set to sign in without asking now does so with Auto, too, not only with Everything allowed. This also counts for logins you released before. It still asks with Ask about everything, and with Auto if one of your own words is part of the step or the job comes from another program. The next fields of a sign-in you approved now also ask if one of your own words is part of them
- The agent waits by itself while a page is still loading or signing in, and takes back a call for help if the page moves on without you
- With Stay signed in, the agent also accepts “Trust this browser” and the like, and presses Skip only if that does not work
- Long lists are faster: the agent scrolls on without asking the model until something new shows up. While a step takes long the window says for how many seconds
- When you take over, the page gets most of the window, and mouse and scrolling no longer lag behind
- The DMG shows where to drag the app

## 0.3.0 (2026-12-30)

- Workspaces: for each kind of job in the browser its own sites, logins, questions, words that ask, models, and instructions the agent gets first. Without one everything stays as it was
- Stay signed in, if you want: sign-ins can be kept for the next job in the same workspace, and the agent can accept when a website offers it
- Claude Code and Codex are connected with a key of their own. With it they can use the workspaces you allow. Connections from before keep working, press Renew to give them a key
- When the agent needs you, a small window appears above other apps, also in full screen, and you answer there without leaving your work. Settings, Approvals: or a notification only
- A question about a double click or another mouse button on a machine says so
- The main window no longer comes to the front by itself when another program hands over a job
- While the Mac is locked nothing can be allowed, and a Touch ID dialog that is still open ends
- The default for questions is now called Auto. It works as before

Safety:

- Soft hyphens and other signs nobody sees no longer hide a word from the rules, from your own words, or the name of a secret field
- If a button shows something else than it tells screen readers, both count and the question names both. Picture and reset buttons are named by their text
- Labels count up to 1,000 characters. A longer one always asks
- On a machine, the question says when typing also presses Enter. The small window names the workspace, counts hidden secret fields and says if it shortened the job
- The browser’s machine is made again by itself when it is older than 30 days, while no job runs. It starts from a fixed Debian image with a known checksum
- The app no longer takes code from `NODE_OPTIONS` or a debugger with `--inspect`
- A login you add or release while a job runs in Default is there for the next job only. Taking one away counts at once
- If you pause, take over or change what you allowed at the very moment the app saves or waits, no step planned before is carried out
- If you take a permission back while its Touch ID dialog is still open, it stays taken back
- Taking away a machine stops further instructions from other programs

Fixed:

- A workspace whose models are no longer available stays and asks you to choose again, instead of disappearing with its sign-ins
- Damaged settings, or settings that cannot be read when the app starts, no longer delete kept sign-ins
- If the browser refuses kept sign-ins, the job says so. If it refuses all of them, what was kept stays
- The unfinished end of an answer that a model broke off is never carried out
- Instructions of up to 4,000 characters reach the job in full, longer ones are refused instead of cut
- Jobs in the browser no longer end after two hours
- The agent can open an allowed address with a port of its own, such as `intranet.example:8443`
- A long question of a page can be answered with OK
- On a machine, a dialog that never opens no longer counts as proof that the step before it worked
- When you take over on a machine, letting go of the mouse also releases Shift, Control and Option
- An open question in the settings no longer holds up other changes, and the page Workspaces shows newly connected programs at once
- The daily look for updates counts over restarts

## 0.1.0 (2026-12-29)

First version. There was no public 0.2.0.

- Jobs in plain words in a disposable virtual machine, with live view and takeover
- A window like a chat: steps, questions and answer below each other, the live view beside them, earlier jobs on the left
- After an answer the page stays open for a while, so you can ask more
- Two models of your choice, changeable while a job runs: Anthropic, OpenAI, OpenRouter, Ollama and compatible services
- Three levels of approval, for one step or for the rest of the job, with Touch ID for the dangerous ones
- For the browser and for each machine: ask about everything, as usual, or everything allowed, which needs a warning and Touch ID
- Saved logins from 1Password and the Apple Keychain, with one-time codes
- Jobs go on while the Mac is locked
- Updates itself: looks once a day, loads in the background and installs when you quit. Can be switched off
- Finds out by itself how a model provider or gateway wants to be asked
- MCP server, so that other agents can hand over jobs, with one press to connect Claude Code or Codex
- Machines: a ready Linux desktop with one click, or one of your own from an ISO or a disk image, reset after each job, without network and shared folder unless you say so. The agent works there by the picture, with the same approvals
- You decide per machine what it reaches: nothing, only the names and addresses you list, the internet, or your internal network too. A choice of its own for the browser
- Your own words that always ask
- Damaged settings keep what can be read, and jobs ask about everything until you choose again
- Works in embedded pages, web components and text fields with formatting
