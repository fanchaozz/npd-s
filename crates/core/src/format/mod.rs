mod properties;
mod sql;
mod yaml;

use tree_sitter::{Language, Node, Parser};

use crate::highlight;

const INDENT: &str = "  ";

pub fn format(path: &str, text: &str, language: Option<&str>) -> Result<String, String> {
    match highlight::resolve_id(path, language, text) {
        "json" => format_json(text),
        "xml" => format_xml(text),
        "html" => reindent_tags(path, language, text),
        "properties" => Ok(properties::format_properties(text)),
        "sql" => sql::format_sql(text),
        "yaml" => match highlight::language_for(path, language, text) {
            Some((grammar, _)) => yaml::format_yaml(&grammar, text),
            None => Err("无法确定语法，暂不支持格式化".to_string()),
        },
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

#[derive(Debug)]
enum Tok {
    Text(String),
    Block(String),
    Start {
        head: String,
        name: String,
        self_closing: bool,
    },
    End {
        name: String,
    },
}

#[derive(Debug)]
enum XmlNode {
    Element {
        head: String,
        name: String,
        self_closing: bool,
        children: Vec<XmlNode>,
    },
    Text(String),
    Block(String),
}

fn tag_name(raw: &str, offset: usize) -> String {
    let rest = &raw[offset..];
    let end = rest
        .find(|c: char| c.is_whitespace() || c == '>' || c == '/')
        .unwrap_or(rest.len());
    rest[..end].to_string()
}

/// Finds the `>` that closes a start tag, ignoring any inside quoted attributes.
fn scan_tag_end(rest: &str) -> Option<usize> {
    let mut quote: Option<char> = None;
    for (index, ch) in rest.char_indices().skip(1) {
        match quote {
            Some(open) if ch == open => quote = None,
            Some(_) => {}
            None => match ch {
                '"' | '\'' => quote = Some(ch),
                '>' => return Some(index),
                _ => {}
            },
        }
    }
    None
}

fn tokenize(text: &str) -> Result<Vec<Tok>, String> {
    let bytes = text.as_bytes();
    let mut tokens = Vec::new();
    let mut i = 0usize;
    let mut text_start = 0usize;

    while i < bytes.len() {
        if bytes[i] != b'<' {
            i += 1;
            continue;
        }
        if text_start < i {
            tokens.push(Tok::Text(text[text_start..i].to_string()));
        }
        let rest = &text[i..];
        let find = |needle: &str, from: usize| rest[from..].find(needle).map(|p| from + p);

        if rest.starts_with("<!--") {
            let end = find("-->", 4).ok_or("注释没有闭合")?;
            tokens.push(Tok::Block(rest[..end + 3].to_string()));
            i += end + 3;
        } else if rest.starts_with("<![CDATA[") {
            let end = find("]]>", 9).ok_or("CDATA 没有闭合")?;
            tokens.push(Tok::Block(rest[..end + 3].to_string()));
            i += end + 3;
        } else if rest.starts_with("<?") {
            let end = find("?>", 2).ok_or("处理指令没有闭合")?;
            tokens.push(Tok::Block(rest[..end + 2].to_string()));
            i += end + 2;
        } else if rest.starts_with("<!") {
            let end = find(">", 2).ok_or("声明没有闭合")?;
            tokens.push(Tok::Block(rest[..end + 1].to_string()));
            i += end + 1;
        } else if rest.starts_with("</") {
            let end = find(">", 2).ok_or("结束标签没有闭合")?;
            let raw = &rest[..end + 1];
            tokens.push(Tok::End {
                name: tag_name(raw, 2),
            });
            i += end + 1;
        } else {
            let end = scan_tag_end(rest).ok_or("开始标签没有闭合")?;
            let raw = &rest[..end + 1];
            let self_closing = raw[..raw.len() - 1].ends_with('/');
            tokens.push(Tok::Start {
                head: raw.to_string(),
                name: tag_name(raw, 1),
                self_closing,
            });
            i += end + 1;
        }
        text_start = i;
    }

    if text_start < bytes.len() {
        tokens.push(Tok::Text(text[text_start..].to_string()));
    }
    Ok(tokens)
}

fn build_tree(tokens: Vec<Tok>) -> Result<Vec<XmlNode>, String> {
    let mut roots: Vec<XmlNode> = Vec::new();
    let mut stack: Vec<(String, String, Vec<XmlNode>)> = Vec::new();

    fn attach(stack: &mut [(String, String, Vec<XmlNode>)], roots: &mut Vec<XmlNode>, node: XmlNode) {
        match stack.last_mut() {
            Some(frame) => frame.2.push(node),
            None => roots.push(node),
        }
    }

    for token in tokens {
        match token {
            Tok::Text(text) => {
                if !text.trim().is_empty() {
                    attach(&mut stack, &mut roots, XmlNode::Text(text.trim().to_string()));
                }
            }
            Tok::Block(raw) => attach(&mut stack, &mut roots, XmlNode::Block(raw)),
            Tok::Start {
                head,
                name,
                self_closing,
            } => {
                if self_closing {
                    attach(
                        &mut stack,
                        &mut roots,
                        XmlNode::Element {
                            head,
                            name,
                            self_closing: true,
                            children: Vec::new(),
                        },
                    );
                } else {
                    stack.push((head, name, Vec::new()));
                }
            }
            Tok::End { name } => {
                let Some((head, open, children)) = stack.pop() else {
                    return Err(format!("多余的结束标签 </{name}>"));
                };
                if open != name {
                    return Err(format!("<{open}> 与 </{name}> 不匹配"));
                }
                attach(
                    &mut stack,
                    &mut roots,
                    XmlNode::Element {
                        head,
                        name,
                        self_closing: false,
                        children,
                    },
                );
            }
        }
    }

    if let Some((_, open, _)) = stack.last() {
        return Err(format!("<{open}> 没有闭合"));
    }
    Ok(roots)
}

fn render_nodes(nodes: &[XmlNode], indent: usize, out: &mut String) {
    for node in nodes {
        match node {
            XmlNode::Text(text) => {
                out.push_str(&INDENT.repeat(indent));
                out.push_str(text);
                out.push('\n');
            }
            XmlNode::Block(raw) => {
                out.push_str(&INDENT.repeat(indent));
                out.push_str(raw);
                out.push('\n');
            }
            XmlNode::Element {
                head,
                name,
                self_closing,
                children,
            } => {
                out.push_str(&INDENT.repeat(indent));

                if *self_closing {
                    out.push_str(head);
                    out.push('\n');
                    continue;
                }

                // Text-only elements stay on one line, which keeps records readable.
                if let [XmlNode::Text(text)] = children.as_slice() {
                    if !text.contains('\n') && text.chars().count() <= 120 {
                        out.push_str(head);
                        out.push_str(text);
                        out.push_str("</");
                        out.push_str(name);
                        out.push_str(">\n");
                        continue;
                    }
                }

                if children.is_empty() {
                    out.push_str(head);
                    out.push_str("</");
                    out.push_str(name);
                    out.push_str(">\n");
                    continue;
                }

                out.push_str(head);
                out.push('\n');
                render_nodes(children, indent + 1, out);
                out.push_str(&INDENT.repeat(indent));
                out.push_str("</");
                out.push_str(name);
                out.push_str(">\n");
            }
        }
    }
}

/// Rebuilds an XML document one element per line, keeping text-only elements inline.
fn format_xml(text: &str) -> Result<String, String> {
    let tokens = tokenize(text.trim())?;
    let nodes = build_tree(tokens)?;
    if nodes.is_empty() {
        return Err("没有可格式化的 XML 内容".to_string());
    }
    let mut out = String::with_capacity(text.len() * 2);
    render_nodes(&nodes, 0, &mut out);
    Ok(out)
}
