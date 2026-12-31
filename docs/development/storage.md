# How jobs are stored

There is one store for jobs, `src/app/history.ts`. Features that keep jobs or point to them build on it.

| Question | Decision |
|---|---|
| What | the person's words, steps, answers, times, outcome, workspace or machine, program, the two models and the names of downloaded files. No pictures and no whole pages. Steps and answers can quote a page |
| On by default | yes. The app says so once |
| Protection | encrypted, the key is in the Keychain. Without it nothing is written as plain text: the app says that new jobs are only in memory, and tries again with the next change |
| How long | the last 30 jobs across all workspaces, with no time limit. Archived jobs do not count and stay until they are deleted |
| Deleting | the content is only with the job and goes with it. Backups the person makes, such as Time Machine, are not changed |
| Secrets | values that a saved login filled in and common forms of keys and tokens are replaced. Not every secret is found |
| Other programs | after a restart the app shows them no earlier jobs. Until then, deleting a job ends their access to it. Keys and tokens are replaced in their results, too |

## Three states

They are apart, as a queue or a schedule needs them apart:

- **The answer is there:** `times.answered`. It goes away when the job goes on with a new question.
- **The job has ended:** `times.ended`, with `status` for how. A job with its page still open is listed as done and has no `ended` yet.
- **The machine is deleted:** for a job in the browser, at `ended`. For a job on a saved machine, `machine.keep` says that the disk stays, and `machine.trouble` that the copy could not be deleted.

A job that was cut off has no `ended`, and nobody has checked its machine.

## Files

| File | What |
|---|---|
| `jobs` | the list, written when a job gives an answer or ends, and when one is deleted |
| `jobs.running-ID` | the job that runs, as it is to be read if the app ends now |
| `jobs.unreadable-N` | a list that could not be read, tried again at every start |
| `files/ID` | a download that is not saved yet, see below |

The first three are written beside themselves first and then moved into place.

A downloaded file (`src/app/files.ts`) is encrypted with AES-256-GCM, with a key of its own that the Keychain seals and that stands at the start of the file. It is written in parts, each bound to its place, so that a file that was cut or changed is not saved. It goes once it is saved, when its job is deleted or falls out of the list, and 30 days after it arrived. While a list of jobs cannot be read, only the age counts.

The entry of a running job is written at the start, after each step, when the job goes on after an answer, and before a step with an effect goes out. That step waits until it is written, at most two seconds. On a machine that is every step the person was asked about or the second model did not find harmless. The entry goes away once the list has the job with its end. If it is there at a start, the app ended first: the job comes into the list as **Outcome unclear** with that step, or as **Failed** if no step was on its way, and the person is told to check before repeating anything.

Versions before 0.4.0 kept no list. Lists of 0.4.0 have no times and no models and are read as they are.

Templates and schedules are settings, not jobs. They need an encrypted file of their own, and a schedule only names a job here. If that job is gone, it cannot compare with it.
