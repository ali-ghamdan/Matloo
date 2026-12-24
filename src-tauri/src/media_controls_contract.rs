use serde::Serialize;
#[cfg_attr(target_os = "android", allow(dead_code))]
pub const MEDIA_CONTROL_EVENT: &str = "audio-media-control";
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub const ANDROID_UPDATE_MEDIA_METADATA_COMMAND: &str = "updateMediaMetadata";
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub const ANDROID_UPDATE_MEDIA_PLAYBACK_COMMAND: &str = "updateMediaPlayback";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaPlaybackStatus {
    Playing,
    Paused,
    Stopped,
}

impl MediaPlaybackStatus {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "playing" => Some(Self::Playing),
            "paused" => Some(Self::Paused),
            "stopped" => Some(Self::Stopped),
            _ => None,
        }
    }

    #[cfg_attr(not(target_os = "android"), allow(dead_code))]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Playing => "playing",
            Self::Paused => "paused",
            Self::Stopped => "stopped",
        }
    }
}

#[cfg_attr(target_os = "android", allow(dead_code))]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaControlActionPayload {
    pub action: String,
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AndroidMediaMetadataArgs<'a> {
    pub title: &'a str,
    pub artist: &'a str,
    pub album: &'a str,
    pub cover_url: Option<&'a str>,
    pub duration_ms: Option<u64>,
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AndroidMediaPlaybackArgs<'a> {
    pub playback_state: &'a str,
    pub position_ms: Option<u64>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn playback_status_accepts_only_the_frontend_contract_values() {
        assert_eq!(
            MediaPlaybackStatus::parse("playing"),
            Some(MediaPlaybackStatus::Playing)
        );
        assert_eq!(
            MediaPlaybackStatus::parse("paused"),
            Some(MediaPlaybackStatus::Paused)
        );
        assert_eq!(
            MediaPlaybackStatus::parse("stopped"),
            Some(MediaPlaybackStatus::Stopped)
        );
        assert_eq!(MediaPlaybackStatus::parse("buffering"), None);
        assert_eq!(MediaPlaybackStatus::parse(""), None);
        assert_eq!(MediaPlaybackStatus::Playing.as_str(), "playing");
    }

    #[test]
    fn android_plugin_command_names_and_event_name_are_stable() {
        assert_eq!(MEDIA_CONTROL_EVENT, "audio-media-control");
        assert_eq!(ANDROID_UPDATE_MEDIA_METADATA_COMMAND, "updateMediaMetadata");
        assert_eq!(ANDROID_UPDATE_MEDIA_PLAYBACK_COMMAND, "updateMediaPlayback");
    }

    #[test]
    fn android_metadata_arguments_serialize_with_expected_camel_case_fields() {
        let payload = AndroidMediaMetadataArgs {
            title: "سورة الفاتحة",
            artist: "الحصري",
            album: "حفص",
            cover_url: Some("https://example.test/cover.webp"),
            duration_ms: Some(42_000),
        };
        assert_eq!(
            serde_json::to_value(payload).unwrap(),
            serde_json::json!({
                "title": "سورة الفاتحة",
                "artist": "الحصري",
                "album": "حفص",
                "coverUrl": "https://example.test/cover.webp",
                "durationMs": 42000
            })
        );
    }

    #[test]
    fn android_playback_arguments_serialize_position_and_state() {
        let payload = AndroidMediaPlaybackArgs {
            playback_state: "paused",
            position_ms: Some(12_345),
        };
        assert_eq!(
            serde_json::to_value(payload).unwrap(),
            serde_json::json!({ "playbackState": "paused", "positionMs": 12345 })
        );
    }
}
