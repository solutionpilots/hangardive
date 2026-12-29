# Approvals

<picture><source media="(prefers-color-scheme: dark)" srcset="../images/approval-dark.png"><img src="../images/approval.png" alt="A question before a step: what is clicked, on which site, and what the second model says"></picture>

| Step | What happens |
|---|---|
| Reading, scrolling, harmless clicks that only show something on the same website, other harmless clicks that fit the job, refusing cookies | runs by itself |
| Sending, uploading, publishing, accepting, unclear buttons | one click, once or for the rest of the job |
| Paying, deleting, account changes, saved logins | Touch ID or your Mac password, every time the app recognises one |

The question shows the short version: the site, where a button leads or a form goes, and what is entered. **Details** shows everything the app knows about the step, such as the full address and all fields. A word that points to money, an account or a password decides which row applies, so an unusual button can land in a lower one: read the question. If the page changes before the step happens, the approval is void and you are asked again.

**For the rest of the job** covers the same button on the same page with the same destination. After 50 times it asks again. **Ask Again** below the live view takes it back.

**Your own words:** in the settings you can add words, such as the name of a client. A step asks if one of them is in the button, its form, its destination, or the text around it. For the same button you can still allow it for the rest of the job.

If you do not answer for 30 minutes, the job pauses. It asks again when you unlock the Mac or press Continue.

## With the Mac locked

The job goes on, and the Mac stays awake while the agent works. Its display may turn off. Steps that need you, such as Touch ID, wait until you are back. If the Mac does go to sleep, for example because you close the lid, the job pauses and continues when it wakes up.

## How much a job asks

<picture><source media="(prefers-color-scheme: dark)" srcset="../images/settings-approvals-dark.png"><img src="../images/settings-approvals.png" alt="The settings for approvals"></picture>

You choose it for the browser in **Settings, Approvals**, and for each machine on its page:

- **Ask about everything:** every step waits for you, except looking and scrolling. A key you press five times is five questions, and each part of a sign-in is one.
- **As usual:** harmless steps run by themselves, the others ask. This is the default.
- **Everything allowed:** no questions about steps and no second model. Only a saved login still asks, unless you [released it](logins.md) and it can be opened, and the agent can still ask for help when it is stuck. It is faster, and the agent deletes, sends, pays and installs by itself, also by mistake or because a page or a document talked it into it. Your own words that always ask do not count. The app warns you, names what the machine can reach, and wants Touch ID or your password. It warns again if you later let that machine, or the browser, reach more.

If the file with the settings is damaged, the app keeps what it can read, tells you once what was reset, and jobs in the browser ask about everything until you choose again. A machine whose choice cannot be read asks about everything, too.

The window shows the choice at the top while a job runs. There you can change it for this job: stricter at once, freer after you confirm. An open question then goes away and the agent looks again.

Jobs from other programs follow the same choice, but "Everything allowed" counts for them only if you also switched it on for that program, in **Settings, Other programs**. They cannot change it themselves.
