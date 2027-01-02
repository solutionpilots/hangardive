# HangarDive auf Windows: der Versuch

**Am besten einen PC nehmen, der danach neu aufgesetzt wird**, ohne wichtige Daten. Das Wegwerf-Programm schaltet eine Windows-Funktion ein, legt ein Konto an und installiert einen Dienst mit Systemrechten. Es startet kleine Linux-VMs (Rechner im Rechner) ohne Netzwerk und misst. Es schickt nichts irgendwohin.

## Der PC

Intel oder AMD (nicht ARM), Windows 11 Home ohne Insider-Programm, 16 GB, 15 GB frei. Am aussagekräftigsten ohne WSL und Hyper-V.

## Schritte

Vor dem Entpacken: Rechtsklick auf die ZIP-Datei, Eigenschaften, Haken bei **Zulassen**. Entpacken und gleich anfangen.
„Als Admin“ heißt: Rechtsklick auf die Datei, **Als Administrator ausführen**. Vor jeder Änderung wird gefragt.

**Zuerst** im entpackten Ordner `0-einrichten.cmd` als Admin: Es legt `C:\Program Files\hdtrial` an und baut dort.
**Danach nur noch die Dateien in `C:\Program Files\hdtrial`** (im Explorer „Programme“):

| Datei | Wie | Was passiert |
|---|---|---|
| `1-pruefen.cmd` | Als Admin | Sieht sich den PC an. |
| `2-windows-funktion.cmd` | Als Admin | Schaltet „Plattform für virtuelle Computer“ ein, fragt nach Neustart. |
| `3-platte.cmd` | Als Admin | Lädt Debian (307 MB), baut die Platte (etwa 8 GB). Einige Minuten. |
| `4-versuch.cmd` | Als Admin | Ein Start, 20 Starts, zwei VMs gleichzeitig, Programm abbrechen. Bis 15 Minuten. |
| `5-helfer.cmd` | Als Admin | Legt das Konto `hdtest` an (Kennwort selbst wählen), installiert den Dienst. |
| `6-ohne-rechte.cmd` | Im Konto `hdtest`, Doppelklick | Dasselbe ohne Rechte, über den Dienst. Bis 20 Minuten. Danach `hdtest` **abmelden**. |
| `7-helfer-abbruch.cmd` | Als Admin | Bricht den Dienst ab, während eine VM läuft. |
| `9-zurueck.cmd` | Als Admin | Nimmt alles zurück, mit Rückfragen. |

Nach 5 nicht neu starten. Meldet 6, dass der Helfer nicht antwortet: noch einmal 5.

## Wenn etwas nicht geht

- Nicht weitermachen, Ergebnis schicken. Gibt es noch keine Ergebnisdatei: ein Bild vom Fenster.
- Blockiert Windows das gebaute Programm („intelligente App-Steuerung“): **nicht abschalten**, nur melden. Abgeschaltet lässt sie sich je nach Windows-Stand erst nach Neuinstallation wieder einschalten.
- Laufen keine VMs, kann „Virtualisierung“ im BIOS aus sein. Das zeigt Schritt 1.

## Zurückschicken, dann aufräumen

1. `C:\Program Files\hdtrial\ergebnis.txt` (Schritte als Admin).
2. `C:\Users\hdtest\hdtrial-ergebnis\ergebnis.txt` (Schritt 6; im Explorer öffnen, **Fortsetzen**).

Darin stehen nur feste Wörter, Fehlercodes und Messzahlen; bitte trotzdem kurz drüberlesen. `roh.txt` daneben bleibt auf dem PC.

**Beide vor Schritt 9 kopieren**, denn 9 löscht das Konto und den Ordner. Meldet 9 „noch nicht alles“: neu starten oder `hdtest` abmelden und 9 noch einmal. Zum Schluss den entpackten Ordner löschen.
