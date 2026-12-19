//! Studio's own notation in macro texts, beyond the Excel tool (discussion #78). The layout keeps the
//! text as the user typed it; the header and the files for the Excel tool get plain MobaLedLib:
//! - a range of numbered names, `Out0..Out3` -> `Out0, Out1, Out2, Out3` (#55);
//! - brackets in the expression of `Logic()`, `Logic(Out, (#InCh AND #InCh+1) OR #InCh+2)` (#60).
//!   MobaLedLib reads the expression in DNF (AND before OR), so a bracket may only group what that
//!   order already groups: a bracket that would change the meaning is an error.

/// Most names one range may stand for.
const MAX_RANGE: u32 = 256;

/// The macro text in plain MobaLedLib. Every line is converted; the error names the first problem.
pub fn expand(macro_text: &str) -> Result<String, String> {
    if !macro_text.contains("..") && !macro_text.contains('(') {
        return Ok(macro_text.to_string());
    }
    let lines: Result<Vec<String>, String> = macro_text.split('\n').map(expand_line).collect();
    Ok(lines?.join("\n"))
}

fn expand_line(line: &str) -> Result<String, String> {
    let line = expand_ranges(line)?;
    strip_logic_brackets(&line)
}

/// `Out0..Out3` -> `Out0, Out1, Out2, Out3`; also counts down (`Out3..Out0`).
fn expand_ranges(line: &str) -> Result<String, String> {
    if !line.contains("..") {
        return Ok(line.to_string());
    }
    let mut out = String::new();
    let mut rest = line;
    while let Some(p) = rest.find("..") {
        let (before, after) = (&rest[..p], &rest[p + 2..]);
        let start_ident = before.rfind(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).map_or(0, |i| i + 1);
        let left = &before[start_ident..];
        let right_len = after.find(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).unwrap_or(after.len());
        let right = &after[..right_len];
        let (Some((lname, a)), Some((rname, b))) = (split_number(left), split_number(right)) else {
            return Err(format!("'{left}..{right}': a range needs two numbered names, like Out0..Out10"));
        };
        if lname != rname {
            return Err(format!("'{left}..{right}': both ends of a range need the same name"));
        }
        if a.abs_diff(b) >= MAX_RANGE {
            return Err(format!("'{left}..{right}': a range may hold at most {MAX_RANGE} names"));
        }
        let names: Vec<String> = if a <= b {
            (a..=b).map(|n| format!("{lname}{n}")).collect()
        } else {
            (b..=a).rev().map(|n| format!("{lname}{n}")).collect()
        };
        out.push_str(&before[..start_ident]);
        out.push_str(&names.join(", "));
        rest = &after[right_len..];
    }
    out.push_str(rest);
    Ok(out)
}

/// "Out12" -> ("Out", 12). The name must start with a letter or `_`.
fn split_number(s: &str) -> Option<(&str, u32)> {
    let digits = s.len() - s.chars().rev().take_while(|c| c.is_ascii_digit()).count();
    let (name, num) = s.split_at(digits);
    if name.is_empty() || num.is_empty() || name.starts_with(|c: char| c.is_ascii_digit()) {
        return None;
    }
    Some((name, num.parse().ok()?))
}

/// Remove the brackets in the expression of a `Logic(DstVar, expression)` line, after checking that
/// they don't change the meaning.
fn strip_logic_brackets(line: &str) -> Result<String, String> {
    let trimmed = line.trim_start();
    let Some(args) = trimmed.strip_prefix("Logic").map(str::trim_start).and_then(|s| s.strip_prefix('(')) else {
        return Ok(line.to_string());
    };
    let Some(close) = args.rfind(')') else { return Ok(line.to_string()) };
    let Some(comma) = args[..close].find(',') else { return Ok(line.to_string()) };
    let expr = &args[comma + 1..close];
    if !expr.contains('(') && !expr.contains(')') {
        return Ok(line.to_string());
    }
    check_brackets(expr)?;
    let plain = expr.replace(['(', ')'], " ").split_whitespace().collect::<Vec<_>>().join(" ");
    let indent = &line[..line.len() - trimmed.len()];
    let head = &trimmed[..trimmed.len() - args.len()];
    Ok(format!("{indent}{head}{} {plain}{}", &args[..=comma], &args[close..]))
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Tok {
    Open,
    Close,
    And,
    Or,
    Not,
    Term,
}

fn tokens(expr: &str) -> Vec<Tok> {
    let spaced = expr.replace('(', " ( ").replace(')', " ) ");
    spaced
        .split_whitespace()
        .map(|w| match w.to_ascii_uppercase().as_str() {
            "(" => Tok::Open,
            ")" => Tok::Close,
            "AND" => Tok::And,
            "OR" => Tok::Or,
            "NOT" => Tok::Not,
            _ => Tok::Term,
        })
        .collect()
}

/// A bracket is fine where removing it keeps the meaning under "NOT before AND before OR":
/// - with an OR inside, it may only stand between ORs (or the start and end of the expression);
/// - with an AND inside, it may not follow a NOT;
/// - nested brackets follow the same rules.
fn check_brackets(expr: &str) -> Result<(), String> {
    let t = tokens(expr);
    let mut stack: Vec<usize> = Vec::new();
    for (i, tok) in t.iter().enumerate() {
        match tok {
            Tok::Open => stack.push(i),
            Tok::Close => {
                let open = stack.pop().ok_or("a ')' without '('")?;
                if open + 1 == i {
                    return Err("empty brackets '()'".into());
                }
                let inner = top_level(&t[open + 1..i]);
                let before = open.checked_sub(1).map(|j| t[j]);
                let after = t.get(i + 1).copied();
                if inner.contains(&Tok::Or) {
                    let ok_before = matches!(before, None | Some(Tok::Or) | Some(Tok::Open));
                    let ok_after = matches!(after, None | Some(Tok::Or) | Some(Tok::Close));
                    if !(ok_before && ok_after) {
                        return Err(
                            "these brackets change the meaning: MobaLedLib reads AND before OR, so an OR inside brackets can only stand between ORs".into(),
                        );
                    }
                }
                if before == Some(Tok::Not) && (inner.contains(&Tok::And) || inner.contains(&Tok::Or)) {
                    return Err("NOT before brackets with more than one term changes the meaning".into());
                }
            }
            _ => {}
        }
    }
    if !stack.is_empty() {
        return Err("a '(' without ')'".into());
    }
    Ok(())
}

/// The operators of a bracket's content outside its nested brackets.
fn top_level(t: &[Tok]) -> Vec<Tok> {
    let mut depth = 0;
    let mut out = Vec::new();
    for &tok in t {
        match tok {
            Tok::Open => depth += 1,
            Tok::Close => depth -= 1,
            _ if depth == 0 => out.push(tok),
            _ => {}
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::expand;

    #[test]
    fn ranges() {
        assert_eq!(
            expand("Counter(CM_NORMAL, #InCh, SI_1, 0 Sec, Out0..Out3)").unwrap(),
            "Counter(CM_NORMAL, #InCh, SI_1, 0 Sec, Out0, Out1, Out2, Out3)"
        );
        assert_eq!(expand("X(A, Out_2..Out_0, B)").unwrap(), "X(A, Out_2, Out_1, Out_0, B)");
        assert_eq!(expand("X(Out1..Out1)").unwrap(), "X(Out1)");
        assert!(expand("X(Out0..Led3)").is_err());
        assert!(expand("X(Out0..10)").is_err());
        assert!(expand("X(Out0..Out999)").is_err());
        // Several lines, and text without the notation stays as it is
        assert_eq!(expand("A(x1..x2)\nB(1, 2)").unwrap(), "A(x1, x2)\nB(1, 2)");
        assert_eq!(expand("House(#LED, #InCh, 2, 5, ROOM_DARK)").unwrap(), "House(#LED, #InCh, 2, 5, ROOM_DARK)");
    }

    #[test]
    fn logic_brackets() {
        assert_eq!(
            expand("Logic(Out, (#InCh AND #InCh+1) OR (#InCh+2 AND NOT #InCh+3))").unwrap(),
            "Logic(Out, #InCh AND #InCh+1 OR #InCh+2 AND NOT #InCh+3)"
        );
        assert_eq!(expand("Logic(Out, (A OR B) OR C)").unwrap(), "Logic(Out, A OR B OR C)");
        assert_eq!(expand("Logic(Out, NOT (A) AND B)").unwrap(), "Logic(Out, NOT A AND B)");
        assert_eq!(expand("Logic(Out, ((A AND B)) OR C)").unwrap(), "Logic(Out, A AND B OR C)");
        assert_eq!(expand("Logic(Out, A AND B)").unwrap(), "Logic(Out, A AND B)");
        assert!(expand("Logic(Out, A AND (B OR C))").is_err());
        assert!(expand("Logic(Out, NOT (A AND B))").is_err());
        assert!(expand("Logic(Out, (A AND B)").is_err());
        assert!(expand("Logic(Out, A AND B))").is_err());
        assert!(expand("Logic(Out, () OR A)").is_err());
        // Ranges and brackets together
        assert_eq!(expand("Logic(Out, (A1 AND A2) OR B)").unwrap(), "Logic(Out, A1 AND A2 OR B)");
    }
}
