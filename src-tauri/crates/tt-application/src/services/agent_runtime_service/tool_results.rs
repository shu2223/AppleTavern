use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tt_contracts::extension_tools::ExtensionToolReply;
use tt_domain::models::agent::{
    AgentRunEventLevel, AgentToolImage, AgentToolResult, WorkspacePath,
};
use tt_domain::models::tool::{InvocationToolSnapshot, ToolId, ToolInvocation};
use tt_domain::text_metrics::TextMetrics;
use tt_ports::tool_images::{MAX_TOOL_IMAGE_EDGE, ToolImageRejection};
use tt_ports::workspace_fs::WorkspaceWriteGuard;

use super::{AgentRuntimeService, PreparedInvocation};
use crate::errors::ApplicationError;
use crate::services::agent_tools::{AgentToolDispatchOutcome, AgentToolEffect, IncomingToolImage};
use crate::services::agent_workspace_scope::LONG_RESULTS_ROOT;
use crate::services::hashing::hex_lower;

const TOOL_CALL_AUDIT_DIGEST_BYTES: usize = 8;
const RESULT_CONTENT_CHUNK_CHARS: usize = 3_000;

impl AgentRuntimeService {
    pub(super) async fn record_tool_outcome_for_model(
        &self,
        prepared: &PreparedInvocation,
        round: usize,
        outcome: &mut AgentToolDispatchOutcome,
    ) -> Result<(), ApplicationError> {
        let run_id = prepared.invocation.run_id.as_str();
        let invocation_id = prepared.invocation.id.as_str();
        let profile = &prepared.profile;
        let file_base = self
            .tool_call_file_base(run_id, invocation_id, round, &outcome.result.call_id)
            .await?;
        let image_notes = self.store_tool_images(run_id, &file_base, outcome).await?;
        append_notes(&mut outcome.result.content, &image_notes);
        let result_path = self
            .record_tool_outcome(prepared, round, &file_base, outcome)
            .await?;
        if !outcome.result.tool_id.is_builtin() {
            let readable_path =
                WorkspacePath::parse(format!("{LONG_RESULTS_ROOT}/{file_base}.txt"))?;
            let mut projected = outcome.result.clone();
            if let Some(readable) = project_external_result_for_model(
                &mut projected,
                &result_path,
                &readable_path,
                &prepared.tool_snapshot,
                profile.tools.external_result_inline_char_limit,
            )? {
                self.workspace_files(run_id)
                    .await?
                    .write_text(&readable_path, &readable, WorkspaceWriteGuard::MustNotExist)
                    .await?;
                self.event(
                    run_id,
                    AgentRunEventLevel::Debug,
                    "tool_result_readable_view_stored",
                    json!({
                        "invocationId": invocation_id,
                        "round": round,
                        "callId": outcome.result.call_id.as_str(),
                        "toolId": outcome.result.tool_id.as_str(),
                        "path": readable_path.as_str(),
                        "auditPath": result_path.as_str(),
                    }),
                )
                .await?;
            }
            outcome.result = projected;
        }
        Ok(())
    }

    async fn store_tool_images(
        &self,
        run_id: &str,
        file_base: &str,
        outcome: &mut AgentToolDispatchOutcome,
    ) -> Result<Vec<String>, ApplicationError> {
        if outcome.images.is_empty() {
            return Ok(Vec::new());
        }
        let workspace = self.workspace_files(run_id).await?;
        let mut notes = Vec::new();
        for (index, image) in std::mem::take(&mut outcome.images).into_iter().enumerate() {
            let normalized = match image {
                Ok(data) => {
                    let normalizer = self.tool_image_normalizer.clone();
                    tokio::task::spawn_blocking(move || normalizer.normalize(&data))
                        .await
                        .map_err(|error| {
                            ApplicationError::InternalError(format!(
                                "agent.tool_image_normalization_failed: {error}"
                            ))
                        })?
                }
                Err(rejection) => Err(rejection),
            };
            match normalized {
                Ok(image) => {
                    let path = WorkspacePath::parse(format!(
                        "tool-results/{file_base}-{}.{}",
                        index + 1,
                        image.format.extension()
                    ))?;
                    workspace.create_parent(&path).await?;
                    workspace
                        .write_file(&path, &image.data, WorkspaceWriteGuard::MustNotExist)
                        .await?;
                    outcome.result.images.push(AgentToolImage {
                        path: path.as_str().to_owned(),
                        mime_type: image.format.mime_type().to_owned(),
                    });
                }
                Err(ToolImageRejection::Undecodable) => notes
                    .push("[The tool returned an image that could not be decoded.]".to_string()),
                Err(ToolImageRejection::TooLarge { bytes }) => notes.push(format!(
                    "[The tool returned an image of {:.2} MB even after it was reduced to {MAX_TOOL_IMAGE_EDGE} pixels, which is too large to show.]",
                    bytes as f64 / 1_000_000.0
                )),
            }
        }
        Ok(notes)
    }

    pub(super) async fn record_tool_outcome(
        &self,
        prepared: &PreparedInvocation,
        round: usize,
        file_base: &str,
        outcome: &AgentToolDispatchOutcome,
    ) -> Result<WorkspacePath, ApplicationError> {
        let run_id = prepared.invocation.run_id.as_str();
        let invocation_id = prepared.invocation.id.as_str();
        let snapshot_id = prepared.tool_snapshot.id().as_str();
        let path = self
            .store_tool_result(run_id, invocation_id, round, file_base, &outcome.result)
            .await?;
        let error_message = outcome.result.is_error.then(|| {
            if outcome.result.tool_id.is_builtin() {
                outcome.result.content.clone()
            } else {
                format!(
                    "External tool returned an error; full result: {}",
                    path.as_str()
                )
            }
        });
        self.event(
            run_id,
            if outcome.result.is_error {
                AgentRunEventLevel::Warn
            } else {
                AgentRunEventLevel::Info
            },
            if outcome.result.is_error {
                "tool_call_failed"
            } else {
                "tool_call_completed"
            },
            json!({
                "round": round,
                "invocationId": invocation_id,
                "callId": outcome.result.call_id.as_str(),
                "toolId": outcome.result.tool_id.as_str(),
                "snapshotId": snapshot_id,
                "name": outcome.result.tool_id.native_name(),
                "isError": outcome.result.is_error,
                "errorCode": outcome.result.error_code.as_deref(),
                "message": error_message,
                "elapsedMs": outcome.elapsed_ms,
                "resourceRefs": &outcome.result.resource_refs,
            }),
        )
        .await?;
        Ok(path)
    }

    async fn store_tool_result(
        &self,
        run_id: &str,
        invocation_id: &str,
        round: usize,
        file_base: &str,
        result: &AgentToolResult,
    ) -> Result<WorkspacePath, ApplicationError> {
        let path = WorkspacePath::parse(format!("tool-results/{file_base}.json"))?;
        let text = serde_json::to_string_pretty(result).map_err(|error| {
            ApplicationError::ValidationError(format!(
                "agent.tool_result_serialize_failed: {error}"
            ))
        })?;
        self.workspace_files(run_id)
            .await?
            .write_text(&path, &text, WorkspaceWriteGuard::MustNotExist)
            .await?;
        self.event(
            run_id,
            AgentRunEventLevel::Debug,
            "tool_result_stored",
            json!({
                "invocationId": invocation_id,
                "round": round,
                "callId": result.call_id.as_str(),
                "toolId": result.tool_id.as_str(),
                "path": path.as_str(),
            }),
        )
        .await?;
        Ok(path)
    }

    pub(super) async fn tool_call_file_base(
        &self,
        run_id: &str,
        invocation_id: &str,
        round: usize,
        call_id: &str,
    ) -> Result<String, ApplicationError> {
        let base = format!(
            "{invocation_id}/round-{round:03}-{}",
            tool_call_audit_file_stem(call_id)
        );
        Ok(
            match self.active_run_handle(run_id).await?.target.session_id() {
                // The run ID prevents collisions in the shared Session workspace.
                Some(_) => format!("{run_id}/{base}"),
                None => base,
            },
        )
    }
}

pub(super) fn extension_reply_result(
    call: &ToolInvocation,
    reply: ExtensionToolReply,
    elapsed_ms: u128,
) -> AgentToolDispatchOutcome {
    match reply {
        ExtensionToolReply::Value { value, images } => {
            let content = match &value {
                Value::String(text) => text.clone(),
                _ => value.to_string(),
            };
            let result = AgentToolResult::ok(call, content, value);
            let images = decode_tool_images(images.into_iter().map(|image| image.data));
            AgentToolDispatchOutcome::new(result, AgentToolEffect::None, elapsed_ms)
                .with_images(images)
        }
        ExtensionToolReply::Error { message } => {
            AgentToolDispatchOutcome::error(call, "extension.tool_error", &message, elapsed_ms)
        }
    }
}

fn append_notes(content: &mut String, notes: &[String]) {
    for note in notes {
        if !content.is_empty() {
            content.push_str("\n\n");
        }
        content.push_str(note);
    }
}

fn decode_tool_images(images: impl IntoIterator<Item = String>) -> Vec<IncomingToolImage> {
    images
        .into_iter()
        .map(|data| {
            STANDARD
                .decode(data)
                .map_err(|_| ToolImageRejection::Undecodable)
        })
        .collect()
}

fn project_external_result_for_model(
    result: &mut AgentToolResult,
    audit_path: &WorkspacePath,
    readable_path: &WorkspacePath,
    snapshot: &InvocationToolSnapshot,
    inline_char_limit: usize,
) -> Result<Option<String>, ApplicationError> {
    let char_count = TextMetrics::from_text(&result.content).chars;
    if char_count <= inline_char_limit {
        return Ok(None);
    }

    let readable = line_addressable_content(&result.content);
    externalize_result(
        result,
        audit_path,
        readable_path,
        snapshot,
        char_count,
        inline_char_limit,
    )?;
    Ok(Some(readable))
}

fn externalize_result(
    result: &mut AgentToolResult,
    audit_path: &WorkspacePath,
    readable_path: &WorkspacePath,
    snapshot: &InvocationToolSnapshot,
    char_count: usize,
    inline_char_limit: usize,
) -> Result<(), ApplicationError> {
    let preview = result
        .content
        .chars()
        .take(RESULT_CONTENT_CHUNK_CHARS)
        .collect::<String>();
    let read_tool = ToolId::builtin("workspace.read_file")?;
    let read_alias = snapshot
        .binding(&read_tool)
        .map(|binding| binding.model_alias());
    let search_tool = ToolId::builtin("workspace.search_files")?;
    let search_alias = snapshot
        .binding(&search_tool)
        .map(|binding| binding.model_alias());
    let mut instructions = format!(
        "This tool result is too large to include in full ({char_count} characters). The full result is saved at `{}`.",
        readable_path.as_str(),
    );
    if let Some(alias) = read_alias {
        instructions.push_str(&format!(
            "\nUse {alias} with this path to read the full result. If the reader returns another preview, continue from the next line it indicates."
        ));
    }
    if let Some(alias) = search_alias {
        instructions.push_str(&format!(
            "\nUse {alias} on the same path to find specific text."
        ));
    }
    if !preview.is_empty() {
        instructions.push_str(&format!(
            "\n\n## Prefix preview\n\nThe following is at most {RESULT_CONTENT_CHUNK_CHARS} Unicode characters from the beginning of the result and is not the complete result.\n\n{preview}"
        ));
    }
    result.content = instructions;
    result.structured = json!({
        "externalized": true,
        "path": readable_path.as_str(),
        "auditPath": audit_path.as_str(),
        "charCount": char_count,
        "charLimit": inline_char_limit,
    });
    for path in [readable_path, audit_path] {
        if !result
            .resource_refs
            .iter()
            .any(|reference| reference == path.as_str())
        {
            result.resource_refs.push(path.as_str().to_string());
        }
    }
    Ok(())
}

fn line_addressable_content(text: &str) -> String {
    let mut output = String::with_capacity(text.len());
    let mut line_chars = 0;
    for character in text.chars() {
        if character == '\n' {
            output.push(character);
            line_chars = 0;
            continue;
        }
        if line_chars == RESULT_CONTENT_CHUNK_CHARS {
            output.push('\n');
            line_chars = 0;
        }
        output.push(character);
        line_chars += 1;
    }
    output
}

pub(super) fn tool_call_audit_file_stem(call_id: &str) -> String {
    let digest = Sha256::digest(call_id.as_bytes());
    format!(
        "call_{}",
        hex_lower(&digest[..TOOL_CALL_AUDIT_DIGEST_BYTES])
    )
}
