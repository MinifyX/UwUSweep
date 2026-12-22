# Changelog

## 0.2.0-beta.1

- Neues Aussehen auf UwUSuite-Design 2.6: links die Liste, rechts die Details.
  Deinstallieren und Reste-Suche laufen direkt im Detail statt in einem eigenen Assistenten.
- Programme zeigen ihre echten Icons. Ohne Icon gibt es ein neutrales App-Symbol.
- Neues App-Icon: der Mülleimer-Sticker.
- Papierkorb statt Quarantäne: Dateien landen im Papierkorb des Systems,
  Registry- und Autostart-Einträge im Papierkorb von UwUSweep (30 Tage).
  Alte Quarantäne-Einträge bleiben wiederherstellbar.
- Autostart neu: Icons und Programmname, wie stark ein Eintrag den Start bremst,
  dazu Dienste und geplante Aufgaben (Windows), LaunchAgents/-Daemons (macOS)
  und systemd-Units (Linux). Pro Eintrag ein Schalter.
- „Installationen mitschreiben“ heißt jetzt „Installation beobachten“ und startet von
  selbst, wenn ein Setup über UwUSweep geöffnet wird: per Rechtsklick
  „Mit UwUSweep installieren“, „Öffnen mit“ oder Hineinziehen.
- Behoben: Der Name stand als „UwUUwUSweep“ in der Titelleiste.

## 0.1.0-beta.2

- Bewegung: Das Fenster öffnet sich mit einem Kreis aus dem Logo, die Markierung
  in der Seitenleiste gleitet zur gewählten Ansicht und Ansichten blenden sanft ein.
  Mit reduzierter Bewegung bleibt alles still.
- UwUSuite-Design 1.15.2.

## 0.1.0-beta.1

Erste Beta.

- App-Liste für Windows (Registry inkl. MSI, Store, winget), macOS (`.app`) und
  Linux (dpkg, pacman, rpm, Flatpak, Snap).
- Deinstallieren über den eigenen Deinstaller bzw. Paketmanager, unter Windows
  optional mit Wiederherstellungspunkt.
- Reste-Suche in den Stufen Sicher und Gründlich, Dateien und Registry.
- Quarantäne statt Löschen: Rückgängig per Klick, endgültig nach 30 Tagen.
- Installationen mitschreiben (Schnappschuss vorher/nachher).
- Autostart-Einträge ein- und ausschalten.
- Admin-Rechte nur bei Bedarf über einen geprüften Helfer.
- Setup für Windows (x64, ARM), macOS (universal), Linux (.deb, .rpm, portabel)
  und ein PKGBUILD für Arch.
