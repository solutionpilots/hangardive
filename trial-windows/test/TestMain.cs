// Only for test/logic.sh: the logic tests, and a look into a real disk image.
using System;
using System.IO;
using System.Security.Cryptography;

static class TestMain
{
    static int Main(string[] args)
    {
        if (args.Length == 0) return HdTrial.Tests.Run();
        var boot = HdTrial.Ext4.ReadBoot(args[1], args[2]);
        Console.WriteLine("kernel " + boot.Version + " partuuid " + boot.PartUuid);
        Console.WriteLine("kernel md5 " + (boot.Verified ? "matches the package list" : "DOES NOT MATCH"));
        Console.WriteLine("initrd bytes " + new FileInfo(boot.Initrd).Length);
        return boot.Verified ? 0 : 1;
    }
}
