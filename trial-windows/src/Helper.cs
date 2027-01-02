// The small privileged helper: a Windows service that starts and ends trial VMs for somebody without the right to.
// It takes five commands (Logic.ParseRequest) and no paths or VM descriptions, from the one account named when it was
// installed (and administrators), one connection at a time. A VM lives as long as the connection that asked for it.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Threading;

namespace HdTrial
{
    static class Pipe
    {
        public const string Name = "hdtrial-helper";

        public static string B64(string text) { return Convert.ToBase64String(Encoding.UTF8.GetBytes(text)); }
        public static string FromB64(string text) { return Encoding.UTF8.GetString(Convert.FromBase64String(text)); }

        public static void WriteLine(Stream s, string line)
        {
            var bytes = Encoding.ASCII.GetBytes(line + "\n");
            s.Write(bytes, 0, bytes.Length);
            s.Flush();
        }
    }

    class HelperService : ServiceBase
    {
        const int Quiet = 60;                          // seconds for a whole request, and for a whole answer to be taken
        const int Longest = 30;                        // minutes for one connection
        const int Unused = 60;                         // minutes without anybody, then the service stops

        public HelperService() { ServiceName = Pipe.Name; }

        protected override void OnStart(string[] args)
        {
            var account = Account.Ours(Place.Read());
            if (account == null) throw new InvalidOperationException("no account of this trial");
            Place.Make();
            var pipe = new NamedPipeServerStream(Pipe.Name, PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 4096, 4096, Rights(account));
            new Thread(() => Serve(pipe)) { IsBackground = true }.Start();
        }

        // SYSTEM, administrators and the named account, and nobody from the network.
        static PipeSecurity Rights(string account)
        {
            var system = new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null);
            var rights = new PipeSecurity();
            rights.SetOwner(system);
            rights.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null), PipeAccessRights.FullControl, AccessControlType.Deny));
            rights.AddAccessRule(new PipeAccessRule(system, PipeAccessRights.FullControl, AccessControlType.Allow));
            rights.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
            rights.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(account), PipeAccessRights.ReadWrite | PipeAccessRights.Synchronize, AccessControlType.Allow));
            return rights;
        }

        // One pipe for the whole life of the service, so that the name is never free for somebody else to take.
        void Serve(NamedPipeServerStream pipe)
        {
            // What an earlier run left when it was killed. Here and not in OnStart, which Windows gives 30 seconds.
            try { LocalHost.Sweep(); }
            catch (Exception) { }                      // the VM service is not up yet: the next start of a VM will tell
            while (true)
            {
                var waiting = pipe.BeginWaitForConnection(null, null);
                if (!waiting.AsyncWaitHandle.WaitOne(TimeSpan.FromMinutes(Unused))) { Stop(); return; }
                try
                {
                    pipe.EndWaitForConnection(waiting);
                    Client(pipe);
                }
                catch (Exception) { }                  // one connection's trouble is not the service's
                try { pipe.Disconnect(); }
                catch (InvalidOperationException) { }  // nobody was connected
            }
        }

        static void Client(NamedPipeServerStream pipe)
        {
            var since = Stopwatch.StartNew();
            var one = new byte[1];
            Func<int, int> next = left =>
            {
                var read = pipe.ReadAsync(one, 0, 1);
                return read.Wait(left) && read.Result == 1 ? one[0] : -1;
            };
            using (var host = new LocalHost())
                for (string line; since.Elapsed.TotalMinutes < Longest
                    && (line = Logic.ReadLine(Logic.Within(next, Quiet * 1000, () => since.ElapsedMilliseconds), 100)) != null; )
                {
                    var answer = Encoding.ASCII.GetBytes(Answer(host, line) + "\n");
                    if (!pipe.WriteAsync(answer, 0, answer.Length).Wait(TimeSpan.FromSeconds(Quiet))) break;
                }
        }

        static string Answer(LocalHost host, string line)
        {
            var r = Logic.ParseRequest(line);
            if (r == null) return "err step=request hr=80070057 detail=";
            try
            {
                if (r.Verb == "ping") return "ok";
                if (r.Verb == "count") return "ok vms=" + Logic.Ids(Hcs.List(), Place.Read().Owner).Count + " files=" + LocalHost.Files(null);
                if (r.Verb == "create")
                {
                    var c = host.Create(r.Argument);
                    return "ok id=" + c.Id + " runtime=" + c.RuntimeId + " nonce=" + c.Nonce;
                }
                if (r.Verb == "start") { host.Start(r.Argument); return "ok"; }
                if (r.Verb == "stop") { host.Stop(r.Argument); return "ok"; }
                var s = host.Look(r.Argument);
                return "ok running=" + (s.Running ? 1 : 0) + " exited=" + (s.Exited ? 1 : 0) + " connected=" + (s.Connected ? 1 : 0) + " copy=" + s.CopyBytes
                    + " pages=" + s.AssignedPages + " ws=" + s.WorkingSetBytes + " commit=" + s.CommitBytes + " exit=" + Pipe.B64(s.Exit) + " console=" + Pipe.B64(s.Console);
            }
            catch (TrialException e) { return "err step=" + e.Step + " hr=" + e.Hr.ToString("X8") + " detail=" + Pipe.B64(e.Detail); }
            catch (Exception e) { return "err step=helper hr=" + e.HResult.ToString("X8") + " detail=" + Pipe.B64(e.ToString()); }
        }
    }

    class PipeHost : IHost
    {
        const int Answers = 240;                   // seconds for a whole answer: a start alone may take two minutes
        readonly NamedPipeClientStream pipe;
        readonly byte[] taken = new byte[4096];    // an answer carries the serial port's text
        int have, at;
        bool silent;                               // an answer did not come: what follows could not be told apart

        public PipeHost()
        {
            // The helper may learn who asks, no more: it cannot act as this user.
            pipe = new NamedPipeClientStream(".", Pipe.Name, PipeAccessRights.ReadWrite, PipeOptions.Asynchronous, TokenImpersonationLevel.Identification, HandleInheritability.None);
            try { pipe.Connect(90000); }           // it serves one at a time and may still be tidying up after the last
            catch (System.TimeoutException) { throw new TrialException("helper-silent", 0, ""); }
            var owner = pipe.GetAccessControl().GetOwner(typeof(SecurityIdentifier));
            if (!owner.Equals(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null))) throw new TrialException("not-our-helper", unchecked((int)0x80070005), "");
        }

        // The next byte of an answer, or -1 if none comes in the time that is left.
        int Next(int milliseconds)
        {
            if (at == have)
            {
                var read = pipe.ReadAsync(taken, 0, taken.Length);
                if (!read.Wait(milliseconds) || read.Result == 0) return -1;
                have = read.Result;
                at = 0;
            }
            return taken[at++];
        }

        Dictionary<string, string> Ask(string request)
        {
            if (silent) throw new TrialException("helper-gone", 0, "");
            Pipe.WriteLine(pipe, request);
            var clock = Stopwatch.StartNew();
            var line = Logic.ReadLine(Logic.Within(Next, Answers * 1000, () => clock.ElapsedMilliseconds), 1 << 19);
            if (line == null)
            {
                silent = true;
                throw new TrialException("helper-silent", 0, "");
            }
            var parts = line.Split(' ');
            var values = new Dictionary<string, string>();
            for (int i = 1; i < parts.Length; i++)
            {
                int at = parts[i].IndexOf('=');
                if (at > 0) values[parts[i].Substring(0, at)] = parts[i].Substring(at + 1);
            }
            if (parts[0] != "ok") throw new TrialException(values["step"], unchecked((int)Convert.ToUInt32(values["hr"], 16)), Pipe.FromB64(values["detail"]));
            return values;
        }

        public void Ping() { Ask("ping"); }
        public void Count(out int vms, out int files)
        {
            var v = Ask("count");
            vms = int.Parse(v["vms"]);
            files = int.Parse(v["files"]);
        }
        public Created Create(string mode)
        {
            var v = Ask("create " + mode);
            return new Created { Id = v["id"], RuntimeId = v["runtime"], Nonce = v["nonce"] };
        }
        public void Start(string id) { Ask("start " + id); }
        public void Stop(string id) { Ask("stop " + id); }
        public VmState Look(string id)
        {
            var v = Ask("info " + id);
            return new VmState
            {
                Running = v["running"] == "1", Exited = v["exited"] == "1", Connected = v["connected"] == "1", CopyBytes = long.Parse(v["copy"]),
                AssignedPages = long.Parse(v["pages"]), WorkingSetBytes = long.Parse(v["ws"]), CommitBytes = long.Parse(v["commit"]),
                Exit = Pipe.FromB64(v["exit"]), Console = Pipe.FromB64(v["console"]),
            };
        }
        public void Dispose() { pipe.Dispose(); }
    }
}
