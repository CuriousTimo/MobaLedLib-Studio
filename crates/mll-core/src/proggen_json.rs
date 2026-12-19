//! Import of the layout files of the Python Program Generator (pyProgramGenerator, e.g. V5.3.6b),
//! issue #45.
//!
//! Such a file is JSON with the workbook's sheets under `Workbookdata`, in file order. Per sheet,
//! `TKSHEET_data` holds the sheet's table: row 0 has the sheet settings (the page id `DCC`,
//! `Selectrix`, `CAN` or `LNet` at index 1, and the `--board` build options), row 1 the column
//! headers, and the rows after that the layout rows. Their columns are those of a `.MLL_pgf` line,
//! with two extra columns (Icon and Name) after the plug, and `*` in the Aktiv column for an active
//! row. Sheets that are no layout sheet (like `Config`) and sheets without rows are left out.

use std::fmt;

use serde::de::{Deserializer, MapAccess, Visitor};
use serde::Deserialize;
use serde_json::Value;

use crate::model::{Layout, Protocol, Row, Sheet, LAYOUT_FORMAT, LAYOUT_VERSION};
use crate::pgf::{fqbn_from_build_options, parse_row, set_board};
use crate::Error;

#[derive(Deserialize)]
struct File {
    #[serde(rename = "Workbookdata")]
    workbook: Sheets,
}

#[derive(Deserialize)]
struct PySheet {
    #[serde(rename = "TKSHEET_data", default)]
    data: Vec<Vec<Value>>,
}

/// The sheets in the order of the file (a JSON object, read without sorting its keys).
struct Sheets(Vec<(String, PySheet)>);

impl<'de> Deserialize<'de> for Sheets {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = Sheets;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("the workbook's sheets")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut m: A) -> Result<Sheets, A::Error> {
                let mut out = Vec::new();
                while let Some((k, v)) = m.next_entry::<String, PySheet>()? {
                    out.push((k, v));
                }
                Ok(Sheets(out))
            }
        }
        d.deserialize_map(V)
    }
}

/// Whether `text` looks like a Python Program Generator layout (has `Workbookdata`).
pub fn is_proggen_json(text: &str) -> bool {
    serde_json::from_str::<Value>(text).is_ok_and(|v| v.get("Workbookdata").is_some_and(Value::is_object))
}

fn text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

/// Columns of the plug and the two extra columns (Icon, Name) after it; one later on Selectrix.
fn icon_col(protocol: Protocol) -> usize {
    if protocol == Protocol::Selectrix {
        10
    } else {
        9
    }
}

/// Parse a Python Program Generator layout into a layout.
pub fn import(text_in: &str, name: &str) -> Result<Layout, Error> {
    let file: File = serde_json::from_str(text_in)?;
    let mut sheets = Vec::new();
    let mut fqbn: Option<String> = None;
    for (sheet_name, sheet) in file.workbook.0 {
        let Some(head) = sheet.data.first() else { continue };
        let Some(protocol) = head.get(1).and_then(|v| Protocol::from_page_id(&text(v))) else { continue };
        if fqbn.is_none() {
            fqbn = head.iter().map(text).find_map(|c| fqbn_from_build_options(&c));
        }
        let skip = icon_col(protocol);
        let mut rows = Vec::new();
        for r in sheet.data.iter().skip(2) {
            let cells: Vec<String> = r.iter().map(text).collect();
            let mut parts: Vec<&str> = Vec::with_capacity(cells.len());
            parts.push("Line:");
            parts.push(if cells.get(1).is_some_and(|c| c.trim() == "*") { "Act" } else { "-" });
            for (i, c) in cells.iter().enumerate().skip(2) {
                if i != skip && i != skip + 1 {
                    parts.push(c);
                }
            }
            rows.push(parse_row(&parts, protocol));
        }
        // Empty rows (the spare rows at the end, and blank rows used as spacing between parts of
        // the layout) are left out: Studio groups with the Filter column and comment rows (#58)
        rows.retain(|r| r != &Row::default());
        if rows.is_empty() {
            continue;
        }
        sheets.push(Sheet { name: sheet_name, protocol, rows });
    }
    if sheets.is_empty() {
        return Err(Error::Format("the Program Generator file contains no layout rows".into()));
    }
    let mut layout = Layout {
        format: LAYOUT_FORMAT.into(),
        version: LAYOUT_VERSION,
        name: name.to_string(),
        board: Default::default(),
        settings: Default::default(),
        sheets,
    };
    if let Some(f) = fqbn {
        set_board(&mut layout, f);
    }
    Ok(layout)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::InputType;

    /// The shape of a pyProgramGenerator file: settings row, header row, layout rows, spare rows.
    const SAMPLE: &str = r#"{
        "Version": "V5.3.6b - 23.04.2025",
        "DataVersion": "102",
        "Workbookdata": {
            "DCC": { "TKSHEET_data": [
                ["", "DCC", "0", "DE", "COM4", "", "--board arduino:avr:nano:cpu=atmega328old", "R not Chk"],
                ["", "Aktiv", "Filter", "Adresse", "Typ", "Start", "Beschreibung", "Verteiler", "Stecker", "Icon", "Name", "Macro", "Start LedNr", "LEDs", "InCnt", "Loc InCh", "Kanal"],
                ["", "*", "", "", "", "", "Heartbeat", "Haupt", "P0", "", "Heartbeat LED", "RGB_Heartbeat_Color(#LED, 10, 50, 160, 1 Sek)", "0", "1", "0", "0", "0", "", ""],
                ["", "", "", "", "", "", "Comment", "", "", "", "", "", "", "", "", "", "", "", ""],
                ["", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
                ["", "*", "Grp", "Nacht1", "AnAus", "", "Lamp", "MLL201", "P7", "", "LED", "Const(#LED, C1, #InCh, 0, 255)", "2", "C1-1", 1, 0, "0", "", ""],
                ["", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
                ["", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""]
            ]},
            "Selectrix": { "TKSHEET_data": [
                ["", "Selectrix", "0", "DE"],
                ["", "Aktiv", "Filter", "Channel", "Bitposition", "Typ", "Start", "Beschreibung", "Verteiler", "Stecker", "Icon", "Name", "Macro", "Start LedNr", "LEDs", "InCnt", "Loc InCh", "Kanal"],
                ["", "*", "", "12", "3", "", "", "SX lamp", "", "", "", "", "Const(#LED, C1, #InCh, 0, 255)", "0", "C1-1", "1", "0", ""]
            ]},
            "CAN": { "TKSHEET_data": [
                ["", "CAN", "0", "DE"],
                ["", "Aktiv"],
                ["", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""]
            ]},
            "Config": { "TKSHEET_data": [["0", "Diese Seite enthält globale Einstellungen"]] }
        }
    }"#;

    #[test]
    fn recognises_the_format() {
        assert!(is_proggen_json(SAMPLE));
        assert!(!is_proggen_json(r#"{"format": "mobaledlib-studio-layout"}"#));
        assert!(!is_proggen_json("not json"));
    }

    #[test]
    fn imports_sheets_in_file_order() {
        let l = import(SAMPLE, "Demo").unwrap();
        // CAN has no rows and Config is no layout sheet
        let names: Vec<_> = l.sheets.iter().map(|s| (s.name.as_str(), s.protocol)).collect();
        assert_eq!(names, [("DCC", Protocol::Dcc), ("Selectrix", Protocol::Selectrix)]);
        assert_eq!(l.name, "Demo");
        assert_eq!(l.board.fqbn, "arduino:avr:nano:cpu=atmega328old");
    }

    #[test]
    fn rows_skip_icon_and_name() {
        let l = import(SAMPLE, "Demo").unwrap();
        let rows = &l.sheets[0].rows;
        assert_eq!(rows.len(), 3, "empty rows, in between and at the end, are dropped");
        assert!(rows[0].enabled);
        assert_eq!(rows[0].description, "Heartbeat");
        assert_eq!(rows[0].plug, "P0");
        assert_eq!(rows[0].macro_text, "RGB_Heartbeat_Color(#LED, 10, 50, 160, 1 Sek)");
        assert_eq!(rows[0].leds, "1");
        assert!(!rows[1].enabled);
        assert_eq!(rows[1].description, "Comment");
        let r = &rows[2];
        assert_eq!((r.filter.as_str(), r.address.as_str()), ("Grp", "Nacht1"));
        assert_eq!(r.input_type, Some(InputType::OnOff));
        assert_eq!(r.distributor, "MLL201");
        assert_eq!(r.macro_text, "Const(#LED, C1, #InCh, 0, 255)");
        assert_eq!((r.leds.as_str(), r.in_cnt, r.led_channel), ("C1-1", 1, Some(0)));
        assert!(r.extra.is_empty());

        let sx = &l.sheets[1].rows[0];
        assert_eq!((sx.address.as_str(), sx.bit_pos.as_str()), ("12", "3"));
        assert_eq!(sx.description, "SX lamp");
        assert_eq!(sx.macro_text, "Const(#LED, C1, #InCh, 0, 255)");
    }

    #[test]
    fn other_json_is_not_a_studio_layout() {
        let e = Layout::from_json(r#"{"Version": "x"}"#).unwrap_err().to_string();
        assert_eq!(e, "not a MobaLedLib Studio layout");
    }

    #[test]
    fn a_workbook_without_rows_is_an_error() {
        let empty = r#"{"Workbookdata": {"Config": {"TKSHEET_data": [["0"]]}}}"#;
        assert!(import(empty, "x").is_err());
    }
}
