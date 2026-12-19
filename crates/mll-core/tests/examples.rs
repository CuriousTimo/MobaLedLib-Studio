//! Every layout in `examples/` loads, generates a header for each sheet without errors, and is shared
//! without the port of whoever made it.

use std::path::Path;

use mll_core::catalog::Catalog;
use mll_core::codegen::{generate, GenOptions};
use mll_core::model::Layout;

#[test]
fn examples_load_and_generate() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples");
    let catalog = Catalog::bundled();
    let opts = GenOptions { lib_version: catalog.lib_version.clone(), ..GenOptions::default() };
    let mut seen = 0;
    for entry in std::fs::read_dir(&dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let layout =
            Layout::from_json(&std::fs::read_to_string(&path).unwrap()).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert!(layout.board.port.is_empty(), "{name}: the serial port should be empty, not {:?}", layout.board.port);
        for (i, sheet) in layout.sheets.iter().enumerate() {
            if let Err(e) = generate(&layout, i, &catalog, &opts) {
                panic!("{name}, sheet {:?}: {:?}", sheet.name, e.errors);
            }
        }
        seen += 1;
    }
    assert!(seen > 0, "no examples found in {}", dir.display());
}
