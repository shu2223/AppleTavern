use std::sync::Arc;

use tt_contracts::safe_mode::SafeModeReport;
use tt_domain::errors::DomainError;
use tt_domain::models::settings::ChatBackupSettings;
use tt_ports::host_resource::UserCssStore;
use tt_ports::repositories::avatar_repository::AvatarRepository;
use tt_ports::repositories::settings_repository::SettingsRepository;

use crate::errors::ApplicationError;
use crate::services::settings_service::snapshot_user_settings;

pub struct SafeModeService {
    settings: Arc<dyn SettingsRepository>,
    avatars: Arc<dyn AvatarRepository>,
    user_css: Arc<dyn UserCssStore>,
    factory_user_css: Vec<u8>,
}

impl SafeModeService {
    pub fn new(
        settings: Arc<dyn SettingsRepository>,
        avatars: Arc<dyn AvatarRepository>,
        user_css: Arc<dyn UserCssStore>,
        factory_user_css: Vec<u8>,
    ) -> Self {
        Self {
            settings,
            avatars,
            user_css,
            factory_user_css,
        }
    }

    /// Nothing is reset until the snapshot is written, and every read precedes the first reset,
    /// so a failure leaves settings either intact or recoverable.
    pub async fn rescue(&self) -> Result<SafeModeReport, ApplicationError> {
        let snapshot =
            snapshot_user_settings(self.settings.as_ref(), self.avatars.as_ref()).await?;
        let chat_backups = self.kept_chat_backups().await?;

        self.settings.reset_user_settings(&[]).await?;
        self.settings
            .reset_tauritavern_settings(chat_backups)
            .await?;
        self.user_css.reset_user_css(&self.factory_user_css).await?;

        tracing::info!("Safe mode reset the settings; the previous ones are in {snapshot}");
        Ok(SafeModeReport {
            auto_upload_paused: false,
        })
    }

    /// Limits decide which chat backups survive, so they outlast the reset; limits that cannot be
    /// read or would fail startup become unlimited, which deletes nothing.
    async fn kept_chat_backups(&self) -> Result<ChatBackupSettings, ApplicationError> {
        match self.settings.load_tauritavern_settings().await {
            Ok(settings) if settings.chat_backups.validate().is_ok() => Ok(settings.chat_backups),
            Ok(_) | Err(DomainError::InvalidData(_)) => Ok(ChatBackupSettings {
                max_files_per_prefix: -1,
                max_total_files: -1,
                max_total_bytes: -1,
                ..ChatBackupSettings::default()
            }),
            Err(error) => Err(error.into()),
        }
    }
}
