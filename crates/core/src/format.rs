use tree_sitter::{Language, Node, Parser};

use crate::highlight;

const INDENT: &str = "  ";

pub fn format(path: &str, text: &str, language: Option<&str>) -> Result<String, String> {
    match highlight::resolve_id(path, language, text) {
        "json" => format_json(text),
        "xml" | "html" => reindent_tags(path, language, text),
        "plaintext" | "" => Err("无法识别文件类型，暂不支持格式化".to_string()),
        _ => Err("该文件类型暂不支持格式化".to_string()),
    }
}

/// Validates first, then re-emits the original tokens with normalised whitespace so
/// numbers and string escapes stay byte-for-byte identical.
fn format_json(text: &str) -> Result<String, String> {
    serde_json::from_str::<serde_json::Value>(text.trim())
        .map_err(|e| format!("JSON 解析失败：{e}"))?;

    let chars: Vec<char> = text.trim().chars().collect();
    let mut out = String::with_capacity(text.len() + text.len() / 4);
    let mut depth = 0usize;
    let mut expanded: Vec<bool> = Vec::new();
    let mut in_string = false;
    let mut escaped = false;

    for (index, &ch) in chars.iter().enumerate() {
        if in_string {
            out.push(ch);
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }

        match ch {
            '"' => {
                in_string = true;
                out.push(ch);
            }
            '{' | '[' => {
                out.push(ch);
                depth += 1;
                let closer = if ch == '{' { '}' } else { ']' };
                let open = next_significant(&chars, index + 1) != Some(closer);
                expanded.push(open);
                if open {
                    out.push('\n');
                    push_indent(&mut out, depth);
                }
            }
            '}' | ']' => {
                depth = depth.saturating_sub(1);
                if expanded.pop().unwrap_or(true) {
                    out.push('\n');
                    push_indent(&mut out, depth);
                }
                out.push(ch);
            }
            ',' => {
                out.push(',');
                out.push('\n');
                push_indent(&mut out, depth);
            }
            ':' => out.push_str(": "),
            c if c.is_whitespace() => {}
            c => out.push(c),
        }
    }

    out.push('\n');
    Ok(out)
}

fn next_significant(chars: &[char], from: usize) -> Option<char> {
    chars[from..].iter().copied().find(|c| !c.is_whitespace())
}

fn push_indent(out: &mut String, depth: usize) {
    for _ in 0..depth {
        out.push_str(INDENT);
    }
}

fn indent_level(node: Node) -> usize {
    let mut depth = 0usize;
    let mut is_tag = false;
    let mut current = Some(node);
    while let Some(node) = current {
        let kind = node.kind();
        if kind.contains("element") {
            depth += 1;
        }
        if kind.to_ascii_lowercase().ends_with("tag") {
            is_tag = true;
        }
        current = node.parent();
    }
    if is_tag {
        depth.saturating_sub(1)
    } else {
        depth
    }
}

/// Rewrites the leading whitespace of tag lines only; text nodes, script bodies and
/// preformatted content keep their original layout.
fn reindent_tags(path: &str, language: Option<&str>, text: &str) -> Result<String, String> {
    let Some((language, _)) = highlight::language_for(path, language, text) else {
        return Err("无法确定语法，暂不支持格式化".to_string());
    };
    let tree = parse(&language, text).ok_or_else(|| "解析失败，无法格式化".to_string())?;

    let mut out = String::with_capacity(text.len());
    let mut offset = 0usize;
    for line in text.split_inclusive('\n') {
        let content = line.trim_end_matches(['\n', '\r']);
        let trimmed = content.trim_start();

        if trimmed.is_empty() || !trimmed.starts_with('<') {
            out.push_str(line);
            offset += line.len();
            continue;
        }

        let start = offset + (content.len() - trimmed.len());
        let indent = tree
            .root_node()
            .descendant_for_byte_range(start, start + 1)
            .map(indent_level)
            .unwrap_or(0);

        out.push_str(&INDENT.repeat(indent));
        out.push_str(trimmed);
        if line.len() > content.len() {
            out.push('\n');
        }
        offset += line.len();
    }
    Ok(out)
}

fn parse(language: &Language, text: &str) -> Option<tree_sitter::Tree> {
    let mut parser = Parser::new();
    parser.set_language(language).ok()?;
    parser.parse(text, None)
}
