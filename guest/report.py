#!/usr/bin/python3
"""Sends the guest's state, and once a minute a picture of the screen, to the Mac."""
import json, os, socket, subprocess, time

n = 0
while True:
    mem = {k: int(v.split()[0]) // 1024 for k, v in (l.split(":") for l in open("/proc/meminfo"))}
    procs = subprocess.run(["pgrep", "-c", "chromium"], capture_output=True, text=True).stdout.strip()
    nets = [x for x in os.listdir("/sys/class/net") if x != "lo"]
    info = dict(up=int(float(open("/proc/uptime").read().split()[0])), free_mb=mem["MemAvailable"],
                chromium=int(procs or 0), net=nets, load=os.getloadavg()[0])
    png = b""
    if n % 6 == 0:
        env = dict(os.environ, DISPLAY=":0", XAUTHORITY="/home/agent/.Xauthority")
        subprocess.run(["scrot", "-o", "/tmp/s.png"], env=env, capture_output=True)
        try: png = open("/tmp/s.png", "rb").read()
        except OSError: info["screen"] = "none"
    try:
        s = socket.socket(socket.AF_VSOCK, socket.SOCK_STREAM); s.settimeout(10)
        s.connect((2, 5000)); s.sendall(json.dumps(info).encode() + b"\n" + png); s.close()
    except OSError as e: print(e, flush=True)
    n += 1; time.sleep(10)
