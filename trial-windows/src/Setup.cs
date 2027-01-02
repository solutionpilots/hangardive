// Looks at the PC, turns on the Windows feature, makes the disk, makes the account and installs the helper, and puts
// everything back. Nothing is changed without a question first, and every change is written down before it is made.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Management;
using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Threading;
using Microsoft.Win32;

namespace HdTrial
{
    static class Setup
    {
        const string Feature = "VirtualMachinePlatform";
        const string Debian = "https://cloud.debian.org/images/cloud/trixie/20261217-2695/";
        const string Image = "debian-13-generic-amd64-20261217-2695";
        // From SHA512SUMS next to the files: one fixed version, so that nobody can put another image in its place.
        const string SumXz = "737cf5afad03ac0194e378f4c1957ee777242ec56d6bf1b36009561b63849533ff535bab10c608b684638fe5848ddb8c544cb9394f06bbda002441c9f98cda27";
        const string SumRaw = "c7cb2190d19945ccc8f2d7ac4714298ac30cc34ed09e73b3aa3b8caa51ea96079c05c4ef52aa183855d93cc186bfc28905c0ed2354d895d805ca542bc15fc904";

        public static bool Elevated()
        {
            using (var me = WindowsIdentity.GetCurrent()) return new WindowsPrincipal(me).IsInRole(WindowsBuiltInRole.Administrator);
        }

        static bool Has(string sid)
        {
            using (var me = WindowsIdentity.GetCurrent())
                return new WindowsPrincipal(me).IsInRole(new SecurityIdentifier(sid)) || me.Claims.Any(c => c.Value == sid);
        }

        // "standard", "admin-without-elevation" or "elevated".
        public static string AccountKind() { return Elevated() ? "elevated" : Has("S-1-5-32-544") ? "admin-without-elevation" : "standard"; }
        public static bool HyperVAdmin() { return Has("S-1-5-32-578"); }

        // Question 3 counts only in the account made for it, as an ordinary user.
        public static bool OrdinaryTrialAccount()
        {
            if (AccountKind() != "standard" || HyperVAdmin() || !Place.Begun()) return false;
            using (var me = WindowsIdentity.GetCurrent()) return me.User.Value == Account.Ours(Place.Read());
        }

        public static bool Ask(string question)
        {
            Console.Write(question + " (ja/nein) ");
            var answer = Console.ReadLine();
            return answer != null && answer.Trim().ToLowerInvariant() == "ja";
        }

        static int Run(string program, string arguments, out string output)
        {
            var start = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, program), arguments) { UseShellExecute = false, RedirectStandardOutput = true };
            using (var p = Process.Start(start))
            {
                output = p.StandardOutput.ReadToEnd();
                p.WaitForExit();
                return p.ExitCode;
            }
        }

        static int Run(string program, string arguments)
        {
            string output;
            int code = Run(program, arguments, out output);
            if (code != 0) Report.Raw(output);
            return code;
        }

        // Typed without showing it.
        static string Secret(string question)
        {
            Console.Write(question + " ");
            if (Console.IsInputRedirected) return Console.ReadLine() ?? "";
            var typed = new StringBuilder();
            for (ConsoleKeyInfo key; (key = Console.ReadKey(true)).Key != ConsoleKey.Enter; )
                if (key.Key == ConsoleKey.Backspace) { if (typed.Length > 0) typed.Length--; }
                else if (key.KeyChar >= ' ') typed.Append(key.KeyChar);
            Console.WriteLine();
            return typed.ToString();
        }

        static bool ServiceThere(string name) { return ServiceController.GetServices().Any(s => s.ServiceName.Equals(name, StringComparison.OrdinalIgnoreCase)); }

        static string Registry64(string key, string value)
        {
            using (var root = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
            using (var k = root.OpenSubKey(key)) return k == null || k.GetValue(value) == null ? null : k.GetValue(value).ToString();
        }

        static string Wmi(string of, string name)
        {
            try
            {
                using (var found = new ManagementObjectSearcher("SELECT " + name + " FROM " + of))
                    foreach (ManagementObject o in found.Get()) return Convert.ToString(o[name]);
            }
            catch (ManagementException) { }
            return null;
        }

        static string FeatureNow(string name)
        {
            string output;
            int code = Run("dism.exe", "/English /online /get-featureinfo /featurename:" + name, out output);
            return code == 0 ? Logic.FeatureState(output) : "unknown";
        }

        // Which start of Windows this is: it changes with a restart.
        static string Boot() { return Logic.Word(Wmi("Win32_OperatingSystem", "LastBootUpTime")); }

        public static void Check()
        {
            const string nt = @"SOFTWARE\Microsoft\Windows NT\CurrentVersion";
            Report.Line("windows edition=" + Logic.Word(Registry64(nt, "EditionID")) + " version=" + Logic.Word(Registry64(nt, "DisplayVersion"))
                + " build=" + Logic.Word(Registry64(nt, "CurrentBuild") + "." + Registry64(nt, "UBR")) + " architektur=" + Logic.Word(Environment.GetEnvironmentVariable("PROCESSOR_ARCHITECTURE")));
            var m = new Native.MemoryStatus { Length = 64 };
            Native.GlobalMemoryStatusEx(ref m);
            var drive = new DriveInfo(Path.GetPathRoot(Place.Home));
            var hypervisor = Wmi("Win32_ComputerSystem", "HypervisorPresent");
            Report.Line("pc speicher_mb=" + m.TotalPhys / 1048576 + " platz_frei_gb=" + drive.AvailableFreeSpace / (1L << 30)
                + " virtualisierung_in_firmware=" + Logic.Firmware(Wmi("Win32_Processor", "VirtualizationFirmwareEnabled"), hypervisor) + " hypervisor_laeuft=" + Logic.Word(hypervisor));
            Report.Line("vm-dienst vmcompute=" + (ServiceThere("vmcompute") ? 1 : 0) + " volles_hyper_v_dienst=" + (ServiceThere("vmms") ? 1 : 0)
                + " wsl_installiert=" + (ServiceThere("WslService") || File.Exists(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "WSL", "wsl.exe")) ? 1 : 0)
                + " smart_app_control=" + Logic.Word(Registry64(@"SYSTEM\CurrentControlSet\Control\CI\Policy", "VerifiedAndReputablePolicyState")));
            Report.Line("windows-funktionen VirtualMachinePlatform=" + FeatureNow(Feature) + " Microsoft-Hyper-V=" + FeatureNow("Microsoft-Hyper-V") + " HypervisorPlatform=" + FeatureNow("HypervisorPlatform"));
            Report.Line("konto art=" + AccountKind() + " hyperv_admin=" + (HyperVAdmin() ? 1 : 0));
            Console.WriteLine();
            Console.WriteLine("Dieser Schritt hat am PC nichts geändert. Die nächsten Schritte ändern nach Rückfrage:");
            Console.WriteLine("  2: die Windows-Funktion \"Plattform für virtuelle Computer\" einschalten, mit Neustart");
            Console.WriteLine("  3: Debian laden (307 MB) und die Platte im Versuchsordner anlegen (etwa 8 GB)");
            Console.WriteLine("  5: ein Konto \"hdtest\" anlegen und einen Dienst \"hdtrial-helper\" installieren");
            Console.WriteLine("  9: nimmt 2, 3 und 5 zurück");
        }

        // The state before the first change. Not if something of that name is there already: putting back would take it for ours.
        public static bool Begin()
        {
            string sid, comment;
            if (Place.Begun() || ServiceThere(Pipe.Name) || Account.Find(out sid, out comment))
            {
                Report.Line("FEHLER anfang schon_da=1");
                return false;
            }
            var state = FeatureNow(Feature);
            if (state != "enabled" && state != "disabled")
            {
                Console.WriteLine("Windows ist mit einer Änderung noch nicht fertig. Bitte den PC neu starten und 0-einrichten noch einmal.");
                Report.Line("FEHLER anfang windows-funktion=" + state);
                return false;
            }
            // In one write: a journal without the first state of the feature is none.
            Place.Note("trial " + Guid.NewGuid().ToString("N") + "\nfeature-before " + state);
            Place.Make();
            Report.Line("angefangen windows-funktion=" + state);
            return true;
        }

        public static bool Enable()
        {
            var state = FeatureNow(Feature);
            Report.Line("windows-funktion vorher=" + state);
            if (state == "enabled") return true;
            if (state == "enable-pending") { AskRestart(); return true; }
            if (state != "disabled") { Report.Line("FEHLER windows-funktion zustand=" + state); return false; }
            if (!Ask("Die Windows-Funktion \"Plattform für virtuelle Computer\" jetzt einschalten?")) return false;
            Place.Note("feature-enable");
            int code = Run("dism.exe", "/online /enable-feature /featurename:" + Feature + " /norestart");
            var after = FeatureNow(Feature);
            var switched = Logic.Switched(code, after, true);
            Report.Line("windows-funktion einschalten code=" + code + " danach=" + after);
            if (switched == "failed")
            {
                Place.Note("feature-failed");                       // not the trial's to switch off again
                return false;
            }
            if (switched == "open") { Unsettled(); return false; }
            AskRestart();
            return true;
        }

        // DISM and the state do not agree: neither success nor failure is written down. The state after a restart tells.
        static void Unsettled()
        {
            Place.Note("feature-open " + Boot());
            Report.Line("windows-funktion offen=1");
            Console.WriteLine("Ob die Änderung gilt, zeigt sich erst nach einem Neustart. Danach denselben Schritt noch einmal.");
            AskRestart();
        }

        // Without force: an app with unsaved work holds the restart up.
        static void AskRestart()
        {
            if (!Ask("Der PC muss neu starten. Alles gespeichert und jetzt neu starten?")) { Console.WriteLine("Bitte später selbst neu starten."); return; }
            int code = Run("shutdown.exe", "/r /t 0");
            if (code == 0) return;
            Report.Line("neustart code=" + code);
            Console.WriteLine("Der Neustart ging nicht. Bitte selbst neu starten (Start, Ein/Aus, Neu starten).");
        }

        static bool Sum(string file, string want)
        {
            using (var s = File.OpenRead(file))
            using (var sha = SHA512.Create())
                return BitConverter.ToString(sha.ComputeHash(s)).Replace("-", "").ToLowerInvariant() == want;
        }

        static void Download(string url, string to, string want)
        {
            if (File.Exists(to) && Sum(to, want)) return;
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            var request = (HttpWebRequest)WebRequest.Create(url);
            request.UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0 Safari/537.36";
            using (var response = request.GetResponse())
            using (var from = response.GetResponseStream())
            using (var o = File.Create(to + ".part"))
            {
                var buffer = new byte[1 << 20];
                long done = 0, shown = -1, all = response.ContentLength;
                for (int n; (n = from.Read(buffer, 0, buffer.Length)) > 0; )
                {
                    o.Write(buffer, 0, n);
                    done += n;
                    if (all > 0 && done * 20 / all != shown) { shown = done * 20 / all; Console.WriteLine("  " + shown * 5 + " %"); }
                }
            }
            if (!Sum(to + ".part", want)) throw new TrialException("download-checksum", 0, url);
            File.Delete(to);
            File.Move(to + ".part", to);
        }

        static void Footer(string raw, string vhd)
        {
            Report.Line("platte entpackt_mit_luecken=" + ((File.GetAttributes(raw) & FileAttributes.SparseFile) != 0 ? 1 : 0));
            using (var from = File.OpenRead(raw))
            using (var to = File.Create(vhd))
                Logic.WriteVhd(from, to, Guid.NewGuid());
            File.Delete(raw);
        }

        // One try to set the VM up in one of the two start modes. Ok if both channels were confirmed and it shut down by itself.
        static Outcome Prepare(string mode, string vhd)
        {
            File.Delete(Place.Base);
            Console.WriteLine("Platte wird umgewandelt ...");
            Hcs.CreateDisk(Place.Base, null, vhd);
            Console.WriteLine("Erster Start (" + mode + "), das kann einige Minuten dauern ...");
            var clock = Stopwatch.StartNew();
            using (var host = new LocalHost())
            {
                string id = null, console = "";
                bool started = false;
                try
                {
                    var vm = host.Create(mode, true);
                    id = vm.Id;
                    using (var channels = new Channels(vm.RuntimeId, vm.Nonce))
                    {
                        channels.Started();
                        host.Start(vm.Id);
                        started = true;
                        var got = channels.Wait(() => host.Look(vm.Id).Exited, 420);
                        bool heard = got.Count == Logic.Ports.Length && channels.Mixed == 0;
                        bool alone = got.Values.All(m => Logic.OnlyLoopback(m.Hello));
                        var down = Stopwatch.StartNew();
                        VmState state;
                        while (!(state = host.Look(vm.Id)).Exited && heard && down.Elapsed.TotalSeconds < 300) Thread.Sleep(200);
                        console = state.Console;
                        bool whole = state.Exited && Logic.Graceful(state.Exit);      // shut down by itself, so the disk is whole
                        var category = !alone ? "network-card-present" : channels.Mixed > 0 ? "mixed-channels" : !heard ? Logic.Unconfirmed(0, state.Exited, console) : whole ? "ok" : "no-clean-shutdown";
                        host.Stop(vm.Id);
                        Report.Line("versuch=erster-start modus=" + mode + " ok=" + (category == "ok" ? 1 : 0) + " ursache=" + category + " dauer_s=" + (long)clock.Elapsed.TotalSeconds
                            + " konsole_verbunden=" + (state.Connected ? 1 : 0) + " beendet=" + (state.Exited ? 1 : 0) + " art=" + Logic.Word(Logic.JsonString(state.Exit, "ExitType")));
                        if (category != "ok") { Report.Raw(state.Exit); Report.Raw(console); }
                        return new Outcome { Ok = category == "ok", Heard = got.Count > 0, Category = category };
                    }
                }
                catch (TrialException e)
                {
                    if (id != null) try { console = host.Look(id).Console; } catch (TrialException) { }
                    var broken = Outcome.Broken(e.Step, e.Hr, started, console, e.Detail);
                    Report.Line("versuch=erster-start modus=" + mode + " ok=0 ursache=" + broken.Category + Report.Fields(e));
                    Report.Raw(broken.Raw);
                    Report.Raw(broken.Console);
                    return broken;
                }
            }
        }

        // Whatever happens, the report gets an answer for the first question, with the way of starting that gave it.
        public static bool Disk()
        {
            string answer = "unbekannt", way = "-";
            try { return Build(ref answer, ref way); }
            finally { Report.Line(Logic.AnswerLine("frage1_start_ohne_netzwerkkarte", answer, way)); }
        }

        static bool Build(ref string answer, ref string way)
        {
            if (!Ask("Debian 13 von cloud.debian.org laden (307 MB), daraus die Platte bauen (etwa 8 GB) und die VM einmal starten?"
                + (File.Exists(Place.Mode) ? " Die vorhandene Platte wird dabei ersetzt." : ""))) return false;
            var state = FeatureNow(Feature);
            Report.Line("windows-funktion vor_platte=" + state);
            if (state != "enabled")
            {
                Console.WriteLine("Die Windows-Funktion ist noch nicht an. Erst Schritt 2, dann den PC neu starten.");
                return false;
            }
            if (new DriveInfo(Path.GetPathRoot(Place.Home)).AvailableFreeSpace < 10L << 30) { Report.Line("FEHLER platz unter_10_gb=1"); return false; }
            Place.Make();
            LocalHost.Sweep();
            File.Delete(Place.Mode);
            var dl = Path.Combine(Place.Disk, "dl");
            Directory.CreateDirectory(dl);
            var xz = Path.Combine(dl, Image + ".tar.xz");
            var raw = Path.Combine(dl, "disk.raw");
            var vhd = Path.Combine(dl, "disk.vhd");
            Download(Debian + Image + ".tar.xz", xz, SumXz);
            File.Delete(raw);
            Console.WriteLine("Entpacken ...");
            if (Run("tar.exe", "-xf \"" + xz + "\" -C \"" + dl + "\" disk.raw") != 0 || !File.Exists(raw))
            {
                Report.Line("platte entpacken_mit_tar=0");
                if (!Ask("Das Abbild unverpackt laden (3 GB)?")) return false;
                Download(Debian + Image + ".raw", raw, SumRaw);
            }
            Console.WriteLine("Kernel und Startdateien aus dem Abbild holen ...");
            var boot = Ext4.ReadBoot(raw, Place.Disk);
            Report.Line("platte kernel=" + Logic.Word(boot.Version) + " pruefsumme_kernel_ok=" + (boot.Verified ? 1 : 0));
            if (!boot.Verified) return false;
            File.WriteAllText(Place.PartUuid, boot.PartUuid);
            Footer(raw, vhd);
            // UEFI first, as planned. The direct kernel start is the counter-check.
            var mode = "uefi";
            var result = Prepare(way = mode, vhd);
            answer = Logic.StartAnswer(result.Heard, result.Refused, result.Category);
            if (!result.Ok && Logic.TryKernel(result.Category))
            {
                result = Prepare(mode = "kernel", vhd);
                var second = Logic.StartAnswer(result.Heard, result.Refused, result.Category);
                if (answer != "ja") way = second == "ja" ? "kernel" : "uefi+kernel";
                answer = Logic.Either(answer, second);
            }
            if (!result.Ok) return false;                           // disk.vhd stays, for another look
            File.WriteAllText(Place.Mode, mode);
            File.Delete(vhd);
            Report.Line("platte fertig modus=" + mode + " grundplatte_mb=" + new FileInfo(Place.Base).Length / 1048576);
            return true;
        }

        static string ServiceImage() { return Registry64(@"SYSTEM\CurrentControlSet\Services\" + Pipe.Name, "ImagePath"); }

        // Started and running, or it does not count.
        public static bool StartService()
        {
            int code = Run("sc.exe", "start " + Pipe.Name);
            bool running = false;
            if (code == 0 || code == 1056)                          // 1056: it runs already
                using (var s = new ServiceController(Pipe.Name))
                    try
                    {
                        s.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromSeconds(30));
                        running = true;
                    }
                    catch (System.ServiceProcess.TimeoutException) { }
            Report.Line("helfer start code=" + code + " laeuft=" + (running ? 1 : 0));
            return Logic.Up(code, running);
        }

        static bool ServiceRuns()
        {
            using (var s = new ServiceController(Pipe.Name)) return s.Status == ServiceControllerStatus.Running;
        }

        // Makes the account if it is not there, and finishes it: the group and the note of its SID.
        static bool MakeAccount()
        {
            var j = Place.Read();
            string sid, comment, password = null;
            bool there = Account.Find(out sid, out comment);
            if (there && !Logic.AccountOurs(j, sid, comment)) { Report.Line("FEHLER konto_nicht_vom_versuch=1"); return false; }
            if (!there)
            {
                if (!Ask("Ein Konto \"hdtest\" anlegen (Standardbenutzer, für Schritt 6; danach zweimal ein neues Kennwort dafür eintippen)?")) return false;
                password = Secret("Neues Kennwort für hdtest:");
                if (password.Length == 0 || password != Secret("Noch einmal:")) { Console.WriteLine("Die beiden sind nicht gleich oder leer. Bitte Schritt 5 noch einmal."); return false; }
                Place.Note("account");
            }
            int error = Logic.AccountSteps(there, () => Account.Make(j, password), Account.Join);
            Report.Line("konto anlegen code=" + error);
            if (Account.Find(out sid, out comment) && comment == Logic.AccountComment(j) && Place.Read().AccountSid != sid) Place.Note("account-sid " + sid);
            return error == 0 && sid != null;
        }

        public static bool InstallHelper()
        {
            if (!File.Exists(Place.Mode)) { Report.Line("FEHLER zuerst_schritt=3"); return false; }
            if (!MakeAccount()) return false;
            if (ServiceThere(Pipe.Name))
            {
                if (!Place.Read().Service || !Logic.ServiceOurs(ServiceImage(), Place.Exe)) { Report.Line("FEHLER dienst_nicht_vom_versuch=1"); return false; }
                if (ServiceRuns()) { Report.Line("helfer laeuft=1"); return true; }
                if (!Ask("Der Dienst \"hdtrial-helper\" ist installiert, läuft aber nicht. Dienst wieder starten?")) return false;
                return StartService();
            }
            if (!Ask("Den Dienst \"hdtrial-helper\" (Systemrechte, nur Versuchs-VMs, nur für hdtest, startet nicht beim Hochfahren) installieren?")) return false;
            Place.Note("service");
            int code = Run("sc.exe", "create " + Pipe.Name + " binPath= \"\\\"" + Place.Exe + "\\\" dienst\" start= demand");
            Report.Line("helfer installiert code=" + code);
            return code == 0 && StartService();
        }

        // Putting back. Every step looks first at what is there now, so that it can be run again.
        static bool UndoService(Journal j)
        {
            if (!ServiceThere(Pipe.Name)) return true;
            if (!j.Service || !Logic.ServiceOurs(ServiceImage(), Place.Exe)) { Report.Line("zurueck dienst_nicht_vom_versuch bleibt=1"); return true; }
            Run("sc.exe", "stop " + Pipe.Name);
            using (var s = new ServiceController(Pipe.Name)) s.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromSeconds(60));
            Report.Line("zurueck dienst code=" + Run("sc.exe", "delete " + Pipe.Name));
            var clock = Stopwatch.StartNew();
            while (ServiceThere(Pipe.Name) && clock.Elapsed.TotalSeconds < 30) Thread.Sleep(200);
            return !ServiceThere(Pipe.Name);
        }

        static bool UndoVms(Journal j)
        {
            if (j.Vms.Count == 0 || !ServiceThere("vmcompute")) return true;         // without the VM service there are none
            var list = Hcs.List();
            foreach (var id in j.Vms.Where(id => list.IndexOf(id, StringComparison.OrdinalIgnoreCase) >= 0)) Hcs.Kill(id, j.Owner);
            var clock = Stopwatch.StartNew();
            while (j.Vms.Any(Hcs.Listed))
            {
                if (clock.Elapsed.TotalSeconds > 30) return false;
                Thread.Sleep(200);
            }
            return true;
        }

        static List<ManagementObject> Profiles(string sid)
        {
            using (var found = new ManagementObjectSearcher("SELECT * FROM Win32_UserProfile WHERE SID='" + sid + "'"))
                return found.Get().Cast<ManagementObject>().ToList();
        }

        // Windows holds the registry of somebody who is signed in. It lets go a moment after the sign-out.
        static bool SignedIn(string sid)
        {
            var clock = Stopwatch.StartNew();
            while (true)
            {
                using (var held = Registry.Users.OpenSubKey(sid)) if (held == null) return false;
                if (clock.Elapsed.TotalSeconds > 30) return true;
                Thread.Sleep(500);
            }
        }

        static bool UndoAccount(Journal j)
        {
            if (!j.Account) return true;
            string sid, comment;
            bool there = Account.Find(out sid, out comment);
            if (there && !Logic.AccountOurs(j, sid, comment)) { Report.Line("zurueck konto_nicht_vom_versuch bleibt=1"); return true; }
            var made = there ? sid : j.AccountSid;
            if (made == null) return true;                          // it was never made
            if (j.AccountSid == null) Place.Note("account-sid " + made);
            if (!there && Profiles(made).Count == 0) return true;
            if (SignedIn(made))
            {
                Console.WriteLine("\"hdtest\" ist noch angemeldet. Erst abmelden (oder den PC neu starten), dann 9 noch einmal.");
                Report.Line("zurueck konto angemeldet=1");
                return false;
            }
            if (!Ask("Das Konto \"hdtest\" und seinen Ordner löschen (auch seine ergebnis.txt: vorher kopieren)?")) return false;
            if (there)
            {
                int code = Run("net.exe", "user hdtest /delete");
                Report.Line("zurueck konto code=" + code);
                if (code != 0) return false;
            }
            foreach (var profile in Profiles(made)) profile.Delete();
            bool gone = !(Account.Find(out sid, out comment) && sid == made) && Profiles(made).Count == 0;
            Report.Line("zurueck konto geloescht=" + (gone ? 1 : 0));
            return gone;
        }

        static bool UndoFeature(Journal j)
        {
            var state = FeatureNow(Feature);
            var what = Logic.FeatureUndo(j, state, Boot());
            Report.Line("zurueck windows-funktion zustand=" + state + " schritt=" + what);
            if (what == "leave" || what == "done") return true;
            if (what == "restart") { AskRestart(); return false; }  // after it, 9 once more
            if (what == "unclear") return false;
            if (!Ask("Dieser Versuch hat die Windows-Funktion eingeschaltet. Wieder ausschalten?"))
            {
                Console.WriteLine("Sie bleibt an. Von Hand: Start, \"Windows-Features aktivieren oder deaktivieren\", Haken bei \"Plattform für virtuelle Computer\" entfernen.");
                return false;
            }
            int code = Run("dism.exe", "/online /disable-feature /featurename:" + Feature + " /norestart");
            state = FeatureNow(Feature);
            Report.Line("windows-funktion ausschalten code=" + code + " danach=" + state);
            var switched = Logic.Switched(code, state, false);
            if (switched == "open") Unsettled();
            else if (state == "disable-pending") AskRestart();       // after it, 9 once more
            return switched == "done" && state == "disabled";
        }

        static void Step(List<string> open, string name, Func<bool> done)
        {
            bool ok = false;
            try { ok = done(); }
            catch (Exception e) { Report.Failure(e); }
            if (!ok) open.Add(name);
        }

        public static bool Undo()
        {
            var j = Place.Read();                                  // without a journal nothing is put back and nothing removed
            if (!Ask("Alles zurücknehmen, was dieser Versuch angelegt hat? Vorher ergebnis.txt kopieren: der Ordner " + Place.Home + " wird danach gelöscht.")) return false;
            var open = new List<string>();
            Step(open, "dienst", () => UndoService(j));
            Step(open, "vm", () => UndoVms(j));
            Step(open, "konto", () => UndoAccount(j));
            Step(open, "funktion", () => UndoFeature(j));
            // The files last, and only then. The program, the journal and the report go with 9-zurueck.cmd, at the very end.
            if (open.Count == 0) Step(open, "dateien", () => Logic.RemoveOwn(Place.Home).Count == 0);
            Report.Line(open.Count == 0 ? "zurueck fertig=1" : "zurueck offen=" + string.Join(",", open.ToArray()));
            return open.Count == 0;
        }
    }
}
