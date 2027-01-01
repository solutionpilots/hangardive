# Machines

A machine is seen and controlled **from outside**: the picture comes out of the hypervisor, mouse and keyboard go in. Nothing of ours has to be installed in it. The ready desktop can also say which [controls](#controls) are on its screen.

## Words

- **Machine**: a saved computer the person can choose for a job. Kinds: `browser` (built in, the present engine) and `own` (any disk image).
- **Original**: the disk of a machine. Only "Set up" changes it, and jobs on a machine that keeps its changes.
- **After a job**: `reset` (default: every job runs in a clone of the original, which is deleted afterwards; the store could run several at once, the app runs one job at a time) or `keep` (the job runs on the original, one at a time, and everything stays).
- **Set up**: opens the original in a normal window, the person uses it with their own mouse and keyboard, for example to install software. No agent. Afterwards that is the new state for all jobs.

## On disk

A folder per machine in `<userData>/machines/<id>/`: `machine.json` and the folder of the current state, `state-…/`, with `disk.raw` and what belongs to it. The head of `src/platform/machines.ts` lists all files.

```ts
type MachineSpec = {
  id: string; name: string; kind: "browser" | "own";
  os: "linux" | "macos" | "windows";      // only linux starts today
  after: "reset" | "keep";
  network: "off" | "only" | "internet" | "all";   // default off, see network.md
  targets: { to: string; ports: string; inside: boolean }[];       // for "only", kept when another choice is made
  cpus: number; memoryMb: number; width: number; height: number;   // 2, 4096, 1280, 800
  folders: { path: string; is: number; use: "write" | "read" | "both" }[];   // of the Mac, virtiofs tag "hangardive". `is`: its number on the disk
  others: boolean;                        // default false. Only the person switches it on: other programs may then hand over jobs for it
  mode: "ask" | "usual" | "all";          // how much its jobs ask. Missing means "usual", unreadable "ask"
  controls: boolean;                      // its jobs also ask for the controls. On for a new ready desktop, otherwise off
};
```

**New machine**, three ways: from an installation ISO (empty disk, the person installs the system in the "Set up" window), from an existing disk image, or from a ready Linux template with a desktop that the app builds itself. After an installation the ISO is taken out.

**Other programs.** A permission to hand over jobs is for the browser. A machine takes a job from another program only if `others` is on for it.

**How much a job asks.** Chosen for the browser and for each machine. `ask`: every step that does more than look or scroll. `usual`: the check in [Architecture](architecture.md#jobs-on-a-machine). `all`: no question about a step and no second model. The mode is read when a job starts. The person can change it for the running job: stricter at once, freer with Touch ID, and to `all` only after the warning that also stands before the setting. The same warning comes again before a machine in this mode reaches more: a wider network, one more target, a folder, keeping its changes. For the browser it is the network. Other programs cannot choose or see it, and their jobs get `all` only if the person allowed that for the program, else `usual`. The same counts when they add an instruction to a job that the person has switched to `all` since. A machine without this setting has `usual`, one with a value that cannot be read has `ask`. Going back to a restore point changes no setting. A picture that changed since it was read still stops a step in every mode, and a password on a machine is always the person's.

**Folders.** Each start looks at them again: the same place, the same number, no link on the way. One that is gone stops the start, before a copy is made. In place of one with `write` the machine gets an empty folder in `machines/.out/<uuid>/`, with `box.json` beside it that says where its files belong. Once the helper has ended, `src/app/outbox.ts` brings them over: opened without following a link, ordinary files only, copied as content, marked, and given a name that is free. What cannot go there is held like a download of the job; what cannot be held either stays in `.out`, is tried again at the next start of the app and shown on the page. A held file leaves the box only once the entry of the job is written. A disk without a sign of life for 15 seconds is not waited for, nor a box for more than ten minutes, less when the app quits (`WAITS`): what hangs then keeps the box and puts nothing anywhere any more. A box is only opened if no process has it, and only if its note names every folder it was made for. Before the Finder shows it, all in it gets the quarantine mark. The one `share` of versions up to 0.6.0 is read as a folder with `both` or `read`.

**On disk** a machine has one folder per state (the disk and what belongs to it). `machine.json` names the current one, so going back is one rename; a restore point is a whole folder that appears by one rename. What a session has to note ("not shut down", "a point holds this") is written into the state before the machine starts, so that ending only removes. A lock names its process and also counts while a helper still uses the folder. A shared folder is checked again right before every start and never holds the app's own folders.

`log.json` in a state lists its sessions, each with an id of its own (older entries have only a time). What going back loses is what the current log has and the point's does not. A missing or unreadable log, or two logs that each know something the other does not, is told as "may be lost". `installing` in a state says that no system is installed: no job starts there, and the installation disk can be attached again. A 64 GB disk with nothing written to it counts the same, so restore points from before this mark existed work too.

**Ownership.** `startMachine` does not fail once the helper runs: whatever goes wrong then ends the helper, and `gone` says so. So the lock and the restore point stay as long as the disk is in use. Everything that takes a while (copies, restore points, preparing a job, building the desktop) goes through `Machines.track`, which Quit cancels and waits for. The one job slot is taken before a job is prepared.

**Copies for browser jobs.** `scripts/run-vm.sh` makes `vm/job-XXXXXX` (in development `.work/job-XXXXXX`), writes its process and start time into `owner` there, and deletes the folder when it ends. After a kill, `src/platform/copies.ts` deletes it at the next start, if that process is gone, no process names a file in it, none has one of its files open, and nothing is in it that the script does not put there. The script opens the note before it writes it and keeps it open, and what it starts inherits that, so there is no moment in which a copy in use looks free. Without a proper note, or if `lsof` cannot tell, the folder stays, whatever its age. The note is deleted last, so that a folder that cannot be deleted whole is tried again at the next start. Only a copy in use makes the app look again after 30 seconds.

**Space used.** `src/platform/space.ts` adds up what `lstat` says each file takes. APFS copies share blocks and are counted in full, so the page says "up to". Paths stay in the main process: the window asks for a row to be shown in the Finder. Restore points of a machine that runs, and the ready desktop during a build or a copy, have no such button.

**Left-overs.** Recovery deletes only what the app itself named as temporary: the lock of a process that is gone, `.new-state-…`, `.old-state-…` and `….part` in a machine's folder, `restore/.new-…` and `.old-…`, `.new-<id>` and `.jobs/<id>`, copies `vm/job-…` with a note of a process that is gone, helper folders `hangardive-vm-…` and build folders `vm/tmp-desktop.…` that nothing runs from. It touches a machine's folder only once the state that `machine.json` names and its `disk.raw` are seen to exist; a machine without them is listed as unreadable. It deletes no state folder and no restore point under any other name; those that are not in use are shown to the person. It looks again every 30 seconds while something is left, and tells the windows then.

**The ready desktop** has a version of its own: `vm/desktop.version` is the sum of `scripts/make-desktop.sh` and `guest/controls.py`. With another version the desktop counts as old; it is built again for the next new machine, and machines made from it stay as they are. It starts from one fixed Debian image, named with its checksum in that script, and gets the newer packages while it is built. If that upgrade fails, so does the build.

**Set up** needs a real window: the person's mouse, keyboard with their own layout, resizing, full screen, and network while it is open, chosen for that time only. Before each "Set up" and before the first `keep` job the original is saved as a restore point (`cp -c`, the last three are kept, with date). A point stays only if the machine really ran, and the newest one from a cleanly shut down state is never pushed out. "Go back" puts one in place again, after saying what has happened since and would be lost. It first saves how the machine is now as a point, so that going back can be undone; that newest point is never the one pushed out. A call off (Quit) counts until the very switch. If the guest was not shut down cleanly, the app says so and offers the restore point.

Importing copies (`cp -c`) and never changes the file the person chose. Today: raw ARM64 disks with UEFI, and qcow2 if `qemu-img` is installed. A clone gets a copy of the `.efi` file. An original in use by "Set up" or by a `keep` job is locked.

## Controls

A program on Linux can say which buttons and fields it shows, over the accessibility interface AT-SPI. In the ready desktop `guest/controls.py` asks for that: kind, name, place and state of what shows in the window with the keyboard, and which control has the keyboard. It never asks for the text in a field, and not for the name of a field for a password or of a paragraph, where a program could put that text. It begins with the desktop, needs nothing but Python, and ends if the machine has no virtio socket.

The socket is only there if `controls` is on for the machine (`--controls`). Without it the programs in the machine are not asked to keep this information either. The reader connects to port 5003 of the host, and the first one to connect counts. A question is a line, `7 look` or `7 keyboard 320 200`, and so is the answer, `7 {"focus":…}`.

- **look**: everything, for the acting model. At most 1,500 controls and 0.4 seconds. What has more than 400 children, such as a sheet or a very long page, is left out.
- **keyboard**: the control with the keyboard, and the field at the place of the agent's last click. At most 0.25 seconds. Mostly the keyboard is where it was, and then only that one control is looked at.

LibreOffice says places about 25 pixels too high after its window opened or changed its size. The reader corrects that from the place of the window and the place inside it.

**The answer is not believed.** Any program in the machine can connect or lie. The helper passes on only a line with the number of an open question, and closes the connection after a line of more than 256 KB or 100 lines that nobody asked for. `src/core/controls.ts` reads the rest strictly, and what it says can add a question but never take one away. See [Architecture](architecture.md#jobs-on-a-machine).

A machine without the reader, or one that answers too late, works as before: the app goes on without an answer, at most 100 ms after the picture is read, notes that once in Activity, and after three late answers in a row asks no more in this job. `test/test_controls.py` tests the reader with a made-up bus.

## The helper

`hangardive-vm --machine --disk F --cpus N --memory-mb N --width W --height H [--net] [--folders JSON] [--title=T] [--show] [--cdrom ISO] [--interactive] [--keep] [--controls]`

`--folders` takes a list of `{"path", "name", "write"}`. One folder is the shared one itself, several are folders in it under their names.

`--interactive` is "Set up": a normal window that takes the person's input. Input over the descriptor is refused then. The Keyboard menu chooses between translating Mac characters for a US guest and passing the keys through. Closing the window or choosing Quit asks the guest to shut down. A second request or a wait of 20 seconds offers the choice to turn it off or keep it running. When macOS requests a logout or restart, the helper allows the same 20 seconds and then lets the Mac continue without a question.

`--keep` is for a job on a machine that keeps its changes. Such a machine is shut down the same way, bounded by 20 seconds, when macOS logs out or the app disappears.

`--controls` gives the machine a virtio socket for the reader of its [controls](#controls).

With `--net` the helper needs file descriptor 4, see [Network](network.md).

One virtual machine, one process. It talks over file descriptor 3, in both directions: 4 bytes length (big endian, without these 4), 1 byte kind, content. Kind `J` is JSON, kind `P` is a picture: 4 bytes id, 4 bytes sequence number, then a JPEG. Kind `C` is a line from the reader of the controls, unread. If the descriptor closes, the machine ends. Without `--show` no window is ever visible and the Mac's focus never changes.

| To the helper | Answer |
|---|---|
| `{id, do:"frame", after?, waitMs?, quality?}` | `P`, as soon as the picture differs from number `after`, at the latest after `waitMs`, a whole number |
| `{id, do:"input", events:[…], width?, height?}` | `{id, ok}` once all events have been handed over |
| `{id, do:"release"}` | `{id, ok}`: no key and no button stays down |
| `{id, do:"show", on}` | `{id, ok}`: shows or hides the window |
| `{id, do:"controls", ask}` | `C`, if the reader answers, or an error if none is there. It waits for nothing, and input and pictures do not wait for it |
| `{id, do:"shutdown"}` | `{id, ok}`, then `{event:"ended"}` once the guest has shut down cleanly |

The helper sends `{event:"started"}`, `{event:"ended", why}` and `{event:"size", width, height}` by itself. An error is `{id, ok:false, why}`.

If the app disappears while a machine is being set up or with `--keep`, the helper shuts the guest down like a logout does: properly, and after 20 seconds by turning it off. During a job on a copy the helper just ends.

The guest can change its resolution during a job. The helper sends `size` before the next picture and waits for the view to settle before moving or releasing the pointer. Pass the picture as the second argument to `machine.input` for clicks, moves and scrolling. Its `width` and `height` go on the request. Without them the helper uses the size at receipt. A size change rejects the old coordinates. If part of the batch already went out, both the error reply and the rejected `Error` carry `partial: true`. The client must report the partial step and avoid retrying it: the engine gets `cut_short` instead of `stale_target`, with a new picture. If the step needed an approval, or everything is allowed and it could have an effect outside (Enter, a click on a button, several clicks), the job goes on only after the person has taken over, looked and given back.

Events, in pixels of the machine's screen from the top left:

```ts
type HostInput =
  | { t: "move"; x: number; y: number }
  | { t: "down" | "up"; x: number; y: number; button: "left" | "right" | "middle" }
  | { t: "wheel"; x: number; y: number; dx: number; dy: number }     // notches, positive is down and right
  | { t: "key"; down: boolean; key: string }                          // "a", "enter", "ctrl", "shift", "alt", "super", "f5", "left" …
  | { t: "text"; text: string }                                       // typed on a US layout
  | { t: "pause"; ms: number };
```

How: hidden window with a `VZVirtualMachineView`, input as AppKit events to the view's responder methods. OSMates (MIT) documents this in ADR-0011 and the later ADRs named there. A job window stays fixed even after a capture.

### Where a picture comes from

The helper uses these public SDK interfaces. The first sublayer held the guest's `IOSurface` on macOS 27. Virtualization does not promise that layout.

1. AppKit `NSView.layer` and Core Animation `CALayer.sublayers` and `contents` give the first sublayer's current contents on every read. Core Foundation `CFGetTypeID` and `IOSurfaceGetTypeID` check the object before the cast.
2. The public `IOSurface` properties `pixelFormat`, `planeCount`, `width`, `height`, `bytesPerRow` and `allocationSize` give the layout and actual size. Only a single buffer in Core Video's `kCVPixelFormatType_32BGRA` format qualifies.
3. `IOSurface.lock(options:seed:)` and `unlock(options:seed:)` use `.readOnly`. Foundation `Data(bytes:count:)` copies from `baseAddress` between those calls. A change in the seed discards the copy. Core Graphics `CGDataProvider(data:)`, `CGColorSpace(name:)` and `CGImage` turn the copy into an sRGB image. The format is `.byteOrder32Little` with `.noneSkipFirst` because the fourth byte can be zero even for white pixels.

We wait up to a second for the first surface at boot. If the surface disappears or fails a check, we request a new picture through ScreenCaptureKit immediately. `SCShareableContent.currentProcess` finds our window by number. `SCContentFilter(desktopIndependentWindow:)`, `SCStreamConfiguration` and `SCScreenshotManager.captureImage` capture just the view. After losing a surface, an unreadable or entirely black result is an error. A failed request never returns a cached JPEG. The helper reuses a JPEG only after comparing the new pixels with the previous ones. `HD_WINDOW=1` tests this switch by hiding the surface from a test copy of the helper and checking the new text and the window size.

### A locked Mac

The helper takes no power assertion for the display. The app keeps the Mac awake while the agent works. The display may sleep. On the locked test Mac with an attached display, a 1280 × 800 Debian 13 desktop booted in 5.13 seconds. The median of 100 picture requests was 0.5 ms, including reuse of an unchanged JPEG. A key took 38.3 ms to appear. A click moved the caret, and more text appeared after showing the window. The Mac's pointer and focus stayed put.

With the display asleep, the same test booted in 5.46 seconds. The median of 100 requests was 0.6 ms and a key took 45.2 ms to appear. All 1,014 samples over ten seconds showed a sleeping display. The test read back the text after typing, clicking and showing the window. There were no changes in Mac focus or pointer position.

Five more cycles of clone, boot, type and clean shutdown all passed. Their medians were 5.07 seconds to the desktop, 0.8 ms per picture over 50 requests and 17.4 ms from the last letter to the changed picture. The display slept throughout all 3,941 samples.

Drawing the layer or caching the view lost the white background in Mousepad. With the surface hidden, ScreenCaptureKit returned error -3811 on the sleeping display. The helper reported the error and read the changed text as soon as the surface was available again. A Mac with no display attached and fast user switching are untested.

The guest can switch off its own display. In that case the surface can hold the last picture, just as it does when nothing changes. The ready desktop disables this power saving. On other machines, keep the guest display on during a job.

Run `HD_LOCK=1 node --test --test-name-pattern="locked Mac" test/machine.test.ts` in a locked session. Use `HD_SLEEP=1` instead to put the display to sleep during the job. The test checks the lock and sleep flags, reads the changed text in the guest and watches the Mac's focus and pointer.

## In the app

```ts
// src/core/machine.ts
export type Picture = { jpeg: Buffer; seq: number; width: number; height: number; at?: number };      // at: see Connected computers
export type ScreenSize = Pick<Picture, "width" | "height">;
export interface Machine {
  frame(o?: { after?: number; waitMs?: number }): Promise<Picture>;
  input(events: HostInput[], size?: ScreenSize): Promise<void>;
  release(): Promise<void>;
  show(on: boolean): Promise<void>;
  shutdown(): Promise<void>;       // clean; needed for "keep" and "Set up"
  end(): void;                     // at once
  readonly gone: Promise<string>;  // why it ended
}
```

`src/platform/machine-mac.ts` implements it with the helper. `src/platform/machines.ts` holds the saved machines and makes the clone for a job. A job begins while its disk is still being copied: until then its machine answers nothing, and `end` stops the copying. `src/core/desktop.ts` runs a job on a `Machine`.

**No answer.** One picture may take about 30 seconds longer than its `waitMs`, an answer of the text recognition about 90 seconds with its new tries, as the first one after an update of macOS is slow (`answered` in `src/core/machine.ts`). After that it fails with `Silent`, and the job pauses with the reason. Continue looks at the screen anew. A text recognition that hangs is replaced at once, and the helper of a connected computer is ended, which counts as a lost connection. It cannot say which keys were down, so the next one gets everything that may be (`{do:"release", maybe:[…], width, height}`) and lets go of it. If a part of a step was out already, the person has to look at it first. At the start of a job there is nothing to pause yet, so it fails. An input has no such limit, letting go of everything on a connected computer has.

## Connected computers

A real computer is a `Machine` with a `link` (`src/core/machine.ts`): `checked` settles once the check for this Mac has found nothing, `dropped` tells of a lost connection, `again` connects once more. `src/core/desktop.ts` knows only this and nothing of VNC or RDP. Each way in is a helper and an entry in `kind` of `src/app/computers.ts`, and `src/platform/remote-mac.ts` speaks to both in the same words. `writes` says that the computer takes characters and not only keys, `windows` that the rules for Windows count. A job on a machine with a `link` always has the mode `ask`; neither `mode` nor `setMode` changes that.

`hangardive-remote` (`Sources/remote`) is the helper for VNC: one connection, one process, and the same messages on file descriptor 3 as above, with `frame`, `input` and `release`. The first request is `{id, do:"connect", host, port, password, local?}`. The password comes over the descriptor, never as an argument or in the environment. `{event:"dropped", why, held}` tells of a lost connection and which keys were down. The helper then closes only its own direction and stays until the app has closed the other one, at most 5 seconds after the message is out: a request sent to a helper that is gone can throw this message away unread. The next connection lets go of the keys with `{id, do:"release", held}`, once the check for this Mac is through. With `local` the helper goes on only if the address really leads to this Mac, as the person was not asked about the network then. What no connection has confirmed yet is kept for the one after it, each key with the sign it was pressed with. Confirmed means that the other end of the TCP connection has it: the system of the other computer, or with a tunnel its end on this Mac. If the line breaks before the VNC server has read it, nobody here can tell. If the descriptor closes while the connection stands, it tries to let go of everything, waits for that to arrive, up to 7 seconds if the line is stuck, disconnects and ends. Nobody learns whether it did.

- **Protocol:** RFB 3.3, 3.7 and 3.8, only security type 2 (VNC authentication). ZRLE, CopyRect, Raw and a new size of the screen. Everything the server says about sizes and lengths is checked before memory is taken for it, packed pictures are unpacked piece by piece, and one update may draw and unpack eight times the screen at most, or eight million pixels on a small one. A screen may be silent for as long as the connection lasts, but a message that has begun has to end within 30 seconds, and the whole screen, once asked for, has to begin within 20 and then be there within 30. It counts as there when each of its pixels has come since.
- **A picture says how old it is.** `P` has 4 more bytes here, before the JPEG: for so many ms before the request nobody knows how the screen looked. It is 0 if no message is on its way, the last request of the helper has arrived (`SO_NWRITE` is 0) and nothing unread has come. While a new picture or a new size is still coming, the last whole picture is all there is, and it counts only up to the last moment without that. A picture that has just come counts from when it was asked for; if several requests were open, from the first of them, so rather too old than too new. The app makes `Picture.at` of it, and the waits in `desktop.ts` (`expect`, `gone`, `if`) count a still screen only up to there. If a wait could end, by its time or because the screen stood still, and a newer picture is on its way in that moment, it goes on until the screen of that moment is known. If nothing is known for half a minute, the job pauses. How long the server itself needs to notice a change, nobody here can tell.
- **An input names the picture it is meant for** (`on`). After a new size of the screen nothing goes out, no key either, until all of it has come and a picture of it has been seen.
- **Input counts as done** once the other side has confirmed its bytes (`SO_NWRITE` is 0). That says that they arrived, not what the computer did with them. So a step after which no new picture has come, or that went out less than two seconds before, is unclear if the connection is lost. That is a rule of thumb: the picture may have changed for another reason.
- **A lost line is a pause with a number of its own**, and so is the new picture after it (`State.pause`). A Continue pressed before does not count for what is seen by then. A step that waited for its check at the limit of model calls or money is planned anew.
- **Keys** are those of a US keyboard, as X11 key symbols.
- **This Mac:** `Here.swift` looks up which program listens before the password is sent, if the address is one of this Mac. `src/app/own-mac.ts` shows a code on each display and looks for it in a picture that is asked for anew after that (`{do:"frame", fresh:true}`). Each pixel has to come anew, twice, as one answer may have been on its way before the code was up. No model gets a picture before that, and the check has to end within 20 seconds.

Why not a library: RoyalVNCKit did not build as a fixed version with the Swift package manager, prefers a connection without a password if the server offers one, and does not say whether an input has left.

**Speed**, measured with TigerVNC and x11vnc in a Linux VM on the same Mac, without models: about 20 and 300 ms from the start to the first picture, 40 ms for a new whole picture, 3 to 5 ms for an input, 40 ms until a typed letter is in a picture, 0.1 ms for a picture that is there already. With the check for this Mac a connection in the app takes about 650 ms, 400 of them for the number to come up; x11vnc took 2 to 4 seconds after some minutes without a connection.

### Windows over RDP

`hangardive-rdp` (`rdp`, in Rust) takes the same messages. What is different:

- **`connect`** also has `user` and `fingerprint`, the SHA-256 of the whole certificate. Without it, or with another one, the helper closes the line after the TLS handshake and answers with `code: "certificate"` and the one it saw. The app asks the person and connects anew. The first time it does not even give the helper the password. The very first message, which nothing protects, holds a fixed word where other programs put the name of the account.
- **Sign-in:** TLS 1.2 or 1.3, then CredSSP with NTLM, which binds the sign-in to the key of the certificate. Without Network Level Authentication there is no connection, and a CredSSP version below 5 is refused.
- **No channel is opened**, so there is no clipboard, no drive, no printer and no sound. The session has 1280 × 800, as the machines of HangarDive, without wallpaper and animations. Up to 1920 × 1200 is shown if the computer chooses another size.
- **Text goes out as characters**, if the server says that it takes them, and `size` tells the app so (`text`). A character and its release go out in one message. Keys go out by their place on a US keyboard.
- **A whole picture** counts once every pixel has come since it was asked for. `fresh` asks twice, as with VNC, and fails if that is not there within 10 seconds: an older picture would prove nothing about this Mac. Only the very first picture, and the first after a new size, also counts if the server sends less and is then silent for 1.5 seconds.
- **What has begun has to end.** A TLS record, a message and an update in several pieces each have 30 seconds, and so has a new size up to its first picture, the very first one 10. An update in pieces may have 12 MB, more than the largest screen needs. IronRDP itself sets no limit there. Before the session stands, a message may have 256 KB. If the other side ends TLS, the connection is over, even if the TCP line stays. A debug build, as the tests use it, waits 3 seconds instead of 30.
- **With a new size the server introduces itself anew.** What it can do then, its number for the session and the request for a whole picture all come from there. Until the first picture of the new size is there, the last one of the old size stays, and no input goes out. If the size changes while `fresh` waits, it asks again.
- **Another sign-in** ends the session with a reason of its own, so the person reads that somebody took the screen over, not that the line broke.
- **Windows on the screen:** the link says `windows`, each text read from the screen then carries it (`Seen.windows`), and only with it these rules count. `terminal` in `src/core/screen.ts` knows the prompts of PowerShell and the Command Prompt, `WIPES` what deletes there, and `ADMIN` the question for administrator rights. Delete counts as deleting a file unless the last click went into a field of a dialog, as the Explorer cannot be told by its title.

Why IronRDP: it is under MIT and Apache 2.0, written in a language without the usual memory errors, needs no library beside it, and its parts can be used one by one, so the helper decides itself what happens between the encryption and the sign-in. FreeRDP was the other choice. The price are about 240 small libraries. `Cargo.lock` holds the checksum of each, `scripts/rdp-licences.ts` stops at a licence it does not know, and Dependabot reports known weaknesses. A fix reaches people with a new version of HangarDive.

**Speed**, measured on the same Mac with the server of the tests and with FreeRDP in a container, without models: about 30 ms from the start to the first picture, 35 to 65 ms for a new whole picture, 1 to 2 ms for an input, 12 to 60 ms until a typed letter is in a picture, which hangs on the rhythm of the server, and 0.3 to 0.6 ms for a picture that is there already. Nothing has been measured with a real Windows yet.

## Signing in

A saved login belongs to a website, and a picture cannot prove which website or program it shows. So the agent gets no login on a machine and never types into a field for a password. It says "The agent cannot sign in on a machine, so please take over and do that yourself." and goes on after the person has handed back.
