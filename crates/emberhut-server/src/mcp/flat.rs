//! Tool schemas in the plain form some agents' function calling takes: no `$ref` or `$defs`
//! (each reference inlined), no `oneOf`/`anyOf` (a nullable one is its schema, marked
//! `nullable`; another is its string variant, or its first), a single `type`, and none of the
//! keywords those agents refuse. A session asks for it with [`FLAT_HEADER`]; the tools are the
//! same, and the server checks every call's arguments as it always does.

use serde_json::{Map, Value};

/// The header (`x-emberhut-schemas: flat`) that asks for flat tool schemas.
pub const FLAT_HEADER: &str = "x-emberhut-schemas";

/// How deep references are followed: a schema that refers to itself stops there.
const DEPTH: usize = 12;

/// Keywords dropped from every schema.
const DROPPED: [&str; 6] = [
    "$schema",
    "additionalProperties",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "title",
    "examples",
];

/// `schema` flattened.
#[must_use]
pub fn flatten(schema: &Value) -> Value {
    let defs = schema
        .get("$defs")
        .or_else(|| schema.get("definitions"))
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let mut flat = walk(schema, &defs, 0);
    if let Some(object) = flat.as_object_mut() {
        object.remove("$defs");
        object.remove("definitions");
    }
    flat
}

/// Every tool's `inputSchema` in a `tools/list` result flattened.
pub fn flatten_list(result: &mut Value) {
    let Some(tools) = result.get_mut("tools").and_then(Value::as_array_mut) else {
        return;
    };
    for tool in tools {
        if let Some(schema) = tool.get_mut("inputSchema") {
            *schema = flatten(schema);
        }
    }
}

fn walk(schema: &Value, defs: &Map<String, Value>, depth: usize) -> Value {
    let Some(object) = schema.as_object() else {
        return schema.clone();
    };
    if depth > DEPTH {
        return Value::Object(Map::from_iter([("type".to_owned(), "object".into())]));
    }
    if let Some(target) = object.get("$ref").and_then(Value::as_str) {
        let name = target.rsplit('/').next().unwrap_or_default();
        let mut inlined = defs.get(name).map_or_else(
            || Value::Object(Map::new()),
            |def| walk(def, defs, depth + 1),
        );
        // The reference's own description wins over the definition's.
        if let (Some(description), Some(out)) = (object.get("description"), inlined.as_object_mut())
        {
            out.insert("description".to_owned(), description.clone());
        }
        return inlined;
    }
    for key in ["oneOf", "anyOf"] {
        if let Some(variants) = object.get(key).and_then(Value::as_array) {
            return choose(object, variants, defs, depth);
        }
    }
    let mut out = Map::new();
    for (key, value) in object {
        if DROPPED.contains(&key.as_str()) || key == "$defs" || key == "definitions" {
            continue;
        }
        match key.as_str() {
            "properties" => {
                let properties = value
                    .as_object()
                    .map(|properties| {
                        properties
                            .iter()
                            .map(|(name, property)| (name.clone(), walk(property, defs, depth + 1)))
                            .collect::<Map<_, _>>()
                    })
                    .unwrap_or_default();
                out.insert(key.clone(), Value::Object(properties));
            }
            "items" => {
                out.insert(key.clone(), walk(value, defs, depth + 1));
            }
            "type" => {
                if let Some(types) = value.as_array() {
                    let real: Vec<&Value> = types.iter().filter(|kind| *kind != "null").collect();
                    if real.len() < types.len() {
                        out.insert("nullable".to_owned(), Value::Bool(true));
                    }
                    let kind = real
                        .iter()
                        .find(|kind| **kind == "string")
                        .or_else(|| real.first())
                        .map_or_else(|| Value::from("string"), |kind| (*kind).clone());
                    out.insert(key.clone(), kind);
                } else {
                    out.insert(key.clone(), value.clone());
                }
            }
            "const" => {
                out.insert("enum".to_owned(), Value::Array(vec![value.clone()]));
            }
            "format" => {
                if matches!(value.as_str(), Some("date-time" | "date")) {
                    out.insert(key.clone(), value.clone());
                }
            }
            _ => {
                out.insert(key.clone(), value.clone());
            }
        }
    }
    Value::Object(out)
}

/// One schema for a `oneOf`/`anyOf`: without its `null` variant (then `nullable`), the string
/// variant when the others differ in type, else the first; enums of strings are merged.
fn choose(
    object: &Map<String, Value>,
    variants: &[Value],
    defs: &Map<String, Value>,
    depth: usize,
) -> Value {
    let real: Vec<Value> = variants
        .iter()
        .filter(|variant| variant.get("type").and_then(Value::as_str) != Some("null"))
        .map(|variant| walk(variant, defs, depth + 1))
        .collect();
    let nullable = real.len() < variants.len();
    let enums: Option<Vec<Value>> = real
        .iter()
        .map(|variant| variant.get("enum").and_then(Value::as_array).cloned())
        .collect::<Option<Vec<_>>>()
        .map(|lists| lists.into_iter().flatten().collect());
    let mut chosen = match enums {
        Some(values) if real.len() > 1 => {
            let mut merged = Map::new();
            merged.insert("type".to_owned(), "string".into());
            merged.insert("enum".to_owned(), Value::Array(values));
            Value::Object(merged)
        }
        _ => real
            .iter()
            .find(|variant| variant.get("type").and_then(Value::as_str) == Some("string"))
            .or_else(|| real.first())
            .cloned()
            .unwrap_or_else(|| Value::Object(Map::new())),
    };
    if let Some(out) = chosen.as_object_mut() {
        if nullable {
            out.insert("nullable".to_owned(), Value::Bool(true));
        }
        if let Some(description) = object.get("description") {
            out.insert("description".to_owned(), description.clone());
        }
        if let Some(default) = object.get("default") {
            out.insert("default".to_owned(), default.clone());
        }
    }
    chosen
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn references_are_inlined_and_choices_made_plain() {
        let schema = json!({
            "$schema": "https://json-schema.org/draft/2020-12/schema",
            "$defs": {
                "State": { "type": "string", "enum": ["todo", "done"], "description": "Where." },
                "Task": { "oneOf": [
                    { "type": "integer", "format": "int64", "description": "Its number." },
                    { "type": "string", "description": "Its key." },
                ] },
            },
            "type": "object",
            "additionalProperties": false,
            "properties": {
                "state": { "oneOf": [{ "$ref": "#/$defs/State" }, { "type": "null" }],
                    "description": "Its new state." },
                "task": { "$ref": "#/$defs/Task", "description": "The task." },
                "note": { "type": ["string", "null"] },
                "steps": { "type": "array", "items": { "$ref": "#/$defs/State" } },
                "id": { "type": "integer", "format": "int32", "minimum": 0 },
            },
            "required": ["task"],
        });
        assert_eq!(
            flatten(&schema),
            json!({
                "type": "object",
                "properties": {
                    "state": { "type": "string", "enum": ["todo", "done"], "nullable": true,
                        "description": "Its new state." },
                    "task": { "type": "string", "description": "The task." },
                    "note": { "type": "string", "nullable": true },
                    "steps": { "type": "array", "items": { "type": "string",
                        "enum": ["todo", "done"], "description": "Where." } },
                    "id": { "type": "integer", "minimum": 0 },
                },
                "required": ["task"],
            })
        );
    }

    #[test]
    fn a_schema_that_refers_to_itself_stops() {
        let schema = json!({
            "$defs": { "Node": { "type": "object", "properties": {
                "next": { "$ref": "#/$defs/Node" } } } },
            "$ref": "#/$defs/Node",
        });
        let flat = flatten(&schema);
        assert!(!flat.to_string().contains("$ref"));
    }
}
