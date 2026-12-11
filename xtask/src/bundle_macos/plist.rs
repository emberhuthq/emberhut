//! XML property list (`Info.plist`) serialization helpers.

use crate::bundle_macos::xml::escape;

/// One value in a plist.
pub(crate) enum Value<'a> {
    /// `<string>`.
    String(&'a str),
    /// `<true/>`.
    True,
    /// `<array>`.
    Array(Vec<Value<'a>>),
    /// `<dict>`.
    Dict(Vec<(&'a str, Value<'a>)>),
}

impl Value<'_> {
    /// The value's XML, nested `depth` levels into the top dictionary.
    fn xml(&self, depth: usize) -> String {
        let indent = "  ".repeat(depth);
        match self {
            Value::String(text) => format!("<string>{}</string>", escape(text)),
            Value::True => "<true/>".to_owned(),
            Value::Array(items) => {
                let mut xml = String::from("<array>\n");
                for item in items {
                    xml.push_str(&indent);
                    xml.push_str("  ");
                    xml.push_str(&item.xml(depth + 1));
                    xml.push('\n');
                }
                xml.push_str(&indent);
                xml.push_str("</array>");
                xml
            }
            Value::Dict(entries) => {
                let inner: String = entries
                    .iter()
                    .map(|(key, value)| entry(key, value, depth + 1))
                    .collect();
                format!("<dict>\n{inner}{indent}</dict>")
            }
        }
    }
}

/// One `<key>` and its value, a line of a dictionary `depth` levels in.
fn entry(key: &str, value: &Value<'_>, depth: usize) -> String {
    format!(
        "{}<key>{}</key>{}\n",
        "  ".repeat(depth),
        escape(key),
        value.xml(depth)
    )
}

/// A plist document whose top dictionary holds `entries`.
#[must_use]
pub(crate) fn document(entries: &[(&str, Value<'_>)]) -> String {
    let mut xml = String::from(concat!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n",
        "<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" ",
        "\"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n",
        "<plist version=\"1.0\">\n<dict>\n",
    ));
    xml.extend(entries.iter().map(|(key, value)| entry(key, value, 1)));
    xml.push_str("</dict>\n</plist>\n");
    xml
}

#[cfg(test)]
mod tests {
    use super::{Value, document};

    #[test]
    fn document_serializes_entries_and_escapes_strings() {
        let xml = document(&[
            ("CFBundleName", Value::String("OpenSecond & Co")),
            ("LSUIElement", Value::True),
            (
                "Items",
                Value::Array(vec![Value::Dict(vec![("Key", Value::String("<ok>"))])]),
            ),
        ]);
        assert!(xml.contains("<key>CFBundleName</key><string>OpenSecond &amp; Co</string>"));
        assert!(xml.contains("<key>LSUIElement</key><true/>"));
        assert!(xml.contains("<key>Key</key><string>&lt;ok&gt;</string>"));
    }
}
