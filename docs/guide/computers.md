# Connected computers

HangarDive can also control a computer that exists already, over VNC or, with Windows, over Remote Desktop (RDP): one that stands somewhere, or a virtual machine that another program runs. A [machine](machines.md) of HangarDive is the safer choice. Use a connected computer only for work that cannot be done there.

> This is a real computer, not an isolated machine. HangarDive cannot reset it, undo changes or limit its network. The agent can reach everything the signed-in account can reach. You are responsible for securing the computer and the connection, and for backups.

## Before you connect one

- **Only computers that are yours**, or that you are explicitly allowed to control this way. At work, ask the people who run them.
- **An account of its own.** Sign in there with a separate account with few rights, without your mail, your passwords and open sessions on websites. The agent can use whatever that account can use.
- **A backup.** Make one before the first job. HangarDive has no restore points for a connected computer.
- **Close what is open.** The agent sees the whole screen, and so do the models you chose.
- **The network.** Never open the port for VNC or Remote Desktop to the internet. Use an SSH tunnel, a VPN, or a network where you trust every device.

## VNC: the connection

VNC with a password does not encrypt anything: whoever is in between can see each picture and each key, also passwords you type, and could change them. The password itself is weak, too, as most servers use only its first 8 characters. HangarDive warns you before the first connection to an address that is not on your Mac, and the warning stays beside the live view.

**With an SSH tunnel** the way to the computer is encrypted. SSH has to be switched on there. In Terminal on your Mac:

```sh
ssh -L 5901:localhost:5900 user@computer
```

Leave that window open, and enter `localhost` as address and `5901` as port in HangarDive. If the VNC server can be told to accept connections only from its own computer, do that, so that the tunnel is the only way in. HangarDive sees only that the address is on your Mac. It cannot tell whether a tunnel stands behind it, or where that leads.

## VNC: adding a computer

1. Switch on a VNC server on the other computer and give it a password. On Linux for example TigerVNC or x11vnc. On a Mac, Screen Sharing has a setting that lets VNC viewers control the screen with a password.
2. In HangarDive open **Settings, Machines, Connected computers** and press **Connect a Computer**. The kind is **VNC**.
3. Enter a name, the address, the port (usually 5900) and the VNC password.
4. Press **Test Connection**, read the notice and confirm it. You then see the screen of that computer. Nothing is typed or clicked in the test.
5. If it is the right one, press **Save**.

If you change the address, the port or the password, you test again before you can save, and another address asks for your confirmation again. A saved password belongs to the address it was tested with and is never sent to another one, so enter it again there. A job that waits under Next does not start if the address was changed after you wrote it. **Remove** forgets the address and the password. Nothing changes on the computer.

Only the classic VNC password works so far. A server without a password, or one that insists on a user name or on another kind of sign-in, is refused, and the message names what it offered.

| Message | What to do |
|---|---|
| Nothing answers on this port | start the VNC server there, check the port and the firewall |
| The computer cannot be reached | check the address and that both are in the same network or VPN. macOS may have asked whether HangarDive may reach devices in your network: System Settings, Privacy & Security, Local Network |
| The password is wrong | enter it again, some servers count only the first 8 characters |
| The computer refused the connection | look at its VNC settings or its log. HangarDive does not show what the computer gives as the reason, as it could hold a password. After too many tries, wait a little |
| What answers there is not a VNC server | another program uses this port |

## Windows, over Remote Desktop

> This way in is new and has not been tried with a real Windows yet, only with other RDP servers.

Works with Windows 10, Windows 11 and Windows Server 2016 or later, in editions that can be controlled over Remote Desktop: Pro, Enterprise, Education and Server, not Home.

**Windows shows one person at a time.** While HangarDive is connected, the computer's own screen is locked. If somebody works there with the same account, HangarDive takes over what they have open, and if they sign in again, they take it back and the job pauses. After a job the session stays open there, with its programs, and the screen stays locked.

On the Windows computer:

1. Make an account of its own, without administrator rights and with a password. An account without a password cannot be used.
2. Switch on **Settings, System, Remote Desktop**. Leave **Require devices to use Network Level Authentication** on: HangarDive connects only with it.
3. Add the account under **Remote Desktop users** there.
4. Look up the fingerprint of the certificate. In PowerShell as administrator:

```powershell
Get-ChildItem 'Cert:\LocalMachine\Remote Desktop' | ForEach-Object { [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($_.RawData)) }
```

This lists the certificate Windows makes by itself. If an administrator has set another one for Remote Desktop, as some companies do on a Windows Server, ask them for the SHA-256 fingerprint of that one.

In HangarDive:

1. Open **Settings, Machines, Connected computers**, press **Connect a Computer** and choose **Windows (RDP)** as kind.
2. Enter a name, the address, the port (usually 3389), the user name and the password. An account of a domain is written `DOMAIN\name`.
3. Press **Test Connection**, read the notice and confirm it.
4. HangarDive shows the fingerprint of the certificate. **Compare it with the one from step 4 above.** Until you confirm it, neither the user name nor the password is sent.
5. If the picture shows the right computer, press **Save**.

The connection is always encrypted, and HangarDive accepts nothing weaker. Still use a VPN and do not open the port to the internet.

**The certificate changes about twice a year**, as Windows makes a new one. Jobs on the computer then stop with a message, as it could also be somebody in between. Look up the fingerprint again, press **Test Connection**, compare, and **Save**.

There is no clipboard, no shared drive, no printer and no sound. Accounts of Microsoft Entra ID and a Remote Desktop Gateway do not work.

| Message | What to do |
|---|---|
| Nothing answers on this port | switch on Remote Desktop there, check the port and the firewall |
| The computer does not offer Network Level Authentication | switch it on in the Remote Desktop settings |
| The computer did not accept this user name and password | enter them again. After some wrong tries Windows locks the account for a while |
| The account may not use Remote Desktop | add it to the Remote Desktop users |
| The computer shows another certificate | see above: compare before you confirm |
| Somebody else has signed in to this computer | agree with them, then press **Continue** |
| The computer does not send a new picture | HangarDive cannot check that it is not this Mac, so it does not connect. Try again over a faster network |

## The Mac HangarDive runs on

HangarDive does not control the Mac it runs on. It refuses the connection if the screen sharing of this Mac answers at that address, and shows a number in the corner of your displays for a moment at the start of each connection: if that number is in the picture of the other computer, it is this Mac. If the number is not found, that proves nothing, for example while your display is locked. So look at the picture of the test.

## Jobs on it

Choose the computer next to the text field on the start page. The job says all the time that it runs on a real computer. Some things are different from a machine:

- **Every step asks you**, one by one, also scrolling, moving the pointer and turning a page. Text is one step, and each Enter or Tab in it is one more. There is no Auto, no “Everything allowed” and no approval for the rest of the job. While you are in control yourself, you are not asked.
- **Stop** ends the job, tries to let go of all keys and buttons, and disconnects. The computer keeps running, and everything the job did there stays. If the connection is bad or already gone in that moment, a key such as Shift can stay pressed there: press it once on the computer itself.
- **If the connection is lost, the job pauses.** (If the answer was there already, the job is finished.) An open question is gone. Press **Continue**: HangarDive connects again and shows the screen. Look at it, then press **Continue** once more. A step that was on its way, or went out within the last two seconds, is never repeated by itself. HangarDive tells you which one it was and asks you to check what it did.
- **With VNC the keyboard is a US keyboard.** If another layout is chosen on the computer, other characters arrive. Choose the US layout there. Letters such as ä and é cannot be typed. On Windows text arrives as it is, whatever keyboard is set there. Only shortcuts such as Ctrl+Z go by the place of the key on a US keyboard.
- **Delete on Windows** needs your Touch ID or password each time, as nobody can tell from the picture whether a letter or a file goes. Only in a field of a window that asks for something does it count as writing.
- **Administrator rights on Windows.** If Windows asks whether a program may make changes to the computer, only your Touch ID or password lets the agent say yes. Signing in there as an administrator stays with you.
- **Signing in** is up to you: press **Take Over**, as on a machine.
- The size of the picture is what the computer sends. With Windows HangarDive asks for 1280 × 800. A very large screen is made smaller for the models, so small text is harder to read for them.
- [Other programs](other-programs.md) cannot use connected computers and do not learn that there are any.

You and the agent see what the computer sends: over VNC with several monitors that can be all of them side by side, or one. There is no sound and no clipboard. While a job runs over VNC, somebody who sits at the computer can move the mouse and type at the same time. HangarDive cannot prevent that, so agree on it before.
