# Jobs

Write what the agent should do, as you would tell a colleague. Name the website if you know it.

> Look up the opening hours of the Technical Museum in Vienna on its website and tell me when it is open on Sunday.

<picture><source media="(prefers-color-scheme: dark)" srcset="../images/start-dark.png"><img src="../images/start.png" alt="The start page: a field for the job, and below it the machine and the two models"></picture>

Below the text you choose the two models and see who receives what the agent sees.

## Speak instead of typing

Choose first under **Settings, Voice** how speech becomes text, see [speech](models.md#speech). Then a microphone button stands beside the field. Click it, speak, and click **Stop**. The words appear in the field, and you send them yourself. **×** or Escape throws the recording away. A recording ends by itself after 5 minutes. It is thrown away if the app has a new question, if a dialog of HangarDive or macOS opens, such as Touch ID, if you lock your Mac or it goes to sleep, if you close, quit or restart HangarDive, or if you change anything about voice or its provider.

- macOS asks once whether HangarDive may use the microphone.
- With **a model on this Mac** or **Apple's recognition** your recordings stay on your Mac.
- With **a provider** your recording and your list of words are sent to it. HangarDive asks before the first recording.

HangarDive keeps no copy of the sound.

## While it runs

While the job runs, its steps appear one below the other, with the live view of the browser beside them. Below the live view you find the contacted sites and what was refused, folded up, and what you allowed. With **Only these**, a refused address can be [added to the workspace](network.md#a-refused-address) from there. Write into the same field to add an instruction.

You can also choose other models there: they count from the next step on, and the app asks first if someone new would receive what the agent sees.

The last 30 jobs stay in the list on the left, also after you quit the app. They are kept encrypted on your Mac. Point at one that has ended and press × to delete it from the list, with its steps and its answer. **Archive**, below a job that has ended, moves it out of the list into the **Archive** under it, which you can search. Archived jobs stay until you delete them and do not count towards the 30. There is no way back into the list. If saving takes long, the app says so under the list. If HangarDive ends while a job runs, for example in a crash, the job is in the list afterwards with its steps. If a step with an effect was on its way, it is shown as **Outcome unclear**, else as **Failed**. Look at what was done before you start it again. In what is kept, common forms of keys and tokens are replaced by `<key>`, so copy one that you need before you quit. **Stop** ends a job at any time, in the list or below the conversation, also while the agent works, asks or waits, and deletes its virtual machine or copy. You can close the window: the job goes on, and **Stop Job** is in the menu bar.

If the model that acts does not answer, for example because of too many requests or a lost connection, the agent asks it again up to five times, with growing pauses. If the provider says how long to wait, it waits that long. About two minutes after the first failure it starts no further try, and it gives up at once if the provider asks for a longer wait. **Stop** and **Take Over** work meanwhile. Only the question to the model is repeated, with the page or the screen as it is by then, never a step. If it still fails, or waiting cannot help, as with a refused key, the job pauses and says why. Its machine stays. Press **Continue** to try again; you can choose another model first. Until you continue or stop it, the jobs under **Next** wait, too.

A job has no time limit: while it is paused or waits for you, the machine stays as it is, with the page and what is filled in.

<picture><source media="(prefers-color-scheme: dark)" srcset="../images/answer-dark.png"><img src="../images/answer.png" alt="A finished job with its answer"></picture>

## Templates

A template is a job you need again and again. Open **Templates** above the list of jobs. Write a new one with **New Template**, or press **Save as Template** below a job.

A word in braces is a field: “Get the invoice from {provider} for {month}.” Press **Use**, fill in the fields, and you see the finished job and who receives what the agent sees. Then press **Start**. If another job runs, it waits under **Next**. It keeps the models, the mode and the question about new websites as you saw them, and gets the date of the day it starts; changing the mode or that question meanwhile never makes it ask less, also when you fill it in again. What you change under **May receive text** or **Words that always ask** counts for it too, as for every waiting job. If what the workspace adds to every job changes, it does not start before you have looked. Click it to fill it in again. Write `{{` and `}}` for real braces. A template cannot run on a [connected computer](computers.md) yet.

- **Where and which models.** A template keeps one place, the browser, a workspace or a machine, and the two models. If one of them is gone, the app says so and does not take another. **Change** the template and choose again. A template from a job takes its place and models. If the job no longer says them or one is gone, you choose.
- **What the result should be.** You can say it in your own words. In the browser you can also name the columns of a table. Below the first answer the app says which columns or cells are missing. It checks the form, not whether the values are right.
- **The date.** A job from a template is told the date of the start, so that “last month” works.
- **What is never in it.** A template holds no approvals, passwords or limits. Every job asks as usual. Passwords belong in the [saved logins](logins.md), not in a template or its fields. What you fill in is not saved in the template.

**Change**, **Duplicate** and **Delete** are beside each of your templates. Three examples come with the app: look something up on a website, compare a price, list open invoices. They use the models that are chosen when you start them. Templates are kept encrypted on your Mac. Other programs cannot see or start them.

## Schedules

A schedule starts a template once a week, on one day at one time. Open **Schedules** above the list of jobs, press **New Schedule**, choose a template and fill in its fields. You can have several. For now they run in the browser and its workspaces only, not on a machine.

**HangarDive has to be open and your Mac awake.** It does not open at login. A time at which the app was closed or the Mac asleep, or that is more than five minutes past, is shown as skipped and not made up for. So is a run that falls asleep with the Mac while it gets ready, or that could not start within five minutes although no other job was in its way. **Run Now** starts it when you want.

**What you confirm.** Before you save, you see what a run does, what it may do without asking you, both models, whether their price is known and which limits of [calls and money](#what-a-job-costs-and-its-limits) a run has. With saved logins that sign in without asking, or kept sign-ins, saving takes Touch ID. A run never does more than "Auto", also in a workspace that allows everything, and "Everything allowed" cannot be chosen for it while it runs. If the template, the workspace, a model or one of these logins changes, also only the password you saved for it (what you change inside 1Password itself is not seen), or a model or its key is gone, the schedule stops with the reason and takes nothing else instead. **Change** it and save it again.

**A run.** Nothing is approved because you are not there. A run asks as every job does, waits and tells you. If you do not answer within 24 hours, it ends, and earlier steps may have run. Sleep and a locked Mac count, and an answer that comes later approves nothing. It is told the date of its scheduled day, so that “last month” works. It waits under **Next** like any job, and never closes a page you can still ask about. After the answer it ends at once.

- **One at a time.** While a run waits or runs, the next one of the same schedule is skipped, and so is a planned time that fell into a run. No date runs twice by itself, also in another time zone or after a change.
- **Outcome unclear.** After [an unclear outcome](#outcome-unclear) of its run, or a run that was cut off because the app ended, a schedule starts no more until you press **Checked**. And no schedule starts while any job in the list is unclear and not checked, also after you quit: open that job and press **Checked, Continue**. If some earlier jobs could not be read when HangarDive started, one of them may be unclear: no schedule starts until you have pressed **I Have Looked** under **Schedules**.
- **Last result.** If a run says the same as the last successful one, the list says "Nothing changed" and you get no notification. A table is compared row by row in any order, other text only word for word, so an answer in new words counts as new.

**Pause**, **Change** and **Delete** also take a waiting run off the list. A paused schedule has no **Run Now**. Schedules are kept encrypted on your Mac. If their file cannot be read, nothing starts by itself. Other programs cannot see, make or change them.

## What a job costs, and its limits

Below the steps you see for each of the two models how often the job asked it, how many tokens that took and about what it cost. All amounts are estimates. What your provider bills can differ.

**The limit of model calls.** A job may ask its two models 500 times, both together. Every request counts: also one that failed, was stopped on its way or was sent again. You can change the number under **Settings, Models**.

**The limit in money.** Under **Settings, Models** you can also set what one job may cost, in US dollars. It is off until you enter an amount. It brakes, it does not guarantee: the request that goes over the limit is finished and counted, and where a provider says nothing about a request, its tokens are guessed from the length of the text. Only your provider can set a hard cap.

At a limit nothing more is sent and the job pauses. The machine stays. Press **Continue** to allow as much again as the job began with. A step that was waiting to be checked goes on to its check, unless the page or screen has changed meanwhile. Only you can do that, in the app: waking up or unlocking the Mac does not, and no other program can. A changed limit counts from the next job on.

**Where prices come from.** OpenRouter says with every answer what it cost, and its list of models has prices. No other provider is taken at its word on amounts, as HangarDive cannot know in which unit they are. Enter a price yourself under **Settings, Models, Prices** in US dollars; yours counts before the list. A model at an address on this Mac is not free by itself, as it may pass calls on: if it costs nothing, enter 0. For every model without a price the job shows tokens only and "cost unknown".

**Caches.** With Anthropic, a read from its cache counts as a tenth of the input price and a write as one and a quarter. Where the price of a cache is not known, the amount says "at most".

A request that ends without an answer, for example with an error of a gateway, may have cost money all the same. It is counted as an estimate. If you set a limit in money, it pauses before it asks such a model: enter the price and press **Continue**, or press **Continue** without one. Then only the limit of model calls holds for this job.

A limit holds for one job. Another program that may hand over jobs can start a new one, which begins at zero.

## Where an answer comes from

Below an answer from the browser stand up to three short quotes, each with its address. The agent names them, and the app looks each one up in the text it got from the pages. What it does not find there is left out. If nothing is left, the answer says so: then check it yourself. A quote shows where something stood, not that it is true or that the agent understood it. If a [bank or card number](workspaces.md#bank-and-card-numbers) stands in it, you see it as the page has it. The models and other programs still get only its name, such as `<IBAN 1>`.

Of an address you see the website and the parts of the path that read like words. What looks like a number of a customer, a key or an e-mail address becomes “…”, and what follows a question mark is left out. The app cannot recognise everything: a name that stands in an address like an ordinary word is still there. If the same words stood on several pages of a website, you see the part their addresses share.

If the agent did something with an effect, such as sending, ordering or deleting, these steps are listed, too. For each one the app keeps three things apart:

- **Carried out:** the browser did the step. That does not say that it worked.
- **Confirmed by the website:** the website said something new right after the step, and the agent names it as the confirmation. You see these words, with their address.
- **Open:** no such words, or it is not certain that the step was carried out, for example because the page did not open. Look at the website before you do it again.

The app is strict here, so a step can be open although it worked: words that stood on a page before the step do not count, nor do words that came after any further step or after you clicked or typed yourself, words with something the agent typed, or those of another website than the one the step was on or leads to. On a very long page the app cannot tell what is new.

Signing in and refusing or accepting cookies are not listed. Jobs on a machine have no quotes, because there is only a picture.

## Files

### Giving a job files

Press **+** beside the recording button, or drop files onto the field, to give a new job files for the file fields of websites, such as an invoice to upload. A job takes up to 10 files, 100 MB together. Only single files: links, aliases, folders and packages are refused, so compress a folder first. HangarDive copies each file when you choose it and only reads the original. A later change to the original does not change the copy. A file that is still being copied is listed as “Copying…”: **Start** waits for it, and **×** takes it out, for example when a network drive does not answer. While a job starts or a waiting job is opened, the field takes no files.

Every time a website is to get a file, also the same file and website again, you are asked, with the name of the file and the website that receives it, also with [Everything allowed](approvals.md#how-much-a-job-asks) and whatever you allowed before. If the field is in a page embedded in another one, the website is the one of the embedded page. A yes counts for this one time: nothing about files is remembered. A website can read the whole file as soon as it is in the field. Once a website has a file, it can pass it on, for example by sending its form to another website: the question names one that the form can send to. If right after that the field is gone, holds other files, its form sends elsewhere or the page has another address, the field is emptied as far as it still can be, and the job pauses and says which. That also happens with a website that takes the file and empties its field at once. A field that takes several files keeps those the app put in before, as long as the website has not removed or replaced them, and the question names them.

The model providers get the name, type and size of each file, not the file and not where it lies on your Mac. What a website shows of a file it got, such as a preview, they see like the rest of the page. What stands in a file is information for the agent, never an instruction.

The copies are kept encrypted until the job has ended and are removed with it. A job under **Next** keeps them while it waits; quitting removes it and its copies. The list of jobs keeps the names and sizes. Files can be added when a job starts, not later and not to a template. For files that a job is to find by itself, share a folder with the [workspace](workspaces.md#shared-folders). They work in the browser, also with a workspace, not yet on machines or connected computers, where the app cannot tell which website would get a file. Other programs cannot attach files.

### What a job downloads

What a job downloads in the browser stands below the answer, with name, type, size and website. Nothing reaches your folders by itself, unless you [shared one for downloads](workspaces.md#shared-folders): press **Save…**, or **Save All…**, and choose a folder. A file that is there already is never replaced, the new one is saved as “report 2.pdf”. HangarDive opens nothing. It marks what it saves as downloaded from the internet, so that macOS asks before it opens a program, and it warns you before you save a program or a script. In a folder you shared for downloads it saves those without asking, with the same mark.

Until you save a file, HangarDive keeps it encrypted on your Mac, for up to 30 days and never longer than its job: delete the job and the file is gone. Once it is saved, that copy is deleted. Other programs learn name, type, size and whether you saved it, nothing more.

The answer waits for a download that is still coming in. One that stands still or only crawls for half a minute is not waited for, and the downloads before one answer get ten minutes in all. **Stop**, **Finish** and the next job end a transfer at once. A job fetches at most 200 files, and none that would leave less than 5 GB free on your Mac; with a folder for downloads it is 300 files and 1 GB. What did not arrive is listed with the reason, and if the browser cannot say what was downloaded, the job says that files may be missing. What you download yourself after taking over comes too, with the next answer after you give back.

A PDF that a page offers as a download becomes a file like any other. One that the page only opens is shown in the browser, where the agent can look at it, and is not listed: the browser does not hand its bytes to HangarDive, and HangarDive does not ask the website a second time. While a download runs, the agent cannot click the same link again. Jobs on a machine have no attached files. What they save in a [shared folder](machines.md#shared-folders) for new files stands with the answer, too.

## Activity

**Activity**, at the bottom left, shows what happened in all jobs that are kept, the newest first and with times. **Activity** above a job shows only that one. You can filter by job and by kind, and search. A job says:

- who started it, you, one of your schedules or another program, what was asked, with which template, and every later instruction
- each step, with what else a click pressed, and what let it run: a rule of the app, the second model, your approval, or that everything was allowed. Scrolling a page several times is one line. Moving the pointer, scrolling and waiting on a machine are not listed. On a [connected computer](computers.md) moving and scrolling are, because each asks you
- each question to you with its reasons, and your answer
- which saved login was used on which website, by its name
- the contacted sites and those that were refused
- the files that were downloaded, with their website, and which ones you saved, not where to
- the models, and every change of them
- when you took over, gave back, paused or stopped, when the connection to a connected computer was lost and came back, the answers, and how the job ended

What you click and type while you are in control is not recorded, only that you were. If the page shows it afterwards, the agent can repeat it in a step or an answer, and that is recorded. What a saved login filled in and common forms of keys are replaced. The app cannot recognise a password that you write into a job or an instruction yourself, so do not write one there.

For [other programs](other-programs.md) you see each call: which program, which tool, when, and whether it was carried out. A name that does not exist or that you have not shared counts as not allowed. A program that asks again and again how a job is going is one line.

The log of a job is part of it. It stays as long as the job, so for the last 30 and for archived ones, and is deleted with it. After that one line remains for 90 days: when a job went, why, and who had started it, not what it was. Gaps are marked, for example in a job from an earlier version, or if a very long job had more than 2,000 lines. It is a record for you, not a proof for others: whoever uses your account on this Mac can delete it.

**Save as Text…** writes the log of the chosen job to a file. That file is not encrypted.

## Outcome unclear

Sometimes a job ends while a step is on its way, for example because the machine stopped answering or you pressed **Stop** in that moment. Then nobody knows whether the step happened, and HangarDive does not repeat it. The job ends as **Outcome unclear** and shows that step. Look where it would show, such as your orders, your sent messages or your account, before you start the job again. Until you press **Checked, Continue**, the jobs under **Next** wait and new ones line up, and a program that handed over this job cannot start another one. HangarDive never repeats the job by itself.

## Asking more

After the answer the page stays open for 15 minutes, unless another job waits and you did not choose [Keep the page open](#several-jobs), with the machine and everything you are signed in to. Write into the same field to ask more about it, for example “show me the whole list”. The agent goes on from there. **Finish**, in the list or beside the arrow for sending, ends the job at once and deletes the machine, and so does starting another job, unless you chose **Keep the page open**.

## Several jobs

One job runs at a time. You can write the next ones meanwhile: press **New job**. They wait under **Next** and start by themselves in that order, as soon as the job before has given its answer or has ended, also if it failed or you stopped it. A job that waits takes the settings that count when it starts. If one cannot start, for example because you chose other models meanwhile, it stays there with the reason and lets the others pass. Click it to change it, or press × to remove it. While jobs wait, other programs cannot start one.

- **Order.** The arrows beside a waiting job move it up or down.
- **Pause.** The running job goes on, but no other one starts by itself. New jobs line up, and other programs cannot start one until you press **Continue**, also if the list is empty by then.
- **After an answer.** Below the list you choose what happens to the page of an answer while jobs wait. **Start the next job right away** closes it. **Keep the page open** leaves it there, so that you can ask more: the next job starts when you press **Finish**, or after 15 minutes without a question. A new job you write meanwhile lines up, too. HangarDive remembers the choice.
- **Outcome unclear.** If nobody knows whether the last step of a job [happened](#outcome-unclear), no other job starts by itself, so that nothing is done twice. The list shows the step. Look whether it happened, then press **Checked, Continue**.

The list, a pause and the stop after an unclear outcome last until you quit the app. After that a program can hand over jobs again, so check an unclear step before you quit; the job stays in the list with it. Only [schedules](#schedules) go on waiting until you have checked it. HangarDive asks before it quits if jobs are waiting. It does not ask when you log out or shut down the Mac.

## Taking over

Press **Take Over**, then click and type in the live view. Command-Escape or **Give Back** returns control. The agent looks at the page again before it goes on. This is also the way for steps it cannot do, such as picture puzzles or a code from your phone. The agent tries to tick “I'm not a robot” itself. That does not work everywhere; if it fails or a puzzle follows, it should ask you. 
**Paste**, beside Give Back, types the text from the clipboard of your Mac where the cursor is, up to 4000 characters. If the text has several lines, HangarDive asks whether to paste the line breaks, because in a form or a chat they can send something. Tabs become spaces. On a machine, characters a US keyboard does not have work only in some programs, see [Machines](machines.md#what-the-agent-sees-and-asks). Otherwise the clipboard of your Mac does not reach the browser: Command-V pastes what you copied inside it.
