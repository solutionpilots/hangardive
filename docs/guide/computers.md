# Connected computers

HangarDive can also control a computer that exists already, over VNC: one that stands somewhere, or a virtual machine that another program runs. A [machine](machines.md) of HangarDive is the safer choice. Use a connected computer only for work that cannot be done there.

> This is a real computer, not an isolated machine. HangarDive cannot reset it, undo changes or limit its network. The agent can reach everything the signed-in account can reach. You are responsible for securing the computer and the connection, and for backups.

## Before you connect one

- **Only computers that are yours**, or that you are explicitly allowed to control this way. At work, ask the people who run them.
- **An account of its own.** Sign in there with a separate account with few rights, without your mail, your passwords and open sessions on websites. The agent can use whatever that account can use.
- **A backup.** Make one before the first job. HangarDive has no restore points for a connected computer.
- **Close what is open.** The agent sees the whole screen, and so do the models you chose.
- **The network.** Never open the VNC port to the internet. Use an SSH tunnel, a VPN, or a network where you trust every device.

## The connection

VNC with a password does not encrypt anything: whoever is in between can see each picture and each key, also passwords you type, and could change them. The password itself is weak, too, as most servers use only its first 8 characters. HangarDive warns you before the first connection to an address that is not on your Mac, and the warning stays beside the live view.

**With an SSH tunnel** the way to the computer is encrypted. SSH has to be switched on there. In Terminal on your Mac:

```sh
ssh -L 5901:localhost:5900 user@computer
```

Leave that window open, and enter `localhost` as address and `5901` as port in HangarDive. If the VNC server can be told to accept connections only from its own computer, do that, so that the tunnel is the only way in. HangarDive sees only that the address is on your Mac. It cannot tell whether a tunnel stands behind it, or where that leads.

## Adding a computer

1. Switch on a VNC server on the other computer and give it a password. On Linux for example TigerVNC or x11vnc. On a Mac, Screen Sharing has a setting that lets VNC viewers control the screen with a password.
2. In HangarDive open **Settings, Machines, Connected computers** and press **Connect a Computer**.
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

## The Mac HangarDive runs on

HangarDive does not control the Mac it runs on. It refuses the connection if the screen sharing of this Mac answers at that address, and shows a number in the corner of your displays for a moment at the start of each connection: if that number is in the picture of the other computer, it is this Mac. If the number is not found, that proves nothing, for example while your display is locked. So look at the picture of the test.

## Jobs on it

Choose the computer next to the text field on the start page. The job says all the time that it runs on a real computer. Some things are different from a machine:

- **Every step asks you**, one by one, also scrolling, moving the pointer and turning a page. Text is one step, and each Enter or Tab in it is one more. There is no Auto, no “Everything allowed” and no approval for the rest of the job. While you are in control yourself, you are not asked.
- **Stop** ends the job, tries to let go of all keys and buttons, and disconnects. The computer keeps running, and everything the job did there stays. If the connection is bad or already gone in that moment, a key such as Shift can stay pressed there: press it once on the computer itself.
- **If the connection is lost, the job pauses.** (If the answer was there already, the job is finished.) An open question is gone. Press **Continue**: HangarDive connects again and shows the screen. Look at it, then press **Continue** once more. A step that was on its way, or went out within the last two seconds, is never repeated by itself. HangarDive tells you which one it was and asks you to check what it did.
- **The keyboard is a US keyboard.** If another layout is chosen on the computer, other characters arrive. Choose the US layout there. Letters such as ä and é cannot be typed.
- **Signing in** is up to you: press **Take Over**, as on a machine.
- The size of the picture is what the computer sends. A very large screen is made smaller for the models, so small text is harder to read for them.
- [Other programs](other-programs.md) cannot use connected computers and do not learn that there are any.

You and the agent see what the VNC server sends: with several monitors that can be all of them side by side, or one. There is no sound and no clipboard. While a job runs, somebody who sits at the computer can move the mouse and type at the same time. HangarDive cannot prevent that, so agree on it before.
