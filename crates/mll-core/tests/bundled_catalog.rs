//! Tests against the real catalog extracted from the Excel workbook.

use std::collections::BTreeMap;

use mll_core::catalog::{fill_macro, Catalog};
use mll_core::codegen::{generate, GenOptions};
use mll_core::model::{InputType, Layout, Platform, Protocol, Row};

fn values(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
    pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
}

#[test]
fn catalog_loads() {
    let c = Catalog::bundled();
    assert!(c.macros.len() > 200);
    assert!(c.params.len() > 100);
    assert_eq!(c.platform("AM328", "MaxLed"), Some("256"));
    assert!(c.find_macro("House(#LED, #InCh, 2, 5, ROOM_DARK)").is_some());
}

#[test]
fn every_macro_has_a_prototype_and_name() {
    for m in Catalog::bundled().macros {
        assert!(!m.name.is_empty(), "{m:?}");
        assert!(!m.prototype.is_empty(), "{m:?}");
    }
}

#[test]
fn fill_real_macros() {
    let c = Catalog::bundled();
    let house = c.macros.iter().find(|m| m.name == "House").unwrap();
    let f = fill_macro(house, &values(&[("On_Min", "2"), ("On_Limit", "5")]), &["ROOM_DARK".into(), "ROOM_TV0".into()])
        .unwrap();
    assert_eq!(f.macro_text, "House(#LED, #InCh, 2, 5, ROOM_DARK, ROOM_TV0)");
    assert_eq!((f.leds.as_str(), f.in_cnt), ("2", 1));

    let servo = c.macros.iter().find(|m| m.name == "Servo2").unwrap();
    let f = fill_macro(
        servo,
        &values(&[("B_LED_Cx", "C1"), ("Servo21", "40"), ("Servo22", "210"), ("ServoT", "10 Sek")]),
        &[],
    )
    .unwrap();
    assert_eq!(f.macro_text, "Servo2(#LED, #InCh, C1, 40, 210, 10 Sek)");
    assert_eq!(f.in_cnt, 2);
    // Negative SingleLEDCnt forces exactly one channel
    assert_eq!(f.leds, "C1-1");
}

#[test]
fn generate_a_small_layout() {
    let c = Catalog::bundled();
    let mut l = Layout::new("Test", Protocol::Dcc, Platform::Am328);
    l.sheets[0].rows.push(Row {
        enabled: true,
        address: "3".into(),
        input_type: Some(InputType::Red),
        description: "Schranke".into(),
        macro_text: "Servo2(#LED, #InCh, C1, 40, 210, 10 Sek)".into(),
        leds: "C1-1".into(),
        in_cnt: 2,
        ..Row::default()
    });
    let opts = GenOptions { lib_version: c.lib_version.clone(), ..GenOptions::default() };
    let g = generate(&l, 0, &c, &opts).unwrap();
    assert!(g.header.contains("  Servo2(1, 0, C1, 40, 210, 10 Sek)"));
    assert!(g.header.contains("{ 3    + B_RED,     2 }"));
    // Servo2 prevents storing its state (store type 4)
    assert!(!g.header.contains("IS_PULSE"));
}

#[test]
fn color_fields_become_separate_arguments() {
    // Check_Par_with_ErrMsg for "RGB" / "RGB2": "0 127 0   0 0 0" => "0, 127, 0, 0, 0, 0"
    let c = Catalog::bundled();
    let def = c.macros.iter().find(|m| m.name == "PushButton_RGB_0_1").unwrap();
    let v = values(&[
        ("DstVar1", "SI_LocalVar"),
        ("Rotate", "1"),
        ("Use0", "0"),
        ("ResetLong", "1"),
        ("OptCtrPar", "0"),
        ("Timeout", "30 Sek"),
        ("Col0", "10 0 0"),
        ("Col1", "0,127, 0   0 0 0"),
    ]);
    let f = c.fill(def, &v, &[]).unwrap();
    assert_eq!(
        f.macro_text,
        "PushButton_RGB_0_1(#LED, #InCh, SI_LocalVar, 1, 0, 1, 0, 30 Sek, 10, 0, 0, 0, 127, 0, 0, 0, 0)"
    );
}

#[test]
fn counter_keeps_all_targets() {
    // #55: the "…" field (OutList) is a comma list and goes into the macro as typed
    let c = Catalog::bundled();
    let def = c.macros.iter().find(|m| m.name == "Counter").unwrap();
    let v = values(&[("CtrMode", "CM_NORMAL"), ("Enable", "1"), ("TimeOut", "0"), ("OutList", "Out0,Out1, Out2")]);
    let f = c.fill(def, &v, &[]).unwrap();
    assert_eq!(f.macro_text, "Counter(CM_NORMAL, #InCh, 1, 0, Out0,Out1, Out2)");
}

#[test]
fn logic_takes_the_expression() {
    // #60: the "..." of Logic is one expression, not a list of rooms
    let c = Catalog::bundled();
    let def = c.macros.iter().find(|m| m.name == "Logic").unwrap();
    let f = c.fill(def, &values(&[("DstVar", "Out")]), &["A AND B OR NOT C".into()]).unwrap();
    assert_eq!(f.macro_text, "Logic(Out, A AND B OR NOT C)");
    assert_eq!(f.in_cnt, 1);
    let f = c.fill(def, &values(&[("DstVar", "Out")]), &["#InCh OR #InCh+1 AND NOT B".into()]).unwrap();
    assert_eq!(f.in_cnt, 2);
    // Brackets stay in the row's text (#78) and don't change the count
    let f = c.fill(def, &values(&[("DstVar", "Out")]), &["(#InCh AND B) OR (#InCh+2 AND NOT C)".into()]).unwrap();
    assert_eq!(f.macro_text, "Logic(Out, (#InCh AND B) OR (#InCh+2 AND NOT C))");
    assert_eq!(f.in_cnt, 3);
}

/// Every unit in a parameter default ("5 Sec", "1 Min", "300 ms") is a macro of MobaLedLib.h, so a
/// default written into the header compiles. The catalog spells `Sek` as `Sec` (#38).
#[test]
fn default_units_are_library_macros() {
    let header =
        std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../mll-sim/vendor/MobaLedLib/src/MobaLedLib.h"))
            .expect("MobaLedLib.h (git submodule crates/mll-sim/vendor/MobaLedLib)");
    let mut units = 0;
    for p in &Catalog::bundled().params {
        let Some((number, unit)) = p.default.split_once(' ') else { continue };
        if number.parse::<f64>().is_err() || !unit.chars().all(|c| c.is_ascii_alphabetic()) {
            continue;
        }
        let defined = |l: &str| {
            l.strip_prefix("#define ")
                .and_then(|r| r.strip_prefix(unit))
                .is_some_and(|r| r.is_empty() || r.starts_with(char::is_whitespace))
        };
        assert!(header.lines().any(defined), "{}: unit of '{}' not defined", p.name, p.default);
        assert_ne!(unit, "Sek", "{}: '{}' should use Sec", p.name, p.default);
        units += 1;
    }
    assert!(units > 20);
}

/// Studio's own notation (#78) gives the same header as the plain macro text.
#[test]
fn ranges_and_logic_brackets_give_plain_macros() {
    let c = Catalog::bundled();
    let header = |counter: &str, logic: &str| {
        let mut l = Layout::new("Test", Protocol::Dcc, Platform::Am328);
        for (i, text) in [counter, logic].iter().enumerate() {
            l.sheets[0].rows.push(Row {
                enabled: true,
                address: (3 + i).to_string(),
                input_type: Some(InputType::OnOff),
                macro_text: text.to_string(),
                in_cnt: if i == 0 { 1 } else { 3 },
                ..Row::default()
            });
        }
        let opts = GenOptions { lib_version: c.lib_version.clone(), ..GenOptions::default() };
        generate(&l, 0, &c, &opts).map(|g| g.header).map_err(|e| e.errors)
    };
    let plain = header(
        "Counter(CF_ROTATE, #InCh, SI_1, 0 Sec, Out0, Out1, Out2, Out3)",
        "Logic(Res, #InCh AND #InCh+1 OR #InCh+2)",
    )
    .unwrap();
    let studio =
        header("Counter(CF_ROTATE, #InCh, SI_1, 0 Sec, Out0..Out3)", "Logic(Res, (#InCh AND #InCh+1) OR #InCh+2)")
            .unwrap();
    assert_eq!(plain, studio);
    assert!(plain.contains("Out0, Out1, Out2, Out3)"));
    // A bracket that changes the meaning is an error on its row
    let e = header("Counter(CF_ROTATE, #InCh, SI_1, 0 Sec, Out0..Out3)", "Logic(Res, #InCh AND (#InCh+1 OR #InCh+2))")
        .unwrap_err();
    assert_eq!(e.len(), 1);
    assert!(e[0].message.contains("brackets"), "{}", e[0].message);
}

/// The `.MLL_pgf` file for the Excel tool gets the plain macro text; Studio's layout keeps the notation.
#[test]
fn pgf_export_writes_plain_macros() {
    let mut l = Layout::new("Test", Protocol::Dcc, Platform::Am328);
    l.sheets[0].rows[0].macro_text =
        "Logic(Res, (#InCh AND B) OR C)\nCounter(CF_ROTATE, #InCh, SI_1, 0 Sec, Out0..Out1)".into();
    let text = mll_core::pgf::decode(&mll_core::pgf::export(&l));
    assert!(text.contains("Logic(Res, #InCh AND B OR C)"), "{text}");
    assert!(text.contains("Out0, Out1)"), "{text}");
    assert!(l.sheets[0].rows[0].macro_text.contains("Out0..Out1"));
}
