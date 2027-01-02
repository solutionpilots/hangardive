// The two sockets of one VM, bound to its runtime id before it starts, and the messages that arrive on them.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Net.Sockets;
using System.Text;
using System.Threading;

namespace HdTrial
{
    class Message
    {
        public Hello Hello;
        public long Ms;                    // from the start of the VM to the first line
    }

    class Channels : IDisposable
    {
        readonly List<Socket> listeners = new List<Socket>();
        readonly Dictionary<int, Message> messages = new Dictionary<int, Message>();    // only those the guest confirmed
        readonly Stopwatch clock = new Stopwatch();
        readonly string nonce;
        public int Mixed;                  // messages of another VM or on the wrong channel

        public Channels(string runtimeId, string nonce)
        {
            this.nonce = nonce;
            try
            {
                foreach (var port in Logic.Ports)
                {
                    var s = new Socket(HvEndPoint.Family, SocketType.Stream, HvEndPoint.Raw);
                    listeners.Add(s);
                    s.Bind(new HvEndPoint(new Guid(runtimeId), Logic.ServiceId(port)));
                    s.Listen(4);
                    var mine = port;
                    new Thread(() => Accept(s, mine)) { IsBackground = true }.Start();
                }
            }
            catch (SocketException e)
            {
                Dispose();
                throw new TrialException("listen", unchecked((int)(0x80070000 | (uint)e.ErrorCode)), "Hyper-V socket");
            }
        }

        public void Started() { clock.Restart(); }

        void Accept(Socket listener, int port)
        {
            while (true)
            {
                try
                {
                    using (var s = listener.Accept())
                    {
                        try { s.ReceiveTimeout = 10000; }
                        catch (SocketException) { }                 // Hyper-V sockets may not offer it
                        var one = new byte[1];
                        long first = -1;
                        string mixed;
                        var hello = Logic.Converse(
                            () => { var line = Logic.ReadLine(() => s.Receive(one) == 1 ? one[0] : -1, 600); if (first < 0) first = clock.ElapsedMilliseconds; return line; },
                            text => Send(s, Encoding.ASCII.GetBytes(text)), port, nonce, out mixed);
                        if (mixed != null) Interlocked.Increment(ref Mixed);
                        if (hello != null) lock (messages) messages[port] = new Message { Hello = hello, Ms = first };
                    }
                }
                catch (SocketException)
                {
                    if (!listener.IsBound) return;
                    Thread.Sleep(50);
                }
                catch (ObjectDisposedException) { return; }
            }
        }

        static void Send(Socket s, byte[] all)
        {
            for (int sent = 0; sent < all.Length; ) sent += s.Send(all, sent, all.Length - sent, SocketFlags.None);
        }

        // Waits until both channels are confirmed, the VM has ended or the time is up.
        public Dictionary<int, Message> Wait(Func<bool> exited, int seconds)
        {
            var limit = Stopwatch.StartNew();
            long lastLook = 0;
            while (true)
            {
                lock (messages) if (messages.Count == Logic.Ports.Length) break;
                if (limit.Elapsed.TotalSeconds > seconds) break;
                if (limit.ElapsedMilliseconds - lastLook > 1000)
                {
                    lastLook = limit.ElapsedMilliseconds;
                    if (exited()) { Thread.Sleep(200); break; }
                }
                Thread.Sleep(10);
            }
            lock (messages) return new Dictionary<int, Message>(messages);
        }

        public void Dispose() { foreach (var s in listeners) s.Close(); }
    }
}
