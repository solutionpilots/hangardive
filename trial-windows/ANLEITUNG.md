# HangarDive auf Windows: der Versuch

**Am besten einen PC nehmen, der danach neu aufgesetzt wird**, ohne wichtige Daten. Das Wegwerf-Programm schaltet eine Windows-Funktion ein, legt ein Konto an und installiert einen Dienst mit Systemrechten. Es startet kleine Linux-VMs (Rechner im Rechner) ohne Netzwerk und misst. Es schickt nichts irgendwohin.

## Der PC

Intel oder AMD (nicht ARM), Windows 11 Home ohne Insider-Programm, 16 GB Speicher, 15 GB frei. Am aussagekräftigsten ohne WSL und Hyper-V.

## Schritte

Vor dem Entpacken: Rechtsklick auf die ZIP-Datei, Eigenschaften, Haken bei **Zulassen**. Entpacken und gleich anfangen.
„Als Admin“ heißt: Rechtsklick auf die Datei, **Als Administrator ausführen**. Vor jeder Änderung wird gefragt.

**Zuerst** im entpackten Ordner `0-einrichten.cmd` als Admin: Es legt `C:\Program Files\hdtrial` an und baut dort.
**Danach nur noch die Dateien in `C:\Program Files\hdtrial`** (im Explorer „Programme“).

| Datei (als Admin) | Was passiert | Bei Fehler oder Abbruch |
|---|---|---|
| `0-einrichten.cmd` | Richtet ein. | Bild schicken. „Den Ordner gibt es schon“: siehe „Wenn etwas nicht geht“. |
| `1-pruefen.cmd` | Sieht sich den PC an. | Bild schicken. |
| `2-windows-funktion.cmd` | Schaltet „Plattform für virtuelle Computer“ ein, dann Neustart. | Noch einmal 2. Bleibt es dabei: 9. |
| `3-platte.cmd` | Lädt Debian (307 MB), baut die Platte (etwa 8 GB). Kann Windows das Paket nicht entpacken, fragt es, ob es stattdessen 3 GB laden soll. | Noch einmal 3. Bleibt es dabei: 9. |
| `4-versuch.cmd` | Ein Start, 20 Starts, zwei VMs, Programm abbrechen. Bis etwa 30 Minuten. | Noch einmal 4. Sonst weiter mit 5. |
| `5-helfer.cmd` | Legt das Konto `hdtest` an (Kennwort selbst wählen), installiert den Dienst. | Noch einmal 5. Es macht weiter, wo es stand. |
| `6-ohne-rechte.cmd` | **Im Konto `hdtest`, nur Doppelklick.** Dasselbe ohne Rechte. Bis etwa 30 Minuten. | Antwortet der Helfer nicht: noch einmal 5, dann 6. |
| `7-helfer-abbruch.cmd` | Bricht den Dienst ab, während eine VM läuft. | Weiter mit 9. |
| `9-zurueck.cmd` | Nimmt alles zurück, mit Rückfragen. | Siehe unten. |

- **Neustart steht aus** (nach 2, oder ein Schritt sagt es): neu starten (Start, Ein/Aus, Neu starten), dann den Schritt wiederholen.
- Nach 5 nicht neu starten. Falls doch: vor 6 noch einmal 5.
- Abgebrochen (Fenster zu, Strom weg) und nicht weitermachen: weiter bei „Erst sichern, dann aufräumen“, auch ohne Ergebnis.

## Wenn etwas nicht geht

- „Den Ordner gibt es schon“: War er schon vor dem Versuch da, **bleibt er unberührt**: nichts darin starten oder löschen, Bild schicken. Nur wenn `0-einrichten.cmd` ihn selbst angelegt hat (dort mit „ja“ geantwortet, Fenster vorzeitig zu), darf er von Hand gelöscht werden.
- Blockiert Windows das gebaute Programm („intelligente App-Steuerung“): **nicht abschalten**, nur melden. Abgeschaltet lässt sie sich je nach Windows-Stand erst nach Neuinstallation wieder einschalten.
- Laufen keine VMs, kann „Virtualisierung“ im BIOS aus sein. Das zeigt Schritt 1.

## Erst sichern, dann aufräumen

1. Die Ergebnisdateien, **die es gibt**, außerhalb des Versuchsordners speichern (Desktop oder USB-Stick), denn 9 löscht sie. Nach einem Abbruch fehlt vielleicht eine.
   `C:\Program Files\hdtrial\ergebnis.txt` und `C:\Users\hdtest\hdtrial-ergebnis\ergebnis.txt` (im Explorer öffnen, **Fortsetzen**).
2. `hdtest` **abmelden** (nicht nur den Benutzer wechseln), auch nach einem Abbruch in Schritt 5 oder 6.
3. `9-zurueck.cmd` als Admin.

- „Noch nicht alles zurückgenommen“: die Zeilen darüber lesen, abmelden oder neu starten, 9 noch einmal.
- „Die Aufzeichnung fehlt oder ist nicht vollständig“: 9 ändert und löscht dann nichts. Bild schicken, PC neu aufsetzen.

In den Ergebnisdateien stehen nur feste Wörter, Fehlercodes und Messzahlen; bitte trotzdem kurz drüberlesen. `roh.txt` daneben nicht schicken. Zum Schluss den entpackten Ordner löschen.
