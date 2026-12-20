# PrismPlay

**Dynamic Glass Desktop Client for YouTube Music**

[English](#english) | [Polski](#polski)

---

<a id="english"></a>
## English

**PrismPlay** is a lightweight desktop client for **YouTube Music** built on Electron, featuring a modern **Dynamic Glass** UI, a 10-band WebAudio Equalizer, beat-reactive spectrum visualizer, synced karaoke lyrics, and a dedicated Windows installer & uninstaller (with live **PL / EN** language switching).

### Key Features
- **Dynamic Glass UI** — sleek translucent panels, floating player bar, adaptive accent & animated background extracted from the current album cover, and **PL / EN** interface language toggle.
- **Audio Engine (WebAudio)** — 10-band Equalizer with presets, Sub-Bass Boost, Volume Normalization, Night Mode (dynamic compression), L/R Balance, Audio Output Device selector (`setSinkId`), and a compact **Quick EQ & Audio Output** popover right on the player bar.
- **Beat-Reactive Visualizer** — responsive frequency spectrum visualizer centered above the player bar, smoothly fading down on pause.
- **Synced Lyrics (Karaoke)** — automatic synced lyrics via LRCLIB (with NetEase & Lyrics.ovh fallback), manual timing offset (`-` / `+`), and live verse highlighting.
- **Playback & Extras** — SponsorBlock segment skipping, Crossfade, global media hotkeys, Discord Rich Presence, local listening stats, theme export/import, and RAM memory protection watchdog.

### Installation (Windows)
1. Download the latest `PrismPlay-Setup.exe` from **[Releases](https://github.com/polsacik67/PrismPlay/releases)**.
2. Run the installer (you can switch between **PL** and **EN** in the top-right corner).
3. **Google Sign-In:** Because Google blocks sign-in inside embedded Electron browsers, PrismPlay includes a built-in bilingual **Login / Cookie Import Guide** (`LOGIN-GUIDE-PL-EN.txt`) and an in-app cookie importer so you can sign in using your regular browser's cookies.

### Repository Structure
- `resources/app/` — main Electron application (`lib/main.js`, `inject/custom.js`, `package.json`)
- `installer/` — C# (WPF) source & PowerShell build script for `PrismPlay-Setup.exe` and `Uninstall.exe`
- `extension/` — companion browser extension variant

---

<a id="polski"></a>
## Polski

**PrismPlay** to lekki klient desktopowy dla **YouTube Music** oparty na Electronie, wyposażony w motyw **Dynamic Glass**, 10-pasmowy korektor audio (EQ), wizualizer widma reagujący na beat, zsynchronizowane teksty karaoke oraz dedykowany instalator i deinstalator Windows (z przełącznikiem języka **PL / EN**).

### Najważniejsze funkcje
- **Dynamic Glass UI** — nowoczesne półprzezroczyste panele, pływający pasek odtwarzania, dynamiczny akcent i animowane tło z okładki utworu oraz przełącznik języka **PL / EN**.
- **Silnik Audio (WebAudio)** — 10-pasmowy Equalizer z presetami, Sub-Bass Boost, Normalizacja głośności, Tryb nocny (kompresja dynamiki), Balans L/P, wybór urządzenia wyjściowego audio (`setSinkId`) oraz szybki panel **mini-EQ i wyjścia audio** na pasku odtwarzania.
- **Visualizer widma** — responsywny wizualizer reagujący na beat, wyśrodkowany nad paskiem odtwarzania i płynnie opadający po zatrzymaniu utworu.
- **Zsynchronizowane teksty (Karaoke)** — automatyczne teksty z LRCLIB (oraz zapasowych źródeł NetEase / Lyrics.ovh), ręczna korekta przesunięcia (`-` / `+`) i podświetlanie aktywnego wersu.
- **Odtwarzanie i dodatki** — pomijanie fragmentów SponsorBlock, Crossfade, globalne skróty klawiszowe, Discord Rich Presence, lokalne statystyki słuchania, eksport/import motywu oraz ochrona pamięci RAM (watchdog).

### Instalacja (Windows)
1. Pobierz najnowszy plik `PrismPlay-Setup.exe` z zakładki **[Releases](https://github.com/polsacik67/PrismPlay/releases)**.
2. Uruchom instalator (w prawym górnym rogu możesz przełączyć język **PL / EN**).
3. **Logowanie Google:** Ponieważ Google blokuje logowanie bezpośrednio w osadzonym oknie Electrona, PrismPlay zawiera wbudowany dwujęzyczny poradnik **LOGIN-GUIDE-PL-EN.txt** oraz importer plików cookies z Twojej przeglądarki.

### Struktura repozytorium
- `resources/app/` — kod główny aplikacji Electron (`lib/main.js`, `inject/custom.js`, `package.json`)
- `installer/` — kod C# (WPF) oraz skrypt budujący `PrismPlay-Setup.exe` i `Uninstall.exe`
- `extension/` — wariant rozszerzenia przeglądarkowego
