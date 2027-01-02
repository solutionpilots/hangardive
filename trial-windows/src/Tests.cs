// The logic that needs no Windows. "hdtrial selbsttest" runs it on the PC, test/logic.sh on a Mac.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;

namespace HdTrial
{
    static class Tests
    {
        const string N = "0123456789abcdef0123456789abcdef";
        const string Line = "HELLO 5001 0123456789abcdef0123456789abcdef lo 3000000 2800000 4200 hv_sock,vsock";   // as in test/hello.txt
        const string Sid = "S-1-5-21-1111111111-2222222222-3333333333-1001";
        const string Head = "trial " + N + "\nfeature-before disabled\n";
        static int failed, passed;

        static void Eq(object want, object got, string what)
        {
            if (object.Equals(want, got)) { passed++; return; }
            failed++;
            Console.WriteLine("FEHLER " + what + ": erwartet <" + want + ">, bekommen <" + got + ">");
        }

        static void Throws(Action run, string what)
        {
            try { run(); }
            catch (Exception) { passed++; return; }
            failed++;
            Console.WriteLine("FEHLER " + what + ": keine Ablehnung");
        }

        static uint Be32(byte[] b, int at) { return (uint)(b[at] << 24 | b[at + 1] << 16 | b[at + 2] << 8 | b[at + 3]); }
        static long Be64(byte[] b, int at) { return (long)((ulong)Be32(b, at) << 32 | Be32(b, at + 4)); }

        public static int Run()
        {
            failed = passed = 0;
            Channels(); Conversations(); Templates(); Requests(); Disks(); Partitions(); Classification(); Journals(); JournalFile(); Accounts(); Switches(); Waiting(); Answers(); Limits(); Removal(); Results(); Layouts();
            Console.WriteLine(passed + " Prüfungen bestanden, " + failed + " fehlgeschlagen");
            return failed == 0 ? 0 : 1;
        }

        static void Channels()
        {
            Eq(new Guid("00001389-facb-11e6-bd58-64006a7986d3"), Logic.ServiceId(5001), "service id of port 5001");
            Eq(new Guid("0000138a-facb-11e6-bd58-64006a7986d3"), Logic.ServiceId(5002), "service id of port 5002");

            var h = Logic.ParseHello(Line);
            Eq(5001, h.Port, "port");
            Eq(N, h.Nonce, "nonce");
            Eq("lo", h.Interfaces, "interfaces");
            Eq(3000000L, h.TotalKb, "total memory");
            Eq(2800000L, h.AvailableKb, "available memory");
            Eq(4200L, h.UptimeMs, "uptime");
            Eq("hv_sock,vsock", h.Modules, "modules");
            foreach (var bad in new[] { "", "HELLO 5001", Line + " more", Line.Replace("HELLO", "HALLO"), Line.Replace("5001", "x"), Line.Replace(N, "..\\..\\x"), Line.Replace("lo", "l\to") })
                Eq(null, Logic.ParseHello(bad), "refused: " + bad);

            Eq("OK " + N + "\n", Logic.Reply(N), "reply");
            Eq(null, Logic.Mixed(h, 5001, N), "right VM and port");
            Eq("other-vm", Logic.Mixed(h, 5001, new string('f', 32)), "another VM's number");
            Eq("wrong-port", Logic.Mixed(h, 5002, N), "another channel");
            Eq(true, Logic.OnlyLoopback(h), "lo alone");
            Eq(false, Logic.OnlyLoopback(Logic.ParseHello(Line.Replace(" lo ", " eth0,lo "))), "a network card");
        }

        // A channel counts only after the guest has said that the answer reached it.
        static void Conversations()
        {
            string mixed;
            var sent = new List<string>();
            Func<string[], Func<string>> says = lines => { var q = new Queue<string>(lines); return () => q.Count > 0 ? q.Dequeue() : null; };
            Action<string> write = sent.Add;
            Eq("DONE 5001 " + N, Logic.Done(5001, N), "the confirmation");
            Eq(5001, Logic.Converse(says(new[] { Line, "DONE 5001 " + N }), write, 5001, N, out mixed).Port, "hello, answer, confirmation");
            Eq("OK " + N + "\n", string.Join("|", sent.ToArray()), "one answer");
            Eq(null, Logic.Converse(says(new[] { Line }), write, 5001, N, out mixed), "no confirmation");
            Eq(null, Logic.Converse(says(new[] { Line, "DONE 5002 " + N }), write, 5001, N, out mixed), "confirmation of another channel");
            Eq(null, Logic.Converse(says(new[] { Line, "DONE 5001 " + new string('f', 32) }), write, 5001, N, out mixed), "confirmation of another VM");
            sent.Clear();
            Eq(null, Logic.Converse(says(new[] { Line, "DONE 5002 " + N }), write, 5002, N, out mixed), "the wrong channel");
            Eq("wrong-port", mixed, "is told");
            Eq(0, sent.Count, "and gets no answer");
            Eq(null, Logic.Converse(says(new string[0]), write, 5001, N, out mixed), "nothing at all");

            Func<string, Func<int>> bytes = s => { var i = 0; return () => i < s.Length ? s[i++] : -1; };
            Eq("ab", Logic.ReadLine(bytes("ab\ncd\n"), 10), "one line");
            Eq(null, Logic.ReadLine(bytes("ab"), 10), "a line without its end");
            Eq(null, Logic.ReadLine(bytes("abcdefghijkl\n"), 10), "a line that is too long");
        }

        static void Templates()
        {
            var filled = Logic.Fill("{\"Path\": \"{{disk}}\"}", new Dictionary<string, string> { { "disk", "C:\\a\\\"b\".vhdx" } });
            Eq("{\"Path\": \"C:\\\\a\\\\\\\"b\\\".vhdx\"}", filled, "a path is escaped for JSON");
            Throws(() => Logic.Fill("{{disk}}", new Dictionary<string, string>()), "a value that is missing");

            Eq("D:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;" + Sid + ")", Logic.SocketRights(Sid), "who may use the sockets");
            Eq("D:P(A;;FA;;;SY)(A;;FA;;;BA)", Logic.SocketRights(null), "no account named yet");
            Throws(() => Logic.SocketRights("WD"), "a group by its short name");
            Throws(() => Logic.SocketRights("S-1-1-0"), "everyone");
            Throws(() => Logic.SocketRights(Sid + ")(A;;FA;;;WD"), "more rules smuggled in");
        }

        static void Requests()
        {
            var id = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";
            Eq("ping", Logic.ParseRequest("ping").Verb, "ping");
            Eq("count", Logic.ParseRequest("count").Verb, "count");
            Eq("uefi", Logic.ParseRequest("create uefi").Argument, "create with UEFI");
            Eq("kernel", Logic.ParseRequest("create kernel").Argument, "create with the kernel");
            foreach (var verb in new[] { "start", "stop", "info" })
                Eq(id, Logic.ParseRequest(verb + " " + id).Argument, verb + " with an id");
            foreach (var bad in new[] { "", "create", "create C:\\x.vhdx", "create uefi C:\\x", "create {\"Owner\":\"x\"}", "start", "start ..", "start " + id + " x",
                "stop *", "run cmd", "ping x", "create  uefi", new string('a', 4000) })
                Eq(null, Logic.ParseRequest(bad), "refused: " + (bad.Length > 40 ? bad.Substring(0, 40) : bad));
        }

        static void Disks()
        {
            var image = new byte[3 << 20];
            image[0] = 7;
            var written = new System.IO.MemoryStream();
            Logic.WriteVhd(new System.IO.MemoryStream(image), written, new Guid("3f2504e0-4f89-11d3-9a0c-0305e82c3301"));
            var vhd = written.ToArray();
            Eq(image.Length + 512, vhd.Length, "every byte is written, the empty ones too, and the footer after them");
            Eq((byte)7, vhd[0], "the first byte");
            Eq("conectix", Encoding.ASCII.GetString(vhd, image.Length, 8), "the footer");
            var f = Logic.VhdFooter(3L << 30, new Guid("3f2504e0-4f89-11d3-9a0c-0305e82c3301"));
            Eq(512, f.Length, "footer length");
            Eq("conectix", Encoding.ASCII.GetString(f, 0, 8), "cookie");
            Eq(2u, Be32(f, 8), "features");
            Eq(0x00010000u, Be32(f, 12), "version");
            Eq(-1L, Be64(f, 16), "no dynamic header");
            Eq(3L << 30, Be64(f, 40), "original size");
            Eq(3L << 30, Be64(f, 48), "current size");
            Eq(6241, f[56] << 8 | f[57], "cylinders");
            Eq(16, (int)f[58], "heads");
            Eq(63, (int)f[59], "sectors");
            Eq(2u, Be32(f, 60), "a fixed disk");
            uint sum = 0;
            for (int i = 0; i < 512; i++) if (i < 64 || i >= 68) sum += f[i];
            Eq(~sum, Be32(f, 64), "checksum");
            var small = Logic.VhdFooter(1 << 20, Guid.Empty);
            Eq(30, small[56] << 8 | small[57], "cylinders of 1 MiB");
            Eq(4, (int)small[58], "heads of 1 MiB");
            Eq(17, (int)small[59], "sectors of 1 MiB");
            Throws(() => Logic.VhdFooter(1000, Guid.Empty), "a size that is no whole sector");

            var d = Logic.NumberDisk(N);
            Eq((4 << 20) + 512, d.Length, "number disk length: Windows takes nothing under 3 MB");
            Eq("HDTRIAL1 " + N + "\n", Encoding.ASCII.GetString(d, 0, 42), "the mark and the number");
            Eq("conectix", Encoding.ASCII.GetString(d, 4 << 20, 8), "footer at the end");
            Eq((long)(4 << 20), Be64(d, (4 << 20) + 48), "size in the footer");
        }

        // A disk with a partition table and no file system: enough for the table. The file system is tried on a real image, see test/logic.sh.
        static void Partitions()
        {
            var disk = new byte[64 * 512];
            Encoding.ASCII.GetBytes("EFI PART").CopyTo(disk, 512);
            BitConverter.GetBytes(2L).CopyTo(disk, 512 + 72);
            BitConverter.GetBytes(4).CopyTo(disk, 512 + 80);
            BitConverter.GetBytes(128).CopyTo(disk, 512 + 84);
            var part = new Guid("11112222-3333-4444-5555-666677778888");
            Guid.NewGuid().ToByteArray().CopyTo(disk, 1024);
            part.ToByteArray().CopyTo(disk, 1024 + 16);
            BitConverter.GetBytes(40L).CopyTo(disk, 1024 + 32);
            var list = Ext4.Partitions(new MemoryStream(disk));
            Eq(1, list.Count, "empty entries are left out");
            Eq(40L * 512, list[0].Offset, "start of the partition");
            Eq("11112222-3333-4444-5555-666677778888", list[0].PartUuid, "PARTUUID");
            Throws(() => Ext4.Partitions(new MemoryStream(new byte[4096])), "no partition table");
        }

        // Where the fields of the structures for Windows lie, as the C headers put them. A wrong place would hand Windows garbage.
        static void Layouts()
        {
            Func<string, int> at = field => (int)System.Runtime.InteropServices.Marshal.OffsetOf(typeof(Native.DiskParameters), field);
            var names = new[] { "UniqueId", "MaximumSize", "BlockSizeInBytes", "ParentPath", "SourcePath", "OpenFlags", "ParentType", "SourceType", "ResiliencyId" };
            var want = new[] { 8, 24, 32, 48, 56, 64, 68, 88, 108 };
            for (int i = 0; i < names.Length; i++) Eq(want[i], at(names[i]), "offset of " + names[i]);
            var ids = Logic.HvIds(new Guid("11112222-3333-4444-5555-666677778888"), Logic.ServiceId(5001));
            Eq(32, ids.Length, "two ids in a Hyper-V socket address");
            Eq(0x22, (int)ids[0], "first byte of the VM id");
            Eq(0x89, (int)ids[16], "first byte of the service id");
        }

        static void Classification()
        {
            Func<int, string, string> c = (hr, console) => Logic.Classify(hr, console);
            Eq(unchecked((int)0x80070005), Logic.HResult(5), "a Win32 error as HRESULT");
            Eq(unchecked((int)0xC03A001A), Logic.HResult(unchecked((int)0xC03A001A)), "a disk error is one already");
            Eq(0, Logic.HResult(0), "no error");
            Eq("rights", c(unchecked((int)0x80070005), ""), "access denied");
            Eq("rights", c(unchecked((int)0x8037011B), ""), "HCS access denied");
            Eq("rights", c(unchecked((int)0x8007271D), ""), "socket access denied");
            Eq("windows-feature", c(unchecked((int)0x80370102), ""), "Hyper-V not installed");
            Eq("windows-feature", c(unchecked((int)0x80370114), ""), "service not available");
            Eq("configuration", c(unchecked((int)0x8037010D), ""), "invalid JSON");
            Eq("configuration", c(unchecked((int)0x80070057), ""), "invalid argument");
            Eq("unknown", c(unchecked((int)0x80004005), ""), "a code that says nothing");
            Eq("unknown", c(0, ""), "nothing on the serial port proves nothing");
            Eq("boot", c(0, "BdsDxe: No bootable option or device was found."), "the firmware found nothing to start");
            // Third check: one entry that failed says nothing, the firmware tries the next.
            Eq("unknown", c(0, "BdsDxe: failed to load Boot0001"), "one boot entry failed");
            Eq("unknown", c(0, "BdsDxe: loading Boot0001"), "the firmware was still at it");
            const string up = "[    0.000000] Linux version 6.12\n";
            Eq("driver-storage", c(0, up + "ALERT!  PARTUUID=1 does not exist.  Dropping to a shell!\n(initramfs) "), "root disk not found");
            Eq("driver-storage", c(0, up + "HDTRIAL start\nHDTRIAL no-number-disk"), "second disk not found");
            Eq("driver-socket", c(0, up + "HDTRIAL start\nHDTRIAL modprobe hv_sock exit=1\n"), "no socket driver");
            const string loaded = "Linux version\nHDTRIAL start\nHDTRIAL modprobe hv_sock exit=0\n";
            Eq("driver-socket", c(0, loaded + "HDTRIAL connect-failed port=5001 errno=19\r\n"), "loaded, but no transport behind it");
            Eq("driver-socket", c(0, loaded + "HDTRIAL connect-failed port=5001 errno=97\r\n"), "no socket family");
            Eq("channel", c(0, loaded + "HDTRIAL connect-failed port=5001 errno=110\r\n"), "the host did not answer");
            Eq("channel", c(0, loaded + "HDTRIAL connect-failed port=5001 errno=None\r\n"), "the connect timed out");
            Eq("channel", c(0, loaded + "HDTRIAL reply port=5001 wrong"), "the answer was not right");
            Eq("guest", c(0, up + "[    2.0] systemd[1]: started"), "the program did not run");
            Eq("rights", c(unchecked((int)0x80070005), "Linux version"), "an error code wins over the console");

            foreach (var yes in new[] { "boot", "unknown", "configuration", "driver-storage" }) Eq(true, Logic.TryKernel(yes), "the kernel start may tell more: " + yes);
            foreach (var no in new[] { "rights", "windows-feature", "driver-socket", "channel", "guest" }) Eq(false, Logic.TryKernel(no), "the kernel start cannot help: " + no);

            Eq(true, Logic.Graceful("{\"Status\":0,\"ExitType\":\"GracefulExit\"}"), "shut down by itself");
            Eq(false, Logic.Graceful("{\"Status\":0,\"ExitType\":\"UnexpectedExit\"}"), "a crash");
            Eq(false, Logic.Graceful("{\"Status\":-2143878895,\"ExitType\":\"GracefulExit\"}"), "with an error");
            Eq(false, Logic.Graceful("{\"Status\":0,\"ExitType\":\"ForcedExit\"}"), "ended from outside");
            Eq(false, Logic.Graceful(""), "no document");
        }

        static void Journals()
        {
            var j = Journal.Read("trial " + N + "\nfeature-before disabled\nfeature-enable\nvm 3f2504e0-4f89-11d3-9a0c-0305e82c3301\naccount\nservice\n");
            Eq(N, j.Trial, "the trial");
            Eq("disabled", j.FeatureBefore, "the feature before");
            Eq(true, j.FeatureEnable && j.Account && j.Service, "what was meant to be made");
            Eq(1, j.Vms.Count, "the VM");
            // Finding 1 and 2: a journal that is not whole allows no change at all.
            Throws(() => Journal.Read(Head + "account\nvm 3f2504e0"), "a line that was cut off");
            Throws(() => Journal.Read(Head + "acc"), "an entry that was cut off");
            Throws(() => Journal.Read(Head + "something\n"), "a line that is no entry");
            Throws(() => Journal.Read(Head + "vm 3f25\n"), "a VM without its id");
            Throws(() => Journal.Read("account\ntrial " + N + "\n"), "the trial comes first");
            // Third check: without the first state of the feature the journal is not whole.
            Throws(() => Journal.Read("trial " + N + "\naccount\n"), "the first state of the feature is missing");
            // Finding 2: the first state of the feature stays, and a switch-on that failed is not the trial's.
            Eq("enabled", Journal.Read("trial " + N + "\nfeature-before enabled\nfeature-before disabled\n").FeatureBefore, "the first state of the feature");
            Eq("leave", Logic.FeatureUndo(Journal.Read(Head + "feature-enable\nfeature-failed\n"), "enabled", "b2"), "a switch-on that failed");
            Eq("disable", Logic.FeatureUndo(Journal.Read(Head + "feature-enable\nfeature-failed\nfeature-enable\n"), "enabled", "b2"), "a second one that worked");
            Eq(Sid, Journal.Read(Head + "account\naccount-sid " + Sid + "\n").AccountSid, "the account that was made");
            Throws(() => Journal.Read(Head + "account-sid S-1-1-0\n"), "no group is taken for the account");
            var empty = Journal.Read(Head);
            Eq(false, empty.FeatureEnable || empty.Account || empty.Service, "nothing made yet");
            Eq("hdtrial-" + N, j.Owner, "the owner the VMs carry");
            Throws(() => Journal.Read(""), "no trial, nothing to put back");
            Throws(() => Journal.Read("trial ..\\x\n"), "a trial that is no number");

            Func<string, string, string> undo = (lines, now) => Logic.FeatureUndo(Journal.Read("trial " + N + "\n" + lines), now, "b2");
            const string on = "feature-before disabled\nfeature-enable\n";
            Eq("disable", undo(on, "enabled"), "turned on by the trial");
            Eq("disable", undo(on, "enable-pending"), "turned on, not restarted yet");
            Eq("restart", undo(on, "disable-pending"), "turned off, not restarted yet");
            Eq("done", undo(on, "disabled"), "off again");
            Eq("unclear", undo(on, "unknown"), "DISM gave no answer");
            Eq("leave", undo("feature-before enabled\n", "enabled"), "it was on before");
            Eq("leave", undo("feature-before disabled\n", "enabled"), "somebody else turned it on");

            var exe = "C:\\Program Files\\hdtrial\\bin\\hdtrial.exe";
            Eq("\"" + exe + "\" dienst", Logic.ServiceCommand(exe), "what the service runs");
            Eq(true, Logic.ServiceOurs(Logic.ServiceCommand(exe).ToUpperInvariant(), exe), "our service");
            Eq(false, Logic.ServiceOurs("\"C:\\Other\\hdtrial.exe\" dienst", exe), "another program of the same name");
            Eq(false, Logic.ServiceOurs(null, exe), "no service");

            Eq("ja", Logic.KillAnswer(true, true, 0), "ran, gone, no file left");
            Eq("nein", Logic.KillAnswer(true, true, 2), "files left");
            Eq("nein", Logic.KillAnswer(true, false, 0), "the VM is still there");
            Eq("unbekannt", Logic.KillAnswer(false, true, 0), "it was not running before");
            Eq("unbekannt", Logic.KillAnswer(true, null, 0), "the list could not be read");
            Eq("unbekannt", Logic.KillAnswer(true, true, -1), "the files could not be counted");
        }

        // Finding 2: no line is put behind a torn one, and a broken journal allows nothing.
        static void JournalFile()
        {
            var file = Path.Combine(Path.GetTempPath(), "hdtrial-journal-" + Guid.NewGuid().ToString("N"));
            try
            {
                Eq(null, Journal.Load(file), "no journal");
                Throws(() => Journal.Append(file, "account"), "nothing is noted before the trial has begun");
                Journal.Append(file, "trial " + N + "\nfeature-before disabled");
                Journal.Append(file, "account");
                Eq(true, Journal.Load(file).Account, "what was noted");
                Throws(() => Journal.Append(file, "vm 12"), "a line that the journal could not be read with");
                File.AppendAllText(file, "account");
                var torn = File.ReadAllText(file);
                Throws(() => Journal.Append(file, "service"), "nothing behind a line without its end");
                Eq(torn, File.ReadAllText(file), "the file is left as it is");
                Eq(null, Journal.Load(file), "a torn journal is none");
            }
            finally { File.Delete(file); }
        }

        // Finding 3: the account and the service.
        static void Accounts()
        {
            var j = Journal.Read(Head + "account\naccount-sid " + Sid + "\n");
            var fresh = Journal.Read(Head + "account\n");
            var comment = "hdtrial " + N;
            Eq(true, Logic.AccountOurs(j, Sid, comment), "the account the trial made");
            Eq(false, Logic.AccountOurs(j, Sid.Replace("1001", "1002"), comment), "another account with the same comment");
            Eq(true, Logic.AccountOurs(fresh, Sid, comment), "no SID noted yet: the comment with the trial's number");
            Eq(false, Logic.AccountOurs(fresh, Sid, "x"), "somebody's own hdtest");
            Eq(false, Logic.AccountOurs(Journal.Read(Head), Sid, comment), "the trial made none");
            int joined = 0;
            Func<int> join = () => { joined++; return 0; };
            Eq(0, Logic.AccountSteps(false, () => 0, join), "made and joined");
            Eq(0, Logic.AccountSteps(true, () => 5, join), "there already: not made again, but joined");
            Eq(2, joined, "the group membership is finished on a second try too");
            Eq(5, Logic.AccountSteps(false, () => 5, join), "not made");
            Eq(2, joined, "then nothing to join");
            Eq(true, Logic.Up(0, true), "started and running");
            Eq(true, Logic.Up(1056, true), "ran already");
            Eq(false, Logic.Up(0, false), "the start was taken, but it does not run");
            Eq(false, Logic.Up(1053, false), "it did not start");
            // Third check: a try that was broken off saw no end of the VM, so what did not come proves nothing.
            Eq("unbekannt", Logic.RunAnswer(false, false, Outcome.Broken("helper-silent", 0, true, "HDTRIAL start\n", "").Category), "broken off while the guest was at it");
        }

        // Third check, the feature: where DISM and the state disagree, nothing is settled before a restart.
        static void Switches()
        {
            Eq("done", Logic.Switched(0, "enabled", true), "on");
            Eq("done", Logic.Switched(3010, "enable-pending", true), "on after a restart");
            Eq("failed", Logic.Switched(50, "disabled", true), "DISM failed and the feature is off");
            Eq("open", Logic.Switched(0, "disabled", true), "done, says DISM; off, says the state");
            Eq("open", Logic.Switched(1, "enabled", true), "an error, but on");
            Eq("open", Logic.Switched(1, "enable-pending", true), "an error, but coming");
            Eq("open", Logic.Switched(0, "unknown", true), "the state cannot be read");
            Eq("open", Logic.Switched(87, "unknown", true), "neither says anything for sure");
            Eq("done", Logic.Switched(0, "disabled", false), "off");
            Eq("done", Logic.Switched(3010, "disable-pending", false), "off after a restart");
            Eq("failed", Logic.Switched(50, "enabled", false), "still on");
            Eq("open", Logic.Switched(50, "disabled", false), "an error, but off");
            Eq("open", Logic.Switched(0, "enabled", false), "done, says DISM; on, says the state");

            var open = Journal.Read(Head + "feature-enable\nfeature-open 20270102083000.500000+060\n");
            foreach (var state in new[] { "enabled", "disabled", "unknown" })
                Eq("restart", Logic.FeatureUndo(open, state, "20270102083000.500000+060"), "open and no restart since: " + state);
            Eq("disable", Logic.FeatureUndo(open, "enabled", "20270102090000.500000+060"), "after a restart the state says: on");
            Eq("done", Logic.FeatureUndo(open, "disabled", "20270102090000.500000+060"), "after a restart: off");
            Eq("unclear", Logic.FeatureUndo(open, "unknown", "20270102090000.500000+060"), "still not to be read: kept");
            var again = Journal.Read(Head + "feature-enable\nfeature-open b1\nfeature-enable\nfeature-failed\n");
            Eq("disable", Logic.FeatureUndo(again, "enabled", "b2"), "a later failed try does not settle an open one");
        }

        // Third check: the end of waiting is not the end of the VM.
        static void Waiting()
        {
            const string at = "Linux version\nHDTRIAL start\nHDTRIAL modprobe hv_sock exit=0\n";
            Eq("timeout", Logic.Unconfirmed(0, false, at), "the guest still runs");
            Eq("channel", Logic.Unconfirmed(0, true, at), "the VM ended without a message");
            Eq("timeout", Logic.Unconfirmed(0, false, "Linux version\n"), "Linux still starts");
            Eq("guest", Logic.Unconfirmed(0, true, "Linux version\n"), "Linux ended without the guest");
            Eq("channel", Logic.Unconfirmed(0, false, at + "HDTRIAL connect-failed port=5001 errno=110\n"), "the guest said that it failed");
            Eq("channel", Logic.Unconfirmed(0, false, at + "HDTRIAL reply port=5001 wrong\n"), "the guest said that the answer was wrong");
            Eq("timeout", Logic.Unconfirmed(0, false, at + "HDTRIAL reply port=5001 ok\n"), "one channel done, the other still open");
            Eq("driver-socket", Logic.Unconfirmed(0, false, "HDTRIAL start\nHDTRIAL modprobe hv_sock exit=1\n"), "the guest said that the driver did not load");
            Eq("unbekannt", Logic.ChannelAnswer(false, "timeout"), "a time-out answers nothing");
            Eq("unbekannt", Logic.RunAnswer(false, false, "timeout"), "in a series neither");
            Eq("unbekannt", Logic.StartAnswer(false, false, "timeout"), "nor for the start");
            Eq("create-timeout", Logic.WaitStep("create", unchecked((int)0x80370118)), "HCS says that the wait ran out");
            Eq("start-timeout", Logic.WaitStep("start", unchecked((int)0x80370117)), "HCS says that it is still running");
            Eq("create", Logic.WaitStep("create", unchecked((int)0x8037010D)), "Windows says that it failed");
        }

        // Finding 4: only what was proven is a "nein".
        static void Answers()
        {
            var denied = unchecked((int)0x80070005);
            var o = Outcome.Broken("create", denied, false, "console", "raw");
            Eq("rights", o.Category, "a try that was broken off says why");
            Eq("console|raw", o.Console + "|" + o.Raw, "and keeps what was said");
            Eq(false, o.Ok, "it is not ok");
            Eq(true, o.Refused, "Windows did not create the VM");
            Eq(true, Outcome.Broken("start", denied, false, "", "").Refused, "Windows did not start it");
            Eq(false, Outcome.Broken("create", denied, true, "", "").Refused, "it had started");
            foreach (var step in new[] { "copy-disk", "grant", "listen", "helper-silent", "create-timeout", "properties" })
                Eq(false, Outcome.Broken(step, denied, false, "", "").Refused, "no proven failed start: " + step);

            Eq("ja", Logic.StartAnswer(true, false, "ok"), "the guest said something");
            Eq("nein", Logic.StartAnswer(false, true, "rights"), "Windows refused");
            Eq("nein", Logic.StartAnswer(false, false, "boot"), "the firmware could not");
            Eq("nein", Logic.StartAnswer(true, false, "network-card-present"), "it had a network card");
            foreach (var unclear in new[] { "unknown", "configuration", "guest", "channel", "rights" })
                Eq("unbekannt", Logic.StartAnswer(false, false, unclear), "not proven: " + unclear);
            Eq("ja", Logic.ChannelAnswer(true, "ok"), "confirmed");
            foreach (var no in new[] { "mixed-channels", "driver-socket", "channel" }) Eq("nein", Logic.ChannelAnswer(false, no), no);
            foreach (var unclear in new[] { "rights", "unknown", "boot" }) Eq("unbekannt", Logic.ChannelAnswer(false, unclear), unclear);
            Eq("ja", Logic.RightsAnswer(true, "ok"), "it worked without rights");
            Eq("nein", Logic.RightsAnswer(false, "rights"), "refused for lack of rights");
            Eq("unbekannt", Logic.RightsAnswer(false, "unknown"), "something else");

            Eq("ja", Logic.RunAnswer(true, false, "ok"), "one start of the series");
            Eq("nein", Logic.RunAnswer(false, true, "configuration"), "refused");
            foreach (var no in new[] { "boot", "driver-socket", "driver-storage", "channel", "guest", "mixed-channels", "network-card-present" })
                Eq("nein", Logic.RunAnswer(false, false, no), "it ran and did not deliver: " + no);
            foreach (var unclear in new[] { "unknown", "rights", "configuration", "windows-feature" })
                Eq("unbekannt", Logic.RunAnswer(false, false, unclear), "broken off: " + unclear);

            Eq("ja", Logic.Either("nein", "ja"), "one way of starting is enough");
            Eq("nein", Logic.Either("nein", "nein"), "both failed");
            Eq("unbekannt", Logic.Either("nein", "unbekannt"), "the other may have worked");
            Eq("antwort frage1=ja startweg=kernel", Logic.AnswerLine("frage1", "ja", "kernel"), "the way of starting is named");
        }

        // Finding 5: nobody waits for ever.
        static void Limits()
        {
            long now = 0;
            int runs;
            Eq("ja", Logic.Series(20, 900000, () => now, i => { now += 30000; return "ja"; }, out runs), "twenty in time");
            Eq(20, runs, "all twenty");
            now = 0;
            Eq("unbekannt", Logic.Series(20, 900000, () => now, i => { now += 120000; return "unbekannt"; }, out runs), "time-outs");
            Eq(8, runs, "no start after the limit");
            now = 0;
            Eq("unbekannt", Logic.Series(20, 900000, () => now, i => { now += 60000; return "ja"; }, out runs), "all good, but not twenty of them");
            now = 0;
            Eq("nein", Logic.Series(20, 900000, () => now, i => { now += 60000; return i == 2 ? "nein" : "ja"; }, out runs), "one proven failure");

            var text = "ping\n";
            int at = 0;
            var given = new List<int>();
            Func<int, int> slow = left => { given.Add(left); now += 1000; return at < text.Length ? text[at++] : -1; };
            now = 0;
            Eq("ping", Logic.ReadLine(Logic.Within(slow, 10000, () => now), 100), "a message in time");
            Eq("10000,9000,8000,7000,6000", string.Join(",", given.Select(g => g.ToString()).ToArray()), "each read gets what is left of the whole");
            now = 0;
            at = 0;
            Eq(null, Logic.ReadLine(Logic.Within(slow, 3000, () => now), 100), "a byte at a time does not hold it for ever");
        }

        // Finding 1: step 9 removes what the trial made, and keeps what it needs to be run again.
        static void Removal()
        {
            var home = Path.Combine(Path.GetTempPath(), "hdtrial-home-" + Guid.NewGuid().ToString("N"));
            try
            {
                foreach (var file in new[] { "bin/hdtrial.exe", "zustand.txt", "ergebnis.txt", "roh.txt", "9-zurueck.cmd", "seed.iso", "ANLEITUNG.md", "0-einrichten.cmd",
                    "7-helfer-abbruch.cmd", "disk/base.vhdx", "disk/dl/x.tar.xz.part", "copies/a.vhdx", "src/A.cs", "config/vm-uefi.json", "mine.txt", "own/file" })
                {
                    var path = Path.Combine(home, file.Replace('/', Path.DirectorySeparatorChar));
                    Directory.CreateDirectory(Path.GetDirectoryName(path));
                    File.WriteAllText(path, "x");
                }
                Eq(0, Logic.RemoveOwn(home).Count, "all of the trial's files are gone");
                var rest = Directory.GetFiles(home, "*", SearchOption.AllDirectories).Select(f => f.Substring(home.Length + 1).Replace('\\', '/')).OrderBy(f => f, StringComparer.Ordinal);
                Eq("9-zurueck.cmd|bin/hdtrial.exe|ergebnis.txt|mine.txt|own/file|roh.txt|zustand.txt", string.Join("|", rest.ToArray()), "what 9 still needs, and what the trial did not make");
                Eq(false, Directory.Exists(Path.Combine(home, "disk")), "the folders too");
            }
            finally { Directory.Delete(home, true); }
        }

        static void Results()
        {
            Eq("24H2", Logic.Word("24H2"), "a short word from Windows");
            Eq("6.12.123+deb13-amd64", Logic.Word("6.12.123+deb13-amd64"), "a kernel version");
            foreach (var bad in new[] { null, "", "two words", "C:\\x", "a=b", "x\ny", new string('a', 41) })
                Eq("-", Logic.Word(bad), "not a word: " + bad);
            Eq("-", Logic.Number(null), "a number that is missing is not nought");
            Eq("0", Logic.Number(0L), "nought is nought");
            Eq("-", Logic.Mb(-1), "no memory figure");
            Eq("-", Logic.Mb(0), "the compute service answers nought for what it does not measure on a VM");
            Eq("3", Logic.Mb(3 << 20), "bytes as MB");
            Eq("-", Logic.Firmware("False", "True"), "with a hypervisor running Windows does not tell what the firmware allows");
            Eq("False", Logic.Firmware("False", "False"), "without one it does");

            Eq("enabled", Logic.FeatureState("Feature Name : VirtualMachinePlatform\r\nState : Enabled\r\n"), "on");
            Eq("disabled", Logic.FeatureState("State : Disabled\r\n"), "off");
            Eq("enable-pending", Logic.FeatureState("State : Enable Pending\r\n"), "on after the restart");
            Eq("unknown", Logic.FeatureState("Error: 740"), "no answer");

            var json = "[{\"Id\":\"ab\",\"Owner\":\"hdtrial\",\"RuntimeId\":\"3f25\",\"Memory\":{\"AssignedMemory\": 12}}]";
            Eq("3f25", Logic.JsonString(json, "RuntimeId"), "a text from the answer");
            Eq(null, Logic.JsonString(json, "Missing"), "a field that is not there");
            Eq(12L, Logic.JsonNumber(json, "AssignedMemory"), "a number");
            Eq(2, Logic.Ids("[{\"Id\":\"a\",\"Owner\":\"hdtrial\"},{\"Id\":\"b\",\"Owner\":\"WSL\",\"x\":{\"y\":\"}\"}},{\"Owner\":\"hdtrial\",\"Id\":\"c\"}]", "hdtrial").Count, "only our VMs");

            Eq("n=4 kleinste=1 mitte=3 groesste=10", Logic.Spread(new List<long> { 10, 1, 4, 2 }), "spread of the times");
            Eq("n=0", Logic.Spread(new List<long>()), "no times");
        }
    }
}
