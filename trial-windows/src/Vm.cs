// A trial VM: its copy of the disk, its serial port, its start and its end. Used by the program itself
// (as administrator) and by the helper service. The sockets are in Channels.cs: they belong to whoever asked for the VM.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;

namespace HdTrial
{
    class TrialException : Exception
    {
        public readonly string Step;               // a fixed word, goes into the report
        public readonly int Hr;
        public readonly string Detail;             // Windows' own text: stays on the PC
        public TrialException(string step, int hr, string detail) : base(step + " 0x" + hr.ToString("X8") + " " + detail) { Step = step; Hr = hr; Detail = detail; }
    }

    // What the program needs from whoever runs the VMs: itself (LocalHost) or the helper (PipeHost).
    class Created { public string Id, RuntimeId, Nonce; }
    class VmState
    {
        public bool Running, Exited, Connected;    // neither of the first two: it could not be told
        public long CopyBytes = -1, AssignedPages = -1, WorkingSetBytes = -1, CommitBytes = -1;     // -1: not given
        public string Exit = "", Console = "";
    }

    interface IHost : IDisposable
    {
        Created Create(string mode);
        void Start(string id);
        VmState Look(string id);
        void Stop(string id);
    }

    static class Hcs
    {
        static string Take(IntPtr text)
        {
            if (text == IntPtr.Zero) return "";
            var s = Marshal.PtrToStringUni(text);
            Native.LocalFree(text);
            return s;
        }

        // One call that reports its end through an operation.
        public static string Run(string step, Func<IntPtr, int> call, int seconds)
        {
            var operation = Native.HcsCreateOperation(IntPtr.Zero, IntPtr.Zero);
            var clock = Stopwatch.StartNew();
            try
            {
                int hr = call(operation);
                var document = IntPtr.Zero;
                if (hr >= 0) hr = Native.HcsWaitForOperationResult(operation, (uint)seconds * 1000, out document);
                var text = Take(document);
                // Waited for the whole time: Windows did not say that it failed.
                if (hr < 0) throw new TrialException(clock.Elapsed.TotalSeconds >= seconds ? step + "-timeout" : step, hr, text);
                return text;
            }
            finally { Native.HcsCloseOperation(operation); }
        }

        // The VM's own document of how it ended, or null while it has not (or when that cannot be told).
        public static string Exit(IntPtr system, int milliseconds)
        {
            IntPtr document;
            int hr = Native.HcsWaitForComputeSystemExit(system, (uint)milliseconds, out document);
            var text = Take(document);
            return hr == 0 ? text : null;
        }

        public static string List() { return Run("list", o => Native.HcsEnumerateComputeSystems(null, o), 30); }

        public static bool Listed(string id) { return List().IndexOf(id, StringComparison.OrdinalIgnoreCase) >= 0; }

        // Ends a VM that some other process made, but only if it carries this trial's owner.
        public static void Kill(string id, string owner)
        {
            IntPtr system;
            int hr = Native.HcsOpenComputeSystem(id, 0x10000000, out system);
            if (hr < 0) throw new TrialException("open", hr, "");
            try
            {
                var properties = Run("properties", o => Native.HcsGetComputeSystemProperties(system, o, null), 30);
                if (Logic.JsonString(properties, "Owner") != owner) throw new TrialException("foreign-vm", 0, properties);
                Run("terminate", o => Native.HcsTerminateComputeSystem(system, o, null), 30);
            }
            finally { Native.HcsCloseComputeSystem(system); }
        }

        // A fixed VHD turned into a VHDX, or a differencing VHDX on top of one.
        public static void CreateDisk(string path, string parent, string sourceVhd)
        {
            var type = new Native.StorageType { DeviceId = Native.Vhdx, VendorId = Native.Microsoft };
            var p = new Native.DiskParameters { Version = 2, SectorSizeInBytes = 512, ParentPath = parent, SourcePath = sourceVhd };
            if (parent != null) p.ParentType = type;
            if (sourceVhd != null) p.SourceType = new Native.StorageType { DeviceId = Native.Vhd, VendorId = Native.Microsoft };
            IntPtr handle;
            int error = Native.CreateVirtualDisk(ref type, path, 0, IntPtr.Zero, 0, 0, ref p, IntPtr.Zero, out handle);
            if (error != 0) throw new TrialException(parent == null ? "convert-disk" : "copy-disk", Logic.HResult(error), "CreateVirtualDisk");
            Native.CloseHandle(handle);
        }
    }

    // The serial port of a VM: HCS connects to this pipe, and what the guest writes is kept, the newest 64 KB of it.
    class SerialPort : IDisposable
    {
        public readonly string Path;
        public volatile bool Connected;
        readonly NamedPipeServerStream pipe;
        readonly StringBuilder text = new StringBuilder();

        public SerialPort(string id)
        {
            Path = @"\\.\pipe\hdtrial-console-" + id;
            // The process that runs a VM has its own account (a member of "NT VIRTUAL MACHINE\Virtual Machines"); by default it could not write.
            var rights = new PipeSecurity();
            foreach (var who in new[] { new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null) })
                rights.AddAccessRule(new PipeAccessRule(who, PipeAccessRights.FullControl, AccessControlType.Allow));
            rights.AddAccessRule(new PipeAccessRule(new SecurityIdentifier("S-1-5-83-0"), PipeAccessRights.ReadWrite | PipeAccessRights.Synchronize, AccessControlType.Allow));
            pipe = new NamedPipeServerStream("hdtrial-console-" + id, PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 4096, 4096, rights);
            pipe.BeginWaitForConnection(Read, null);
        }

        void Read(IAsyncResult result)
        {
            try
            {
                pipe.EndWaitForConnection(result);
                Connected = true;
                var buffer = new byte[4096];
                for (int n; (n = pipe.Read(buffer, 0, buffer.Length)) > 0; )
                    lock (text)
                    {
                        text.Append(Encoding.UTF8.GetString(buffer, 0, n));
                        if (text.Length > 65536) text.Remove(0, text.Length - 65536);
                    }
            }
            catch (Exception) { }                  // the VM is gone or the pipe was closed
        }

        public string Text { get { lock (text) return text.ToString(); } }
        public void Dispose() { pipe.Dispose(); }
    }

    class LocalHost : IHost
    {
        class Machine
        {
            public IntPtr Handle;
            public string Copy, Number;
            public List<string> Granted = new List<string>();
            public SerialPort Serial;
        }

        readonly Journal journal = Place.Read();
        readonly string account;                       // may use the sockets of the VMs, besides administrators
        readonly Dictionary<string, Machine> machines = new Dictionary<string, Machine>();

        public LocalHost() { account = Account.Ours(journal); }

        static string Template(string mode)
        {
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("vm-" + mode + ".json"))
            using (var r = new StreamReader(s)) return r.ReadToEnd();
        }

        public Created Create(string mode) { return Create(mode, false); }

        // "first" is the setting up: it writes into the disk itself, all others into a copy of their own.
        public Created Create(string mode, bool first)
        {
            if (machines.Count >= 2) throw new TrialException("too-many", unchecked((int)0x80070057), "one pair of VMs at a time");
            var id = Guid.NewGuid().ToString("D");
            var nonce = Guid.NewGuid().ToString("N");
            Place.Note("vm " + id);
            var m = new Machine { Copy = first ? null : Path.Combine(Place.Copies, id + ".vhdx"), Number = Path.Combine(Place.Copies, id + ".number.vhd") };
            machines[id] = m;
            try
            {
                if (!first) Hcs.CreateDisk(m.Copy, Place.Base, null);
                File.WriteAllBytes(m.Number, Logic.NumberDisk(nonce));
                m.Serial = new SerialPort(id);
                var values = new Dictionary<string, string>
                {
                    { "owner", journal.Owner }, { "console", m.Serial.Path }, { "disk", first ? Place.Base : m.Copy }, { "nonce", m.Number }, { "seed", Place.Seed },
                    { "sd", Logic.SocketRights(account) }, { "kernel", Place.Kernel }, { "initrd", Place.Initrd },
                    { "cmdline", mode == "kernel" ? "root=PARTUUID=" + File.ReadAllText(Place.PartUuid).Trim() + " ro console=ttyS0,115200" : "" },
                };
                var files = new List<string> { Place.Base, m.Number, Place.Seed };
                if (!first) files.Add(m.Copy);
                if (mode == "kernel") { files.Add(Place.Kernel); files.Add(Place.Initrd); }
                foreach (var file in files)
                {
                    int hr = Native.HcsGrantVmAccess(id, file);
                    if (hr < 0) throw new TrialException("grant", hr, file);
                    m.Granted.Add(file);
                }
                var config = Logic.Fill(Template(mode), values);
                Hcs.Run("create", o => Native.HcsCreateComputeSystem(id, config, o, IntPtr.Zero, out m.Handle), 60);
                var properties = Hcs.Run("properties", o => Native.HcsGetComputeSystemProperties(m.Handle, o, null), 30);
                var runtime = Logic.JsonString(properties, "RuntimeId");
                if (runtime == null) throw new TrialException("no-runtime-id", 0, properties);
                return new Created { Id = id, RuntimeId = runtime, Nonce = nonce };
            }
            catch
            {
                Stop(id);
                throw;
            }
        }

        Machine Get(string id)
        {
            Machine m;
            if (!machines.TryGetValue(id, out m)) throw new TrialException("unknown-vm", unchecked((int)0x80070057), "no such VM");
            return m;
        }

        public void Start(string id)
        {
            var m = Get(id);
            Hcs.Run("start", o => Native.HcsStartComputeSystem(m.Handle, o, null), 120);
        }

        public VmState Look(string id)
        {
            var m = Get(id);
            var exit = Hcs.Exit(m.Handle, 0);
            var info = new VmState { Exited = exit != null, Exit = exit ?? "", Console = m.Serial.Text, Connected = m.Serial.Connected };
            if (m.Copy != null && File.Exists(m.Copy)) info.CopyBytes = new FileInfo(m.Copy).Length;
            if (info.Exited) return info;
            try
            {
                var p = Hcs.Run("memory", o => Native.HcsGetComputeSystemProperties(m.Handle, o, "{\"PropertyTypes\":[\"Memory\",\"Statistics\"]}"), 30);
                info.Running = Logic.JsonString(p, "State") == "Running";
                info.AssignedPages = Logic.JsonNumber(p, "AssignedMemory") ?? -1;
                info.WorkingSetBytes = Logic.JsonNumber(p, "MemoryUsagePrivateWorkingSetBytes") ?? -1;
                info.CommitBytes = Logic.JsonNumber(p, "MemoryUsageCommitBytes") ?? -1;
            }
            catch (TrialException) { }             // it stays unknown
            return info;
        }

        public void Stop(string id)
        {
            Machine m;
            if (!machines.TryGetValue(id, out m)) return;
            machines.Remove(id);
            if (m.Handle != IntPtr.Zero)
            {
                try { Hcs.Run("terminate", o => Native.HcsTerminateComputeSystem(m.Handle, o, null), 30); }
                catch (TrialException) { }         // it has ended by itself
                Hcs.Exit(m.Handle, 30000);
                Native.HcsCloseComputeSystem(m.Handle);
            }
            foreach (var file in m.Granted) Native.HcsRevokeVmAccess(id, file);
            if (m.Serial != null) m.Serial.Dispose();
            Delete(m.Copy);
            Delete(m.Number);
        }

        // The VM's worker process keeps the file open for a moment after the end.
        static void Delete(string path)
        {
            if (path == null) return;
            var clock = Stopwatch.StartNew();
            while (File.Exists(path))
            {
                try { File.Delete(path); }
                catch (Exception e)
                {
                    if (!(e is IOException || e is UnauthorizedAccessException) || clock.ElapsedMilliseconds > 15000) return;
                    Thread.Sleep(50);
                }
            }
        }

        // The files of one VM, or of all: the copy and the number disk.
        public static int Files(string id) { return Directory.Exists(Place.Copies) ? Directory.GetFiles(Place.Copies, (id ?? "*") + ".*").Length : 0; }

        // Removes what a program left that ended without tidying up: the files of VMs that the journal names and that no
        // longer exist. A VM that just lost its owner takes a moment to go.
        public static void Sweep()
        {
            if (!Directory.Exists(Place.Copies)) return;
            var made = new HashSet<string>(Place.Read().Vms, StringComparer.OrdinalIgnoreCase);
            var clock = Stopwatch.StartNew();
            while (clock.Elapsed.TotalSeconds < 30)
            {
                var ours = Directory.GetFiles(Place.Copies).Where(f => made.Contains(Path.GetFileName(f).Split('.')[0])).ToList();
                if (ours.Count == 0) return;
                var list = Hcs.List();
                foreach (var file in ours)
                    if (list.IndexOf(Path.GetFileName(file).Split('.')[0], StringComparison.OrdinalIgnoreCase) < 0) Delete(file);
                Thread.Sleep(200);
            }
        }

        public void Dispose()
        {
            foreach (var id in machines.Keys.ToList()) Stop(id);
        }
    }
}
