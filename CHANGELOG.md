# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0-beta.7] - 2026-12-19

Not yet tried on hardware and still not compared with the Excel tool. The header of an existing layout doesn't
change, apart from the automatic "Row N" comments of a Python Program Generator import (empty rows are no longer
taken over, #58). New effects get `Sec` instead of `Sek` in their default times, which compiles to the same.

### Added
- Undo and Redo (*Edit* menu, ⌘Z / ⇧⌘Z, on Windows and Linux Ctrl+Z / Ctrl+Shift+Z) for every change to the layout (#94, #96).
- Select more than one effect: Ctrl/⌘-click, Shift-click, ⌘A/Ctrl+A, Esc. The Inspector then moves, duplicates,
  deletes, enables or groups them all; the Delete key deletes the selection (#56, #89, #93).
- Comment rows between the effects, as in the Excel tool, with *Add Comment*; a comment turned into an effect is
  enabled (#58, #88, #90).
- *File › Open Example* and an *Examples* list on the start screen, with the examples built into the app (#92).
- Rename or remove a group from its right-click menu in the sidebar (#95).
- Extensions beyond the Excel tool (D#78). The layout keeps them; the header and the `.MLL_pgf` file for the Excel
  tool get plain MobaLedLib:
  - a range of names in Counter's list: `Out0..Out3` stands for `Out0, Out1, Out2, Out3` (#55);
  - brackets in the expression of *Logical link*, such as `(#InCh AND #InCh+1) OR #InCh+2` (#60). A bracket that
    would change the meaning (MobaLedLib reads AND before OR) is an error on its row;
  - red, green and blue next to `C1`, `C2` and `C3` in the effect window, the Inspector and the Output column (#42).

### Changed
- *Change effect* opens in the effect's own group, scrolled to it (#43, #77).
- The LED bus highlights a shared LED for every row that uses it, such as the single channels of one WS2811 (#83).
- The recent layouts list keeps the file name visible and shows the full path as a tooltip (#79).
- The group field in the Inspector is called *Group*, sits below the name and offers the existing groups (#40).
- Rows with `Next_LED(-N)` show `Back N · reuses #X` in the Output column instead of a negative LED count.
- *File › Open Recent* shows the layout names.

### Fixed
- Spelling mistakes taken over from the workbook (#38): the titles of `Leuchtfeuer` (Beacon) and
  `DEBUG_SOUND_CHANNEL` in all languages, `Sek` → `Sec` in 14 default times, English labels start with a capital.

## [0.1.0-beta.6] - 2026-12-12

Tried on real hardware by Jeroen (@Jv0xB) on an MLL101 with two WS2812 (#3): the heartbeats, Constant LED, the
indicators, Counter, Random switching sequentially, Manipulate LED number, Button not illuminated (1 function),
Control mainboard LEDs, Reserve LEDs, Logical link and Toggle flip flop. The generated `LEDs_AutoProg.h` has
still not been compared with the Excel tool's. Nothing in this release changes the header of an existing layout.

### Added
- Upload to a Nano: Studio detects the old or new bootloader itself, as the Excel tool does, and shows what it is
  doing and for how long (#34, #50). Not yet tried on a real Nano.
- *File › Open Recent* with the recently opened layouts (#39).
- Right-click menu of a sheet with *Layout Settings…* and *Delete Sheet…* (#52), and *Add Effect…* in the
  right-click menu of a row (#57).
- Each row of the table starts with its row number in the sheet, the number the messages use; the error mark
  sits beside it (#61).

### Changed
- The top of the sheet (filter, Table/Chain, *Add effect*) stays in view while the table scrolls (#57).
- For an effect without `#InCh`, like the heartbeats, the Inspector disables the address, bit position and type
  fields (#63).
- The Inspector shows `Cx` instead of `=> Dialog` for the LED channel (#42), and the group hint names the
  *Filter* field (#40).

### Fixed
- Counter: the "…" field (the target variables) kept only the text before the first comma (#55).
- Logical link: the effect window showed the rooms of House instead of a field for the expression, and the effect
  could not be added; the number of input channels is now set as the Excel tool does (#60).
- Windows: the keyboard shortcuts (Ctrl+S, …) did nothing; only the menu worked (#32). Not yet tried on Windows.
- The search fields put the cursor at the end after each key (#59).
- Ctrl+F in *Show Generated Code* also searched the table behind the window (#62).

## [0.1.0-beta.5] - 2026-12-05

Tried on real hardware only with Heartbeat effects on an MLL101 (#3). The header changes only for layouts that use
`Mainboard_LED()`.

### Added
- Layouts of the Python Program Generator (pyProgramGenerator, e.g. V5.3.6b): a `.json` with `Workbookdata` opens
  as an import, like a `.MLL_pgf`; saving asks for a new file (#45, #48).
- `Mainboard_LED()` generates what the Excel tool 3.5.0 generates instead of being refused: the `#define` in
  `Config[]`, pin names (D2…D13, A0…A5), the heartbeat LED moving to A3 for LED 13, and Excel's error for LED 4
  when A3 is in use (#47).
- Shared parts for the module drawings in `data/modules/parts.svg`, used with `<use href="#mod_…"/>` (#37, #46).
- CONTRIBUTING.md.

### Changed
- Upload dialog: *Refresh* shows that it is checking and when it last checked; arduino-cli and the library are not
  checked again once found, until a build fails or *Refresh* is used; the port list loads in the background (#29, #49).

### Fixed
- Windows: arduino-cli added to PATH is found without restarting Studio (#29, #49). Not yet tried on a Windows PC.

## [0.1.0-beta.4] - 2026-11-25

Still untested on real hardware. Nothing in this release changes `LEDs_AutoProg.h`.

### Added
- Module library (`data/modules/modules.json` and SVGs): the MobaLedLib boards (MLL101, MLL201, 503, 504, 521,
  295, WS2811 breakout, WS2812, single LED, lamps) and 11 DB light signals (H/V, Ks, Sh), with their ports,
  connectors and wiki.mobaledlib.de sources. Not from the Excel workbook: a deliberate exception for the
  drawings. For each workbook signal macro the library says which output lights each lamp, found by running
  the macro in the simulator. The signal drawings come from
  [Hive-Rail](https://github.com/CuriousTimo/Hive-Rail) (#17, #19).
- Chain view (*Table | Chain* above the table), read only: per LED channel the rows in chain order with their
  LED numbers, grouped by the "Verteiler / Stecker" columns. Disabled rows take no LEDs. A plug that comes
  back later in a channel is flagged. Each distributor is drawn as an MLL201 and clicking an output selects
  its row. Signal effects are drawn as their signal, all to one scale. The table stays leading: the view
  never changes rows (#18).
- Simulator: the signals of the sheet, lit live from the engine's LEDs. Signals switch per aspect (Hp 0,
  Ks 1 + Zs 3, …) instead of one switch per input. The LED strip is grouped per LED channel. Hovering a
  signal, lamp, button or LED marks what belongs to it. A WS2811 driving single lamps shows as one dot in the
  colour of its brightest lit lamp (#19).
- `--view chain` opens the chain view at start.

### Fixed
- arduino-cli: the sketchbook and data folders are read with `config get`, which also gives the defaults.
  With arduino-cli 1.x, `config dump` lists only what is set in the config file, so a plain Arduino IDE
  install was reported as "MobaLedLib not installed".

## [0.1.0-beta.3] - 2026-11-20

### Added
- Simulator (Arduino ▸ Simulate…): the LEDs of a sheet run in the engine of MobaLedLib 3.5.0 itself (tag
  `v3.5.0`, with FastLED from the Jueff fork `a55f336`, as the Excel tool installs), compiled into the app
  (crate `mll-sim`). The `Config[]` bytes are made as the Excel tool's simulator makes them: the generated
  header is compiled with the Arduino AVR compiler of arduino-cli and `CONFIG_ONLY`. The window shows the
  LEDs in strip order and a switch for each input. LED2Var is not simulated; not compared with the Excel
  simulator.
- Variables as address: standard inputs (`SI_1`, `SI_0`, …), the generated `INCH_…` defines, `LOC_INCH<n>`
  and names given with `// Define Input(Name)`, as the Excel tool checks them (`Valid_Var_Name`,
  `Add_InpVars`, `Check_Detected_Variables`); an input variable that is never set is an error. Not yet
  compared with the Excel output. Return messages (`RM …`) are still refused.
- Effects that set variables (`DstVar`): MonoFlop, flip-flops, Counter, Random, RandMux, Schedule,
  PushButton… The variables they set get their `#define` channels after the input channels, with
  `START_VARIABLES`, `START_SEND_INPUTS`, `TOTAL_SEND_INPUTS` and `TOTAL_VARIABLES`, as the Excel tool
  writes them (`Add_Inp_and_DstVars`, `Print_DstVar_List`); a variable set more than once is a warning.
  Not yet compared with the Excel output.
- Switches: analog buttons (`SwitchA`), CD4017 keyboards (`SwitchB`, `SwitchC`) and main board switches
  (`SwitchD`), with the pin commands `Set_Switch?_InpLst()`, `Set_CLK_Pin_Number()`, `Set_RST_Pin_Number()`,
  `Set_LDR_Pin_Number()`, the darkness sensor (`#define READ_LDR`) and `#define SWITCH_DAMPING_FACT`, as
  `Write_Switches_Header_File_Part_A` writes them (switch defines, `CTR_CHANNELS_…`, `START_SWITCHES_…`,
  `TOTAL_SWITCHES_…`, `Additional_Setup_Proc()`, `Additional_Loop_Proc()`); pins are checked like Excel does
  (valid pins of the platform, pin aliases, duplicates between the lists, SPI pins). An error in the first scan
  now stops the generation, as in Excel. The AnalogScanner library is not installed automatically. Not yet
  compared with the Excel output.
- The catalog now holds the workbook's hidden `Languages` sheet (1093 rows, German, English, Dutch, French,
  Italian, Spanish, Danish), and `mll-core` looks a text up there as `Get_Language_Str` does: in any cell,
  row by row, formula cells left out, with English and then the text itself as fallback.

### Changed
- Upload: when the MobaLedLib library is missing, the upload window links to the library bundle
  ([MobaLedLib-Libraries](https://github.com/CuriousTimo/MobaLedLib-Libraries): all libraries in the versions
  of the Excel tool, FastLED from the Jueff fork) instead of `arduino-cli lib install MobaLedLib`, which
  installs the newest FastLED that MobaLedLib 3.5.0 doesn't compile with. The README says the same.
- The errors and warnings of the header generation are now the Excel tool's own texts, translated through
  the `Languages` sheet into the language chosen for the effect texts. The texts are taken as Excel shows
  them, including the flaws of the machine translations (a "|" without a line end, missing spaces). Three
  texts are not found in the sheet by Excel either and stay German in every language. Row numbers in the
  texts are the app's row numbers, not Excel's sheet rows. Messages without an Excel counterpart stay
  English (listed in `mll-core/src/gen_text.rs`).
- The user interface uses the Excel tool's texts where Excel shows the same thing: the column headers
  (table and inspector), the input types, the Märklin CAN protocol name, the `Config` page labels (House()
  times, DCC offset, color test, language) and the Cancel and Close buttons, in the chosen language
  (`mll-core/src/ui_text.rs`). They are taken literally, so English shows Excel's "Activ", "Start- val",
  "Distribution- number". The language setting now covers the effect texts, the messages and these texts.
  All other texts of the app are our own and stay English, listed in `docs/translations.md`. Messages show
  their line ends.

## [0.1.0-beta.2] - 2026-11-18

Still untested on real hardware.

### Added
- Example layout `examples/Adorf station.json` (25 LEDs, generates without warnings) and README screenshots
- Opening a layout or `.MLL_pgf` file given at start ("Open with"); `--row N` and `--view gallery|header|upload|settings`

### Fixed
- Changing the group or the filter now keeps the inspector and the LED bus on a row the table shows: the
  row last selected in that group, else the first one shown; LEDs of hidden rows are dimmed on the LED bus (#4)
- The "Unsaved changes" chip no longer shows right after opening or saving
- README: how to open the unsigned app on macOS 15 and later

## [0.1.0-beta.1] - 2026-10-27

First public beta. Untested on real hardware.

### Added
- Layout editor with sheets, effect list, inspector and effect gallery for all 285 MobaLedLib effects
- JSON layout files, import and export of Excel `.MLL_pgf` files
- Generation of `LEDs_AutoProg.h`, ported from the Excel Program Generator 3.5.0
- Compile and upload through `arduino-cli`
- `mll` command line tool: `generate`, `convert`, `extract-catalog`
- Test that adds every catalog effect with its form defaults and generates the header
- Native menu bar (File, Edit, Effect, Arduino, Window) with keyboard shortcuts; replaces the File menu inside the window
- Asks "Save / Don't Save / Cancel" before closing, quitting or opening another layout with unsaved changes
- Open a layout or `.MLL_pgf` file by dropping it onto the window
- Right-click menu on effects: Change, Duplicate, Move Up/Down, Delete
- Own About window with version, author and links to GitHub and the author's site (the native about panels can't show links)
- Delete Effect asks for confirmation
- Window › Close Window (⌘W)
- Effect texts in all 7 languages of the catalog (Italian, Spanish and Danish were missing)

### Changed
- README: install FastLED 3.9.12 with MobaLedLib 3.5.0; the newest FastLED doesn't compile with it
- Confirmations use native dialogs
- Buttons that only repeated a menu item are gone: Open, Save and Import (File menu), Code (Arduino menu), the settings gear (the board in the status bar and ⌘, open the settings) and the Move/Duplicate/Delete buttons in the inspector (right-click menu and Effect menu). Add effect, Change… and Upload stay as buttons
- The interface behaves like a desktop app: system font, arrow cursor, no text selection or browser context menu outside text fields, dark title bar

### Fixed
- Switching the effect text language in the effect gallery emptied the list when a category was selected
- Effect and parameter texts that are empty in the chosen language now fall back to English, then German
- The effect gallery offered only English and German, the layout settings four languages
- Windows: arduino-cli no longer opens a console window for every call
- Effects with an LED channel (Servo, Const, Blinker, SingleLedSignal, … — more than 40) had no C1/C2/C3 choice in the effect form; servos then got no LED number and were missing from the LED bus
- Effects with `#LocInCh`, `#LED` or `#InCh` in their definition (Flash, RandWelding, Def_Neon_Misha, Herz_MoRelais, PushButton2I_…, all MP3_… effects) asked for these placeholders instead of filling them in
- An effect without an LED channel is refused instead of being added without LEDs; existing rows like that get a warning
- Effects whose definition is a comment or `#define` (`// Set_LEDNr`, `// Next_LED`, `// Reserve LEDs`, `// Define Input`, the pin settings) lost their `//` and produced code that doesn't compile
- `ConstrWarnLight` produced a macro that doesn't exist in the library; it now becomes `ConstrWarnLight<n>` or `ConstrWarnLightFlash<n>` with LEDs `C1-<n>`, like Excel
- Color fields (`Col0`…`Col5` of the PushButton_RGB effects) are passed as separate numbers, like Excel
- Effects that set variables (MonoFlop, flip-flops, Counter, Random, RandMux, Schedule, PushButton…) are reported as not supported yet instead of producing a header that doesn't compile
- Garbled characters in the machine translated effect texts (`Ã¢ â‚¬ Å“`, `â€‹`, `%28%29`, invisible zero-width spaces); `mll extract-catalog` now repairs them

[Unreleased]: https://github.com/CuriousTimo/MobaLedLib-Studio/compare/v0.1.0-beta.7...HEAD
[0.1.0-beta.7]: https://github.com/CuriousTimo/MobaLedLib-Studio/compare/v0.1.0-beta.6...v0.1.0-beta.7
[0.1.0-beta.6]: https://github.com/CuriousTimo/MobaLedLib-Studio/compare/v0.1.0-beta.5...v0.1.0-beta.6
[0.1.0-beta.5]: https://github.com/CuriousTimo/MobaLedLib-Studio/compare/v0.1.0-beta.4...v0.1.0-beta.5
[0.1.0-beta.4]: https://github.com/CuriousTimo/MobaLedLib-Studio/compare/v0.1.0-beta.3...v0.1.0-beta.4
[0.1.0-beta.3]: https://github.com/CuriousTimo/MobaLedLib-Studio/compare/v0.1.0-beta.2...v0.1.0-beta.3
[0.1.0-beta.2]: https://github.com/CuriousTimo/MobaLedLib-Studio/releases/tag/v0.1.0-beta.2
[0.1.0-beta.1]: https://github.com/CuriousTimo/MobaLedLib-Studio/releases/tag/v0.1.0-beta.1
