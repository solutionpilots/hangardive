# Network

<picture><source media="(prefers-color-scheme: dark)" srcset="../images/machines-dark.png"><img src="../images/machines.png" alt="The machines in the settings"></picture>

Every machine has its own choice of what it reaches: **Off**, **Only these**, **Internet**, or **Internet and internal network**. You find it in **Settings, Machines**. A new machine starts with **Off**.

## Only these

For an old program that needs its database and nothing else, choose **Only these** and add its targets one by one:

| You enter | It reaches |
|---|---|
| `db.example.com:1433` | this server on this port |
| `*.example.com` | every name that ends in `.example.com`, on all ports, but not `example.com` itself |
| `10.1.2.3:445,3389` | this address on two ports |
| `10.1.0.0/16:8000-8100` | a range of addresses, on a range of ports |

## Good to know

- Not only websites work, but every program that uses TCP or UDP: databases, file servers, remote desktops. Ping does not. Enter the server's full name. Finding computers by looking around the network does not work.
- **Internal** next to a name means that it leads into your internal network. HangarDive ticks it for you if that is so when you add the name. For names with `*` tick it yourself.
- Your Mac itself is not reachable, whatever you choose. The one exception: if the machine needs a service on it, choose **Only these** and add `127.0.0.1:5432` with its port. In the machine the service is then at `192.0.2.1:5432`. An address your Mac has in your network works the same way: only if you list it yourself.
- macOS asks once whether HangarDive may find devices in your local network. Allow it if a machine should reach internal targets.
- Below the picture of a running job you find, folded up, what the machine contacted and what was refused, up to 500 of each. The list is there only while the job runs. A machine can have 1024 TCP connections and 512 UDP ones at once. If it needs more, new TCP connections wait and the list says so; with UDP the oldest ones make room. Many systems look for updates or the time by themselves, so a refused line is not always a problem.
- A machine from an earlier version that was set to **Web** now shows **Internet and internal network**. Your Mac itself is no longer reachable from it.

## The browser

The **Browser** has its own choice at the end of the Machines page, without **Off**. It starts with public websites only. With **Internet and internal network**, any page the browser opens can send requests to the devices in your internal network, not only the pages you had in mind. Better list the few internal sites you need under **Only these**. A change counts from the next job on. A program that may hand over jobs asks you again once the browser reaches more than when you allowed it.
