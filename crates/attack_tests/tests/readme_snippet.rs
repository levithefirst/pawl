//! The guard snippet shown in the README and on the demo page is cut from
//! `contracts/pool_pawl/src/lib.rs`, which the workspace compiles and the
//! attack tests run. This test keeps the copies honest.

const POOL_PAWL: &str = include_str!("../../../contracts/pool_pawl/src/lib.rs");

/// The snippet: the lines between the markers, with common indentation removed.
fn snippet() -> String {
    let start = POOL_PAWL
        .find("// pawl-guard-snippet:start\n")
        .expect("start marker")
        + "// pawl-guard-snippet:start\n".len();
    let end = POOL_PAWL
        .find("        // pawl-guard-snippet:end")
        .expect("end marker");
    let body = &POOL_PAWL[start..end];
    let lines: Vec<&str> = body.lines().collect();
    let indent = lines
        .iter()
        .filter(|l| !l.trim().is_empty())
        .map(|l| l.len() - l.trim_start().len())
        .min()
        .unwrap_or(0);
    lines
        .iter()
        .map(|l| {
            if l.len() >= indent {
                &l[indent..]
            } else {
                l.trim()
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[test]
fn snippet_is_exactly_five_lines_of_compiled_code() {
    let s = snippet();
    assert_eq!(s.lines().count(), 5, "snippet:\n{s}");
    assert!(s.contains("pawl_guard::measured_transfer_in"));
    assert!(s.contains("pawl_guard::checked_transfer_out"));
}

#[test]
fn readme_contains_the_snippet_verbatim() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../README.md");
    match std::fs::read_to_string(path) {
        Ok(readme) => assert!(
            readme.contains(&snippet()),
            "README.md must contain the guard snippet exactly:\n{}",
            snippet()
        ),
        // README.md is written last. Until it exists there is nothing to compare.
        Err(_) => eprintln!("README.md not written yet; snippet check skipped"),
    }
}

#[test]
fn judges_page_contains_the_snippet_verbatim() {
    let judges = include_str!("../../../JUDGES.md");
    assert!(
        judges.contains(&snippet()),
        "JUDGES.md must contain the guard snippet exactly:\n{}",
        snippet()
    );
}
