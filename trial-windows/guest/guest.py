#!/usr/bin/python3 -I
# Runs inside the trial VM: says hello to the host over both channels and writes what happens to the serial port,
# so that the host can tell a boot that failed from a driver that is missing.
import glob, os, socket, subprocess, sys, time

MARK = b"HDTRIAL1 "
PORTS = (5001, 5002)
HOST = 2                                                    # VMADDR_CID_HOST


def say(text):
    try:
        with open("/dev/ttyS0", "w") as f:
            f.write("HDTRIAL " + text + "\r\n")
    except OSError:
        pass


def hello(port, number, ifaces, total_kb, free_kb, uptime_ms, modules):
    return ("HELLO %d %s %s %d %d %d %s\n" % (port, number, ",".join(ifaces) or "-", total_kb, free_kb, uptime_ms, ",".join(modules) or "-")).encode()


def nonce(devices):
    """The number of this VM, from the small disk the host made for it. It does not travel over the channels."""
    for d in devices:
        try:
            with open(d, "rb") as f:
                head = f.read(64)
        except OSError:
            continue
        if head.startswith(MARK):
            return head[len(MARK):].split(b"\n")[0].decode("ascii", "replace")
    return None


def talk(line, message, port, number):
    """True if the host's answer is the right one. The host is told so: it counts nothing before."""
    line.sendall(message)
    answer = b""
    while not answer.endswith(b"\n") and len(answer) < 128:
        part = line.recv(64)
        if not part:
            break
        answer += part
    if answer != b"OK " + number.encode() + b"\n":
        return False
    line.sendall(b"DONE %d %s\n" % (port, number.encode()))
    return True


def read(path):
    with open(path) as f:
        return f.read()


def until(seconds, what):
    end = time.monotonic() + seconds
    while True:
        got, error = what()
        if got is not None or time.monotonic() > end:
            return got, error
        time.sleep(0.05)


def connect(port):
    s = None
    try:
        s = socket.socket(socket.AF_VSOCK, socket.SOCK_STREAM)      # fails without a socket driver: told, not crashed
        s.settimeout(10)
        s.connect((HOST, port))
        return s, None
    except OSError as e:
        if s:
            s.close()
        return None, e


def main():
    say("start")
    p = subprocess.run(["/usr/sbin/modprobe", "hv_sock"], capture_output=True)
    say("modprobe hv_sock exit=%d" % p.returncode)
    number, _ = until(60, lambda: (nonce(sorted(glob.glob("/dev/sd?"))), None))
    if number is None:
        say("no-number-disk")
        return 1
    ok = True
    for port in PORTS:
        line, error = until(30, lambda: connect(port))
        if line is None:
            say("connect-failed port=%d errno=%s" % (port, getattr(error, "errno", None)))
            ok = False
            continue
        memory = dict(l.split(":") for l in read("/proc/meminfo").splitlines())
        kb = lambda key: int(memory[key].split()[0])
        modules = sorted(l.split()[0] for l in read("/proc/modules").splitlines() if "vsock" in l.split()[0] or l.startswith("hv_sock"))
        message = hello(port, number, sorted(os.listdir("/sys/class/net")), kb("MemTotal"), kb("MemAvailable"),
                        int(float(read("/proc/uptime").split()[0]) * 1000), modules)
        right = talk(line, message, port, number)
        say("reply port=%d %s" % (port, "ok" if right else "wrong"))
        ok = ok and right
        line.close()
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
