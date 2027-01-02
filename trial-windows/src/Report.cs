// ergebnis.txt is what is sent back: fixed words, error codes and measured numbers, nothing that came as free text.
// roh.txt next to it holds what Windows and the VM said, for a look on the PC itself.
using System;
using System.IO;
using System.Reflection;
using System.Text;

namespace HdTrial
{
    static class Report
    {
        // The folder the program lies in, one above its bin folder.
        public static readonly string Root = Path.GetDirectoryName(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location));

        // Each account has its own: administrators in the trial's folder, anybody else in their profile.
        static string Folder
        {
            get { return Setup.Elevated() ? Place.Home : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "hdtrial-ergebnis"); }
        }

        static void Append(string name, string text)
        {
            Directory.CreateDirectory(Folder);
            File.AppendAllText(Path.Combine(Folder, name), text + "\r\n", Encoding.UTF8);
        }

        public static void Line(string text)
        {
            Console.WriteLine(text);
            Append("ergebnis.txt", text);
        }

        public static void Raw(string text)
        {
            if (!string.IsNullOrEmpty(text)) Append("roh.txt", text);
        }

        public static void Step(string name) { Line("== " + name + " " + DateTime.Now.ToString("yyyy-MM-dd HH:mm")); }

        public static string Code(int hr) { return "0x" + hr.ToString("X8"); }

        // The parts of an error that may go into the report.
        public static string Fields(TrialException e) { return " schritt=" + Logic.Word(e.Step) + " code=" + Code(e.Hr); }

        public static void Failure(Exception e)
        {
            Raw(e.ToString());
            var t = e as TrialException;
            if (t != null) Line("FEHLER ursache=" + Logic.Classify(t.Hr, "") + Fields(t));
            else if (e is DllNotFoundException || e is EntryPointNotFoundException) Line("FEHLER ursache=windows-feature art=" + e.GetType().Name);
            else Line("FEHLER art=" + e.GetType().Name + " code=" + Code(e.HResult));
        }
    }
}
