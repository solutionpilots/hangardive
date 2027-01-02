// The four questions of the trial: does a VM start, do both channels work, does it hold twenty times and with two at once,
// and is everything gone when the program or the helper is killed. The same code with the program's own VMs or the helper's.
// A yes needs the guest's own confirmation; what could not be seen stays "unbekannt".
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Management;
using System.Text;
using System.Threading;

namespace HdTrial
{
    class Outcome
    {
        public bool Ok, Heard, Refused;           // both channels confirmed; any of them; Windows did not start the VM
        public string Category = "ok", Text = "", Console = "", Raw = "";
        public long FirstMs;
    }

    static class Trials
    {
        public static IHost Host(bool helper)
        {
            if (helper) return new PipeHost();
            return new LocalHost();
        }

        static long FreeMb()
        {
            var m = new Native.MemoryStatus { Length = 64 };
            Native.GlobalMemoryStatusEx(ref m);
            return (long)(m.AvailPhys / 1048576);
        }

        static string Mb(long bytes) { return bytes < 0 ? "-" : (bytes / 1048576).ToString(); }

        // Everything one VM tells: used by all questions.
        static Outcome Judge(Dictionary<int, Message> got, Channels channels, VmState state)
        {
            var o = new Outcome { Console = state.Console, Heard = got.Count > 0 };
            var all = got.Values.ToList();
            bool alone = all.All(m => Logic.OnlyLoopback(m.Hello));
            o.Ok = got.Count == Logic.Ports.Length && channels.Mixed == 0 && alone;
            if (!o.Ok) o.Category = channels.Mixed > 0 ? "mixed-channels" : !alone ? "network-card-present" : Logic.Classify(0, state.Console);
            var t = new StringBuilder();
            foreach (var port in Logic.Ports) t.Append(" kanal" + port + "_ms=" + (got.ContainsKey(port) ? got[port].Ms.ToString() : "-"));
            if (all.Count > 0)
            {
                o.FirstMs = all.Min(m => m.Ms);
                var h = all.OrderBy(m => m.Ms).First().Hello;
                t.Append(" erste_nachricht_ms=" + o.FirstMs + " gast_seit_start_ms=" + h.UptimeMs + " nur_lo=" + (alone ? 1 : 0)
                    + " hv_sock_geladen=" + (h.Modules.Split(',').Contains("hv_sock") ? 1 : 0) + " gast_speicher_mb=" + h.TotalKb / 1024 + " gast_frei_mb=" + h.AvailableKb / 1024);
            }
            t.Append(" hcs_zugewiesen_seiten=" + (state.AssignedPages < 0 ? "-" : state.AssignedPages.ToString())
                + " hcs_zugewiesen_mb=" + Mb(state.AssignedPages < 0 ? -1 : state.AssignedPages * 4096) + " hcs_working_set_mb=" + Mb(state.WorkingSetBytes)
                + " hcs_commit_mb=" + Mb(state.CommitBytes) + " kopie_mb=" + Mb(state.CopyBytes) + " konsole_verbunden=" + (state.Connected ? 1 : 0) + " vertauscht=" + channels.Mixed);
            o.Text = t.ToString();
            return o;
        }

        static Outcome Failed(TrialException e, string console, bool started)
        {
            return new Outcome
            {
                Refused = !started && e.Step != "listen",      // a refused socket says nothing about the start of a VM Category = Logic.Classify(e.Hr, console), Console = console, Raw = e.Detail,
                Text = Report.Fields(e),
            };
        }

        public static Outcome One(IHost host, string mode, int seconds)
        {
            string id = null;
            bool started = false;
            try
            {
                long before = FreeMb();
                var vm = host.Create(mode);
                id = vm.Id;
                using (var channels = new Channels(vm.RuntimeId, vm.Nonce))      // listening before the start
                {
                    channels.Started();
                    host.Start(id);
                    started = true;
                    var got = channels.Wait(() => host.Look(vm.Id).Exited, seconds);
                    var free = FreeMb();
                    var o = Judge(got, channels, host.Look(id));
                    o.Text += " pc_frei_weniger_mb=" + (before - free);
                    return o;
                }
            }
            catch (TrialException e)
            {
                var console = "";
                if (id != null) try { console = host.Look(id).Console; } catch (TrialException) { }
                return Failed(e, console, started);
            }
            finally { if (id != null) try { host.Stop(id); } catch (TrialException) { } }
        }

        public static void Print(string question, string mode, Outcome o)
        {
            Report.Line("versuch=" + question + " modus=" + mode + " ok=" + (o.Ok ? 1 : 0) + " ursache=" + o.Category + o.Text);
            if (o.Ok) return;
            Report.Raw(o.Raw);
            Report.Raw(o.Console);
        }

        public static bool Twenty(IHost host, string mode)
        {
            var times = new List<long>();
            for (int i = 1; i <= 20; i++)
            {
                var o = One(host, mode, 120);
                if (o.Ok) times.Add(o.FirstMs);
                Print("zwanzig lauf=" + i, mode, o);
            }
            Report.Line("versuch=zwanzig modus=" + mode + " gelungen=" + times.Count + "/20 erste_nachricht_ms " + Logic.Spread(times));
            return times.Count == 20;
        }

        // "ja" or "nein" if the two could be tried, "unbekannt" if they never ran together.
        public static string Two(IHost host, string mode)
        {
            var ids = new List<string>();
            var open = new List<Channels>();
            try
            {
                long before = FreeMb();
                var vms = new[] { host.Create(mode), host.Create(mode) };
                foreach (var vm in vms)
                {
                    ids.Add(vm.Id);
                    open.Add(new Channels(vm.RuntimeId, vm.Nonce));
                }
                for (int i = 0; i < 2; i++) { open[i].Started(); host.Start(ids[i]); }
                var got = new[] { open[0].Wait(() => host.Look(ids[0]).Exited, 180), open[1].Wait(() => host.Look(ids[1]).Exited, 180) };
                var states = new[] { host.Look(ids[0]), host.Look(ids[1]) };
                var free = FreeMb();
                bool together = states[0].Running && states[1].Running;
                var results = new[] { Judge(got[0], open[0], states[0]), Judge(got[1], open[1], states[1]) };
                foreach (var o in results) Print("zwei", mode, o);
                int mixed = open[0].Mixed + open[1].Mixed;
                bool ok = together && results[0].Ok && results[1].Ok;
                var answer = ok ? "ja" : mixed > 0 ? "nein" : "unbekannt";
                // The PC's free memory is one number for both.
                Report.Line("versuch=zwei-gleichzeitig modus=" + mode + " ok=" + (ok ? 1 : 0) + " beide_liefen=" + (together ? 1 : 0) + " vertauscht=" + mixed + " pc_frei_weniger_mb=" + (before - free));
                return answer;
            }
            catch (TrialException e) { Report.Failure(e); return "unbekannt"; }
            finally
            {
                foreach (var c in open) c.Dispose();
                foreach (var id in ids) try { host.Stop(id); } catch (TrialException) { }
            }
        }

        // The program that holds a VM and then waits to be killed. It says "BEREIT" only for a VM that is confirmed and running.
        public static int Hold(string mode, bool helper)
        {
            using (var host = Host(helper))
            {
                var vm = host.Create(mode);
                using (var channels = new Channels(vm.RuntimeId, vm.Nonce))
                {
                    channels.Started();
                    host.Start(vm.Id);
                    var got = channels.Wait(() => host.Look(vm.Id).Exited, 120);
                    Console.WriteLine(got.Count == Logic.Ports.Length && host.Look(vm.Id).Running ? "BEREIT " + vm.Id : "KAPUTT");
                    Thread.Sleep(TimeSpan.FromMinutes(5));          // nobody killed it: tidy up after all
                }
            }
            return 1;
        }

        static bool Until(int seconds, Func<bool> done)
        {
            var clock = Stopwatch.StartNew();
            while (!done())
            {
                if (clock.Elapsed.TotalSeconds > seconds) return false;
                Thread.Sleep(200);
            }
            return true;
        }

        static string Seen(bool? gone) { return gone == null ? "-" : gone.Value ? "1" : "0"; }

        public static string KillProgram(string mode, bool helper)
        {
            var start = new ProcessStartInfo(Place.Exe, "halten " + mode + (helper ? " helfer" : ""))
                { UseShellExecute = false, RedirectStandardOutput = true };
            using (var child = Process.Start(start))
            {
                var read = child.StandardOutput.ReadLineAsync();
                var said = read.Wait(TimeSpan.FromSeconds(200)) ? read.Result : null;
                bool ran = said != null && said.StartsWith("BEREIT ");
                var id = ran ? said.Substring(7) : null;
                if (!child.HasExited) child.Kill();
                child.WaitForExit();
                bool? vmGone = null;
                int files = -1;
                var clock = Stopwatch.StartNew();
                try
                {
                    if (ran && helper)                              // the helper tidies up by itself when the connection ends
                        using (var host = new PipeHost())
                        {
                            int vms = -1;
                            Until(60, () => { host.Count(out vms, out files); return vms == 0 && files == 0; });
                            vmGone = vms == 0;
                        }
                    else if (ran)                                   // nobody is there: looked at before anything is tidied up
                    {
                        vmGone = Until(60, () => !Hcs.Listed(id));
                        files = LocalHost.Files(id);
                    }
                }
                catch (TrialException e) { Report.Failure(e); }
                var answer = Logic.KillAnswer(ran, vmGone, files);
                Report.Line("versuch=programm-abbruch modus=" + mode + " weg=" + (helper ? "helfer" : "direkt") + " lief_vorher=" + (ran ? 1 : 0)
                    + " vm_weg=" + Seen(vmGone) + " dateien_uebrig=" + (files < 0 ? "-" : files.ToString()) + " dauer_ms=" + clock.ElapsedMilliseconds);
                if (!helper && files > 0)
                {
                    LocalHost.Sweep();
                    Report.Line("aufgeraeumt vom_versuch=1 dateien_uebrig=" + LocalHost.Files(null));
                }
                return answer;
            }
        }

        // The service's process, by the word of the Windows service manager, and only if it runs our program. The handle is
        // taken at once: what is killed later is this process, whatever happens to its number.
        static Process Service()
        {
            int pid = 0;
            using (var found = new ManagementObjectSearcher("SELECT ProcessId FROM Win32_Service WHERE Name='" + Pipe.Name + "'"))
                foreach (ManagementObject o in found.Get()) pid = Convert.ToInt32(o["ProcessId"]);
            if (pid == 0 || pid == Process.GetCurrentProcess().Id) return null;
            Process.EnterDebugMode();                           // the helper runs as SYSTEM
            var p = Process.GetProcessById(pid);
            var handle = p.Handle;
            if (handle != IntPtr.Zero && string.Equals(p.MainModule.FileName, Place.Exe, StringComparison.OrdinalIgnoreCase)) return p;
            p.Dispose();
            return null;
        }

        // Needs administrator rights: kills the helper while a VM of it runs.
        public static string KillHelper(string mode)
        {
            var host = new PipeHost();
            Channels channels = null;
            Process service = null;
            try
            {
                host.Ping();
                service = Service();
                if (service == null)
                {
                    Report.Line("versuch=helfer-abbruch modus=" + mode + " der_dienstprozess_ist_nicht_sicher_bestimmt=1");
                    return "unbekannt";
                }
                var vm = host.Create(mode);
                channels = new Channels(vm.RuntimeId, vm.Nonce);
                channels.Started();
                host.Start(vm.Id);
                bool ran = channels.Wait(() => host.Look(vm.Id).Exited, 120).Count == Logic.Ports.Length && host.Look(vm.Id).Running && Hcs.Listed(vm.Id);
                service.Kill();
                bool dead = service.WaitForExit(30000);
                var clock = Stopwatch.StartNew();
                bool? vmGone = Until(60, () => !Hcs.Listed(vm.Id));
                int files = LocalHost.Files(vm.Id);              // before anything tidies up
                var answer = Logic.KillAnswer(ran && dead, vmGone, files);
                Report.Line("versuch=helfer-abbruch modus=" + mode + " lief_vorher=" + (ran ? 1 : 0) + " helfer_beendet=" + (dead ? 1 : 0)
                    + " vm_weg=" + Seen(vmGone) + " dateien_uebrig=" + files + " dauer_ms=" + clock.ElapsedMilliseconds);
                // Apart from that: does the next start of the helper remove what was left?
                int code = Setup.StartService();
                using (var again = new PipeHost())
                {
                    int vms, left;
                    again.Count(out vms, out left);
                    Report.Line("nach_neustart_des_helfers code=" + code + " vms=" + vms + " dateien_uebrig=" + left);
                }
                return answer;
            }
            finally
            {
                if (channels != null) channels.Dispose();
                host.Dispose();
                if (service != null) service.Dispose();
            }
        }

        static void Answer(string question, string value) { Report.Line("antwort " + question + "=" + value); }

        // Step 4 as administrator, step 6 as an ordinary account through the helper.
        public static bool All(string mode, bool helper)
        {
            using (var host = Host(helper))
            {
                var first = One(host, mode, 180);
                Print(helper ? "ohne-rechte-einzeln" : "einzeln", mode, first);
                Answer("frage1_start_ohne_netzwerkkarte", first.Heard && first.Category != "network-card-present" ? "ja"
                    : first.Refused || first.Category == "boot" || first.Category == "network-card-present" ? "nein" : "unbekannt");
                Answer("frage2_nachricht_mit_bestaetigung", first.Ok ? "ja"
                    : first.Category == "mixed-channels" || first.Category == "driver-socket" || first.Category == "channel" ? "nein" : "unbekannt");
                if (helper) Answer("frage3_ohne_rechte_ueber_helfer", first.Ok ? "ja" : first.Category == "rights" ? "nein" : "unbekannt");
                if (!first.Ok) return false;
                Answer("frage4_zwanzig_starts", Twenty(host, mode) ? "ja" : "nein");
                Answer("frage4_zwei_ohne_vertauschte_kanaele", Two(host, mode));
            }
            Answer("frage4_alles_weg_nach_programm_abbruch", KillProgram(mode, helper));
            // The other way of starting, once, as a counter-check.
            var other = mode == "uefi" ? "kernel" : "uefi";
            using (var host = Host(helper)) Print("gegenprobe", other, One(host, other, 180));
            return true;
        }
    }
}
