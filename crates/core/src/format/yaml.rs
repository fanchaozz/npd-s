//! YAML 格式化：只重排每行缩进，绝不改动行内内容。

use tree_sitter::{Language, Node, Parser};

const INDENT: usize = 2;

/// 跨行标量/流式集合的续行，缩进必须保持原样，否则语义会变。
const VERBATIM_KINDS: [&str; 8] = [
    "block_scalar",
    "plain_scalar",
    "single_quote_scalar",
    "double_quote_scalar",
    "flow_node",
    "flow_pair",
    "flow_mapping",
    "flow_sequence",
];

pub fn format_yaml(language: &Language, text: &str) -> Result<String, String> {
    // `@` 是 YAML 保留字符，Maven/Spring 的 `@project.version@` 会让整棵树带错误节点。
    // 屏蔽成等长空格后解析，字节偏移不变，缩进计算仍对应原文。
    let masked = text.replace('@', " ");
    let mut parser = Parser::new();
    parser
        .set_language(language)
        .map_err(|_| "解析失败，无法格式化".to_string())?;
    let tree = parser
        .parse(&masked, None)
        .ok_or_else(|| "解析失败，无法格式化".to_string())?;
    let root = tree.root_node();
    if root.has_error() {
        return Err("YAML 语法有误，请先修正再格式化".to_string());
    }

    let mut indent_of: Vec<Option<usize>> = Vec::new();
    let mut verbatim: Vec<bool> = Vec::new();
    let mut offset = 0usize;
    let mut row = 0usize;

    for line in text.split_inclusive('\n') {
        let content = line.trim_end_matches('\n').trim_end_matches('\r');
        let lead = content.len() - content.trim_start().len();
        let first = offset + lead;

        if content.trim().is_empty() {
            indent_of.push(None);
            verbatim.push(false);
        } else {
            let node = root.descendant_for_byte_range(first, first + 1);
            let inside_scalar = node.is_some_and(|node| {
                let mut current = Some(node);
                while let Some(node) = current {
                    if VERBATIM_KINDS.contains(&node.kind()) && node.start_position().row < row {
                        return true;
                    }
                    current = node.parent();
                }
                false
            });
            indent_of.push(Some(block_depth(node).saturating_sub(1) * INDENT));
            verbatim.push(inside_scalar);
        }

        offset += line.len();
        row += 1;
    }

    // 注释行跟随下一条内容行的缩进，没有则沿用上一行。
    let mut resolved: Vec<Option<usize>> = indent_of.clone();
    for (index, line) in text.split_inclusive('\n').enumerate() {
        if !line.trim_start().starts_with('#') {
            continue;
        }
        let next = indent_of[index..].iter().find_map(|value| *value);
        let previous = indent_of[..index].iter().rev().find_map(|value| *value);
        resolved[index] = next.or(previous);
    }

    let mut out = String::with_capacity(text.len());
    for (index, line) in text.split_inclusive('\n').enumerate() {
        let content = line.trim_end_matches('\n').trim_end_matches('\r');
        if content.trim().is_empty() {
            out.push('\n');
            continue;
        }
        if verbatim.get(index).copied().unwrap_or(false) {
            out.push_str(content.trim_end());
            out.push('\n');
            continue;
        }
        let indent = resolved.get(index).copied().flatten().unwrap_or(0);
        out.push_str(&" ".repeat(indent));
        out.push_str(content.trim());
        out.push('\n');
    }
    Ok(out)
}

/// 块级缩进层级：映射与序列各算一层。
fn block_depth(node: Option<Node>) -> usize {
    let mut depth = 0usize;
    let mut current = node;
    while let Some(node) = current {
        match node.kind() {
            "block_mapping" | "block_sequence" => depth += 1,
            _ => {}
        }
        current = node.parent();
    }
    depth
}
