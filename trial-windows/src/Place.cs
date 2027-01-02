// The one folder of the trial, what was written down in it, and the account made for it. The folder lies under
// Program Files, where only administrators and SYSTEM can write: everything that runs with their rights comes from there.
using System;
using System.IO;
using System.Management;
using System.Security.Principal;
using System.Text;

namespace HdTrial
{
    static class Place
    {
        public static readonly string Home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), Logic.Owner);
        public static readonly string Exe = Path.Combine(Home, "bin", "hdtrial.exe");
        public static readonly string Seed = Path.Combine(Home, "seed.iso");
        public static readonly string Disk = Path.Combine(Home, "disk");
        public static readonly string Copies = Path.Combine(Home, "copies");
        public static readonly string Base = Path.Combine(Disk, "base.vhdx");
        public static readonly string Kernel = Path.Combine(Disk, "vmlinuz");
        public static readonly string Initrd = Path.Combine(Disk, "initrd.img");
        public static readonly string PartUuid = Path.Combine(Disk, "partuuid");
        public static readonly string Mode = Path.Combine(Disk, "mode");
        public static readonly string Written = Path.Combine(Home, "zustand.txt");

        public static void Make()
        {
            Directory.CreateDirectory(Disk);
            Directory.CreateDirectory(Copies);
        }

        public static bool Begun() { return File.Exists(Written); }

        // Throws for a journal that cannot be relied on: then nothing is done with what it says.
        public static Journal Read()
        {
            var j = Journal.Load(Written);
            if (j == null) throw new InvalidDataException("no journal that can be relied on");
            return j;
        }

        // Written through to the disk before the change it names is made.
        public static void Note(string line) { Journal.Append(Written, line); }
    }

    // The standard account of question 3. Logic.AccountOurs says whether it is the one the trial made.
    static class Account
    {
        public const string Name = "hdtest";

        public static bool Find(out string sid, out string comment)
        {
            sid = comment = null;
            using (var found = new ManagementObjectSearcher("SELECT SID, Description FROM Win32_UserAccount WHERE LocalAccount=TRUE AND Name='" + Name + "'"))
                foreach (ManagementObject o in found.Get())
                {
                    sid = Convert.ToString(o["SID"]);
                    comment = Convert.ToString(o["Description"]);
                }
            return sid != null;
        }

        // 0 or Windows' error, for both.
        public static int Make(Journal j, string password)
        {
            int field;
            var user = new Native.UserInfo { Name = Name, Password = password, Privilege = 1, Comment = Logic.AccountComment(j), Flags = 0x0001 | 0x0200 };
            return Native.NetUserAdd(null, 1, ref user, out field);
        }

        // A standard account: a member of "Users", under whatever name this Windows has for that group.
        public static int Join()
        {
            var users = new SecurityIdentifier(WellKnownSidType.BuiltinUsersSid, null).Translate(typeof(NTAccount)).Value;
            var member = new Native.GroupMember { Name = Environment.MachineName + "\\" + Name };
            int error = Native.NetLocalGroupAddMembers(null, users.Substring(users.IndexOf('\\') + 1), 3, ref member, 1);
            return error == 1378 ? 0 : error;                      // 1378: a member already
        }

        // The SID of the account if this trial made it, or null.
        public static string Ours(Journal j)
        {
            string sid, comment;
            return Find(out sid, out comment) && Logic.AccountOurs(j, sid, comment) ? sid : null;
        }
    }
}
