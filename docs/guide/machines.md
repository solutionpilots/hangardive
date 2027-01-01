# Machines

[![The agent writes a list in a text editor on the Linux desktop](../images/desktop.gif)](../images/desktop.mp4)

<sub>A real job, in real time. Only the start of the machine is sped up. Click for the video.</sub>

The **Browser** is built in and enough for websites. A machine is a whole computer on your Mac, for work with other programs. You do not have to set anything up: choose **Linux desktop** next to the text field on the start page and press **Get** once. It needs a connection and 12 GB of free space while it is built. Then write the job as usual. Choosing it changes nothing for jobs in the browser.

## What the agent sees and asks

The agent sees only the screen of a machine. What it knows about a button or a field is read from the picture and can be wrong, so look at the picture before you approve. The place a question is about is marked in it.

The **Linux desktop** can also say which buttons and fields its programs show, and where the keyboard goes. The agent gets that beside the picture, which helps with signs without words. If the agent is about to type and the keyboard seems to be somewhere else, you are asked. What the machine says can be wrong, so it never saves you a question. You can switch this off under **Names of buttons and fields**. A Linux desktop made with an earlier version cannot do it; a new one can.

The agent cannot sign in on a machine. A saved login belongs to a website, and a picture cannot prove which one it shows. When a password is needed, the agent says so: press **Take Over**, sign in, and give back.

The keyboard of a machine has the US layout. Letters it does not have, such as ä, ß and é, and signs such as € also work on the ready desktop, for you when you take over and for the agent: in the text editor (Mousepad), LibreOffice and Firefox. The app has to be sure where they go, so it types them only while no other program is open, no terminal, and no field for a password that it recognises is on the screen: by an English or German name, or by the dots in it. An empty one with another name, or with none, looks like any other field. If you have typed into a field for a password in Firefox, these letters are refused as long as the address of the page stays the same, or until you give back and take over again. The app also has to see that the program takes each letter, which needs a screen that stands still. Otherwise it says why and leaves them out, with all that you typed after them. Other alphabets and emoji cannot be typed.

An approval for the rest of the job counts for one button in one window. It ends when you take over, pause or add an instruction.

In a terminal every command asks, unless it only shows something, such as `ls` or `cat`, or opens an ordinary program. You can allow one program in this terminal for the rest of the job, such as `mkdir` or `cp`: it then runs without a question as long as the second model finds that it fits the job, and after 50 times you are asked again. For programs with many commands, such as `gh`, this counts for the one command only. Commands the app knows to delete something, run others, need another account or reach the network are not covered and ask each time. It knows the usual ones by name, not all there are.

With **Auto**, deleting text in an open document normally does not ask, because it can be undone. If another window is open, too, or the app cannot see where the window ends, it cannot be sure where the key goes and asks, and you can allow it for this document for the rest of the job. Deleting files then needs Touch ID when the app recognises it; [Security](../security.md) describes when it may not.

In a dialog, the button that ends or loses something asks, whatever it is called: **Cancel** in "Cancel your subscription?", **No** in "Keep your reservation?". **Cancel**, **Close**, **No** and **Keep** elsewhere are left to the second model, like every step no rule knows. A button that throws unsaved changes away asks, unless your job plainly says not to save.

You can stop a job at any time, also while the disk of its machine is still being copied.

## Network, files and reset

Out of the box a machine has no network, shares no folder and is reset after every job: the job works on a copy, which is deleted afterwards. **With Reset, files saved inside the machine are gone after the job**, also those on its desktop. To keep a result, share a folder and have the job save it there, or choose **Keep changes**.

## Settings of a machine

<picture><source media="(prefers-color-scheme: dark)" srcset="../images/machine-dark.png"><img src="../images/machine.png" alt="The settings of one machine"></picture>

You find your machines in **Settings, Machines**. Every option is saved at once:

| Option | Means |
|---|---|
| After a job | **Reset** (safe): each job starts from the same clean state. **Keep changes**: jobs work on the machine itself, one at a time |
| Network | **Off** (safe): it reaches nothing. **Only these**: the targets you list. **Internet**: everything public, not your internal network. **Internet and internal network**: both, but not your Mac itself. See [Network](network.md) |
| Memory, processors | what it takes from your Mac while it runs |
| Screen size | what the agent sees. Bigger shows more and is slower to read |
| Shared folders | none (safe). Up to 20 folders of your Mac, each with what the machine may do there, see [below](#shared-folders) |
| Other programs | **Not this machine** (safe). **May use it**: a program you allowed may hand over jobs for it |
| Questions | how much its jobs ask, see [How much a job asks](approvals.md#how-much-a-job-asks) |
| Names of buttons and fields | only for the Linux desktop: whether its programs also say what is on the screen |

### Shared folders

**Add Folder…** opens the dialog of the Mac. Only you can choose a folder there; neither a job nor another program can name one. The app's own folders, any folder that holds them, such as your whole home folder, and `/System` are refused. Then choose what the machine may do:

| Choice | Means |
|---|---|
| **Add new files** (at first) | The machine does not see your folder. It gets an empty one in its place for each start. What it saves there comes to yours once the machine is closed: under a new name if one is taken, marked as downloaded from the internet, never in place of a file of yours |
| **Read** | The machine can read everything in the folder and change nothing |
| **Read and write** | The machine changes and deletes the files in your folder directly. What it leaves there, also programs and links, is **not** marked as downloaded: opening it on your Mac can run code without warning |

With **Add new files**, links and other things that are not ordinary files are left out, and so are the notes, locks and trash folders that Linux desktops make for themselves; the job says how many. Folders come along, an empty one only if yours is there, and no file arrives as a program that can be started. The first 100 new files of a job stand with its answer. One that cannot get to your folder, because it is gone or the disk is full, is kept with the answer to be saved from there. If even that is not possible, or if a disk does not answer for 15 seconds, the rest stays with the app, which tries again at its next start; **Settings, Machines** shows it with **Show in Finder**. The same goes for what is beyond 20,000 things or 40 folders in each other. If the app ends in the middle, it tries the rest again at its next start, and a file can then be there twice.

One folder appears as **Shared** on the ready desktop, several as folders in it. In other Linux machines, `sudo mount -t virtiofs hangardive /mnt` shows them. A change counts from the next start of the machine. If other programs may use the machine, the app asks whether a further folder is for their jobs, too.

## Machines of your own

This is optional. Under **Make a machine of your own** you find three ways:

- **From an installation ISO:** an empty disk of 64 GB, which takes space only as it fills. Press **Set Up**, install the system in the window, shut it down and take the installation disk out. Before that it gets no jobs. If you go back to a restore point from before the installation, also one made by an earlier version of HangarDive, **Attach ISO…** puts an installation disk in again.
- **From a disk image:** a copy of a raw or qcow2 image of a standalone ARM64 Linux with UEFI. A qcow2 image is converted to raw. With a raw one, the app also takes the EFI file beside it (same name with `.efi` added), if there is one. Shut down the machine they come from before you copy them. Your files stay as they are. For qcow2 the app needs `qemu-img` (`brew install qemu`).
- **Another Linux desktop**, for other programs or data.

Only Linux systems for Apple silicon (ARM64) start so far. Images for Intel processors are refused where the app can tell.

For a computer that runs elsewhere, see [Connected computers](computers.md).

## Changing a machine

**Set Up** opens the machine in a window of its own, with your mouse and keyboard, resizing and full screen, and with the network you choose under **Network during Set Up**, for that time only. What you change there is what every later job starts from. Shut the system down from its own menu when you are done.

The ready Linux desktop includes Firefox ESR, Xarchiver, Mousepad, and Writer and Calc from LibreOffice. To install more software, choose **Internet** for the network and open **Synaptic Package Manager** from the applications menu. The desktop user can also run `sudo apt install` without a password, including in jobs. Use a machine you trust with its network and shared folders.

In **Set Up**, choose **Keyboard → My Mac’s Layout (US Guest)** for a machine with a US keyboard. This includes characters you type with Option. For accents, umlauts and the euro sign, the helper uses Ctrl+Shift+U, a Unicode number and Space. In programs that lack this shortcut, use **Keys as They Are** with a matching guest layout. The choice lasts until you close the window. Switch the guest back to US before a job. **Set Up** offers clipboard sharing to machines with a SPICE agent. Jobs have no clipboard connection to the Mac.

On a text console, typing characters outside ASCII can erase the line, so use **Keys as They Are** there.

**Go back to…** puts an earlier state in place again, after telling you what has happened on the machine since and would be lost. How the machine is now is saved as a restore point first, so you can go back to that too. To make room for it, the oldest point may go. Going back does not undo changes a machine made in a shared folder: that folder is on your Mac. The app also saves one before each **Set Up**, and one before the first job that keeps changes after it; the last three stay, and among them always the newest one from a machine that was shut down cleanly. If a machine was not shut down cleanly, the app says so. Review its restore points then: the newest one may be older than your last job.

If you log out while a job runs on a machine that keeps its changes, or HangarDive stops unexpectedly, the machine is asked to shut down. It has up to 20 seconds to save its work and is then turned off: what is not saved by then is lost.

When a new version of HangarDive builds the ready Linux desktop differently, the Machines page offers that one as a new machine. The ones you have stay as they are. This does not look for updates of Debian.

If a machine cannot be read, or its disk is missing, the page says so and shows you its folder. It also shows files in a machine’s folder that are not used, for example after a step that was cut short. HangarDive never deletes either.

**Delete** moves the machine to the Trash. Its space is free once you empty the Trash. The file that the ready Linux desktop is copied from stays in the app's folder, so that the next one is there at once, until a newer version is built.

## Space used

At the end of the Machines page you see what takes space on your Mac, and what you can remove. Copies on a Mac share the parts they have in common, so all together can take less than the numbers say.

| What | Can it go? |
|---|---|
| Browser machine | No, every job in the browser starts from it |
| Copies for jobs and new machines | No, they are in use. HangarDive deletes them when they are done |
| Left-over copy of the browser machine | Yes. HangarDive deletes it at its start once it is sure that nothing uses it. Where it cannot tell, or cannot delete it, it says so: restart your Mac, then delete it with **Show in Finder**. If it says that something else is in it, look at that first |
| Linux desktop for new machines | Yes, with **Show in Finder**, while no new desktop is being prepared. Your machines stay. The next new desktop is built again, with a download |
| A machine | With **Delete** on its card, if you no longer need what is in it |
| Restore points of a machine | Yes, with **Show in Finder**, if you do not want to go back. Each is a folder with a long number as its name. If you put files of your own there, take them out first. The machine stays. Not while it is in use |
