// Reads the kernel and the initrd out of the Debian disk image, for the start without UEFI (Windows cannot read ext4).
// Read only, and only what such an image uses: GPT, ext4 with extents.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

namespace HdTrial
{
    class Partition
    {
        public long Offset;
        public string PartUuid;
    }

    class BootFiles
    {
        public string Version, PartUuid, Kernel, Initrd;
        public bool Verified;                       // the kernel is byte for byte the one the package list of the image names
    }

    class Ext4
    {
        readonly Stream disk;
        readonly long start;
        readonly int blockSize, inodeSize, inodesPerGroup, descriptorSize;
        readonly long descriptors;

        static byte[] ReadAt(Stream s, long at, int count)
        {
            var b = new byte[count];
            s.Position = at;
            for (int done = 0, n; done < count; done += n)
                if ((n = s.Read(b, done, count - done)) <= 0) throw new InvalidDataException("the disk image ends too early");
            return b;
        }

        public static List<Partition> Partitions(Stream disk)
        {
            var header = ReadAt(disk, 512, 512);
            if (Encoding.ASCII.GetString(header, 0, 8) != "EFI PART") throw new InvalidDataException("no partition table");
            long first = BitConverter.ToInt64(header, 72);
            int count = BitConverter.ToInt32(header, 80), size = BitConverter.ToInt32(header, 84);
            if (count < 0 || count > 256 || size < 128 || size > 1024) throw new InvalidDataException("an unusual partition table");
            var table = ReadAt(disk, first * 512, count * size);
            var list = new List<Partition>();
            for (int i = 0; i < count; i++)
            {
                int at = i * size;
                if (table.Skip(at).Take(16).All(b => b == 0)) continue;
                list.Add(new Partition { Offset = BitConverter.ToInt64(table, at + 32) * 512, PartUuid = new Guid(table.Skip(at + 16).Take(16).ToArray()).ToString() });
            }
            return list;
        }

        Ext4(Stream disk, long start, byte[] super)
        {
            this.disk = disk;
            this.start = start;
            blockSize = 1024 << BitConverter.ToInt32(super, 24);
            inodesPerGroup = BitConverter.ToInt32(super, 40);
            inodeSize = BitConverter.ToUInt16(super, 88);
            descriptorSize = (BitConverter.ToInt32(super, 96) & 0x80) != 0 ? BitConverter.ToUInt16(super, 254) : 32;
            descriptors = (long)(BitConverter.ToInt32(super, 20) + 1) * blockSize;
        }

        byte[] Block(long number) { return ReadAt(disk, start + number * blockSize, blockSize); }

        byte[] Inode(long number)
        {
            long group = (number - 1) / inodesPerGroup, index = (number - 1) % inodesPerGroup;
            var d = ReadAt(disk, start + descriptors + group * descriptorSize, descriptorSize);
            long table = BitConverter.ToUInt32(d, 8) + (descriptorSize >= 64 ? (long)BitConverter.ToUInt32(d, 40) << 32 : 0);
            return ReadAt(disk, start + table * blockSize + index * inodeSize, 128);
        }

        // (first block in the file, blocks, first block on disk or 0 for a hole)
        void Extents(byte[] node, int at, List<Tuple<long, int, long>> into, int depthLeft)
        {
            if (BitConverter.ToUInt16(node, at) != 0xF30A || depthLeft < 0) throw new InvalidDataException("not a file with extents");
            int entries = BitConverter.ToUInt16(node, at + 2), depth = BitConverter.ToUInt16(node, at + 6);
            for (int i = 0; i < entries; i++)
            {
                int e = at + 12 + i * 12;
                if (depth > 0)
                {
                    Extents(Block(BitConverter.ToUInt32(node, e + 4) + ((long)BitConverter.ToUInt16(node, e + 8) << 32)), 0, into, depthLeft - 1);
                    continue;
                }
                int length = BitConverter.ToUInt16(node, e + 4);
                long on = BitConverter.ToUInt32(node, e + 8) + ((long)BitConverter.ToUInt16(node, e + 6) << 32);
                if (length > 32768) { length -= 32768; on = 0; }
                into.Add(Tuple.Create((long)BitConverter.ToUInt32(node, e), length, on));
            }
        }

        void Copy(long number, Stream to)
        {
            var inode = Inode(number);
            long size = BitConverter.ToUInt32(inode, 4) + ((long)BitConverter.ToUInt32(inode, 108) << 32);
            if ((BitConverter.ToInt32(inode, 32) & 0x80000) == 0 || size > 1L << 30) throw new InvalidDataException("a file of an unexpected kind");
            var extents = new List<Tuple<long, int, long>>();
            Extents(inode, 40, extents, 5);
            var zero = new byte[blockSize];
            long written = 0;
            Action<byte[]> write = b => { int n = (int)Math.Min(b.Length, size - written); to.Write(b, 0, n); written += n; };
            foreach (var e in extents.OrderBy(x => x.Item1))
            {
                while (written < size && written < e.Item1 * blockSize) write(zero);
                for (int i = 0; i < e.Item2 && written < size; i++) write(e.Item3 == 0 ? zero : Block(e.Item3 + i));
            }
            while (written < size) write(zero);
        }

        // Name and inode of what a folder holds.
        Dictionary<string, long> List(long number)
        {
            var data = new MemoryStream();
            Copy(number, data);
            var b = data.ToArray();
            var names = new Dictionary<string, long>(StringComparer.Ordinal);
            for (int at = 0; at + 8 <= b.Length; )
            {
                long inode = BitConverter.ToUInt32(b, at);
                int length = BitConverter.ToUInt16(b, at + 4), name = b[at + 6];
                if (length < 8 || at + length > b.Length) break;
                if (inode != 0 && name > 0) names[Encoding.UTF8.GetString(b, at + 8, name)] = inode;
                at += length;
            }
            return names;
        }

        long Find(params string[] path)
        {
            long at = 2;                                                 // the root folder
            foreach (var part in path)
                if (!List(at).TryGetValue(part, out at)) throw new FileNotFoundException("not in the image: " + string.Join("/", path));
            return at;
        }

        public static BootFiles ReadBoot(string image, string folder)
        {
            using (var disk = new FileStream(image, FileMode.Open, FileAccess.Read, FileShare.Read))
                foreach (var p in Partitions(disk))
                {
                    var super = ReadAt(disk, p.Offset + 1024, 1024);
                    if (BitConverter.ToUInt16(super, 56) != 0xEF53) continue;
                    var fs = new Ext4(disk, p.Offset, super);
                    if (!fs.List(2).ContainsKey("boot")) continue;
                    var boot = fs.List(fs.Find("boot"));
                    var kernel = boot.Keys.Where(n => n.StartsWith("vmlinuz-")).OrderBy(n => n, StringComparer.Ordinal).Last();
                    var version = kernel.Substring("vmlinuz-".Length);
                    var found = new BootFiles { Version = version, PartUuid = p.PartUuid, Kernel = Path.Combine(folder, "vmlinuz"), Initrd = Path.Combine(folder, "initrd.img") };
                    using (var o = File.Create(found.Kernel)) fs.Copy(boot[kernel], o);
                    using (var o = File.Create(found.Initrd)) fs.Copy(boot["initrd.img-" + version], o);
                    var sums = new MemoryStream();
                    fs.Copy(fs.Find("var", "lib", "dpkg", "info", "linux-image-" + version + ".md5sums"), sums);
                    var want = Encoding.UTF8.GetString(sums.ToArray()).Split('\n').Where(l => l.EndsWith("boot/" + kernel)).Select(l => l.Split(' ')[0]).FirstOrDefault();
                    using (var md5 = MD5.Create())
                        found.Verified = want == BitConverter.ToString(md5.ComputeHash(File.ReadAllBytes(found.Kernel))).Replace("-", "").ToLowerInvariant();
                    return found;
                }
            throw new InvalidDataException("no Linux file system with a kernel in the image");
        }
    }
}
