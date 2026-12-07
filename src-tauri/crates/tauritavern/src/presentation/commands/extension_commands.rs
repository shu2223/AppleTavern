use std::sync::Arc;

use tauri::State;

use crate::app::AppState;
use crate::presentation::commands::helpers::log_command;
use crate::presentation::errors::CommandError;
use tt_domain::ios_policy::IosPolicyScope;
use tt_domain::models::extension::{Extension, ExtensionType};

const BUILTIN_SYSTEM_EXTENSIONS: &[&str] = &[
    "agent-system",
    "assets",
    "attachments",
    "code-render",
    "connection-manager",
    "quick-reply",
    "regex",
    "tauritavern-version",
];

#[tauri::command]
pub async fn get_extensions(
    app_state: State<'_, Arc<AppState>>,
) -> Result<Vec<Extension>, CommandError> {
    log_command("get_extensions");

    let mut extensions: Vec<Extension> = BUILTIN_SYSTEM_EXTENSIONS
        .iter()
        .map(|name| Extension {
            name: (*name).to_string(),
            extension_type: ExtensionType::System,
        })
        .collect();

    if app_state.ios_policy.scope == IosPolicyScope::Ios {
        let system_allowlist = &app_state
            .ios_policy
            .capabilities
            .extensions
            .system_allowlist;

        let before = extensions.len();
        extensions.retain(|extension| system_allowlist.allows(&extension.name));

        let filtered = before.saturating_sub(extensions.len());
        if filtered > 0 {
            tracing::info!(
                filtered,
                before,
                profile = ?app_state.ios_policy.profile,
                "iOS policy filtered extensions during discovery"
            );
        }
    }

    Ok(extensions)
}
