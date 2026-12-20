# PrismPlay

Lekki klient desktopowy dla **YouTube Music** (Electron) z motywem **Dynamic Glass**, korektorem audio (EQ), wizualizerem widma, zsynchronizowanymi tekstami piosenek oraz dedykowanym instalatorem Windows.

## Najważniejsze funkcje
- **Dynamic Glass UI** — przezroczyste, nowoczesne panele, pływający pasek odtwarzania, dynamiczne tło z okładki utworu.
- **Audio Engine (WebAudio)** — 10-pasmowy Equalizer z presetami, Sub-Bass Boost, Normalizacja głośności, Tryb nocny, Balans L/P, wybór urządzenia wyjściowego audio (`setSinkId`) oraz szybki panel mini-EQ na pasku odtwarzania.
- **Visualizer widma** — responsywny wizualizer reagujący na beat nad paskiem odtwarzania.
- **Zsynchronizowane teksty (Karaoke)** — integracja z LRCLIB oraz zapasowymi dostawcami tekstów, ręczna korekta opóźnienia (`-` / `+`).
- **Dodatki** — SponsorBlock, Crossfade, skróty klawiszowe, Discord Rich Presence, eksport/import motywu oraz tryb oszczędzania RAM (watchdog pamięci).

## Instalacja (Windows)
Pobierz najnowszy plik `PrismPlay-Setup.exe` z zakładki **[Releases](https://github.com/polsacik67/PrismPlay/releases)** i uruchom instalator.

## Struktura repozytorium
- `resources/app/` — kod główny aplikacji Electron (`lib/main.js`, `inject/custom.js`, `package.json`)
- `installer/` — skrypty i kod C# (WPF) do budowy `PrismPlay-Setup.exe` oraz `Uninstall.exe`
- `extension/` — wariant rozszerzenia przeglądarkowego
