# MobaLedLib Studio

**A cross-platform desktop app (Windows, macOS, Linux) that replaces the Excel-based Program Generator of the [MobaLedLib](https://github.com/Hardi-St/MobaLedLib).**

![MobaLedLib Studio: a station with house lighting, gas lamps, signals and a level crossing](docs/screenshot.png)

> [!WARNING]
> **Beta.** Version `0.1.0-beta.6` has been tried on real hardware with a first set of effects on an MLL101
> (see the [changelog](CHANGELOG.md)), and the generated `LEDs_AutoProg.h` has not yet been compared with the
> output of the Excel tool. Do not rely
> on it for your layout yet. Test reports are very welcome (see [Help wanted](#help-wanted-testing)).

**📖 Manual:** the [MobaLedLib Studio wiki](https://github.com/CuriousTimo/MobaLedLib-Studio/wiki) explains installation, the editor, the chain view, the simulator and uploading, step by step with screenshots.

> [!NOTE]
> This is an independent community project. It is **not** made or endorsed by the MobaLedLib authors.

MobaLedLib is an Arduino library that drives WS2811/WS2812 LEDs, servos and sound modules on model railways.
Until now its effects were configured in `Prog_Generator_MobaLedLib.xlsm`, which needs desktop Excel on
Windows with macros enabled. MobaLedLib Studio does the same job as a native app written in Rust
([Tauri](https://tauri.app)) and stores layouts as plain JSON files.

## A look inside

The picture above is the example layout [`examples/Adorf station.json`](examples/Adorf%20station.json): a station with its building, gas lamps, a goods shed, two entry signals, a level crossing, an inn and a welding light, 25 LEDs in all. The selected row, the station building, is a "busy house" with five rooms; on the right are its rooms, its DCC address and its wiring, and below the table the LED bus shows where its LEDs sit.

| | |
| --- | --- |
| ![The effect gallery](docs/effect-gallery.png) | ![The generated LEDs_AutoProg.h](docs/generated-code.png) |
| **Effect gallery.** All 285 MobaLedLib effects by category, with a description and a form for their settings. | **Generated code.** The `LEDs_AutoProg.h` for the Arduino, as the Excel tool writes it. |

## Reference version

The behavior is ported from the VBA code and data sheets of:

| | |
|---|---|
| Excel workbook | `extras/Prog_Generator_MobaLedLib.xlsm`, **Program Generator 3.5.0** |
| MobaLedLib release | **3.5.0** |
| Upstream commit | [`a39a493`](https://github.com/Hardi-St/MobaLedLib/commit/a39a493d2177a70fae142c321b02b50072fd80f1) (2025-11-07, "Merge changes from beta 3.4.0D and change to release 3.5.0") |
| Workbook SHA-256 | `e419613c97e4419827298646bc9de536cd8e4088d6deb6bc8f0a0c8d1da82c59` |

The effect catalog in [`data/catalog.json`](data/catalog.json) (285 effects, 169 parameter descriptions,
3 platforms, texts in 7 languages) was extracted from that workbook's hidden sheets `Lib_Macros`,
`Par_Description`, `Platform_Parameters` and `Languages` with `mll extract-catalog`.
The extraction corrects a few spelling mistakes of the workbook (#38): see `correct` in
[`crates/mll-cli/src/extract.rs`](crates/mll-cli/src/extract.rs).

## Features

### Implemented in 0.1.0-beta.7

**Layouts and files**
- Layouts saved as readable JSON (`*.json`), with a format id and version for future migrations
- Several sheets per layout, each with its own command system (DCC, Selectrix, Märklin CAN, LocoNet)
- Import of Excel `.MLL_pgf` files (format V1.0 and V2.0, Windows-1252 or UTF-8, multi-line cells,
  input types in all 7 languages of the Excel tool)
- Export to `.MLL_pgf` V2.0, so a layout can go back into the Excel tool
- Opening layouts of the Python Program Generator (`.json`, e.g. V5.3.6b) as an import; saving asks for
  a new file, so the original stays as it is
- Recent files on the start screen and in *File › Open Recent*, "unsaved changes" indicator
- Native menu bar with keyboard shortcuts, native dialogs, open a file by dropping it onto the window
- Asks to save unsaved changes before closing, quitting or opening another layout

**Editor**
- Effect list with on/off switch, trigger (address and input type), effect, output and plug columns
- Grouping by the "Filter" column, text filter
- Inspector to edit description, address, input type, start value, group, distributor/plug and LED channel
- Expert fields for the raw macro text, LEDs, InCnt and Loc InCh
- Move, duplicate and delete rows; select several rows to move, enable or delete them together
- Undo and Redo for every change
- Comment rows between the effects
- Effect gallery with all 285 library effects, categories, search, descriptions in English, German,
  Dutch, French, Italian, Spanish or Danish (all but English and German are machine translations from the Excel tool)
- Parameter forms generated from `Par_Description` (lists, `Cx` channel selection, defaults, value ranges, hints)
- Room and light editor for `House()` and `GasLights()`
- Servos and sound modules are shown as such, not as LEDs
- LED bus overview of channel 0
- Chain view (*Table | Chain* above the table), read only: per LED channel the rows in chain order with their
  LED numbers, grouped by the "Verteiler / Stecker" columns; each distributor drawn as an MLL201, signal
  effects drawn as their DB light signal with the LED and output of each lamp

**Code generation** (port of `M06_Write_Header.bas`)
- Automatic LED numbering per LED channel, including single WS2811 channels (`C1-2`, `^`), several lines per
  cell and `// Set_LEDNr()` (port of `Update_Start_LedNr`)
- `LEDs_AutoProg.h` with `NUM_LEDS`, `LEDS_PER_CHANNEL`, the `Ext_Addr[]` table, `INCH_…` defines,
  `Set_Start_Values()`, the EEPROM `Store_Values[]` table and counters, `SETUP_FASTLED()` and the configuration array
- DCC address offset, Selectrix channel/bit addresses, duplicate address detection, Red/Green button pairs
- `DayAndNightTimer()`, `#LocInCh`, `// Define Input()` aliases, `House()` timing settings
- Variables as address and effects that set variables (`DstVar`)
- Switches: analog buttons (`SwitchA`), CD4017 keyboards (`SwitchB`, `SwitchC`), main board switches (`SwitchD`),
  the pin commands (`Set_Switch?_InpLst()`, `Set_CLK_Pin_Number()`, `Set_RST_Pin_Number()`, `Set_LDR_Pin_Number()`)
  and the darkness sensor (`#define READ_LDR`) (port of `M06_Write_Header_SW.bas`)
- Platform limits from `Platform_Parameters` (LED pins, maximum LEDs, supported protocols)
- Live validation: problems are shown on the row they belong to
- View and copy the generated header

**Simulator** (*Arduino › Simulate…*)
- Shows the LEDs of a sheet without an Arduino: they run in MobaLedLib 3.5.0's own engine, compiled into the app
- The configuration is compiled as the Excel tool's simulator does it (the Arduino AVR compiler of `arduino-cli`
  with `CONFIG_ONLY`), so it needs `arduino-cli`, the AVR boards and the library bundle
- An on/off switch for every input of the sheet; signals get a button per aspect (Hp 0, Ks 1, …)
- The signals of the sheet, lit live from the engine's LEDs; the LED strip grouped per LED channel
- Not yet compared with the Excel simulator; `LED_to_Var()` is not simulated

**Build and upload**
- Compile and upload with the official `arduino-cli` (found automatically, including the copy inside Arduino IDE 2)
- Serial port detection, board presets (Nano, Nano with old bootloader, Uno, ESP32, Pico)
- Live compiler output

**Command line tool `mll`**
- `mll generate` creates the header from a layout or `.MLL_pgf` file
- `mll convert` converts between JSON and `.MLL_pgf`
- `mll extract-catalog` rebuilds the effect catalog from a new Excel workbook

### Not supported yet

Rows that use one of these features are reported as an error instead of producing a wrong header.

| Feature of the Excel tool | Status |
|---|---|
| Return messages (`RM …`) in the address column (variables and switches as address are supported) | missing |
| Including other sheets (`include()`) | missing |
| Multiplexer dialog and `Multiplexer…` macros | missing |
| `LED_to_Var()` | missing |
| Serial sound channels (`S` in the LEDs column, `SOUND_CHANNEL_DEFINITON`) | missing |
| DMX512 output, virtual LED channels and `Set_LED_OutpPinLst()` | missing |
| Installing the AnalogScanner library for analog buttons on the Nano/Uno (Excel downloads it; install it in the Arduino IDE) | missing |
| `#define ENABLE_STORE_STATUS` in the macro column | missing |
| `Logic()` in the effect dialog (it can be typed into the expert fields) | missing |
| ESP32 extensions (`EX.…` macros) | missing |
| Color table dialog (`Set_ColTab`) and the Pattern Configurator | missing |
| Uploading the DCC / Selectrix / LocoNet receiver program to the second Arduino | missing |
| Test buttons on the sheet | missing |
| Import directly from `.xlsm` (use "Save data to file" in Excel and import the `.MLL_pgf`) | not planned |
| User interface in other languages than English: effect texts, generator messages and the texts the Excel tool shows too (column headers, `Config` page, some buttons) are translated; the rest of the app is English ([docs/translations.md](docs/translations.md)) | partly |
| Code-signed installers (macOS shows "unidentified developer", Windows SmartScreen warns) | missing |

### Planned

1. Verify the generated header against the Excel tool with real layouts (see below), then remove "untested"
2. Uploading the DCC/Selectrix receiver program
3. Sound channels, multiplexer, include, DMX
4. Translations of the user interface (German first)
5. Arduino setup inside the app: on the first upload, download `arduino-cli` and install pinned versions of
   MobaLedLib, FastLED and the board package into the app's own folders, so it doesn't depend on (or change)
   the user's Arduino IDE setup

## Help wanted: testing

The most useful contribution right now:

1. In Excel, open your layout, press "Save data to file" to get a `.MLL_pgf`, and keep the
   `LEDs_AutoProg.h` that Excel generated for the same sheet.
2. Run `mll generate yourfile.MLL_pgf 0 studio.h` (or use *Code* in the app).
3. Compare both files. Apart from the program name and the creation time in the first lines and in
   `START_MSG`, they should be identical. Please open an issue with any difference.

## Install

Step by step, with screenshots: [Installation](https://github.com/CuriousTimo/MobaLedLib-Studio/wiki/Installation) in the wiki.

Download the installer for your system from the [Releases](https://github.com/CuriousTimo/MobaLedLib-Studio/releases) page:

- **Windows:** `MobaLedLib Studio_x.y.z_x64-setup.exe`
- **macOS:** `.dmg` for Apple Silicon (`aarch64`) or Intel (`x64`). The app is signed ad hoc, not with an
  Apple Developer ID, so the first time macOS says it cannot check the app ("unidentified developer"). Allow it once:
  - **macOS 15 (Sequoia) and later:** double-click the app and close the warning, then open
    **System Settings → Privacy & Security**, scroll down and click **Open Anyway** next to
    "MobaLedLib Studio was blocked", and confirm with your password.
  - **macOS 14 (Sonoma) and earlier:** right-click the app and choose **Open**.
- **Linux:** `.deb`, `.rpm` or `.AppImage`

For uploading you also need:

1. [`arduino-cli`](https://arduino.github.io/arduino-cli/latest/installation/) (or Arduino IDE 2, which contains it)
2. The MobaLedLib libraries in the versions that work together: download the bundle from
   [MobaLedLib-Libraries](https://github.com/CuriousTimo/MobaLedLib-Libraries) and copy its folders into the
   `libraries` folder of your sketchbook (the page explains it step by step). Don't let the Arduino IDE
   update them: MobaLedLib 3.5.0 doesn't compile with a newer FastLED such as 3.10
   (`using typedef-name 'using CRGB = struct fl::CRGB' after 'struct'`).
3. The board package, for the Nano: `arduino-cli core install arduino:avr@1.8.6` (the versions for ESP32 and
   Pico are on the same page).

## Build from source

Requirements: Rust (stable), a C++ compiler (Xcode command line tools, GCC, or on Windows `clang-cl` from
LLVM), and on Linux the WebKitGTK libraries
(`sudo apt install libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`). Node.js is **not** needed:
the frontend is plain HTML, CSS and JavaScript in `app/ui`.

The simulator compiles MobaLedLib and FastLED from git submodules; clone with `--recursive` or run
`git submodule update --init` once.

```sh
cargo run -p mobaledlib-studio        # start the app
cargo run -p mobaledlib-studio -- "examples/Adorf station.json" --row 2 --view gallery
                                      # open a file, select a row, open a view (gallery, header, upload, settings, simulate, chain)
cargo test --workspace                # run the tests
cargo run -p mll-cli -- generate layout.json
```

Installers are built with the Tauri CLI: `cargo install tauri-cli --version "^2"`, then `cd app && cargo tauri build`.
On macOS, `cargo tauri build --bundles app` is enough to get `target/release/bundle/macos/MobaLedLib Studio.app`.
Start that, not the bare `target/release/mobaledlib-studio` binary: macOS opens a bare binary in Terminal, and it
has no app icon, because the icon and the app metadata live in the `.app` bundle.

## Project layout

```
crates/mll-core     data model, .MLL_pgf import/export, catalog, LED numbering, header generation
crates/mll-cli      the `mll` command line tool
crates/mll-sim      LED simulator: the MobaLedLib 3.5.0 engine and FastLED (Jueff fork a55f336) compiled for
                    the computer (submodules in crates/mll-sim/vendor)
app/src-tauri       the desktop app (Tauri 2): commands, file dialogs, arduino-cli integration
app/ui              the user interface (no build step)
data/catalog.json   effect catalog extracted from the Excel workbook
```

## Versioning and releases

The project follows [Semantic Versioning](https://semver.org). Until 1.0 the layout file format and the
features can still change; pre-releases carry a suffix such as `-beta.1`. The version is set once in the
workspace `Cargo.toml` and used by every crate and by the app. Changes are listed in [CHANGELOG.md](CHANGELOG.md).

To release, update the version in `Cargo.toml` and the changelog, then push a matching tag:

```sh
git tag v0.1.0-beta.1
git push origin v0.1.0-beta.1
```

GitHub Actions then builds the installers for Windows, macOS (Apple Silicon and Intel) and Linux and the `mll`
binaries, and attaches them to a draft release. Tags with a suffix are published as pre-releases.

## Contributors

- **Jeroen** ([@Jv0xB](https://github.com/Jv0xB)): testing on real MobaLedLib hardware, bug reports and
  ideas, the idea and first editor for the graphical view of the LED chain (discussion #7), the shared parts
  of the module drawings (`data/modules/parts.svg`, from his proposal in discussion #37), and the design of
  the module drawings.

## License and credits

Licensed under the [GNU Lesser General Public License v2.1](LICENSE) or later, like the MobaLedLib.

MobaLedLib and the Excel Program Generator are by Hardi Stengelin, Jürgen Winkler and the MobaLedLib community.
The effect catalog, effect descriptions and the code generation rules are taken from their work.

The DB light signal drawings of the module library (`data/modules/signal-*.svg`, written by
`scripts/signal_svgs.py`; preview in `docs/images/signals.png`) are taken from the signal faces of
[Hive-Rail](https://github.com/CuriousTimo/Hive-Rail) (`assets/signals`, drawn by `tools/signal_faces.py`),
a project by the same author.
