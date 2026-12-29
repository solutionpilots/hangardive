# Network of a machine

The person decides per machine what it can reach. The Mac itself, on any of its addresses, is in none of the choices unless a target names that very address. That includes 100.100.100.100, where Tailscale answers on the Mac itself.

| `network` | Reaches |
|---|---|
| `off` | nothing, the machine has no network card |
| `only` | the targets: names, `*.names`, addresses and ranges, with ports or all of them, TCP and UDP |
| `internet` | every public address |
| `all` | also the networks the Mac is in, and those it reaches through a VPN |

`web` in a `machine.json` of an earlier version becomes `all`: the person had agreed to "the internet and your local network". It reaches less than before, because the Mac itself is no longer in it. A value nobody knows becomes `off`, a target that cannot be read is left out.

## Who does what

The decision is in `src/core/reach.ts` and knows neither Apple nor frames. The browser's relay uses the same code. `Sources/hangardive-vm/Stack.swift` is a small network stack in the helper: it takes the machine's Ethernet frames from a datagram socket, answers DHCP, ARP and DNS itself, ends TCP and UDP there, and opens ordinary sockets of the Mac for what is allowed. Before it opens one it asks. It cannot decide anything, and without an answer nothing opens. If the app is gone, so is the network.

One JSON object per line on file descriptor 4, the helper asks:

| Question | Answer |
|---|---|
| `{id, ip, port, udp}` | `{id, to}`: open, and where to. `{id, dns:true}`: answer it as a name server. `{id}`: refused |
| `{id, name}` | `{id, ips:[…]}`. `ips:null`: refused or unknown, the machine hears that there is no such name. No `ips`: nobody could say just now, it may ask again |
| `{full:true}` | none. The machine has all its connections in use, for the list |

The machine is 192.0.2.2 in 192.0.2.0/24, a range set aside for examples, so it hides no network of a company. 192.0.2.1 is router and name server. If a target names 127.0.0.1, the machine finds that service of the Mac at 192.0.2.1. A guest with a fixed address of its own works too, as every address is behind us.

## Names

An allowed name opens the addresses we found for it, on the ports of its target, until the machine ends. If a name leads into the internal network, its target needs `inside`, otherwise the answer is refused: whoever owns a public name could point it at the router. The app sets `inside` when the person adds a name that leads there at that moment. A refused name never leaves the Mac. A question to any other name server gets our answer, except where the machine may reach that server: a permitted address with `internet` or `all`, or a target that names port 53. So a guest with a fixed name server it cannot reach still finds names. The app remembers 5000 opened addresses per machine and forgets the one longest unused.

## Long connections

Old software keeps one connection to its database open all day. Every connection is kept alive from the Mac, after 60 seconds without data, so that routers and VPNs do not forget it, and a server that is gone is given up after eleven minutes. So the VPN or the Wi-Fi may be away for some minutes while nothing is sent. At 1024 connections one that was never established makes room first, then one that is half closed. An established one is never thrown out: then the new one waits, and the list says so once. Half-closed ones end after 10 minutes without data. When the machine starts again and asks for an address (DHCP discover), all it had open ends. A system that only asks for its old address again keeps them until the servers end them.

## In a flood

A program in the machine can ask as fast as it likes. The helper asks the app at most 1000 times a second after a burst of 2000, and remembers a refusal for 3 seconds. Four kinds of questions are counted apart: names, TCP, UDP, and connections to addresses that were allowed before or that a name led to. So a program that tries ever new addresses does not hold up the others. At most 512 names, and 1536 of each other kind, wait for an answer. What is over that is dropped without a word, so the guest tries again; nothing is refused for lack of room. The app looks up six names at a time for one machine and eight for all together, which is half of its 16 threads.

## Why this way

Tried or read on macOS 27, December 2026:

- A filter in front of Apple's NAT: `VZNATNetworkDeviceAttachment` shows no frames to us. A vmnet interface of our own without root needs macOS 26, and we start at 15. Our sockets take the way that every program of the Mac takes, also through a VPN. OSMates filters in front of vmnet and says in ADR-0086 what that takes.
- gvisor-tap-vsock: does the job, but brings a Go toolchain and a second program to sign and update. Its rules would have to be written anyway.
- Our own: about 700 lines, no entitlement beyond the one for virtual machines, no root. Nothing is forwarded, so what no socket opens cannot leave. QEMU can hand over the same frames on a datagram socket (`-netdev dgram`), so a Windows machine can use the same stack and rules. This is not built or tried yet.

## Speed

A Debian 13 guest on a Mac with 16 cores, one TCP connection, median of three (sending: one run):

| | NAT | ours, 1500 bytes | ours, 9000 | ours, 16384 |
|---|---|---|---|---|
| From this Mac to the machine | 87 Gbit/s | 12.3 | 25.3 | 26.9 |
| From the machine to this Mac | 26.9 | 12.1 | 18.7 | 18.9 |
| Opening a connection | 0.2 ms | 0.6 ms | 0.6 ms | 0.6 ms |
| 38 MB from a Debian mirror | 0.89 | 0.89 | 0.90 | 0.75 |

The line to the internet is the limit in the last row. We use 1500, what every program and network expects.

With a flood of 20 seconds of raw frames, datagrams and new connections as fast as root in the machine can send them: the helper grows from 116 to 124 MB, one mouse move and one picture take 1.0 ms (median, at most 3.7), as without the flood. A burst of 1000 connections is open after 0.05 s.

## Limits

IPv4 only. Names: only addresses (A records), over UDP. So looking for a domain controller (SRV) and Windows names by broadcast do not work, enter the server's full name or address. No multicast, ping only to the router. Datagrams that the machine sends in pieces are put together, 16 at a time and within 5 seconds; overlapping pieces are thrown away with their datagram. At most 1024 TCP connections and 512 UDP flows at once; UDP flows still waiting for an answer are counted apart.

Test it with `node --test test/reach.test.ts test/frames.test.ts`, and with a real machine: `HD_DESKTOP=<image> node --test test/machine-net.test.ts`.
