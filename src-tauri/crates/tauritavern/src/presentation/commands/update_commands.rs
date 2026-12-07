use std::sync::Arc;

use tauri::{AppHandle, Manager, State, WebviewWindow};
use tt_adapter_http::{HttpClientPool, HttpClientProfile, upstream};

use crate::app::AppState;
use crate::infrastructure::staging;
use crate::platform::file_transfer;
use crate::presentation::commands::file_transfer_commands::DeliveryResult;
use crate::presentation::commands::helpers::{
    ensure_ios_policy_allows, log_command, map_command_error,
};
use crate::presentation::errors::CommandError;
use tt_domain::errors::DomainError;
use tt_domain::models::update::{UpdateChannel, UpdateCheckResult};

#[tauri::command]
pub async fn check_for_update(
    channel: UpdateChannel,
    app_state: State<'_, Arc<AppState>>,
) -> Result<UpdateCheckResult, CommandError> {
    log_command("check_for_update");

    ensure_ios_policy_allows(
        &app_state.ios_policy,
        app_state.ios_policy.capabilities.updates.manual_check,
        "updates.manual_check",
    )?;

    app_state
        .services
        .update_service
        .check_for_update(channel)
        .await
        .map_err(map_command_error("Failed to check for update"))
}

#[tauri::command]
pub async fn download_release_ipa(
    app: AppHandle,
    window: WebviewWindow,
    url: String,
    file_name: String,
    app_state: State<'_, Arc<AppState>>,
) -> Result<DeliveryResult, CommandError> {
    log_command(format!("download_release_ipa {file_name}"));

    ensure_ios_policy_allows(
        &app_state.ios_policy,
        app_state.ios_policy.capabilities.updates.manual_check,
        "updates.manual_check",
    )?;

    let allowed_prefix = url.starts_with("https://github.com/shu2223/AppleTavern/")
        || url.starts_with("https://objects.githubusercontent.com/");
    if !allowed_prefix {
        return Err(CommandError::BadRequest(
            "Only official AppleTavern release packages may be downloaded".into(),
        ));
    }

    let clean_name = file_name.trim();
    if clean_name.is_empty()
        || clean_name.contains('/')
        || clean_name.contains('\\')
        || !clean_name.to_ascii_lowercase().ends_with(".ipa")
    {
        return Err(CommandError::BadRequest("Invalid IPA file name".into()));
    }

    let pool = app.state::<Arc<HttpClientPool>>();
    let client = pool
        .client(HttpClientProfile::Default)
        .map_err(map_command_error("Failed to initialize HTTP client"))?;

    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|e| DomainError::from(upstream::request_failure(e)))
        .map_err(map_command_error("Failed to download release IPA"))?;

    if !response.status().is_success() {
        return Err(CommandError::InternalServerError(format!(
            "Failed to download release IPA: HTTP {}",
            response.status()
        )));
    }

    let bytes = response
        .bytes()
        .await
        .map_err(|e| DomainError::from(upstream::request_failure(e)))
        .map_err(map_command_error("Failed to read release IPA bytes"))?;

    let staged_path = staging::create_host_file(&app, "ipa").await?;
    if let Err(error) = tokio::fs::write(&staged_path, &bytes).await {
        let _ = staging::discard(&staged_path).await;
        return Err(CommandError::InternalServerError(format!(
            "Failed to stage release IPA: {error}"
        )));
    }

    let delivery = file_transfer::deliver(&window, staged_path.clone(), clean_name).await;
    let _ = staging::discard(&staged_path).await;
    Ok(delivery?.into())
}
