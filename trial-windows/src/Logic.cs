// What the trial decides and computes without Windows: messages, permissions, disks, the journal and what a failure means.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

namespace HdTrial
{
    class Hello
    {
        public int Port;
        public string Nonce, Interfaces, Modules;
        public long TotalKb, AvailableKb, UptimeMs;
    }

    class Request
    {
        public string Verb, Argument;
    }

    // What the trial wrote down before it changed anything. Putting back touches only what is in here.
    class Journal
    {
        public string Trial, FeatureBefore, AccountSid;
        public bool FeatureEnable, Account, Service;            // meant to be made: written before the change
        public readonly List<string> Vms = new List<string>();

        public string Owner { get { return Logic.Owner + "-" + Trial; } }       // what this trial's VMs carry

        // One entry per line. A line without its end was cut off while it was written: the change it names never began.
        public static Journal Read(string text)
        {
            var j = new Journal();
            var lines = text.Split('\n');
            for (int i = 0; i < lines.Length - 1; i++)
            {
                var p = lines[i].TrimEnd('\r').Split(' ');
                var value = p.Length > 1 ? p[1] : "";
                Guid id;
                if (p[0] == "trial" && Regex.IsMatch(value, "^[0-9a-f]{32}$")) j.Trial = value;
                else if (p[0] == "feature-before") j.FeatureBefore = value;
                else if (p[0] == "feature-enable") j.FeatureEnable = true;
                else if (p[0] == "account") j.Account = true;
                else if (p[0] == "account-sid" && Logic.Person(value)) j.AccountSid = value;
                else if (p[0] == "service") j.Service = true;
                else if (p[0] == "vm" && Guid.TryParseExact(value, "D", out id)) j.Vms.Add(value);
            }
            if (j.Trial == null) throw new InvalidDataException("no journal of a trial");
            return j;
        }
    }

    static class Logic
    {
        public const string Owner = "hdtrial";
        public static readonly int[] Ports = { 5001, 5002 };        // the two channels the product uses, see guest/guest.py

        // The Hyper-V socket service that Linux offers as the AF_VSOCK port.
        public static Guid ServiceId(int port) { return new Guid(port.ToString("x8") + "-facb-11e6-bd58-64006a7986d3"); }

        // The part of SOCKADDR_HV after family and reserved: the VM, then the service.
        public static byte[] HvIds(Guid vm, Guid service) { return vm.ToByteArray().Concat(service.ToByteArray()).ToArray(); }

        static readonly Regex HelloLine = new Regex(@"^HELLO (\d{1,5}) ([0-9a-f]{32}) ([\w.,-]{1,200}) (\d{1,12}) (\d{1,12}) (\d{1,12}) ([\w.,-]{1,200})$");

        public static Hello ParseHello(string line)
        {
            var m = line == null ? Match.Empty : HelloLine.Match(line);
            if (!m.Success) return null;
            Func<int, string> at = i => m.Groups[i].Value;
            return new Hello { Port = int.Parse(at(1)), Nonce = at(2), Interfaces = at(3), TotalKb = long.Parse(at(4)), AvailableKb = long.Parse(at(5)), UptimeMs = long.Parse(at(6)), Modules = at(7) };
        }

        public static string Reply(string nonce) { return "OK " + nonce + "\n"; }
        public static string Done(int port, string nonce) { return "DONE " + port + " " + nonce; }

        // Null if the message belongs to this VM and this channel.
        public static string Mixed(Hello h, int port, string nonce)
        {
            if (h.Nonce != nonce) return "other-vm";
            return h.Port == port ? null : "wrong-port";
        }

        // One channel from its first line to the guest's confirmation. Only a confirmed message counts:
        // that the host sent an answer says nothing about whether it arrived.
        public static Hello Converse(Func<string> readLine, Action<string> write, int port, string nonce, out string mixed)
        {
            mixed = null;
            var hello = ParseHello(readLine());
            if (hello == null) return null;
            mixed = Mixed(hello, port, nonce);
            if (mixed != null) return null;
            write(Reply(nonce));
            return readLine() == Done(port, nonce) ? hello : null;
        }

        // A line with its end, or null. A byte of -1 is the end of the stream.
        public static string ReadLine(Func<int> readByte, int most)
        {
            var line = new StringBuilder();
            for (int b; line.Length <= most && (b = readByte()) >= 0; )
            {
                if (b == '\n') return line.ToString();
                line.Append((char)b);
            }
            return null;
        }

        public static bool OnlyLoopback(Hello h) { return h.Interfaces == "lo"; }

        public static string Fill(string template, IDictionary<string, string> values)
        {
            return Regex.Replace(template, @"\{\{(\w+)\}\}", m => Escape(values[m.Groups[1].Value]));
        }

        static string Escape(string s)
        {
            var o = new StringBuilder();
            foreach (var c in s)
                if (c == '"' || c == '\\') o.Append('\\').Append(c);
                else if (c < ' ') o.Append("\\u").Append(((int)c).ToString("x4"));
                else o.Append(c);
            return o.ToString();
        }

        public static bool Person(string sid) { return Regex.IsMatch(sid, @"^S-1-(5-21|12-1)(-\d{1,10}){4}$"); }

        // Who may listen on and connect to the Hyper-V sockets of a VM: SYSTEM, administrators and the account named for the trial.
        public static string SocketRights(string sid)
        {
            const string admins = "D:P(A;;FA;;;SY)(A;;FA;;;BA)";
            if (sid == null) return admins;
            if (!Person(sid)) throw new ArgumentException("not the account of a person");
            return admins + "(A;;FA;;;" + sid + ")";
        }

        // The only things the helper does on request. No paths and no VM description come in from outside.
        public static Request ParseRequest(string line)
        {
            if (line == null || line.Length > 100) return null;
            var p = line.Split(' ');
            Guid id;
            if (p.Length == 1 && (p[0] == "ping" || p[0] == "count")) return new Request { Verb = p[0] };
            if (p.Length != 2) return null;
            if (p[0] == "create" && (p[1] == "uefi" || p[1] == "kernel")) return new Request { Verb = p[0], Argument = p[1] };
            if ((p[0] == "start" || p[0] == "stop" || p[0] == "info") && Guid.TryParseExact(p[1], "D", out id)) return new Request { Verb = p[0], Argument = p[1] };
            return null;
        }

        static void Big(byte[] to, int at, ulong value, int bytes)
        {
            for (int i = 0; i < bytes; i++) to[at + i] = (byte)(value >> 8 * (bytes - 1 - i));
        }

        // The last 512 bytes that turn a raw disk into a fixed VHD, which Windows reads and converts.
        // A Windows error number as HRESULT. The virtual disk functions also answer with codes that are HRESULTs already.
        public static int HResult(int error) { return error <= 0 ? error : unchecked((int)0x80070000) | (error & 0xFFFF); }

        // Writes the raw image into a new file with the footer behind it. Every byte, the empty ones too: tar unpacks the
        // image with holes, and Windows converts no sparse file.
        public static void WriteVhd(Stream raw, Stream vhd, Guid id)
        {
            var buffer = new byte[1 << 20];
            long size = 0;
            for (int n; (n = raw.Read(buffer, 0, buffer.Length)) > 0; size += n) vhd.Write(buffer, 0, n);
            var footer = VhdFooter(size, id);
            vhd.Write(footer, 0, footer.Length);
        }

        public static byte[] VhdFooter(long size, Guid id)
        {
            if (size <= 0 || size % 512 != 0) throw new ArgumentException("not a whole number of sectors");
            var f = new byte[512];
            Encoding.ASCII.GetBytes("conectix").CopyTo(f, 0);
            Big(f, 8, 2, 4);
            Big(f, 12, 0x00010000, 4);
            Big(f, 16, ulong.MaxValue, 8);
            Encoding.ASCII.GetBytes("hdtr").CopyTo(f, 28);
            Big(f, 32, 0x00010000, 4);
            Big(f, 36, 0x5769326B, 4);
            Big(f, 40, (ulong)size, 8);
            Big(f, 48, (ulong)size, 8);
            long sectors = Math.Min(size / 512, 65535L * 16 * 255), spt, heads, cth;      // the VHD specification's geometry
            if (sectors >= 65535L * 16 * 63) { spt = 255; heads = 16; cth = sectors / spt; }
            else
            {
                spt = 17; cth = sectors / spt; heads = Math.Max((cth + 1023) / 1024, 4);
                if (cth >= heads * 1024 || heads > 16) { spt = 31; heads = 16; cth = sectors / spt; }
                if (cth >= heads * 1024) { spt = 63; heads = 16; cth = sectors / spt; }
            }
            Big(f, 56, (ulong)(cth / heads), 2);
            f[58] = (byte)heads;
            f[59] = (byte)spt;
            Big(f, 60, 2, 4);
            id.ToByteArray().CopyTo(f, 68);
            Big(f, 64, ~(uint)f.Sum(b => (long)b), 4);
            return f;
        }

        // A small disk that tells a VM its number, so that a channel that reaches the wrong VM shows. Windows takes no disk under 3 MB.
        public static byte[] NumberDisk(string nonce)
        {
            const int size = 4 << 20;
            var d = new byte[size + 512];
            Encoding.ASCII.GetBytes("HDTRIAL1 " + nonce + "\n").CopyTo(d, 0);
            VhdFooter(size, Guid.NewGuid()).CopyTo(d, size);
            return d;
        }

        // One word for what went wrong: rights, Windows feature, VM description, boot, driver, channel or the guest.
        // "unknown" where nothing shows which of them it was.
        public static string Classify(int hr, string console)
        {
            switch ((uint)hr)
            {
                case 0x80070005: case 0x8037011B: case 0x8007271D: return "rights";
                case 0x80370102: case 0x80370114: return "windows-feature";
                case 0x8037010D: case 0x80070057: return "configuration";
            }
            Func<string, bool> has = s => console.IndexOf(s, StringComparison.Ordinal) >= 0;
            // No driver: it did not load, or there is no transport (ENODEV, EAFNOSUPPORT). Any other failed connect is the channel.
            if (has("HDTRIAL modprobe hv_sock exit=") && !has("HDTRIAL modprobe hv_sock exit=0") || Regex.IsMatch(console, @"HDTRIAL connect-failed port=\d+ errno=(19|97)\b")) return "driver-socket";
            if (has("HDTRIAL no-number-disk") || has("(initramfs)") || has("Unable to mount root")) return "driver-storage";
            if (has("HDTRIAL start")) return "channel";
            if (has("Linux version") || has("Run /init")) return "guest";
            if (has("BdsDxe: failed") || has("No bootable") || has("Boot Failed")) return "boot";
            return "unknown";
        }

        // The direct kernel start is the counter-check for a start that failed: not where Linux ran, or where Windows refused both alike.
        public static bool TryKernel(string category) { return category == "boot" || category == "unknown" || category == "configuration" || category == "driver-storage"; }

        // The document HCS gives for a VM that ended: did it shut down by itself?
        public static bool Graceful(string exit)
        {
            return JsonString(exit, "ExitType") == "GracefulExit" && Regex.IsMatch(exit, "\"Status\"\\s*:\\s*0\\s*[,}]");
        }

        // What putting back does about the Windows feature.
        public static string FeatureUndo(Journal j, string now)
        {
            if (!j.FeatureEnable || j.FeatureBefore != "disabled") return "leave";           // the trial did not turn it on
            if (now == "enabled" || now == "enable-pending") return "disable";
            if (now == "disabled") return "done";
            return now == "disable-pending" ? "restart" : "unclear";
        }

        public static string ServiceCommand(string exe) { return "\"" + exe + "\" dienst"; }

        public static bool ServiceOurs(string imagePath, string exe) { return string.Equals(imagePath, ServiceCommand(exe), StringComparison.OrdinalIgnoreCase); }

        // "Gone after it was killed": yes only if the VM ran before, and both were seen before anyone tidied up.
        public static string KillAnswer(bool ran, bool? vmGone, int filesLeft)
        {
            if (!ran || vmGone == null || filesLeft < 0) return "unbekannt";
            return vmGone.Value && filesLeft == 0 ? "ja" : "nein";
        }

        // For the report, which takes no free text: a short word as Windows or Debian writes them, or "-".
        public static string Word(string s) { return s != null && Regex.IsMatch(s, @"^[A-Za-z0-9._+-]{1,40}\z") ? s : "-"; }

        public static string Number(long? n) { return n == null ? "-" : n.Value.ToString(); }

        // Memory in MB. The compute service answers nought for what it does not measure on a VM.
        public static string Mb(long bytes) { return bytes <= 0 ? "-" : (bytes / 1048576).ToString(); }

        public static string Firmware(string virtualization, string hypervisor) { return hypervisor == "True" ? "-" : Word(virtualization); }

        // From "dism /English /online /get-featureinfo".
        public static string FeatureState(string dism)
        {
            var m = Regex.Match(dism, @"^State : ([A-Za-z ]+?)\s*$", RegexOptions.Multiline);
            return m.Success ? m.Groups[1].Value.ToLowerInvariant().Replace(' ', '-') : "unknown";
        }

        public static string JsonString(string json, string name)
        {
            var m = Regex.Match(json, "\"" + name + "\"\\s*:\\s*\"([^\"\\\\]*)\"");
            return m.Success ? m.Groups[1].Value : null;
        }

        public static long? JsonNumber(string json, string name)
        {
            var m = Regex.Match(json, "\"" + name + "\"\\s*:\\s*(\\d{1,18})");
            return m.Success ? long.Parse(m.Groups[1].Value) : (long?)null;
        }

        // The ids of the VMs in the answer of HcsEnumerateComputeSystems that belong to this owner.
        public static List<string> Ids(string json, string owner)
        {
            var ids = new List<string>();
            int depth = 0, from = 0;
            bool quoted = false;
            for (int i = 0; i < json.Length; i++)
            {
                if (quoted) { if (json[i] == '\\') i++; else if (json[i] == '"') quoted = false; }
                else if (json[i] == '"') quoted = true;
                else if (json[i] == '{') { if (depth++ == 0) from = i; }
                else if (json[i] == '}' && --depth == 0)
                {
                    var one = json.Substring(from, i - from + 1);
                    if (JsonString(one, "Owner") == owner && JsonString(one, "Id") != null) ids.Add(JsonString(one, "Id"));
                }
            }
            return ids;
        }

        public static string Spread(IList<long> ms)
        {
            if (ms.Count == 0) return "n=0";
            var s = ms.OrderBy(x => x).ToList();
            return "n=" + s.Count + " kleinste=" + s[0] + " mitte=" + (s[(s.Count - 1) / 2] + s[s.Count / 2]) / 2 + " groesste=" + s[s.Count - 1];
        }
    }
}
