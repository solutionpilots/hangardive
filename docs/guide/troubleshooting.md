# Problems

**Help, Report a Problem…** shows a report with the versions, the Mac model, the free space, the last message about a setup, and lines from the newest log of a failed setup or a machine that stopped answering, if it is not older than seven days. The button is also beside a failed setup. Your user name, the name of the Mac, your folders, network and e-mail addresses and keys are taken out as far as the app recognizes them, so look it over. What the agent did, the pages it saw and your logins are not in it. **Open on GitHub** hands the text to GitHub and opens the form in your browser, filled in. It becomes public once you submit it there. **Save Report…** makes a file with the log, up to its last megabyte, for example to send by e-mail. It has lines the window does not show, so look into it first.

- **“The VM is not set up yet”:** press Set Up. It needs a connection and 8 GB of free space while it works.
- **The setup failed:** the app tries a second time by itself where that can help, then it shows the reason. Press **Try Again**, or **Get** for the Linux desktop. **Show Log** opens what the virtual machine printed, if it got that far, for the Linux desktop under Settings, Machines. It can contain addresses of your network. The file is `~/Library/Application Support/hangardive/vm/setup-failed.log`, for the Linux desktop in `desktop-failed.log`.
- **“The VM did not answer”:** rare. The job ends, nothing is repeated. The last step may have happened or not. Look at the website before you start the job again. A log without page content is kept in `~/Library/Application Support/HangarDive/vm`.
- **A page does not react to typing or clicking:** lists with several choices and some closed page components are not supported yet. Take over for that step.
- **The sign-in is embedded from another website:** the agent does not fill logins in there. Take over for that step.
- **An update does not arrive:** Settings, Updates says why. HangarDive has to be where it can replace itself, best in the Applications folder and not in the DMG. A copy you built yourself does not update itself.
- **“1Password: …”:** the text after the colon comes from 1Password. Usually the app is locked or the command line integration is off.
- **A machine does not start for lack of space:** the message says how much is needed. Delete a machine you no longer use and empty the Trash.
- **Start over:** quit HangarDive and delete `~/Library/Application Support/HangarDive`. Remove Keychain logins in the settings first. This also deletes your machines, so copy out what you still need.
