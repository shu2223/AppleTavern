use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{BufWriter, Seek, Write};
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{Map, Value, json};
use tt_contracts::observability::REDACTED;
use tt_domain::errors::DomainError;
use url::Url;
use zip::write::SimpleFileOptions as FileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::infrastructure::paths::RuntimePaths;
use crate::infrastructure::zipkit::export_file_options;

const BUNDLE_ROOT_DIR: &str = "appletavern-debug";
const FILE_IO_BUFFER_BYTES: usize = 1024 * 1024;
const MAX_BACKEND_LOG_BYTES: usize = 2 * 1024 * 1024;

/// Compared against key names lowercased with separators removed, so `proxy_password`,
/// `apiKey` and `custom_include_headers` all match.
const CREDENTIAL_KEY_SUFFIXES: [&str; 13] = [
    "password",
    "passwd",
    "secret",
    "apikey",
    "accesskey",
    "secretkey",
    "privatekey",
    "token",
    "auth",
    "credential",
    "credentials",
    "header",
    "headers",
];

const SENSITIVE_QUERY_KEYS: [&str; 10] = [
    "key",
    "apikey",
    "token",
    "accesstoken",
    "secret",
    "auth",
    "password",
    "passwd",
    "sig",
    "signature",
];

const PRIVATE_CONTENT_DIRS: [&str; 11] = [
    "characters",
    "chats",
    "group chats",
    "worlds",
    "OpenAI Settings",
    "User Avatars",
    "backups",
    "groups",
    "backgrounds",
    "QuickReplies",
    "themes",
];

const PRIVATE_LOG_LINE_PREFIXES: [&str; 22] = [
    "Creating chat for character: ",
    "Getting chat: ",
    "Getting chats for character: ",
    "Deleting chat: ",
    "Renaming chat: ",
    "Backing up chat: ",
    "Searching chats for: ",
    "Restoring chat backup: ",
    "Importing chat: ",
    "Preset saved to ",
    "Preset deleted: ",
    "Saving preset: ",
    "Deleting preset: ",
    "Restoring default preset: ",
    "Default preset found for restoration: ",
    "Default preset not found: ",
    "Saving theme: ",
    "Deleting theme: ",
    "Bulk character merge failed for ",
    "Loading settings snapshot: ",
    "Restoring settings snapshot: ",
    "Failed to read character import file: ",
];

const KNOWN_KEY_PREFIXES: [&str; 7] = ["sk-", "AIza", "gsk_", "xai-", "hf_", "nvapi-", "pplx-"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevBundleFrontendEntry {
    pub id: u64,
    pub timestamp_ms: i64,
    pub level: String,
    pub message: String,
    pub target: Option<String>,
}

pub struct DevLogBundleInput {
    pub meta_json: String,
    pub readme_text: String,
    pub frontend_entries: Vec<DevBundleFrontendEntry>,
    pub backend_logs_tail_text: String,
}

pub fn export_dev_log_bundle(
    output_path: PathBuf,
    runtime_paths: &RuntimePaths,
    input: DevLogBundleInput,
) -> Result<PathBuf, DomainError> {
    let output_file = File::create(&output_path).map_err(|error| {
        DomainError::InternalError(format!(
            "Failed to create export bundle file {}: {}",
            output_path.display(),
            error
        ))
    })?;
    let buffered_output = BufWriter::with_capacity(FILE_IO_BUFFER_BYTES, output_file);
    let mut writer = ZipWriter::new(buffered_output);

    let dir_options = FileOptions::default()
        .compression_method(CompressionMethod::Stored)
        .unix_permissions(0o755);

    writer
        .add_directory(format!("{}/", BUNDLE_ROOT_DIR), dir_options)
        .map_err(|error| {
            DomainError::InternalError(format!("Failed to add bundle root: {error}"))
        })?;

    add_text_file(
        &mut writer,
        &format!("{}/meta.json", BUNDLE_ROOT_DIR),
        &sanitize_log_text(&input.meta_json, &runtime_paths.data_root),
    )?;
    add_text_file(
        &mut writer,
        &format!("{}/README.txt", BUNDLE_ROOT_DIR),
        &input.readme_text,
    )?;

    writer
        .add_directory(format!("{}/llm-config/", BUNDLE_ROOT_DIR), dir_options)
        .map_err(|error| {
            DomainError::InternalError(format!("Failed to add llm-config directory: {error}"))
        })?;
    let llm_config_summary = build_llm_config_summary(&runtime_paths.data_root)?;
    add_text_file(
        &mut writer,
        &format!("{}/llm-config/summary.json", BUNDLE_ROOT_DIR),
        &llm_config_summary,
    )?;

    writer
        .add_directory(format!("{}/frontend/", BUNDLE_ROOT_DIR), dir_options)
        .map_err(|error| {
            DomainError::InternalError(format!("Failed to add frontend directory: {error}"))
        })?;
    let frontend_jsonl =
        format_sanitized_frontend_jsonl(&input.frontend_entries, &runtime_paths.data_root)?;
    add_text_file(
        &mut writer,
        &format!("{}/frontend/logs.jsonl", BUNDLE_ROOT_DIR),
        &frontend_jsonl,
    )?;

    writer
        .add_directory(format!("{}/backend/", BUNDLE_ROOT_DIR), dir_options)
        .map_err(|error| {
            DomainError::InternalError(format!("Failed to add backend directory: {error}"))
        })?;
    add_text_file(
        &mut writer,
        &format!("{}/backend/tail.txt", BUNDLE_ROOT_DIR),
        &sanitize_log_text(&input.backend_logs_tail_text, &runtime_paths.data_root),
    )?;

    for source_path in list_log_root_files(&runtime_paths.log_root, |name| {
        name.starts_with("tauritavern.log")
    })? {
        let file_name = source_path
            .file_name()
            .and_then(|value| value.to_str())
            .ok_or_else(|| {
                DomainError::InvalidData(format!(
                    "Invalid backend log file name: {}",
                    source_path.display()
                ))
            })?;

        let zip_path = format!("{}/backend/{}", BUNDLE_ROOT_DIR, file_name);
        let sanitized = read_sanitized_log_tail(&source_path, &runtime_paths.data_root)?;
        add_text_file(&mut writer, &zip_path, &sanitized)?;
    }

    writer
        .add_directory(format!("{}/llm-api/", BUNDLE_ROOT_DIR), dir_options)
        .map_err(|error| {
            DomainError::InternalError(format!("Failed to add llm-api directory: {error}"))
        })?;

    for source_path in list_log_root_files(&runtime_paths.log_root, |name| {
        name == "llm-api-index.json"
            || (name.starts_with("llm-api-") && name.ends_with(".meta.json"))
    })? {
        let file_name = source_path
            .file_name()
            .and_then(|value| value.to_str())
            .ok_or_else(|| {
                DomainError::InvalidData(format!(
                    "Invalid LLM API log file name: {}",
                    source_path.display()
                ))
            })?;

        let zip_path = format!("{}/llm-api/{}", BUNDLE_ROOT_DIR, file_name);
        add_text_file(
            &mut writer,
            &zip_path,
            &read_redacted_json(&source_path, &runtime_paths.data_root)?,
        )?;
    }

    let mut buffered_output = writer.finish().map_err(|error| {
        DomainError::InternalError(format!("Failed to finalize bundle: {error}"))
    })?;
    buffered_output.flush().map_err(|error| {
        DomainError::InternalError(format!(
            "Failed to flush export bundle {}: {}",
            output_path.display(),
            error
        ))
    })?;

    Ok(output_path)
}

/// Builds an allowlisted, non-secret summary of LLM connections and runtime transport config.
/// Never reads `secrets.json`, presets, worldbooks, character cards, personas, or chats.
fn build_llm_config_summary(data_root: &Path) -> Result<String, DomainError> {
    let default_user_dir = data_root.join("default-user");
    let (active_connection_id, connection_models, app_preferences) =
        read_allowlisted_preferences(&default_user_dir.join("settings.json"), data_root);
    let connections = read_allowlisted_connections(
        &data_root
            .join("_tauritavern")
            .join("llm-connections")
            .join("connections"),
        active_connection_id.as_deref(),
        &connection_models,
        data_root,
    );
    let host_settings = read_allowlisted_host_settings(
        &default_user_dir.join("tauritavern-settings.json"),
        data_root,
    );

    let summary = json!({
        "activeConnectionId": active_connection_id,
        "connectionModels": connection_models,
        "connections": connections,
        "appPreferences": app_preferences,
        "hostSettings": host_settings,
    });

    serde_json::to_string_pretty(&summary).map_err(|error| {
        DomainError::InternalError(format!("Failed to serialize llm-config summary: {error}"))
    })
}

fn read_allowlisted_preferences(
    settings_path: &Path,
    data_root: &Path,
) -> (Option<String>, BTreeMap<String, String>, Value) {
    let mut connection_models = BTreeMap::new();
    let Some(doc) = read_optional_json(settings_path) else {
        return (None, connection_models, json!({}));
    };

    let Some(prefs) = doc
        .get("apple_tavern_preferences")
        .and_then(Value::as_object)
    else {
        return (None, connection_models, json!({}));
    };

    let active_connection_id = prefs
        .get("activeConnectionId")
        .and_then(Value::as_str)
        .map(|s| sanitize_log_text(s, data_root));

    if let Some(models) = prefs.get("connectionModels").and_then(Value::as_object) {
        for (conn_id, model_val) in models {
            if let Some(model) = model_val.as_str() {
                connection_models.insert(
                    sanitize_log_text(conn_id, data_root),
                    sanitize_log_text(model, data_root),
                );
            }
        }
    }

    let app_preferences = json!({
        "theme": prefs.get("theme").and_then(Value::as_str),
        "fontScaleIndex": prefs.get("fontScaleIndex").and_then(Value::as_i64),
        "notifyOnBackgroundDone": prefs.get("notifyOnBackgroundDone").and_then(Value::as_bool),
    });

    (active_connection_id, connection_models, app_preferences)
}

fn read_allowlisted_connections(
    connections_dir: &Path,
    active_connection_id: Option<&str>,
    connection_models: &BTreeMap<String, String>,
    data_root: &Path,
) -> Vec<Value> {
    let Ok(entries) = fs::read_dir(connections_dir) else {
        return Vec::new();
    };

    let mut paths: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.is_file() && path.extension().and_then(|e| e.to_str()) == Some("json"))
        .collect();
    paths.sort();

    let mut result = Vec::with_capacity(paths.len());
    for path in paths {
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("unknown")
            .to_string();

        let bytes = match fs::read(&path) {
            Ok(bytes) => bytes,
            Err(error) => {
                result.push(json!({
                    "id": stem,
                    "parseError": sanitize_log_text(&error.to_string(), data_root),
                }));
                continue;
            }
        };

        let doc: Value = match serde_json::from_slice(&bytes) {
            Ok(doc) => doc,
            Err(error) => {
                result.push(json!({
                    "id": stem,
                    "parseError": sanitize_log_text(&error.to_string(), data_root),
                }));
                continue;
            }
        };

        result.push(summarize_connection_value(
            &stem,
            &doc,
            active_connection_id,
            connection_models,
            data_root,
        ));
    }

    result
}

fn summarize_connection_value(
    fallback_id: &str,
    doc: &Value,
    active_connection_id: Option<&str>,
    connection_models: &BTreeMap<String, String>,
    data_root: &Path,
) -> Value {
    let id = doc
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or(fallback_id)
        .to_string();
    let display_name = doc
        .get("displayName")
        .and_then(Value::as_str)
        .map(|s| sanitize_log_text(s, data_root));
    let provider = doc.get("provider").and_then(Value::as_object);
    let source = provider
        .and_then(|p| p.get("chatCompletionSource"))
        .and_then(Value::as_str);
    let custom_api_format = provider
        .and_then(|p| p.get("customApiFormat"))
        .and_then(Value::as_str);

    let endpoint = doc.get("endpoint").and_then(Value::as_object);
    let base_url = endpoint
        .and_then(|e| e.get("baseUrl"))
        .and_then(Value::as_str)
        .map(sanitize_url_str);
    let source_specific = endpoint
        .and_then(|e| e.get("sourceSpecific"))
        .filter(|v| v.as_object().is_some_and(|m| !m.is_empty()))
        .map(|v| {
            let mut cloned = v.clone();
            redact_credentials(&mut cloned);
            sanitize_json_strings(&mut cloned, data_root);
            cloned
        });

    let reverse_proxy = doc
        .get("routing")
        .and_then(|r| r.get("reverseProxy"))
        .map(|rp| match rp {
            Value::Object(map) => {
                if let Some(url) = map.get("url").and_then(Value::as_str) {
                    json!({ "url": sanitize_url_str(url) })
                } else if let Some(preset) = map.get("preset").and_then(Value::as_str) {
                    json!({ "preset": preset })
                } else {
                    Value::Null
                }
            }
            _ => Value::Null,
        })
        .filter(|v| !v.is_null());

    let secret_ref = doc
        .get("auth")
        .and_then(|a| a.get("secretRef"))
        .and_then(Value::as_object);
    let auth = json!({
        "hasSecretRef": secret_ref.is_some(),
        "secretKey": secret_ref.and_then(|s| s.get("key")).and_then(Value::as_str),
    });

    let hints = doc.get("adapterHints").and_then(Value::as_object);
    let has_non_empty_str = |key: &str| {
        hints
            .and_then(|h| h.get(key))
            .and_then(Value::as_str)
            .is_some_and(|s| !s.trim().is_empty())
    };
    let adapter_hints = json!({
        "promptPostProcessing": hints.and_then(|h| h.get("promptPostProcessing")).and_then(Value::as_str),
        "claudePromptCaching": hints.and_then(|h| h.get("claudePromptCaching")).and_then(Value::as_str),
        "openaiResponsesMode": hints.and_then(|h| h.get("openaiResponsesMode")).and_then(Value::as_str),
        "hasCustomIncludeHeaders": has_non_empty_str("customIncludeHeaders"),
        "hasCustomIncludeBody": has_non_empty_str("customIncludeBody"),
        "hasCustomExcludeBody": has_non_empty_str("customExcludeBody"),
    });

    let caps = doc.get("capabilities").and_then(Value::as_object);
    let capabilities = json!({
        "streaming": caps.and_then(|c| c.get("streaming")).and_then(Value::as_str),
        "toolCalling": caps.and_then(|c| c.get("toolCalling")).and_then(Value::as_str),
    });

    json!({
        "id": id,
        "displayName": display_name,
        "isActive": active_connection_id == Some(id.as_str()),
        "source": source,
        "customApiFormat": custom_api_format,
        "model": connection_models.get(&id),
        "baseUrl": base_url,
        "sourceSpecific": source_specific,
        "reverseProxy": reverse_proxy,
        "auth": auth,
        "capabilities": capabilities,
        "adapterHints": adapter_hints,
    })
}

fn read_allowlisted_host_settings(path: &Path, data_root: &Path) -> Value {
    let Some(doc) = read_optional_json(path) else {
        return json!({});
    };

    let request_proxy = doc
        .get("request_proxy")
        .and_then(Value::as_object)
        .map(|proxy| {
            let enabled = proxy
                .get("enabled")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let url = proxy
                .get("url")
                .and_then(Value::as_str)
                .map(sanitize_url_str)
                .unwrap_or_default();
            let bypass = proxy.get("bypass").cloned().unwrap_or_else(|| json!([]));
            json!({
                "enabled": enabled,
                "url": url,
                "bypass": bypass,
            })
        });

    let llm_api_keep = doc
        .get("dev")
        .and_then(|d| d.get("llm_api_keep"))
        .and_then(Value::as_u64);

    let mut out = Map::new();
    if let Some(proxy) = request_proxy {
        out.insert("requestProxy".to_string(), proxy);
    }
    if let Some(keep) = llm_api_keep {
        out.insert("dev".to_string(), json!({ "llmApiKeep": keep }));
    }
    if let Some(perf) = doc.get("perf_profile").and_then(Value::as_str) {
        out.insert(
            "perfProfile".to_string(),
            Value::String(sanitize_log_text(perf, data_root)),
        );
    }
    if let Some(embedded) = doc.get("embedded_runtime_profile").and_then(Value::as_str) {
        out.insert(
            "embeddedRuntimeProfile".to_string(),
            Value::String(sanitize_log_text(embedded, data_root)),
        );
    }
    Value::Object(out)
}

fn read_optional_json(path: &Path) -> Option<Value> {
    let bytes = fs::read(path).ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn format_sanitized_frontend_jsonl(
    entries: &[DevBundleFrontendEntry],
    data_root: &Path,
) -> Result<String, DomainError> {
    let mut out = String::new();
    for entry in entries {
        let sanitized = DevBundleFrontendEntry {
            id: entry.id,
            timestamp_ms: entry.timestamp_ms,
            level: entry.level.clone(),
            message: sanitize_log_text(&entry.message, data_root),
            target: entry
                .target
                .as_deref()
                .map(|t| sanitize_log_text(t, data_root)),
        };
        let line = serde_json::to_string(&sanitized).map_err(|error| {
            DomainError::InternalError(format!("Failed to serialize frontend log entry: {error}"))
        })?;
        out.push_str(&line);
        out.push('\n');
    }
    Ok(out)
}

fn read_sanitized_log_tail(path: &Path, data_root: &Path) -> Result<String, DomainError> {
    let bytes = fs::read(path).map_err(|error| {
        DomainError::InternalError(format!("Failed to read {}: {}", path.display(), error))
    })?;
    let (sliced, truncated) = if bytes.len() > MAX_BACKEND_LOG_BYTES {
        (&bytes[bytes.len() - MAX_BACKEND_LOG_BYTES..], true)
    } else {
        (&bytes[..], false)
    };
    let lossy = String::from_utf8_lossy(sliced);
    let body = if truncated {
        if let Some((_, rest)) = lossy.split_once('\n') {
            format!("[truncated earlier log lines]\n{rest}")
        } else {
            format!("[truncated earlier log lines]\n{lossy}")
        }
    } else {
        lossy.into_owned()
    };
    Ok(sanitize_log_text(&body, data_root))
}

/// The copy keeps no value under a credential-like key, no URL credentials/query secrets,
/// and no leaked tokens in string fields.
fn read_redacted_json(path: &Path, data_root: &Path) -> Result<String, DomainError> {
    let bytes = fs::read(path).map_err(|error| {
        DomainError::InternalError(format!("Failed to read {}: {}", path.display(), error))
    })?;
    let mut document: Value = serde_json::from_slice(&bytes).map_err(|error| {
        DomainError::InvalidData(format!("{} is not valid JSON: {}", path.display(), error))
    })?;
    redact_credentials(&mut document);
    sanitize_json_strings(&mut document, data_root);
    serde_json::to_string_pretty(&document).map_err(|error| {
        DomainError::InternalError(format!("Failed to serialize {}: {}", path.display(), error))
    })
}

fn sanitize_json_strings(value: &mut Value, data_root: &Path) {
    match value {
        Value::Object(fields) => {
            for field in fields.values_mut() {
                sanitize_json_strings(field, data_root);
            }
        }
        Value::Array(items) => items
            .iter_mut()
            .for_each(|item| sanitize_json_strings(item, data_root)),
        Value::String(text) => {
            *text = sanitize_log_text(text, data_root);
        }
        Value::Null | Value::Bool(_) | Value::Number(_) => {}
    }
}

fn redact_credentials(value: &mut Value) {
    match value {
        Value::Object(fields) => {
            for (key, field) in fields.iter_mut() {
                if is_credential_key(key) && holds_content(field) {
                    *field = Value::String(REDACTED.to_string());
                } else {
                    redact_credentials(field);
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(redact_credentials),
        Value::String(text) => *text = sanitize_url_str(text),
        Value::Null | Value::Bool(_) | Value::Number(_) => {}
    }
}

fn is_credential_key(key: &str) -> bool {
    let normalized = key
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|character| character.to_ascii_lowercase())
        .collect::<String>();
    CREDENTIAL_KEY_SUFFIXES
        .iter()
        .any(|suffix| normalized.ends_with(suffix))
}

/// Flags and numbers under credential-like names, such as `add_bos_token`, stay readable.
fn holds_content(value: &Value) -> bool {
    match value {
        Value::String(text) => !text.is_empty(),
        Value::Array(items) => !items.is_empty(),
        Value::Object(fields) => !fields.is_empty(),
        Value::Null | Value::Bool(_) | Value::Number(_) => false,
    }
}

/// Redacts OS usernames, data root paths, private content paths/service lines, and credentials.
pub(crate) fn sanitize_log_text(text: &str, data_root: &Path) -> String {
    let mut out = text.to_string();

    let raw_root = data_root.to_string_lossy();
    if !raw_root.is_empty() {
        out = out.replace(raw_root.as_ref(), "<data_root>");
        let forward_root = raw_root.replace('\\', "/");
        if forward_root != raw_root {
            out = out.replace(&forward_root, "<data_root>");
        }
    }

    out = redact_home_username_segments(&out);
    out = redact_private_directory_tails(&out);

    let mut lines = Vec::new();
    for line in out.lines() {
        let line = redact_private_service_line(line);
        lines.push(sanitize_text_credentials(&line));
    }

    let mut joined = lines.join("\n");
    if text.ends_with('\n') {
        joined.push('\n');
    }
    joined
}

fn redact_home_username_segments(input: &str) -> String {
    let mut result = input.to_string();
    for (prefix, sep) in [("/Users/", '/'), ("/home/", '/'), ("\\Users\\", '\\')] {
        let mut rebuilt = String::with_capacity(result.len());
        let mut cursor = 0;
        while let Some(pos) = result[cursor..].find(prefix) {
            let abs = cursor + pos;
            rebuilt.push_str(&result[cursor..abs]);
            rebuilt.push_str(prefix);
            let after = abs + prefix.len();
            if let Some(end_offset) = result[after..]
                .find(|c: char| c == sep || c == '"' || c == '\'' || c.is_whitespace() || c == ':')
            {
                rebuilt.push_str("<redacted>");
                cursor = after + end_offset;
            } else {
                rebuilt.push_str("<redacted>");
                cursor = result.len();
                break;
            }
        }
        rebuilt.push_str(&result[cursor..]);
        result = rebuilt;
    }
    result
}

fn redact_private_directory_tails(input: &str) -> String {
    let mut result = input.to_string();
    for dir in PRIVATE_CONTENT_DIRS {
        for sep in ['/', '\\'] {
            let needle = format!("{sep}{dir}{sep}");
            let mut rebuilt = String::with_capacity(result.len());
            let mut cursor = 0;
            while let Some(pos) = result[cursor..].find(&needle) {
                let abs = cursor + pos;
                rebuilt.push_str(&result[cursor..abs]);
                rebuilt.push_str(&needle);
                let after = abs + needle.len();
                let tail_end = find_path_tail_end(&result[after..]);
                rebuilt.push_str("<redacted>");
                cursor = after + tail_end;
            }
            rebuilt.push_str(&result[cursor..]);
            result = rebuilt;
        }
    }
    result
}

fn find_path_tail_end(slice: &str) -> usize {
    let bytes = slice.as_bytes();
    for (idx, ch) in slice.char_indices() {
        if matches!(
            ch,
            '"' | '\'' | '\n' | '\r' | ')' | ']' | '}' | ',' | ';' | ':'
        ) {
            return idx;
        }
        if ch == ' ' && looks_like_tracing_field_start(&bytes[idx + 1..]) {
            return idx;
        }
    }
    slice.len()
}

fn looks_like_tracing_field_start(rest: &[u8]) -> bool {
    let mut saw_ident = false;
    for &b in rest {
        if b.is_ascii_alphanumeric() || b == b'_' || b == b'.' {
            saw_ident = true;
        } else if b == b'=' {
            return saw_ident;
        } else {
            return false;
        }
    }
    false
}

fn redact_private_service_line(line: &str) -> String {
    for prefix in PRIVATE_LOG_LINE_PREFIXES {
        if let Some(pos) = line.find(prefix) {
            let head = &line[..pos + prefix.len()];
            let tail = &line[pos + prefix.len()..];
            if let Some(err_sep) = tail.find(": ") {
                return format!("{head}[redacted]{}", &tail[err_sep..]);
            }
            return format!("{head}[redacted]");
        }
    }
    for prefix in ["Failed to save theme ", "Failed to delete theme "] {
        if let Some(pos) = line.find(prefix) {
            let head = &line[..pos + prefix.len()];
            let tail = &line[pos + prefix.len()..];
            if let Some(err_sep) = tail.find(": ") {
                return format!("{head}[redacted]{}", &tail[err_sep..]);
            }
            return format!("{head}[redacted]");
        }
    }
    line.to_string()
}

fn sanitize_text_credentials(input: &str) -> String {
    let mut result = sanitize_urls_in_text(input);
    result = redact_query_param_secrets(&result);
    result = redact_auth_scheme_tokens(&result, "Bearer ");
    result = redact_auth_scheme_tokens(&result, "Basic ");
    result = redact_header_values_in_text(&result);
    redact_known_key_prefixes(&result)
}

fn redact_query_param_secrets(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0;

    while let Some(rel) = input[cursor..].find(['?', '&']) {
        let sep_pos = cursor + rel;
        out.push_str(&input[cursor..=sep_pos]);
        let after_sep = sep_pos + 1;
        let rest = &input[after_sep..];
        let Some(eq_rel) = rest.find('=') else {
            cursor = after_sep;
            continue;
        };
        let key = &rest[..eq_rel];
        if !key.is_empty()
            && key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            && is_sensitive_query_param(key)
        {
            out.push_str(key);
            out.push('=');
            let val_start = after_sep + eq_rel + 1;
            let val_len = input[val_start..]
                .char_indices()
                .find(|(_, c)| {
                    c.is_whitespace()
                        || matches!(c, '&' | '#' | '"' | '\'' | ')' | ']' | '}' | ',' | ';')
                })
                .map(|(i, _)| i)
                .unwrap_or(input.len() - val_start);
            if val_len > 0 {
                out.push_str(REDACTED);
            }
            cursor = val_start + val_len;
        } else {
            cursor = after_sep;
        }
    }

    out.push_str(&input[cursor..]);
    out
}

fn sanitize_urls_in_text(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0;

    while let Some(rel) = find_next_url_start(&input[cursor..]) {
        let start = cursor + rel;
        out.push_str(&input[cursor..start]);

        let rest = &input[start..];
        let raw_end = rest
            .char_indices()
            .find(|(_, c)| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | '`'))
            .map(|(i, _)| i)
            .unwrap_or(rest.len());

        let candidate = &rest[..raw_end];
        let trimmed = candidate.trim_end_matches([')', ']', '}', ',', '.', ';']);
        let trailing_len = candidate.len() - trimmed.len();
        out.push_str(&sanitize_url_str(trimmed));
        out.push_str(&candidate[trimmed.len()..trimmed.len() + trailing_len]);

        cursor = start + raw_end;
    }

    out.push_str(&input[cursor..]);
    out
}

fn find_next_url_start(haystack: &str) -> Option<usize> {
    [
        "https://",
        "http://",
        "socks5h://",
        "socks5://",
        "socks4://",
    ]
    .iter()
    .filter_map(|scheme| haystack.find(scheme))
    .min()
}

fn sanitize_url_str(raw: &str) -> String {
    let Ok(mut url) = Url::parse(raw) else {
        return raw.to_string();
    };
    if !matches!(
        url.scheme(),
        "http" | "https" | "socks5" | "socks5h" | "socks4"
    ) {
        return raw.to_string();
    }

    let mut changed = false;
    if !url.username().is_empty() || url.password().is_some() {
        let _ = url.set_username("");
        let _ = url.set_password(None);
        changed = true;
    }

    if let Some(query) = url.query() {
        let pairs: Vec<(String, String)> = url::form_urlencoded::parse(query.as_bytes())
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();
        let has_sensitive = pairs.iter().any(|(k, _)| is_sensitive_query_param(k));
        if has_sensitive {
            let rebuilt: Vec<(String, String)> = pairs
                .into_iter()
                .map(|(k, v)| {
                    if is_sensitive_query_param(&k) && !v.is_empty() {
                        (k, REDACTED.to_string())
                    } else {
                        (k, v)
                    }
                })
                .collect();
            let encoded = url::form_urlencoded::Serializer::new(String::new())
                .extend_pairs(rebuilt)
                .finish();
            url.set_query(Some(&encoded));
            changed = true;
        }
    }

    if changed { url.into() } else { raw.to_string() }
}

fn is_sensitive_query_param(name: &str) -> bool {
    let normalized: String = name
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect();
    SENSITIVE_QUERY_KEYS.contains(&normalized.as_str())
}

fn redact_auth_scheme_tokens(input: &str, scheme_with_space: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let needle = scheme_with_space.to_ascii_lowercase();
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0;

    while let Some(rel) = lower[cursor..].find(&needle) {
        let start = cursor + rel;
        let token_start = start + scheme_with_space.len();
        out.push_str(&input[cursor..start]);
        out.push_str(scheme_with_space);
        let token_len = input[token_start..]
            .char_indices()
            .find(|(_, c)| !is_token_char(*c))
            .map(|(i, _)| i)
            .unwrap_or(input.len() - token_start);
        if token_len > 0 {
            out.push_str(REDACTED);
        }
        cursor = token_start + token_len;
    }

    out.push_str(&input[cursor..]);
    out
}

fn redact_header_values_in_text(input: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0;

    let find_next = |slice: &str| {
        [
            "x-api-key:",
            "x-goog-api-key:",
            "authorization:",
            "proxy-authorization:",
        ]
        .iter()
        .filter_map(|pat| slice.find(pat).map(|pos| (pos, pat.len())))
        .min_by_key(|(pos, _)| *pos)
    };

    while let Some((rel, pat_len)) = find_next(&lower[cursor..]) {
        let start = cursor + rel;
        let after_colon = start + pat_len;
        out.push_str(&input[cursor..after_colon]);

        let rest = &input[after_colon..];
        let ws_len = rest
            .char_indices()
            .find(|(_, c)| *c != ' ' && *c != '\t')
            .map(|(i, _)| i)
            .unwrap_or(rest.len());
        out.push_str(&rest[..ws_len]);

        let val_start = after_colon + ws_len;
        let val_rest = &input[val_start..];
        let val_end = val_rest
            .char_indices()
            .find(|(_, c)| matches!(c, '\n' | '\r' | ',' | ';' | '"' | '\'' | ')' | ']'))
            .map(|(i, _)| i)
            .unwrap_or(val_rest.len());
        if val_end > 0 {
            out.push_str(REDACTED);
        }
        cursor = val_start + val_end;
    }

    out.push_str(&input[cursor..]);
    out
}

fn redact_known_key_prefixes(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0;

    while let Some(rel) = find_next_key_prefix(&input[cursor..]) {
        let start = cursor + rel;
        // Skip prefixes embedded inside normal alphanumeric words (e.g. "disk-something").
        if start > 0
            && input[..start]
                .chars()
                .next_back()
                .is_some_and(is_token_char)
        {
            out.push_str(&input[cursor..start + 1]);
            cursor = start + 1;
            continue;
        }
        let token_len = input[start..]
            .char_indices()
            .find(|(_, c)| !is_token_char(*c))
            .map(|(i, _)| i)
            .unwrap_or(input.len() - start);
        if token_len >= 16 {
            out.push_str(&input[cursor..start]);
            out.push_str(REDACTED);
            cursor = start + token_len;
        } else {
            out.push_str(&input[cursor..start + 1]);
            cursor = start + 1;
        }
    }

    out.push_str(&input[cursor..]);
    out
}

fn find_next_key_prefix(haystack: &str) -> Option<usize> {
    KNOWN_KEY_PREFIXES
        .iter()
        .filter_map(|prefix| haystack.find(prefix))
        .min()
}

fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '+' | '/' | '=')
}

fn add_text_file(
    writer: &mut ZipWriter<impl Write + Seek>,
    zip_path: &str,
    content: &str,
) -> Result<(), DomainError> {
    writer
        .start_file(zip_path, export_file_options(zip_path))
        .map_err(|error| {
            DomainError::InternalError(format!("Failed to add {zip_path}: {error}"))
        })?;

    writer.write_all(content.as_bytes()).map_err(|error| {
        DomainError::InternalError(format!("Failed to write archive entry {zip_path}: {error}"))
    })?;

    Ok(())
}

fn list_log_root_files(
    log_root: &Path,
    predicate: impl Fn(&str) -> bool,
) -> Result<Vec<PathBuf>, DomainError> {
    let mut files = Vec::new();
    if !log_root.exists() {
        return Ok(files);
    }

    let entries = fs::read_dir(log_root).map_err(|error| {
        DomainError::InternalError(format!(
            "Failed to read log directory {}: {}",
            log_root.display(),
            error
        ))
    })?;

    for entry in entries {
        let entry = entry.map_err(|error| {
            DomainError::InternalError(format!(
                "Failed to read log directory entry {}: {}",
                log_root.display(),
                error
            ))
        })?;

        let file_type = entry.file_type().map_err(|error| {
            DomainError::InternalError(format!(
                "Failed to read log directory entry type {}: {}",
                entry.path().display(),
                error
            ))
        })?;

        if !file_type.is_file() {
            continue;
        }

        let file_name = entry.file_name();
        let file_name = file_name.to_string_lossy();
        if !predicate(&file_name) {
            continue;
        }

        files.push(entry.path());
    }

    files.sort_by(|left, right| {
        let left_name = left
            .file_name()
            .map(|value| value.to_string_lossy())
            .unwrap_or_else(|| std::borrow::Cow::Borrowed(""));
        let right_name = right
            .file_name()
            .map(|value| value.to_string_lossy())
            .unwrap_or_else(|| std::borrow::Cow::Borrowed(""));
        left_name.cmp(&right_name)
    });
    Ok(files)
}

#[cfg(test)]
mod tests {
    use std::io::Read;

    use serde_json::{Value, json};

    use super::{
        DevBundleFrontendEntry, DevLogBundleInput, export_dev_log_bundle, redact_credentials,
        sanitize_log_text,
    };
    use crate::infrastructure::paths::{RuntimeMode, RuntimePaths};

    #[test]
    fn exported_bundle_excludes_private_data_and_includes_sanitized_llm_config() {
        let root = tempfile::tempdir().unwrap();
        let runtime_paths = RuntimePaths::new(RuntimeMode::Standard, root.path().to_path_buf());
        let default_user = runtime_paths.data_root.join("default-user");
        let connections_dir = runtime_paths
            .data_root
            .join("_tauritavern")
            .join("llm-connections")
            .join("connections");
        std::fs::create_dir_all(&default_user).unwrap();
        std::fs::create_dir_all(&connections_dir).unwrap();
        std::fs::create_dir_all(&runtime_paths.log_root).unwrap();

        // Private user data that MUST NOT appear anywhere in the exported zip.
        std::fs::write(
            default_user.join("secrets.json"),
            r#"{"api_key_openai":[{"id":"sec-1","value":"sk-supersecretkey1234567890"}]}"#,
        )
        .unwrap();
        std::fs::write(
            default_user.join("settings.json"),
            json!({
                "apple_tavern_preferences": {
                    "theme": "dark",
                    "fontScaleIndex": 2,
                    "notifyOnBackgroundDone": true,
                    "pinnedChats": [{ "characterId": "SECRET_CHAR_ID", "fileName": "SECRET_CHAT_FILE.jsonl" }],
                    "activeConnectionId": "conn-main",
                    "activePresetName": "SECRET_PRESET_NAME",
                    "activePersonaId": "SECRET_PERSONA_ID",
                    "enabledWorldBooks": ["SECRET_WORLDBOOK_NAME"],
                    "connectionModels": { "conn-main": "claude-sonnet-4-5" }
                },
                "persona_descriptions": { "avatar.png": { "description": "PRIVATE_PERSONA_BODY" } },
                "proxies": [{ "name": "Relay", "password": "PRIVATE_PROXY_PASSWORD" }]
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(
            default_user.join("tauritavern-settings.json"),
            json!({
                "request_proxy": {
                    "enabled": true,
                    "url": "http://alice:proxysecret@127.0.0.1:7890",
                    "bypass": ["localhost"]
                },
                "dev": { "llm_api_keep": 10 },
                "perf_profile": "auto",
                "embedded_runtime_profile": "off"
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(
            connections_dir.join("conn-main.json"),
            json!({
                "schemaVersion": 1,
                "kind": "tauritavern.llmConnection",
                "id": "conn-main",
                "displayName": "主力连接",
                "provider": { "chatCompletionSource": "custom", "customApiFormat": "openai_compat" },
                "endpoint": { "baseUrl": "https://user:pass@relay.example.com/v1?key=AIzaSySecretKey123456789012345" },
                "auth": {
                    "secretRef": {
                        "key": "api_key_custom",
                        "id": "SECRET_REF_INTERNAL_ID",
                        "labelSnapshot": "SECRET_LABEL"
                    }
                },
                "adapterHints": {
                    "customIncludeHeaders": "Authorization: Bearer sk-headersecret987654321",
                    "claudePromptCaching": "5m"
                }
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(connections_dir.join("broken.json"), "{not-valid-json").unwrap();

        // LLM API logs: meta & index should be exported redacted; request/response/sse MUST NOT.
        std::fs::write(
            runtime_paths.log_root.join("llm-api-index.json"),
            json!([{
                "id": 7,
                "timestampMs": 1700000000000_i64,
                "level": "ERROR",
                "ok": false,
                "source": "makersuite",
                "model": "gemini-2.5-flash",
                "endpoint": "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?key=AIzaSyVerySecretGeminiKey123456&alt=sse",
                "durationMs": 420,
                "stream": true
            }])
            .to_string(),
        )
        .unwrap();
        std::fs::write(
            runtime_paths.log_root.join("llm-api-7.meta.json"),
            json!({
                "id": 7,
                "timestampMs": 1700000000000_i64,
                "level": "ERROR",
                "ok": false,
                "source": "makersuite",
                "model": "gemini-2.5-flash",
                "endpoint": "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?key=AIzaSyVerySecretGeminiKey123456&alt=sse",
                "durationMs": 420,
                "stream": true,
                "errorMessage": "Upstream 401 with Bearer sk-errortoken1234567890",
                "http": {
                    "transport": "http",
                    "method": "POST",
                    "url": "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?key=AIzaSyVerySecretGeminiKey123456&alt=sse",
                    "headers": [{ "name": "x-goog-api-key", "value": "AIzaSyHeaderSecretKey1234567890" }]
                }
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(
            runtime_paths.log_root.join("llm-api-7.request.json"),
            r#"{"messages":[{"role":"user","content":"PRIVATE_CHAT_PROMPT"}]}"#,
        )
        .unwrap();
        std::fs::write(
            runtime_paths.log_root.join("llm-api-7.response.json"),
            r#"{"choices":[{"message":{"content":"PRIVATE_MODEL_REPLY"}}]}"#,
        )
        .unwrap();
        std::fs::write(
            runtime_paths.log_root.join("llm-api-7.response.sse"),
            "data: {\"delta\":\"PRIVATE_SSE_DELTA\"}\n",
        )
        .unwrap();
        std::fs::write(
            runtime_paths.log_root.join("tauritavern.log.2026-12-08"),
            format!(
                "INFO Creating chat for character: SECRET_CHAR_NAME\nERROR Failed opening {}/default-user/worlds/SECRET_WORLDBOOK_FILE.json: not found (Authorization: Bearer sk-logsecret1234567890)\n",
                runtime_paths.data_root.display()
            ),
        )
        .unwrap();

        let bundle = export_dev_log_bundle(
            root.path().join("bundle.zip"),
            &runtime_paths,
            DevLogBundleInput {
                meta_json: r#"{"version":"1.0.4"}"#.to_string(),
                readme_text: "readme".to_string(),
                frontend_entries: vec![DevBundleFrontendEntry {
                    id: 1,
                    timestamp_ms: 1700000000100,
                    level: "error".to_string(),
                    message: "generate_chat_completion failed: Bearer sk-frontsecret1234567890"
                        .to_string(),
                    target: Some("ipc.invoke".to_string()),
                }],
                backend_logs_tail_text:
                    "INFO Getting chat: SECRET_CHAR_NAME/SECRET_CHAT_FILE.jsonl\n".to_string(),
            },
        )
        .unwrap();

        let mut archive = zip::ZipArchive::new(std::fs::File::open(bundle).unwrap()).unwrap();
        let entry_names: Vec<String> = (0..archive.len())
            .map(|i| archive.by_index(i).unwrap().name().unwrap().to_string())
            .collect();

        // Forbidden files must NOT exist in zip
        for forbidden_substr in [
            "request.json",
            "response.json",
            "response.sse",
            "settings/settings.json",
            "settings/presets.json",
            "secrets.json",
        ] {
            assert!(
                !entry_names.iter().any(|n| n.contains(forbidden_substr)),
                "unexpected file matching {forbidden_substr} in {entry_names:?}"
            );
        }

        let mut all_zip_text = String::new();
        for idx in 0..archive.len() {
            let mut file = archive.by_index(idx).unwrap();
            if !file.is_dir() {
                let mut content = String::new();
                file.read_to_string(&mut content).unwrap();
                all_zip_text.push_str(&content);
                all_zip_text.push('\n');
            }
        }

        for secret in [
            "sk-supersecretkey1234567890",
            "SECRET_CHAR_ID",
            "SECRET_CHAT_FILE",
            "SECRET_PRESET_NAME",
            "SECRET_PERSONA_ID",
            "SECRET_WORLDBOOK_NAME",
            "SECRET_WORLDBOOK_FILE",
            "SECRET_CHAR_NAME",
            "PRIVATE_PERSONA_BODY",
            "PRIVATE_PROXY_PASSWORD",
            "proxysecret",
            "SECRET_REF_INTERNAL_ID",
            "SECRET_LABEL",
            "sk-headersecret987654321",
            "AIzaSySecretKey123456789012345",
            "AIzaSyVerySecretGeminiKey123456",
            "AIzaSyHeaderSecretKey1234567890",
            "sk-errortoken1234567890",
            "sk-logsecret1234567890",
            "sk-frontsecret1234567890",
            "PRIVATE_CHAT_PROMPT",
            "PRIVATE_MODEL_REPLY",
            "PRIVATE_SSE_DELTA",
        ] {
            assert!(
                !all_zip_text.contains(secret),
                "exported bundle leaked forbidden string `{secret}`"
            );
        }

        let mut read = |name: &str| {
            let mut content = String::new();
            archive
                .by_name(&format!("appletavern-debug/{name}"))
                .unwrap()
                .read_to_string(&mut content)
                .unwrap();
            content
        };

        let llm_summary: Value = serde_json::from_str(&read("llm-config/summary.json")).unwrap();
        assert_eq!(llm_summary["activeConnectionId"], "conn-main");
        assert_eq!(
            llm_summary["connectionModels"]["conn-main"],
            "claude-sonnet-4-5"
        );
        assert_eq!(llm_summary["connections"][0]["id"], "broken");
        assert!(llm_summary["connections"][0]["parseError"].is_string());
        assert_eq!(llm_summary["connections"][1]["id"], "conn-main");
        assert_eq!(llm_summary["connections"][1]["isActive"], true);
        assert_eq!(llm_summary["connections"][1]["model"], "claude-sonnet-4-5");
        assert_eq!(llm_summary["connections"][1]["auth"]["hasSecretRef"], true);
        assert_eq!(
            llm_summary["connections"][1]["auth"]["secretKey"],
            "api_key_custom"
        );
        assert_eq!(
            llm_summary["connections"][1]["adapterHints"]["hasCustomIncludeHeaders"],
            true
        );
        assert_eq!(
            llm_summary["hostSettings"]["requestProxy"]["url"],
            "http://127.0.0.1:7890/"
        );

        let exported_meta: Value =
            serde_json::from_str(&read("llm-api/llm-api-7.meta.json")).unwrap();
        assert_eq!(exported_meta["http"]["headers"], "[redacted]");
        assert_eq!(exported_meta["model"], "gemini-2.5-flash");

        let frontend_entry: Value =
            serde_json::from_str(read("frontend/logs.jsonl").trim()).unwrap();
        assert_eq!(frontend_entry["target"], "ipc.invoke");
        assert!(
            frontend_entry["message"]
                .as_str()
                .unwrap()
                .contains("Bearer [redacted]")
        );
    }

    #[test]
    fn sanitize_log_text_strips_user_paths_and_credentials() {
        let data_root =
            std::path::PathBuf::from("/Users/yishu/Library/Application Support/app/data");
        let raw = "ERROR /Users/yishu/Library/Application Support/app/data/default-user/chats/My Char/chat-1.jsonl path=/Users/yishu/docs/notes.txt?token=abc12345 https://u:p@api.test/v1?key=AIzaSy1234567890123456789012";
        let clean = sanitize_log_text(raw, &data_root);
        assert!(!clean.contains("yishu"));
        assert!(!clean.contains("My Char"));
        assert!(!clean.contains("chat-1.jsonl"));
        assert!(!clean.contains("abc12345"));
        assert!(!clean.contains("AIzaSy1234567890123456789012"));
        assert!(!clean.contains("u:p@"));
        assert!(clean.contains("<data_root>"));
    }

    #[test]
    fn settings_copy_drops_credentials_and_keeps_other_values() {
        let mut settings = json!({
            "proxies": [{ "name": "Relay", "url": "https://user:pass@relay.example/v1", "password": "p" }],
            "selected_proxy": { "name": "Relay", "password": "p" },
            "oai_settings": {
                "proxy_password": "p",
                "custom_include_headers": "Authorization: Bearer k",
                "vertexai_auth_mode": "express",
                "openai_max_tokens": 300
            },
            "empty": { "password": "" }
        });

        redact_credentials(&mut settings);

        assert_eq!(
            settings,
            json!({
                "proxies": [{ "name": "Relay", "url": "https://relay.example/v1", "password": "[redacted]" }],
                "selected_proxy": { "name": "Relay", "password": "[redacted]" },
                "oai_settings": {
                    "proxy_password": "[redacted]",
                    "custom_include_headers": "[redacted]",
                    "vertexai_auth_mode": "express",
                    "openai_max_tokens": 300
                },
                "empty": { "password": "" }
            })
        );
    }
}
