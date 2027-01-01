# How jobs are stored

There is one store for jobs, `src/app/history.ts`. Features that keep jobs or point to them build on it.

| Question | Decision |
|---|---|
| What | the person's words, steps, answers, times, outcome, workspace or machine, program, the two models and the names of downloaded files. No pictures and no whole pages. Steps and answers can quote a page |
| On by default | yes. The app says so once |
| Protection | encrypted, the key is in the Keychain. Without it nothing is written as plain text: the app says that new jobs are only in memory, and tries again with the next change |
| How long | the last 30 jobs across all workspaces, with no time limit. Archived jobs do not count and stay until they are deleted |
| Deleting | the content is only with the job and goes with it. Backups the person makes, such as Time Machine, are not changed |
| Log | each job has its own, in the same record: `log` in `src/core/log.ts`. See below |
| Secrets | values that a saved login filled in and common forms of keys and tokens are replaced. Not every secret is found |
| Other programs | after a restart the app shows them no earlier jobs. Until then, their access to a job ends when it is deleted or is no longer among the jobs that are kept. Keys and tokens are replaced in their results, too |

## Three states

They are apart, as a queue or a schedule needs them apart:

- **The answer is there:** `times.answered`. It goes away when the job goes on with a new question.
- **The job has ended:** `times.ended`, with `status` for how. A job with its page still open is listed as done and has no `ended` yet.
- **The machine is deleted:** for a job in the browser, at `ended`. For a job on a saved machine, `machine.keep` says that the disk stays, and `machine.trouble` that the copy could not be deleted. A connected computer (`machine.real`) is only disconnected and keeps running.

A job that was cut off has no `ended`, and nobody has checked its machine.

## Files

| File | What |
|---|---|
| `jobs` | the list, written when a job gives an answer or ends, and when one is deleted |
| `jobs.running-ID` | the job that runs, as it is to be read if the app ends now |
| `jobs.unreadable-N` | a list that could not be read, tried again at every start |
| `activity` | what belongs to no job: calls of other programs, and that a job went |
| `activity.unreadable-N` | such a file that could not be read, tried again at every start and removed after 90 days |
| `files/ID` | a download that is not saved yet, see below |
| `attached/ID` | the copy of a file the person attached to a job, see below. The whole folder is removed at a start and at quitting |
| `files.notes` | copies into a folder that are not finished, and files that could not be deleted. Dealt with at the next start |
| `jobs.deleted-ID` | an empty file for a job deleted while such a list or its running entry is there, so that it does not come back with them. The name is all there is to read. Gone with the last such list |

The first three are written beside themselves first and then moved into place.

The entry of a running job is written at the start, after each step, when the job goes on after an answer, and before a step with an effect goes out. That step waits until it is written, at most two seconds. If writing takes longer, the step goes out and the app says so. An entry takes its place in the list by when its job started, so an old one that is left over drops out of the last 30 like any other. Deleting a job marks it first and then removes it from the list and its entry. If the list cannot be changed, the mark is taken back and the job is there as before; if only the entry cannot be removed, the mark keeps the job away until it can. A step stays in the entry until its outcome is known, also when the person adds an instruction meanwhile. One whose page did not open stays until the job ends or the person takes over and gives back. On a machine that is every step the person was asked about or the second model did not find harmless. On a connected computer it is every step. If its connection breaks, the steps whose effect no picture has shown yet stay in the entry until the person has looked. The entry goes away once the list has the job with its end. Each entry has a random number, and the list that replaces it names that number: if the app ends before the entry is removed, the list counts. The number is also kept with the cut-off job itself, so that the list wins too if it can only be read at a later start. If an entry that no list names is there at a start, the app ended first: the job comes into the list as **Outcome unclear** with that step, or as **Failed** if no step was on its way, and the person is told to check before repeating anything.

What cannot be read is never taken as empty and never removed, so the next start may find more than the last one did. One record counts for each job, whichever is read first: the end of a job wins over a record from while it was open or running, and a job that was archived or deleted stays so.

A downloaded file (`src/app/files.ts`) is encrypted with AES-256-GCM, with a key of its own that the Keychain seals and that stands at the start of the file. It is written in parts, each bound to its place, so that a file that was cut or changed is not saved. It goes once it is saved, but not while the list, or the entry of the running job, could not be written with that, when its job is deleted or falls out of the list, and 30 days after it arrived. While a list of jobs cannot be read, only the age counts, and the files of a job that is deleted still go.

Order: the entry is written first, then the file is removed, when saving and when deleting. An entry without its file is shown as gone. A copy into a chosen folder is private until it is complete, marked before it has its name, and never replaces anything. On a disk without hard links the name is taken with an empty file first and the finished copy moves onto it; if the app ends between the two, the empty file stays. At a start the app removes from a folder only what is surely its own: a random name of its own form and the very file it made. In doubt it leaves it.

What the machine says about a download is not trusted: names, types and addresses have a longest length, and what was announced under an id stays. Each file has to come at 256 KB a second or faster, and all that is fetched before one answer shares ten minutes.

A program that runs with your own rights on this Mac could swap the folder or the file while a file is being saved. During a job, a download lies on the disk of its machine like everything else the browser keeps, and goes with it.

With a folder for downloads the same store writes the file out, right after it arrived and before the answer counts as done (`Into` in `src/core/folders.ts`). What keeps it out of there is noted with the file, and the held copy stays.

An attached file (`src/app/attach.ts`) is held the same way, in a folder of its own. It is copied when it is chosen: looked at with `lstat` before it is opened, opened without following a link, and refused if it is not an ordinary file, if the file that was opened is not the one that was looked at, or if it changes or is saved anew while it is read. A copy belongs to the field, to a waiting job or to a running job, never to two, and goes when it is removed from the field or its job ends. No job outlives the app, so no copy does. The list of jobs keeps only names and sizes.

Versions before 0.4.0 kept no list. Lists of 0.4.0 have no times, no models and no log and are read as they are. **Activity** says so in place of what is missing.

## The log

`Work.jot` in `work.ts` adds a line with its time. It passes the veil first, and when a saved login fills something in, the lines before are gone through again. If one had it, the entry on the disk is written anew before the login goes out, for which the step waits at most two seconds. If that write fails or takes longer, the login goes out all the same, and the app says that it cannot save: until the next write works, the old entry stays as it was. `by` says what let a step run. A job keeps its newest 2,000 lines and counts what it lost. Sites are counted apart, 500 contacted and 500 refused, so that a page that calls hundreds of them pushes nothing out.

The log is not in `Work.state`, which goes to the window with every change, but only in `listed()`, which is what is written. It is written with the job. Lines that are no step, such as a question, its answer, a takeover or other models, now also write the entry of the running job. A write that has not begun yet serves every later one, so at most one is ahead of a step.

`src/app/activity.ts` keeps the rest in the file `activity`: 90 days, at most 5,000 lines. A program has its answer before its call is noted, and the file is written about a second later, or as soon as the Keychain answers. A crash before that loses what was not written. If writing fails, **Activity** says so, and the next line tries again. That a job was deleted is written at once, after the job is gone. Old lines leave the file at the next start or the next write, or when somebody looks. Looking calls and refused ones that repeat within ten minutes become one line with a number, for at most a day. A line about a job that went has the id of the job, so that none is noted twice, and not its title. `look` puts both together by time when the window asks, 500 lines at first and up to 20,000 with **Show More**.

There is no record that outlives the jobs, on purpose: deleting a job must delete what it was about.

Templates and schedules are settings, not jobs. Each has an encrypted file of its own, and a schedule only names a job here. If that job is gone, it cannot compare with it.

A schedule's run is written to its file before it lines up. A file that still holds a run at the start means the app ended in between: the run is not started again, and if it had begun, the person has to look, unless the list of jobs has its end. A job that the list only has from while it ran does not count as that.

A job in the list with an unclear outcome holds back all schedules until the person has checked it; that they did is kept with the job (`checked`).
