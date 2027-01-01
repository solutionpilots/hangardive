# Architecture

The app has two paths. A job in the **browser** runs in a machine that holds nothing but Chromium, with a small program inside that reports real page elements. A job on a **machine** knows only its picture. Both share questions, approvals, takeover and models.

## Parts

| Folder | What |
|---|---|
| `src/core` | jobs, rules, models, logins, the relay. Knows neither Electron nor macOS |
| `src/app` | the Electron app and its windows: jobs, settings, [Activity](storage.md#the-log), the small window for questions, About |
| `src/platform` | what only macOS can do: start the VM, Touch ID, Keychain, 1Password, building the image |
| `src/mcp` | the MCP server and its tools |
| `guest` | runs inside the VM: the executor that controls Chromium, and the way to the relay |
| `Sources` | four small Swift programs: the VM starter, Touch ID with the Keychain, the text recognition for steps on a machine, and, for voice input, the recording and Apple's speech recognition. And `panel`, a small library in Objective-C for the small window |
| `parakeet` | `hangardive-parakeet`, recognition with a model on this Mac. A program of its own: a separate Swift package, because it needs the source of [FluidAudio](https://github.com/FluidInference/FluidAudio): `scripts/build-parakeet.sh` fetches one commit of it, removes the prebuilt binary target and builds. `scripts/build.sh` does not need the network, `scripts/make-app.sh` runs both. The models the app knows are in `core/speech-model.ts`; another one is one more entry there and its recogniser. |
| `rdp` | `hangardive-rdp`, the helper for Windows computers, in Rust on [IronRDP](https://github.com/Devolutions/IronRDP). `scripts/build-rdp.sh` builds it and collects the licences of its libraries |
| `test` | tests, a stand-in for the 1Password tool, cases to compare checking models, and fixed jobs that measure [whole jobs](testing.md#whole-jobs) |

The TypeScript runs as it is, without a build step. `npm run check` only checks types.

A step on an element takes two kinds of messages. `prepare` returns the facts about an element and a one-time number. After the decision the app prepares the step again, and the facts must still be the same. `commit` sends the latest number back, and the executor acts only if element, page and values are still the same. `also` in the facts names what else the click reaches on its way up (`reached` in `guest/executor.py`), and `judge` in `rules.ts` looks at each: at a button as if it had been clicked itself, at the words of a link only if they promise something, as where it leads counts already. That can only add a question. Both directions are signed with a key made for the job.

## The browser's machine

`scripts/make-image.sh` makes the image, `src/platform/image-mac.ts` says whether it fits the app and how old it is, and `scripts/run-vm.sh` runs one job in a copy of it. The image is made again when a guest file changed, and after 30 days, as nothing inside updates itself. For the second reason the old one stays in use until the new one takes its place, with a log of its own in `setup`. A new image is whole in the folder `next` before `scripts/swap-image.sh` moves it into place. If that is cut short, even by a power cut, the app does the rest at its next start. The file `version` goes away first and comes back last, so that a job which starts in that moment never mixes the two.

A job sets no time limit for its VM. The VM ends when the line to the app closes, which macOS does if the app crashes. The helper looks for that also while the guest takes nothing, and leaves after ten seconds if the VM cannot be stopped.

## Workspaces

`src/core/workspaces.ts` reads the workspaces and says which logins and which programs a job there may have. A job gets a copy of its workspace when it starts. `src/app/sessions.ts` keeps the cookies between jobs; they travel over the same signed channel as everything else (`cookies` and `bring` in `guest/executor.py`).

## The queue

One job runs at a time. `src/app/queue.ts` holds the jobs of the person that wait, their pause, and the jobs whose outcome is unclear and not checked yet. It knows no Electron, so its rules have tests of their own.

- Every job in words goes through `startOn` in `main.ts`, and `starting` is set from its first moment on. What comes in meanwhile lines up or, from another program, is refused.
- `next()` starts the job that `queue.first` names. Making room and preparing a machine take a moment, so `startOn` asks again before it closes the page of the last job, before it prepares a machine and right before the start. If the person paused, moved or removed the job by then, it does not start.
- `full()` is the same question for other programs, for `start_job` and `check_job`.
- A new source of jobs that belong to the person adds them to the queue and never calls `startOn` itself.

## Bank and card numbers

`src/core/numbers.ts` finds IBANs and card numbers and gives each a name for the job, such as `<IBAN 1>`. What a page says goes to a model through `forModels` in `work.ts`: first `Veil` hides what a saved login filled in, then `Numbers` the rest. The agent's own notes, answers and the list of its steps pass it again before a model gets them back. The page, the questions and the live view keep the real text. If the agent chooses an entry of a list, answers a question of the page or names a login, `meant` in `job.ts` turns the name back into the own text, if exactly one fits. Neither a name nor a hidden number is typed or put into an address.

## Text to new websites

`src/core/receivers.ts` says who gets text by a step: the page of the field and where its form sends (`goes` and `texts`, which `guest/executor.py` adds only while the question is on, and `submits_to`), or the address that is opened. `mayGet` in `job.ts` asks before every other check, and `approve` in `work.ts` judges the step afterwards as if nobody had been asked. Right before the step, `still` looks again whether a website it relied on is still allowed. What the guest does not say counts as an unknown receiver.

## Templates

`src/core/templates.ts` turns a template and the entered values into the words of a job; `startTemplate` in `main.ts` starts it without the window. A value is the person's own word, as the rest of the instruction is: it is not marked or checked apart from it. So whatever starts a template by itself, such as a weekly start, must take the values from the person, never from a page, a model or another program.

A schedule does that: `src/core/schedule.ts` says when its time is and what the person confirmed, `src/app/schedules.ts` keeps them and what happens to their runs. Both take the time from outside, so that sleep, missed times and clock changes are tried without waiting. A run lines up with `queue.add` and `requeued()` like a job of the person.

## A model that does not answer

`models.ts` turns every failure of a call into a `ModelError`, which says whether waiting may help (429, 408, 5xx, no answer in time, a lost connection, an answer that breaks off) and how long the provider asks to wait. `PATIENCE` holds the pauses. The SDKs do not repeat anything themselves (`maxRetries: 0`), so that Stop, a takeover and an instruction end the wait at once and a new choice of model counts at the next try.

- In the browser, `job.ts` waits, reads the page again and asks the planner once more. An answer is only used once it is whole.
- On a machine, `loop.ts` carries out lines while the answer still comes. After the wait it takes a new picture. If commands had already gone out, they are part of what the model hears, so it plans on from there. An answer that only got too long needs no wait.
- When it gives up, the job pauses in `job.ts` or `desktop.ts`, and the machine stays.
- The model that checks is not asked again: without its answer the person is asked.

## Limits and cost

Every request goes through `Work.spend` right before it goes out: `Model.spend` carries it into `ask`, `decide` and `write` in `models.ts`. At a limit `spend` pauses the job itself and throws, so it works the same for both models, also for the checker, whose errors otherwise end in a question to the person. Only `Work.goOn` ends this pause, and only the person's Continue in the window or the panel calls it: at a limit the menu opens the window. Every pause has a number (`State.pause`), and a Continue counts only for the one that was on show when it was pressed. If the checker runs into the limit, `approve` keeps the step and asks the checker again after Continue; a takeover, a later instruction or a change of the questions drops it. `resume`, which waking up and unlocking use, leaves it alone.

What `spend` returns hears once what the request took. `models.ts` reads that from the answer (`meter`). Where the answer says nothing, mostly because the request was cut off, it guesses from the length of the text and marks it. A request that surely never reached the model counts as a call that took nothing: the provider turned it down (400, 401, 403, 404, 429 and the like) or there was no connection. Any other end without an answer is estimated, also a stream that breaks off and says it took nothing. The price is `priceOf`: what the person entered, else the list of OpenRouter, else unknown. Amounts from a provider, in an answer or in a list, count only from OpenRouter's own host, where they are known to be in US dollars. `counted` in `engine.ts` makes a request, its price and its count of the model chosen at one moment.

## Where an answer comes from

`proof.ts` keeps the text of every page of a job, without what a saved login filled in, also if that comes in later. With `done` the planner names quotes, and `Pages.proof` keeps those that stand in what the model really got (`got` says how much that was), whole words and numbers only, in the spelling of the page. It keeps the text with its bank and card numbers, while the planner knows them only by their names: `Numbers.unite` makes each number one unit in both, the same for every way to write it, and the place found leads back to the text of the page. `State.proof` has the numbers, for the person. What the app keeps goes through `forPerson`, which hides what a login filled in but leaves each number whole, also if a user name is a few digits of it. The planner gets the steps through `forModels`, and `forPrograms` in `work.ts` is what the bridge gives to other programs. Words that stood on several pages get the part their addresses share, and on several websites they are left out. `safeAddress` decides what is shown of an address.

`matters` in `rules.ts` says which steps have an effect, from the reasons of the rules and the opinion of the second model. The planner gets them numbered and may name words of the website that confirm one. They count only if no page had them before the step, and if a page had them before any other step, scrolling or input of the person. Right before such a step, after the question to the person, the job reads the page once more, so that what came up meanwhile is not taken for its result. Another website than the one of the step or the one it leads to confirms nothing, also inside the page, nor do words with something the agent typed. Everything else is open. An address that did not open counts as a step that is not certain, as the website may have got the request. A step of unclear outcome ends the job and stands in `State.unclear`, never among those that were carried out. All of this stands in `State.proof`, which only jobs in the browser have, and an earlier answer in the thread keeps its own.

## Files of a job

The executor has the browser save downloads inside its profile, under a name the browser makes up, and says in `view` what there is. The app asks for the list with `files` and for a finished one with `fetch`, 256 KiB at a time, so that no folder is shared. The size of a part fits into one line in either direction. `core/files.ts` cleans the name, decides what is fetched and what is listed as missing, and `app/files.ts` holds the files encrypted and writes them out when the person asks. Nothing else writes a downloaded file to the Mac. With a folder for downloads the job itself has it written there, once for each file.

A file the person attached goes the other way. Only for such a job `view` also lists file fields a page hides, and the planner has the step `attach`. `Job.hand` asks before a website gets a file, every time, and names the origin of the frame that has the field. After the yes the app sends the copy with `give`, in parts of 256 KiB. `commit` has the browser choose it for a field of its own that is on no page (`DOM.setFileInputFiles`), then one script compares the facts of the real field with the approved ones and moves the file into it, with `input` and `change` events that are not marked as coming from the person.

Files from a shared folder take the same way. `view` of the planner names the folders it may read, and the step `list_files` has `src/platform/folders.ts` look for names. Each gets a `ref`, folder and name, and `attach` takes only a `ref` that was given out. Before the question the file is looked at, after the yes the very same one is opened (device, number, size and times) and read, and once more compared at the end. The guest learns the plain name and the content, nothing of the folder. A job without shared folders has neither the step nor a word about it in its prompt.

## Jobs on a machine

`src/core/desktop.ts` runs a job on a machine that is only known as a picture (see [Machines](machines.md)). It shares `work.ts` with the job in the browser: questions, approvals, takeover, pause, later instructions, stop. For each line of the engine:

1. `readStep` in `screen.ts` reads the line. Moving, scrolling, waiting and a few keys that have no effect in any program go out at once: arrows, Home, End, Page Up and Down, Tab, Escape, the menu of programs, select all, copy, find. In a dialog only Tab does.
2. `look` finds the facts in the recognised text: the name at the target, what is written around it, the title of the window, an open dialog, the command line of a terminal, what was typed since the last click.
3. `judgeStep` applies the rules and `approve` in `work.ts` decides, with the second model, as in the browser. What no rule knows, the second model decides. It gets the text of the whole screen, up to 12,000 characters, and for a place without words a small picture. With more text on the screen the step always asks.
4. Right before the step goes out, a new picture is compared with the judged one: the area around the target, an open dialog, the titles of the windows, the command line. If one of them says something else, the engine gets `stale_target` with the reason and plans again. A step that went out only partly is `cut_short`: the engine must not repeat it, and one that needed an approval waits until the person has looked. A clock or a caret elsewhere does not count. After five such steps in a row the person is asked for help.

How the rules stay short:

- **A rule can only be switched off by what it belongs to.** The dialog for files is one because its own row of buttons says Save or Open and it asks nothing. Words of a file manager behind a question change nothing.
- **A question is a question.** In a dialog with a question mark, or one that says something will be lost, every button asks except those that only leave and Save in a question about saving.
- **A line end is Enter.** Text goes out line by line, and before every Enter the screen is compared again. Several clicks begin with the pointer alone.
- **A terminal is judged by the line that stands there**, together with what is typed, also after ctrl+j or with a prompt nobody has seen before. If there is a terminal and no line can be read, it asks. A password it asks for is the person's.
- **An approval for the rest of the job** belongs to one button in one window with the same text around it. It is not offered for heavy steps or when a rule for machines spoke, and it ends with a takeover, a pause or an instruction. In a terminal it belongs to one program, for programs such as `gh` or `kubectl` to one of their commands.
- **Holding means now.** With a pause, a takeover or a stop, all planned lines that have not gone out are dropped. With a pause or a takeover every key and button is released, a stop ends the machine.
- **Opening is not doing.** A double-click on a folder called Dropbox is no deletion, and the menu File may open even if the job does not mention it.

What a picture cannot tell: where the keyboard goes. The facts of a key or of typed text come from the last click. The ready desktop can say more, if that is on for the machine: see [Controls](machines.md#controls). `src/core/controls.ts` uses it for two things:

- The acting model gets the controls with every `look`, beside the picture: where the keyboard goes, what has no words in the picture, the fields, the rest, up to 2,500 characters. They are asked for while the text recognition reads the picture.
- Before text, Enter or a space goes out, the machine is asked where the keyboard is, while the text recognition reads the picture. The person is asked if the agent clicked into one field and the keyboard is in another, or if text goes to a button or a link. If it looks like that, the machine is asked once more 120 ms later, as a program may still be on its way. It is asked again right before the step goes out, and before each Enter and after each Enter and Tab inside a text. If the keyboard is in a field for a password, nothing more is typed, as with one that the picture shows.

What the machine says can be made up. So it is one more reason to ask and never one less: the rules and the second model do not hear of it, an approval for the rest of the job does not cover such a step, and a machine that says nothing changes nothing. With "Everything allowed" only the field for a password counts.

A dialog is recognised by its row of buttons, in English and German. Text recognition can misread. Between the last picture and the step a few milliseconds remain.

**Characters a US keyboard does not have** go out as Ctrl+Shift+U, their number and Space, which GTK programs understand (`compose` in `desktop.ts`, for the agent and for the person in control). In a terminal such as xterm the same keys erase the line, and elsewhere the number would arrive as text. So `composes` in `screen.ts` first wants every name in the bar of windows to be Mousepad, LibreOffice or Firefox, and no terminal and no password field on the screen. For a person it also looks at the pictures from before they began to type into a field, as the name of a field may stand in the field itself. In Firefox such a picture counts as long as the address stays the same (`keepsPassword`). Then the number goes out only once the screen shows something new after the u, and no other window (`switched`), and Space, which can press a button, only once the text recognition reads the u with its number, or the beginning of it (`numbered`). If it leaves the word out on the whole picture, it reads the changed place once more by itself (`closer`). The u by itself is misread too often to ask for it. So a page that uses these keys itself and moves the cursor may get the number, but no Space, and the app says so. Only if a u already stands right before the cursor there, it looks the same, and Space follows. `HD_APPS=1 node --test test/machine.test.ts` tries it in the real programs.

The engine is `loopWith` in `loop.ts`. It asks the model with the newest picture, the text recognised in it in rows, and what happened so far. The answer is a list of commands, and each line goes through the four steps above as soon as it is complete. A model call takes about a second, a line almost nothing, so the model writes on past a change of the screen:

- `expect "text"` waits on this Mac until the text is there. Text that was there before the last step, or that the agent has just typed itself, does not count: otherwise every step proves itself. `gone "text"` is the opposite, for a window that has to close. `if "text" COMMAND` is for a window that comes only sometimes.
- The first line that fails ends the answer. The model gets a new picture and the reason. After a failed `expect` it is told that the steps before it did happen, or it does them again.
- From the second answer on, the model first says in one line what of the job is already there. Without that small models start over with work that is finished.
- `done` only counts after a new picture or a fulfilled `expect`.
- The same steps nine times in a row, or four answers without a step, end with a question to the person.

It has no process of its own and works with every provider in `models.ts`. The idea of writing steps as short lines comes from [Freefall](https://github.com/walidboulanouar/freefall); none of its code is in here.
