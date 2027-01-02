// The Windows functions the trial calls. Signatures:
//   https://learn.microsoft.com/en-us/virtualization/api/hcs/reference/APIOverview   (computecore.dll)
//   https://learn.microsoft.com/en-us/windows/win32/api/virtdisk/                    (virtdisk.dll)
using System;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;

namespace HdTrial
{
    static class Native
    {
        [DllImport("computecore.dll")] public static extern IntPtr HcsCreateOperation(IntPtr context, IntPtr callback);
        [DllImport("computecore.dll")] public static extern void HcsCloseOperation(IntPtr operation);
        [DllImport("computecore.dll")] public static extern int HcsWaitForOperationResult(IntPtr operation, uint milliseconds, out IntPtr document);
        [DllImport("computecore.dll", CharSet = CharSet.Unicode)] public static extern int HcsCreateComputeSystem(string id, string configuration, IntPtr operation, IntPtr security, out IntPtr system);
        [DllImport("computecore.dll", CharSet = CharSet.Unicode)] public static extern int HcsOpenComputeSystem(string id, uint access, out IntPtr system);
        [DllImport("computecore.dll", CharSet = CharSet.Unicode)] public static extern int HcsStartComputeSystem(IntPtr system, IntPtr operation, string options);
        [DllImport("computecore.dll", CharSet = CharSet.Unicode)] public static extern int HcsTerminateComputeSystem(IntPtr system, IntPtr operation, string options);
        [DllImport("computecore.dll", CharSet = CharSet.Unicode)] public static extern int HcsGetComputeSystemProperties(IntPtr system, IntPtr operation, string query);
        [DllImport("computecore.dll", CharSet = CharSet.Unicode)] public static extern int HcsEnumerateComputeSystems(string query, IntPtr operation);
        [DllImport("computecore.dll")] public static extern int HcsWaitForComputeSystemExit(IntPtr system, uint milliseconds, out IntPtr document);
        [DllImport("computecore.dll")] public static extern void HcsCloseComputeSystem(IntPtr system);
        [DllImport("computecore.dll", CharSet = CharSet.Unicode)] public static extern int HcsGrantVmAccess(string id, string path);
        [DllImport("computecore.dll", CharSet = CharSet.Unicode)] public static extern int HcsRevokeVmAccess(string id, string path);

        public const int Iso = 1, Vhd = 2, Vhdx = 3;
        public static readonly Guid Microsoft = new Guid("ec984aec-a0f9-47e9-901f-71415a66345b");

        [StructLayout(LayoutKind.Sequential)]
        public struct StorageType { public int DeviceId; public Guid VendorId; }

        // CREATE_VIRTUAL_DISK_PARAMETERS, version 2. The union after Version begins at byte 8, hence Padding.
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct DiskParameters
        {
            public int Version, Padding;
            public Guid UniqueId;
            public ulong MaximumSize;
            public uint BlockSizeInBytes, SectorSizeInBytes, PhysicalSectorSizeInBytes;
            [MarshalAs(UnmanagedType.LPWStr)] public string ParentPath;
            [MarshalAs(UnmanagedType.LPWStr)] public string SourcePath;
            public int OpenFlags;
            public StorageType ParentType, SourceType;
            public Guid ResiliencyId;
        }

        [DllImport("virtdisk.dll", CharSet = CharSet.Unicode)]
        public static extern int CreateVirtualDisk(ref StorageType type, string path, int access, IntPtr security, int flags, int providerFlags,
            ref DiskParameters parameters, IntPtr overlapped, out IntPtr handle);

        [StructLayout(LayoutKind.Sequential)]
        public struct MemoryStatus
        {
            public uint Length, Load;
            public ulong TotalPhys, AvailPhys, TotalPageFile, AvailPageFile, TotalVirtual, AvailVirtual, AvailExtendedVirtual;
        }

        // USER_INFO_1 and LOCALGROUP_MEMBERS_INFO_3, to make the account without its password on a command line.
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct UserInfo
        {
            [MarshalAs(UnmanagedType.LPWStr)] public string Name, Password;
            public int PasswordAge, Privilege;
            [MarshalAs(UnmanagedType.LPWStr)] public string HomeDir, Comment;
            public int Flags;
            [MarshalAs(UnmanagedType.LPWStr)] public string ScriptPath;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct GroupMember { [MarshalAs(UnmanagedType.LPWStr)] public string Name; }

        [DllImport("netapi32.dll", CharSet = CharSet.Unicode)] public static extern int NetUserAdd(string server, int level, ref UserInfo info, out int wrongField);
        [DllImport("netapi32.dll", CharSet = CharSet.Unicode)] public static extern int NetLocalGroupAddMembers(string server, string group, int level, ref GroupMember member, int count);

        [DllImport("kernel32.dll")] public static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);
        [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll")] public static extern IntPtr LocalFree(IntPtr memory);
    }

    // SOCKADDR_HV: which VM and which service. .NET knows no Hyper-V sockets, so the address is written out here.
    class HvEndPoint : EndPoint
    {
        public const AddressFamily Family = (AddressFamily)34;
        public const ProtocolType Raw = (ProtocolType)1;
        readonly Guid vm, service;

        public HvEndPoint(Guid vm, Guid service) { this.vm = vm; this.service = service; }

        public override AddressFamily AddressFamily { get { return Family; } }

        public override SocketAddress Serialize()
        {
            var a = new SocketAddress(Family, 36);
            var ids = Logic.HvIds(vm, service);
            for (int i = 0; i < ids.Length; i++) a[4 + i] = ids[i];
            return a;
        }

        public override EndPoint Create(SocketAddress a)
        {
            byte[] v = new byte[16], s = new byte[16];
            for (int i = 0; i < 16; i++) { v[i] = a[4 + i]; s[i] = a[20 + i]; }
            return new HvEndPoint(new Guid(v), new Guid(s));
        }
    }
}
