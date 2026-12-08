use std::path::PathBuf;
use std::sync::Arc;

use chrono::TimeZone;
use serde::Serialize;
use tauri::AppHandle;

use crate::infrastructure::logging::dev_bundle::{
    DevBundleFrontendEntry, DevLogBundleInput, export_dev_log_bundle,
};
use crate::infrastructure::logging::devtools::{BackendLogEntry, BackendLogStore};
use crate::infrastructure::logging::llm_api_logs::{self, LlmApiLogStore};
use crate::infrastructure::paths::RuntimePaths;
use crate::infrastructure::staging;
use tt_application::dto::chat_completion_dto::ChatCompletionWireRequestDto;
use tt_application::dto::dev_observability_dto::{
    BackendLogEntryDto, ChatCompletionRequestPreviewDto, DevBundleVersionDto,
    FrontendLogEntrySnapshotDto, LlmApiLogIndexEntryDto, LlmApiLogPreviewDto, LlmApiLogRawDto,
    LlmApiLogViewDto,
};
use tt_domain::errors::DomainError;

pub struct DevObservabilityHub {
    app_handle: AppHandle,
    runtime_paths: RuntimePaths,
    backend_logs: Arc<BackendLogStore>,
    llm_api_logs: Arc<LlmApiLogStore>,
}

impl DevObservabilityHub {
    pub fn new(
        app_handle: AppHandle,
        runtime_paths: RuntimePaths,
        backend_logs: Arc<BackendLogStore>,
        llm_api_logs: Arc<LlmApiLogStore>,
    ) -> Self {
        Self {
            app_handle,
            runtime_paths,
            backend_logs,
            llm_api_logs,
        }
    }

    pub fn set_backend_stream_enabled(&self, enabled: bool) {
        self.backend_logs.set_stream_enabled(enabled);
    }

    pub fn tail_backend_logs(&self, limit: usize) -> Vec<BackendLogEntryDto> {
        self.backend_logs
            .tail(limit)
            .into_iter()
            .map(backend_log_entry_dto)
            .collect()
    }

    pub fn set_llm_api_stream_enabled(&self, enabled: bool) {
        self.llm_api_logs.set_stream_enabled(enabled);
    }

    pub fn apply_llm_api_log_retention(&self, keep: u32) {
        self.llm_api_logs.apply_settings(keep);
    }

    pub fn tail_llm_api_index(&self, limit: usize) -> Vec<LlmApiLogIndexEntryDto> {
        self.llm_api_logs.tail_index(limit)
    }

    pub async fn get_llm_api_preview(&self, id: u64) -> Result<LlmApiLogPreviewDto, DomainError> {
        self.llm_api_logs.get_preview(id).await.map_err(|error| {
            DomainError::InternalError(format!("Failed to read LLM API log preview: {error}"))
        })
    }

    pub async fn get_llm_api_view(&self, id: u64) -> Result<LlmApiLogViewDto, DomainError> {
        self.llm_api_logs.get_view(id).await.map_err(|error| {
            DomainError::InternalError(format!("Failed to read LLM API log view: {error}"))
        })
    }

    pub async fn get_llm_api_raw(&self, id: u64) -> Result<LlmApiLogRawDto, DomainError> {
        self.llm_api_logs.get_raw(id).await.map_err(|error| {
            DomainError::InternalError(format!("Failed to read LLM API log raw: {error}"))
        })
    }

    pub async fn export_bundle(
        &self,
        frontend_entries: Vec<FrontendLogEntrySnapshotDto>,
        version: DevBundleVersionDto,
    ) -> Result<PathBuf, DomainError> {
        let backend_tail = self.tail_backend_logs(800);
        let meta = DevLogBundleMeta {
            exported_at: chrono::Utc::now().to_rfc3339(),
            os: crate::platform::identity::HOST_IDENTITY
                .platform
                .as_str()
                .to_string(),
            arch: std::env::consts::ARCH.to_string(),
            runtime_mode: self.runtime_paths.mode.as_str().to_string(),
            version,
        };

        let meta_json = serde_json::to_string_pretty(&meta).map_err(|error| {
            DomainError::InternalError(format!("Failed to serialize dev bundle metadata: {error}"))
        })?;

        let backend_logs_tail_text = format_backend_tail(&backend_tail);
        let readme_text = bundle_readme();

        let output_path = staging::create_host_file(&self.app_handle, "zip").await?;
        let staged_path = output_path.clone();
        let runtime_paths = self.runtime_paths.clone();

        let result = tauri::async_runtime::spawn_blocking(move || {
            let frontend_entries = frontend_entries
                .into_iter()
                .map(|entry| DevBundleFrontendEntry {
                    id: entry.id,
                    timestamp_ms: entry.timestamp_ms,
                    level: entry.level,
                    message: entry.message,
                    target: entry.target,
                })
                .collect();
            export_dev_log_bundle(
                output_path,
                &runtime_paths,
                DevLogBundleInput {
                    meta_json,
                    readme_text,
                    frontend_entries,
                    backend_logs_tail_text,
                },
            )
        })
        .await
        .map_err(|error| {
            DomainError::InternalError(format!("Export bundle task join error: {error}"))
        })?;
        if result.is_err()
            && let Err(error) = staging::discard(&staged_path).await
        {
            tracing::warn!(%error, "Failed to discard incomplete dev bundle");
        }
        result
    }
}

pub fn preview_chat_completion_request(
    request: ChatCompletionWireRequestDto,
) -> ChatCompletionRequestPreviewDto {
    llm_api_logs::preview_chat_completion_request(
        request.source,
        &request.base_url,
        &request.endpoint_path,
        &request.payload,
        &request.body,
        request.http,
    )
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DevLogBundleMeta {
    exported_at: String,
    os: String,
    arch: String,
    runtime_mode: String,
    version: DevBundleVersionDto,
}

fn backend_log_entry_dto(entry: BackendLogEntry) -> BackendLogEntryDto {
    BackendLogEntryDto {
        id: entry.id,
        timestamp_ms: entry.timestamp_ms,
        level: entry.level,
        target: entry.target,
        message: entry.message,
    }
}

fn format_log_timestamp(ms: i64) -> String {
    let Some(ts) = chrono::Utc.timestamp_millis_opt(ms).single() else {
        return format!("Invalid({ms})");
    };

    ts.to_rfc3339()
}

fn format_backend_tail(entries: &[BackendLogEntryDto]) -> String {
    let mut out = String::new();
    for entry in entries {
        out.push_str(&format!(
            "[{}] [{}] [{}] {}\n",
            format_log_timestamp(entry.timestamp_ms),
            entry.level,
            entry.target,
            entry.message
        ));
    }

    out
}

fn bundle_readme() -> String {
    [
        "AppleTavern 隐私脱敏调试包 (Privacy-Safe Debug Bundle)",
        "",
        "- meta.json: 应用版本、系统平台、架构与运行模式。",
        "- llm-config/summary.json: 大模型连接配置摘要（包含服务商、模型名、脱敏接入地址与代理设置；不含通行密钥、预设、世界书、人设或对话内容）。",
        "- frontend/logs.jsonl: 脱敏后的界面报错（含红字提示）、调用失败与关键运行事件。",
        "- backend/tail.txt 与 backend/tauritavern.log*: 脱敏后的底层运行日志（已剔除用户目录、角色名、对话名、预设/世界书名称与各类密钥）。",
        "- llm-api/llm-api-index.json 与 llm-api/*.meta.json: 仅包含大模型请求元数据（耗时、状态、模型、脱敏地址与错误摘要）；不包含任何请求正文、回复正文与请求头。",
        "",
    ]
    .join("\n")
}
