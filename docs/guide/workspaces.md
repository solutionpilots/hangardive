# Workspaces

<picture><source media="(prefers-color-scheme: dark)" srcset="../images/settings-workspace-dark.png"><img src="../images/settings-workspace.png" alt="The settings of a workspace"></picture>

A workspace sets what a job in the browser may reach and use, how much it asks, and what it is told first. You need none: without one, the browser uses **Default**, which is what you set on the other pages of the settings.

Two examples. "Research" reaches two websites, has no logins and never asks. "Accounting" reaches only the portal, knows one login, and asks before each step.

Add one in **Settings, Workspaces**, and choose it next to the job, under **On**. A new one reaches public websites, asks before it uses a login, and has questions on Auto. A job keeps the workspace it started with. Changes count from the next job on, but what you take away is gone at once: a login for a running job, or the workspace for a program, which then cannot add to its job there either. Default works the same way: a login you add or release while a job runs is there for the next one, also if you take a release back and give it again.

| Setting | What it does |
|---|---|
| **Instructions** | What the agent gets first with every job here, for example "Begin at login.example.com". They allow nothing: the rules, the second model and you decide as before |
| **Network** | As for [the browser](network.md): public websites, only your targets, or your internal network too. Whole websites, not single pages of them. With **Only these** you can also add [an address a job was refused](network.md#a-refused-address) |
| **Questions** | Ask about everything, Auto, or Everything allowed, see [Approvals](approvals.md) |
| **Words that always ask** | In addition to those under Approvals |
| **Logins** | For each one: off, asks each time, or signs in without asking. The last needs Touch ID. With “Ask about everything”, and with Auto in jobs from other programs, it asks all the same. A login you add later is off here until you switch it on. One you enter in a job of this workspace is on here at once, and in Default |
| **Text to new websites** | Goes there like any other step, or asks you first, see [Approvals](approvals.md#text-to-new-websites). Off at first |
| **May receive text** | Only with that question on: the websites that need no question, such as `example.com, www.example.com` |
| **Bank and card numbers** | Hidden from the models unless you switch that off, see [below](#bank-and-card-numbers) |
| **Shared folders** | Folders of your Mac that jobs here may use, see [below](#shared-folders). None at first |
| **Models** | The same as everywhere, or two of its own. If one of its own is no longer available, no job starts here until you choose again |
| **Other programs** | Which connected programs may hand over jobs here, see [Other programs](other-programs.md) |

If you take away a workspace, the program can still read the results of its own jobs as long as it may use HangarDive.

Default has the instructions, the shared folders, the two settings for staying signed in and those for text to new websites and for bank and card numbers on this page. The rest of it is under Machines, Approvals, Logins and Models. Saved machines have settings of their own and use no workspace.

## Shared folders

**Add Folder…** opens the dialog of the Mac, for up to 20 folders. Each workspace has its own, and so has Default. The browser itself never gets a folder: HangarDive reads and writes there for it.

- **Add new files** (at first). What a job downloads is saved there by itself, before the answer. If a name is taken, the new file is called “report 2.pdf”; nothing there is changed or deleted. Each file is marked as downloaded from the internet, programs and scripts too, so that macOS asks before it opens one. With several such folders you choose the one for **Downloads**; that counts from the next job on.
- **Read.** If a website needs a file, the agent can look at the names of the files in the folder, find the right one and ask to give it to the website. You see the name of the file, the folder and the website, every time, also with Everything allowed. Only that file goes into the browser, and only after your yes.
- **Read and write.** Both. Here, too, no file that is there already is changed or deleted.

The agent sees names, sizes and the name of the folder, and with it your model provider does, too: never what is in a file, and not where the folder lies. It sees only files directly in the folder, not those in folders below, no hidden ones, no links and no packages, and at most the 100 newest at a time, but it can search for a part of the name. If names alone tell too much, share a folder of its own for such files.

A folder you add or open further counts from the next job on. An alias made in the Finder is listed like a file, but never given to a website. One you remove or narrow is closed for a running job at once. If the folder is gone, or another one is in its place, nothing is read or written there: a download then stays with the answer, with the reason, to be saved as before.

A program you allowed to hand over jobs needs a new yes once a folder is shared or opened further, or downloads go to another one, and so does a confirmed [schedule](jobs.md).

## Staying signed in

Both settings are off at first, and you can use either without the other.

- **Keep sign-ins.** The browser is still deleted after each job, but its cookies are kept for the next job in the same workspace, encrypted with a key from your Keychain. Switching it on needs Touch ID, because a later job can then be signed in without asking you, also when the login is set to ask. Workspaces never share them. Some websites keep a sign-in elsewhere than in cookies; there you sign in again. If the browser refuses some of the kept cookies, the job says how many and goes on with the others. If it refuses all of them, the job begins signed out, what was kept stays as it is, and sign-ins of this job are not kept. If that happens in every job, press **Sign Out Everywhere** and sign in again: from then on they are kept anew.
- **"Stay signed in" on websites.** With **Accept**, the agent ticks the box, or says yes, when a website offers that while it signs in. That step then usually runs without a question. It still asks with "Ask about everything". With Auto it asks if one of your words is in it, if it does something else as well, or if the second model objects. How long it lasts is up to the website.

What is kept is deleted when you press **Sign Out Everywhere**, switch the setting off, switch off or remove a login of the workspace, or delete the workspace. If the settings were damaged, it stays as long as the damaged copy, `settings.json.broken`. If the settings file is gone, it is deleted at the next start. If deleting fails then, the app says so and you can try again. The website itself may still count the session as open until you sign out there.

## Bank and card numbers

IBANs and card numbers in the text of a page are replaced before the page goes to a model, also to a local one. Instead of the number the model reads `<IBAN 1>` or `<card number 1>`. The same number keeps the same name during a job, so the agent can still tell two accounts apart. You see everything as it is: in the live view, in questions and when you take over.

It is on in every workspace and in Default until you choose **Show to the models**. A change counts from the next job on.

- **It is a help, not a guarantee.** Numbers are recognised by their check digits, their length and how they begin. One that is cut off, spread over several fields or written in an unusual way can be missed, and now and then another long number is hidden although it is none. Other bank details, such as an account number without IBAN or the security code of a card, are not hidden.
- **Pictures.** The agent sometimes asks for a picture of a page. It gets none if the text of the page contains a number that is hidden, or if there is a field for a card or a code that shows what is in it. Any other picture can still show a number, for example in a scan, far down in an embedded page, or because the page changes in that moment.
- **What you write yourself** is not hidden: a number in your job, in what you add later or in the instructions of the workspace. The models get it with your words, and the agent can enter it.
- **Jobs that need the number.** The agent can neither type a bank or card number the app recognises nor put one into an address, unless it is in your own words. In an answer it is asked to say that the number is hidden. It can still choose an account from a list, unless several entries look the same without their numbers. For a job that has to copy or tell a number from a page, choose **Show to the models** in a workspace for such jobs.

Jobs on a saved machine work from pictures and use no workspace. There nothing is hidden.
