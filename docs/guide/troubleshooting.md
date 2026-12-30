# Problems

- **“The VM is not set up yet”:** press Set Up. It needs a connection and 8 GB of free space while it works.
- **“The setup failed: …”:** press Set Up to try again. If it fails again, press **Show Log** and add the end of the log to your bug report. The button is only there if the machine had already started. The log can contain addresses of your network, so look through it first.
- **“The VM did not answer”:** rare. The job ends, nothing is repeated. The last step may have happened or not. Look at the website before you start the job again. A log without page content is kept in `~/Library/Application Support/HangarDive/vm`.
- **A page does not react to typing or clicking:** lists with several choices and some closed page components are not supported yet. Take over for that step.
- **The sign-in is embedded from another website:** the agent does not fill logins in there. Take over for that step.
- **An update does not arrive:** Settings, Updates says why. HangarDive has to be where it can replace itself, best in the Applications folder and not in the DMG. A copy you built yourself does not update itself.
- **“1Password: …”:** the text after the colon comes from 1Password. Usually the app is locked or the command line integration is off.
- **A machine does not start for lack of space:** the message says how much is needed. Delete a machine you no longer use and empty the Trash.
- **Start over:** quit HangarDive and delete `~/Library/Application Support/HangarDive`. Remove Keychain logins in the settings first. This also deletes your machines, so copy out what you still need.
