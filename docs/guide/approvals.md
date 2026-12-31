# Approvals

<picture><source media="(prefers-color-scheme: dark)" srcset="../images/approval-dark.png"><img src="../images/approval.png" alt="A question before a step: what is clicked, on which site, and what the second model says"></picture>

| Step | What happens |
|---|---|
| Reading, scrolling, harmless clicks that only show something on the same website, other harmless clicks that fit the job, refusing cookies | runs by itself |
| Sending, uploading, publishing, accepting, unclear buttons | one click, once or for the rest of the job |
| Giving a website one of your [attached files](jobs.md#giving-a-job-files) | one click every time, in every mode |
| Paying, deleting, account changes, saved logins | Touch ID or your Mac password, every time the app recognises one. Exceptions are logins set to [sign in without asking](logins.md) and the first sign-in with one you have just entered in the job |

The question shows the short version: the site, where a button leads or a form goes, and what is entered. **Details** shows everything the app knows about the step, such as the full address and all fields. A word that points to money, an account or a password decides which row applies, so an unusual button can land in a lower one: read the question. If the page changes before the step happens, the approval is void and you are asked again.

A button without a name always asks. A link without a name, often just a picture, runs by itself if it leads to another page of the same website, no rule objects to its address or to the text beside it, and the second model finds it harmless and part of the job, or harmless and only showing something.

If a button shows something else than it tells screen readers, the question names both, the visible text first: “Delete account (Show details)”. Both count for the rules. A very long label is cut to 1,000 characters, and “…” shows where. Such a button always asks, because nobody knows what the rest says, except where everything is allowed.

If the click also sets off a button or link around the one the agent chose, or the button it is the label of, the question names that one under **Also presses**. Its words count for the rules, too.

Some pages ask back in a small dialog, such as “Really delete this?”. It gets Cancel at first. If the job needs an OK, you are asked with the text of that dialog, and the OK counts only for exactly this text. If it is longer than 4,000 characters, it cannot be answered with OK, not even if you take over.

**For the rest of the job** covers the same button on the same page with the same destination. After 50 times it asks again. **Ask Again** below the live view takes it back.

If a form has filled hidden fields with secrets, such as a code, the question says how many. On a machine, ⏎ in typed text means the agent presses Enter. In the browser, a line break just adds a new line.

**Your own words:** in the settings you can add words, such as the name of a client. A step asks if one of them is in the button, its form, its destination, or the text around it. For the same button you can still allow it for the rest of the job.

On a [connected computer](computers.md) every single step asks, also scrolling and moving the pointer, and there is no approval for the rest of the job.

## Text to new websites

A [workspace](workspaces.md) and Default can ask before the agent gives text to a website you have not allowed yet. It is off at first: switch it on in **Settings, Workspaces**, under **Text to new websites**.

The question names the website and shows the whole text, with signs nobody sees written out. A form with more than 100,000 characters cannot be shown, so the agent does not send it to a new website. It counts for typing, for choosing from a list, and once more when the agent sends a form, because a page can change where the form goes. If a field is in an embedded page, that page is the one that gets the text. If its form sends to another website, the question names both. A page can have a second button that sends the form elsewhere: that one asks when the agent presses it.

When a form goes out, the question shows what is in it, also what the agent did not touch, but not passwords. Hidden fields are shown if the form goes to another website, else **Details** has them, long ones shortened. If nothing was entered and the form stays on its own website, it sends only what that website wrote itself, and nothing asks.

- **Allow Once** covers this one step, so sending the form asks again.
- **Allow for This Job** covers every later text to this website in the job, also text from other websites. It ends with a new instruction, another choice of how much the job asks, or **Ask Again**.
- **May receive text** in the workspace lists the websites that never need this question. Each address counts exactly, so `example.com` does not include `www.example.com`. One you take off is gone at once, also for a running job, which does not get it back. One you add counts from the next job on.

A website without `https://` can only be allowed once. A website that you name in the job is not allowed by that, and neither is one in the network list.

An address the agent writes itself counts as text, because it can carry something. It opens without this question if you wrote exactly this address, apart from a punctuation mark at its end, in the job, in what you added or in the instructions, or if it is an unchanged link on the page. In a job from another program only the instructions of the workspace count as your words.

The question is only about the website. If the step itself needs you, such as a payment, you are asked about it afterwards, and allowing a step never allows a website. Saved logins keep [their own way](logins.md). With **Everything allowed** nothing asks about new websites, and the app says so.

The app sees where a field is and where its form sends. It cannot see where scripts of the page or a redirect send the text, and a script can do that while the text is still being entered.

## While you work in another app

If the agent needs you and HangarDive is not in front, a small window appears at the top right, on the display with the pointer. It stays above other apps, also in full screen, until you answer. Your typing goes on where it was.

<picture><source media="(prefers-color-scheme: dark)" srcset="../images/panel-dark.png"><img src="../images/panel.png" alt="The small window with a question: the step, the site, a picture of the place, and the buttons Review, Refuse and Allow Once"></picture>

- **Allow Once** and **Refuse** count for this one step. Paying, deleting and logins still need Touch ID or your password.
- The small window names the workspace if you chose one. It tells you if it shortened the job. You can still allow the step or use **Review** to read the full job.
- **Review** opens the main window, with all details and the choice to allow a step for the rest of the job. If the question is too long for the small window, only Refuse and Review are there.
- The buttons react after a short moment and never to the keyboard, so that you do not allow anything by accident.
- If you close it, the question stays open. A notification and the number in the menu bar lead back to it.

It also appears while you share your screen. If you do not want that, choose **Notification only** in **Settings, Approvals**. Notifications say only that something waits, not what. macOS hides them while a Focus is on.

If you do not answer for 30 minutes, the job pauses. It asks again when you unlock the Mac or press Continue.

## With the Mac locked

The job goes on, and the Mac stays awake while the agent works. Its display may turn off. Steps that need you wait until you are back: the lock screen shows a notification without details, and nothing can be allowed from there. If the Mac does go to sleep, for example because you close the lid, the job pauses and continues when it wakes up.

## How much a job asks

<picture><source media="(prefers-color-scheme: dark)" srcset="../images/settings-approvals-dark.png"><img src="../images/settings-approvals.png" alt="The settings for approvals"></picture>

You choose it for the browser in **Settings, Approvals**, and for each machine on its page:

- **Ask about everything:** every step waits for you, except looking and scrolling. A key you press five times is five questions, and each part of a sign-in is one.
- **Auto:** harmless steps run by themselves, a second model checks the others, and what matters asks you. This is the default.
- **Everything allowed:** no questions about steps and no second model. Giving a website one of your [attached files](jobs.md#giving-a-job-files) still asks every time, and then the second model looks, too. A saved login still asks, unless you set it to [sign in without asking](logins.md), which also works with Auto, and it can be opened, or you have just entered it in this job. The agent can still ask for help when it is stuck. It is faster, and the agent deletes, sends, pays and installs by itself, also by mistake or because a page or a document talked it into it. Your own words that always ask do not count. The app warns you, names what the machine can reach, and wants Touch ID or your password. It warns again if you later let that machine, or the browser, reach more.

If the file with the settings is damaged, the app keeps what it can read, tells you once what was reset, and jobs in the browser ask about everything until you choose again. A machine whose choice cannot be read asks about everything, too.

The window shows the choice at the top while a job runs. Below the models it also tells you when the job asks about every step or everything is allowed. You can change the choice for this job: stricter at once, freer after you confirm. An open question then goes away and the agent looks again.

Jobs from other programs follow the same choice, but "Everything allowed" counts for them only if you also switched it on for that program, in **Settings, Other programs**. They cannot change it themselves.
