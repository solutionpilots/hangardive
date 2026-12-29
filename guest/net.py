#!/usr/bin/python3
"""The browser's way out. The VM has no network card: this passes each connection on to the relay on the Mac, unread."""
import socket, threading


def copy(a, b):
    try:
        while True:
            part = a.recv(65536)
            if not part: break
            b.sendall(part)
    except OSError: pass
    for s, how in ((b, socket.SHUT_WR), (a, socket.SHUT_RD)):
        try: s.shutdown(how)
        except OSError: pass


def join(c):
    with c, socket.socket(socket.AF_VSOCK, socket.SOCK_STREAM) as h:
        try: h.connect((2, 5002))
        except OSError: return                           # this job has no network
        t = threading.Thread(target=copy, args=(h, c), daemon=True); t.start()
        copy(c, h); t.join()


with socket.create_server(("127.0.0.1", 3128), backlog=128) as s:
    while True:
        c, _ = s.accept()
        threading.Thread(target=join, args=(c,), daemon=True).start()
