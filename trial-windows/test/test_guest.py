# The program inside the VM, without a VM: run with python3 -I trial-windows/test/test_guest.py
import importlib.util, io, os, sys, tempfile, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("guest", os.path.join(HERE, "..", "guest", "guest.py"))
guest = importlib.util.module_from_spec(spec)
sys.dont_write_bytecode = True
spec.loader.exec_module(guest)
NONCE = "0123456789abcdef0123456789abcdef"


class Line:
    """A channel that answers with what it was given."""
    def __init__(self, answer):
        self.sent, self.answer, self.closed = b"", answer, False
    def sendall(self, data):
        self.sent += data
    def recv(self, n):
        out, self.answer = self.answer[:n], self.answer[n:]
        return out
    def close(self):
        self.closed = True


if not hasattr(__import__("socket"), "AF_VSOCK"):
    guest.socket.AF_VSOCK = 40                              # Linux only; the test never opens such a socket


class Guest(unittest.TestCase):
    def test_the_message_is_the_one_the_host_reads(self):
        with open(os.path.join(HERE, "hello.txt")) as f:
            want = f.read()
        got = guest.hello(5001, NONCE, ["lo"], 3000000, 2800000, 4200, ["hv_sock", "vsock"])
        self.assertEqual(got.decode(), want)

    def test_no_interfaces_or_modules_still_gives_eight_fields(self):
        got = guest.hello(5002, NONCE, [], 1, 1, 1, []).decode()
        self.assertEqual(len(got.split()), 8)

    def test_the_number_comes_from_the_disk_that_carries_the_mark(self):
        with tempfile.TemporaryDirectory() as d:
            for name, data in [("sda", b"\0" * 64), ("sdb", b"HDTRIAL1 " + NONCE.encode() + b"\n" + b"\0" * 20)]:
                with open(os.path.join(d, name), "wb") as f:
                    f.write(data)
            self.assertEqual(guest.nonce([os.path.join(d, "sda"), os.path.join(d, "sdb"), os.path.join(d, "gone")]), NONCE)
            self.assertIsNone(guest.nonce([os.path.join(d, "sda")]))

    def test_a_right_answer_counts(self):
        line = Line(b"OK " + NONCE.encode() + b"\n")
        self.assertTrue(guest.talk(line, b"HELLO x\n", 5001, NONCE))
        self.assertEqual(line.sent, b"HELLO x\nDONE 5001 " + NONCE.encode() + b"\n", "and the host is told that the answer arrived")

    def test_the_answer_for_another_vm_does_not_count(self):
        line = Line(b"OK " + b"f" * 32 + b"\n")
        self.assertFalse(guest.talk(line, b"HELLO x\n", 5001, NONCE))
        self.assertEqual(line.sent, b"HELLO x\n", "no confirmation for a wrong answer")

    def test_a_channel_that_closes_without_an_answer_does_not_count(self):
        self.assertFalse(guest.talk(Line(b""), b"HELLO x\n", 5001, NONCE))

    def test_no_socket_driver_is_told_as_a_number_and_does_not_crash(self):
        def refuse(*a):
            raise OSError(97, "Address family not supported by protocol")
        real, guest.socket.socket = guest.socket.socket, refuse
        try:
            line, error = guest.connect(5001)
        finally:
            guest.socket.socket = real
        self.assertIsNone(line)
        self.assertEqual(error.errno, 97)


if __name__ == "__main__":
    unittest.main()
