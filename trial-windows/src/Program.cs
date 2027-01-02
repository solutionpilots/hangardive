// hdtrial: the throwaway trial for HangarDive on Windows. Each .cmd file next to it runs one of these commands.
using System;
using System.IO;
using System.Linq;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;

namespace HdTrial
{
    static class Program
    {
        static int Main(string[] args)
        {
            var command = args.Length > 0 ? args[0] : "";
            if (command == "selbsttest") return Tests.Run();
            // Everything else runs from the folder that only administrators can write to.
            if (!string.Equals(Report.Root, Place.Home, StringComparison.OrdinalIgnoreCase))
            {
                Console.WriteLine("Bitte die Dateien aus " + Place.Home + " benutzen. Zuerst 0-einrichten.cmd.");
                return 1;
            }
            if (command == "dienst") { ServiceBase.Run(new HelperService()); return 0; }
            try { Console.OutputEncoding = new UTF8Encoding(false); }       // without a mark in front of the first line, which another
            catch (IOException) { }                                          // process may be waiting for; there may be no console at all
            try
            {
                if (command == "halten") return Trials.Hold(args[1], args.Contains("helfer"));
                if (!new[] { "anfang", "pruefen", "einschalten", "platte", "versuch", "helfer", "ohne-rechte", "helfer-abbruch", "zurueck" }.Contains(command))
                {
                    Console.WriteLine("hdtrial selbsttest|anfang|pruefen|einschalten|platte|versuch|helfer|ohne-rechte|helfer-abbruch|zurueck");
                    return 2;
                }
                if (command != "ohne-rechte" && !Setup.Elevated())
                {
                    Console.WriteLine("Bitte mit der rechten Maustaste auf die Datei und \"Als Administrator ausführen\".");
                    return 1;
                }
                // A journal that cannot be read in full allows nothing: no further change, and no putting back either.
                if (command != "anfang" && command != "pruefen" && Journal.Load(Place.Written) == null)
                {
                    Console.WriteLine("Die Aufzeichnung " + Place.Written + " fehlt oder ist nicht vollständig. Es wird nichts geändert und nichts gelöscht. Siehe ANLEITUNG.");
                    Report.Line("FEHLER aufzeichnung_gueltig=0");
                    return 1;
                }
                if (command == "ohne-rechte" && !Setup.OrdinaryTrialAccount())
                {
                    Console.WriteLine("Dieser Schritt zählt nur im Konto \"hdtest\" aus Schritt 5, ohne Administratorrechte gestartet.");
                    return 1;
                }
                Report.Step(command);
                return Run(command) ? 0 : 1;
            }
            catch (Exception e)
            {
                Report.Failure(e);
                return 1;
            }
        }

        static bool Run(string command)
        {
            if (command == "anfang") return Setup.Begin();
            if (command == "pruefen") { Setup.Check(); return true; }
            if (command == "einschalten") return Setup.Enable();
            if (command == "platte") return Setup.Disk();
            if (command == "helfer") return Setup.InstallHelper();
            if (command == "zurueck") return Setup.Undo();
            var mode = File.ReadAllText(Place.Mode).Trim();
            if (command == "ohne-rechte")
            {
                if (!Setup.Ask("Versuch über den Helfer starten (startet kleine VMs, einige Minuten)?")) return false;
                Report.Line("konto art=" + Setup.AccountKind() + " hyperv_admin=" + (Setup.HyperVAdmin() ? 1 : 0));
                return Trials.All(mode, true);
            }
            if (command == "helfer-abbruch")
            {
                if (!Setup.Ask("Den Dienst jetzt abbrechen, während eine VM läuft? Danach wird er einmal neu gestartet.")) return false;
                var answer = "unbekannt";
                try { answer = Trials.KillHelper(mode); }
                finally { Report.Line(Logic.AnswerLine("frage4_alles_weg_nach_helfer_abbruch", answer, mode)); }
                return true;
            }
            if (!Setup.Ask("Versuch starten (startet kleine VMs, einige Minuten)?")) return false;
            LocalHost.Sweep();
            return Trials.All(mode, false);
        }
    }
}
