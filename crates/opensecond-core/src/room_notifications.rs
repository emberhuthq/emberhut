//! Per-room notification customization: delivery modes, temporary mute windows, priority
//! levels, alert sounds, lock-screen preview privacy, custom titles, and custom room icons.

use std::fmt;

use jiff::Timestamp;
use serde_json::{Value, json};
use unicode_segmentation::UnicodeSegmentation as _;

use crate::upload::FileKind;

/// Maximum characters (grapheme clusters) allowed in a room's custom notification title.
pub const MAX_CUSTOM_TITLE_CHARS: usize = 80;

/// Maximum UTF-8 bytes allowed in a room's custom notification title.
pub const MAX_CUSTOM_TITLE_BYTES: usize = 512;

/// Maximum characters (grapheme clusters) allowed in a badge icon's glyph.
pub const MAX_BADGE_GLYPH_CHARS: usize = 4;

/// Maximum UTF-8 bytes allowed in a badge icon's glyph.
pub const MAX_BADGE_GLYPH_BYTES: usize = 64;

/// Maximum UTF-8 bytes allowed in a custom icon image path.
pub const MAX_ICON_PATH_BYTES: usize = 256;

/// Maximum slash-separated segments allowed in a custom icon image path.
pub const MAX_ICON_PATH_SEGMENTS: usize = 4;

/// Canonical room geometry emblem keys, in picker order (shared with the Desktop and Mobile apps).
pub const ROOM_GEOMETRY_SHAPES: [&str; 16] = [
    "orb",
    "orbit",
    "ring",
    "concentric",
    "eclipse",
    "split",
    "prism",
    "diamond",
    "hex",
    "frame",
    "quad",
    "triad",
    "spark",
    "crosshair",
    "arch",
    "waves",
];

/// Fallback alert title when room/content details are hidden.
pub const HIDDEN_TITLE: &str = "OpenSecond";

/// Redacted alert body used for `room_only` and `hidden` preview policies.
pub const REDACTED_BODY: &str = "New message";

/// Why a room notification preference value was rejected.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum NotificationPrefsError {
    /// Unknown notification mode.
    #[error("mode: one of all, important, muted")]
    Mode,
    /// Negative mute expiration timestamp.
    #[error("mutedUntil: must be a non-negative Unix timestamp in seconds")]
    MutedUntil,
    /// Unknown notification priority.
    #[error("priority: one of passive, normal, time_sensitive")]
    Priority,
    /// Unknown notification sound.
    #[error("sound: one of default, silent, chime, ember, pulse, glass, knock")]
    Sound,
    /// Unknown preview policy.
    #[error("preview: one of full, room_only, hidden")]
    Preview,
    /// Custom title exceeds [`MAX_CUSTOM_TITLE_CHARS`] or [`MAX_CUSTOM_TITLE_BYTES`].
    #[error("customTitle: 80 characters at most")]
    CustomTitleTooLong,
    /// Custom title contains control characters, line breaks, or invisible text-reordering marks.
    #[error("customTitle: one line of plain text")]
    CustomTitleNotOneLine,
    /// Badge icon glyph is blank.
    #[error("icon.glyph: must not be empty")]
    BadgeGlyphEmpty,
    /// Badge icon glyph exceeds [`MAX_BADGE_GLYPH_CHARS`] or [`MAX_BADGE_GLYPH_BYTES`].
    #[error("icon.glyph: 4 characters at most")]
    BadgeGlyphTooLong,
    /// Badge icon glyph contains control characters, line breaks, or invisible marks.
    #[error("icon.glyph: one line of plain text")]
    BadgeGlyphNotOneLine,
    /// Badge icon background colour is not `#RRGGBB`.
    #[error("icon.color: hex colour like #3366FF")]
    BadgeColor,
    /// Image icon path is empty, unsafe, traverses directories, or is not an image file.
    #[error("icon.path: safe relative image path required")]
    IconPath,
    /// Geometry icon shape is not one of [`ROOM_GEOMETRY_SHAPES`].
    #[error(
        "icon.shape: one of orb, orbit, ring, concentric, eclipse, split, prism, diamond, hex, frame, quad, triad, spark, crosshair, arch, waves"
    )]
    GeometryShape,
}

/// Which notifications a room delivers.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum NotificationMode {
    /// Deliver all replies, alerts, and events.
    #[default]
    All,
    /// Deliver only urgent / needs-you / explicit alerts.
    Important,
    /// Suppress all push notifications for this room (until `muted_until`, if set).
    Muted,
}

impl NotificationMode {
    /// Wire and storage representation.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Important => "important",
            Self::Muted => "muted",
        }
    }

    /// Parses a wire/storage notification mode string.
    ///
    /// # Errors
    ///
    /// [`NotificationPrefsError::Mode`] when `value` is not one of `all`, `important`, `muted`.
    pub fn parse(value: &str) -> Result<Self, NotificationPrefsError> {
        match value {
            "all" => Ok(Self::All),
            "important" => Ok(Self::Important),
            "muted" => Ok(Self::Muted),
            _ => Err(NotificationPrefsError::Mode),
        }
    }
}

impl fmt::Display for NotificationMode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Delivery urgency for a room's notifications.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum NotificationPriority {
    /// Quiet delivery without waking the screen or playing a sound prominently.
    Passive,
    /// Standard active notification (default).
    #[default]
    Normal,
    /// Time-sensitive notification that breaks through Focus / priority filters when permitted.
    TimeSensitive,
}

impl NotificationPriority {
    /// Wire and storage representation.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Passive => "passive",
            Self::Normal => "normal",
            Self::TimeSensitive => "time_sensitive",
        }
    }

    /// Parses a wire/storage notification priority string.
    ///
    /// # Errors
    ///
    /// [`NotificationPrefsError::Priority`] when `value` is not a known priority.
    pub fn parse(value: &str) -> Result<Self, NotificationPrefsError> {
        match value {
            "passive" => Ok(Self::Passive),
            "normal" => Ok(Self::Normal),
            "time_sensitive" => Ok(Self::TimeSensitive),
            _ => Err(NotificationPrefsError::Priority),
        }
    }

    /// APNs `aps.interruption-level` string.
    #[must_use]
    pub const fn apns_interruption_level(self) -> &'static str {
        match self {
            Self::Passive => "passive",
            Self::Normal => "active",
            Self::TimeSensitive => "time-sensitive",
        }
    }

    /// APNs `apns-priority` header value (`"5"` for passive, `"10"` for active/time-sensitive).
    #[must_use]
    pub const fn apns_priority(self) -> &'static str {
        match self {
            Self::Passive => "5",
            Self::Normal | Self::TimeSensitive => "10",
        }
    }

    /// FCM `android.priority` value (`"normal"` for passive, `"high"` otherwise).
    #[must_use]
    pub const fn fcm_priority(self) -> &'static str {
        match self {
            Self::Passive => "normal",
            Self::Normal | Self::TimeSensitive => "high",
        }
    }

    /// FCM `android.notification.notification_priority` value.
    #[must_use]
    pub const fn fcm_notification_priority(self) -> &'static str {
        match self {
            Self::Passive => "PRIORITY_LOW",
            Self::Normal => "PRIORITY_DEFAULT",
            Self::TimeSensitive => "PRIORITY_MAX",
        }
    }
}

impl fmt::Display for NotificationPriority {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Sound played for a room's notifications.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum NotificationSound {
    /// System/app default notification sound.
    #[default]
    Default,
    /// Silent delivery (no sound).
    Silent,
    /// Preset tone: `chime`.
    Chime,
    /// Preset tone: `ember`.
    Ember,
    /// Preset tone: `pulse`.
    Pulse,
    /// Preset tone: `glass`.
    Glass,
    /// Preset tone: `knock`.
    Knock,
}

impl NotificationSound {
    /// Built-in preset tone variants in presentation order.
    pub const PRESETS: [Self; 5] = [
        Self::Chime,
        Self::Ember,
        Self::Pulse,
        Self::Glass,
        Self::Knock,
    ];

    /// Wire and storage representation.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Default => "default",
            Self::Silent => "silent",
            Self::Chime => "chime",
            Self::Ember => "ember",
            Self::Pulse => "pulse",
            Self::Glass => "glass",
            Self::Knock => "knock",
        }
    }

    /// Parses a wire/storage notification sound string.
    ///
    /// # Errors
    ///
    /// [`NotificationPrefsError::Sound`] when `value` is not `default`, `silent`, or a preset tone.
    pub fn parse(value: &str) -> Result<Self, NotificationPrefsError> {
        match value {
            "default" => Ok(Self::Default),
            "silent" => Ok(Self::Silent),
            "chime" => Ok(Self::Chime),
            "ember" => Ok(Self::Ember),
            "pulse" => Ok(Self::Pulse),
            "glass" => Ok(Self::Glass),
            "knock" => Ok(Self::Knock),
            _ => Err(NotificationPrefsError::Sound),
        }
    }

    /// APNs `aps.sound` field value (`None` when silent).
    #[must_use]
    pub const fn apns_sound(self) -> Option<&'static str> {
        match self {
            Self::Silent => None,
            Self::Default => Some("default"),
            Self::Chime => Some("chime.caf"),
            Self::Ember => Some("ember.caf"),
            Self::Pulse => Some("pulse.caf"),
            Self::Glass => Some("glass.caf"),
            Self::Knock => Some("knock.caf"),
        }
    }

    /// FCM `android.notification.sound` value (`None` when silent).
    #[must_use]
    pub const fn fcm_sound(self) -> Option<&'static str> {
        match self {
            Self::Silent => None,
            Self::Default => Some("default"),
            Self::Chime | Self::Ember | Self::Pulse | Self::Glass | Self::Knock => {
                Some(self.as_str())
            }
        }
    }

    /// Android notification channel id matching this sound and priority.
    #[must_use]
    pub const fn fcm_channel(self, priority: NotificationPriority) -> &'static str {
        match self {
            Self::Silent => "opensecond_silent",
            Self::Default => match priority {
                NotificationPriority::Passive => "opensecond_passive",
                NotificationPriority::Normal => "opensecond",
                NotificationPriority::TimeSensitive => "opensecond_urgent",
            },
            Self::Chime => "opensecond_chime",
            Self::Ember => "opensecond_ember",
            Self::Pulse => "opensecond_pulse",
            Self::Glass => "opensecond_glass",
            Self::Knock => "opensecond_knock",
        }
    }
}

impl fmt::Display for NotificationSound {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// How much text a notification shows on the lock screen or banner.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum NotificationPreview {
    /// Show full title and message body.
    #[default]
    Full,
    /// Show room/custom title and `"New message"`.
    RoomOnly,
    /// Show `"OpenSecond"` and `"New message"`, hiding both room name and content.
    Hidden,
}

impl NotificationPreview {
    /// Wire and storage representation.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::RoomOnly => "room_only",
            Self::Hidden => "hidden",
        }
    }

    /// Parses a wire/storage preview policy string.
    ///
    /// # Errors
    ///
    /// [`NotificationPrefsError::Preview`] when `value` is not `full`, `room_only`, or `hidden`.
    pub fn parse(value: &str) -> Result<Self, NotificationPrefsError> {
        match value {
            "full" => Ok(Self::Full),
            "room_only" => Ok(Self::RoomOnly),
            "hidden" => Ok(Self::Hidden),
            _ => Err(NotificationPrefsError::Preview),
        }
    }
}

impl fmt::Display for NotificationPreview {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Whether a notification event is ordinary activity or an urgent / needs-you alert.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum NotificationImportance {
    /// Regular assistant reply or background room event.
    Normal,
    /// Explicit urgent alert, `tell_owner`, or needs-you ask.
    Important,
}

/// Custom room notification icon: a coloured glyph badge, a safe relative image path, or a geometric emblem.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum RoomNotificationIcon {
    /// Coloured circular badge containing a short glyph or emoji.
    Badge {
        /// Short glyph or emoji (1 to [`MAX_BADGE_GLYPH_CHARS`] graphemes).
        glyph: String,
        /// Canonical `#RRGGBB` colour hex string.
        color: String,
    },
    /// Safe relative image path under the room/avatar assets store.
    Image {
        /// Validated relative image path (never absolute or containing `..`).
        path: String,
    },
    /// Geometric emblem drawn by the clients from a canonical shape key.
    Geometry {
        /// Canonical lowercase shape key (one of [`ROOM_GEOMETRY_SHAPES`]).
        shape: String,
        /// Optional canonical `#RRGGBB` accent; `None` draws in the theme's monochrome ink.
        color: Option<String>,
    },
}

impl RoomNotificationIcon {
    /// Serializes this icon into the canonical `{ kind, ... }` JSON object used in push payloads.
    #[must_use]
    pub fn to_json_value(&self) -> Value {
        match self {
            Self::Badge { glyph, color } => json!({
                "kind": "badge",
                "glyph": glyph,
                "color": color,
            }),
            Self::Image { path } => json!({
                "kind": "image",
                "path": path,
            }),
            Self::Geometry { shape, color } => {
                let mut value = json!({
                    "kind": "geometry",
                    "shape": shape,
                });
                if let Some(color) = color {
                    value["color"] = json!(color);
                }
                value
            }
        }
    }
}

/// Per-room notification configuration.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RoomNotificationPrefs {
    /// Delivery mode (`all`, `important`, `muted`).
    pub mode: NotificationMode,
    /// Optional mute expiration timestamp in Unix epoch seconds.
    pub muted_until: Option<i64>,
    /// Delivery urgency (`passive`, `normal`, `time_sensitive`).
    pub priority: NotificationPriority,
    /// Sound selection (`default`, `silent`, or preset tone).
    pub sound: NotificationSound,
    /// Preview visibility (`full`, `room_only`, `hidden`).
    pub preview: NotificationPreview,
    /// Optional custom title overriding the room name in notifications.
    pub custom_title: Option<String>,
    /// Optional custom room notification icon.
    pub icon: Option<RoomNotificationIcon>,
}

impl RoomNotificationPrefs {
    /// Whether every preference matches the backwards-compatible default.
    #[must_use]
    pub fn is_default(&self) -> bool {
        *self == Self::default()
    }

    /// The effective delivery mode at `now`, taking `muted_until` expiration into account.
    ///
    /// - If `muted_until` is set and in the future (`now.as_second() < until`), returns `Muted`.
    /// - If `mode == Muted` and `muted_until` is set and has elapsed (`now.as_second() >= until`),
    ///   auto-treats the room as unmuted (`All`).
    /// - Otherwise returns `self.mode`.
    #[must_use]
    pub fn effective_mode_at(&self, now: Timestamp) -> NotificationMode {
        let now_secs = now.as_second();
        if self.muted_until.is_some_and(|until| now_secs < until) {
            return NotificationMode::Muted;
        }
        if self.mode == NotificationMode::Muted && self.muted_until.is_some() {
            return NotificationMode::All;
        }
        self.mode
    }

    /// Whether the room is muted at `now`.
    #[must_use]
    pub fn is_muted_at(&self, now: Timestamp) -> bool {
        self.effective_mode_at(now) == NotificationMode::Muted
    }

    /// Whether a notification with `importance` should be dispatched at `now`.
    #[must_use]
    pub fn allows(&self, importance: NotificationImportance, now: Timestamp) -> bool {
        match self.effective_mode_at(now) {
            NotificationMode::All => true,
            NotificationMode::Important => importance == NotificationImportance::Important,
            NotificationMode::Muted => false,
        }
    }

    /// Validates all optional fields on `self`.
    ///
    /// # Errors
    ///
    /// Returns [`NotificationPrefsError`] if `muted_until`, `custom_title`, or `icon` is invalid.
    pub fn validate(&self) -> Result<(), NotificationPrefsError> {
        if let Some(until) = self.muted_until {
            validate_muted_until(until)?;
        }
        if let Some(title) = &self.custom_title {
            let _ = clean_custom_title(title)?;
        }
        if let Some(icon) = &self.icon {
            let _ = clean_icon(icon.clone())?;
        }
        Ok(())
    }
}

/// Validates a `muted_until` epoch timestamp in seconds.
///
/// # Errors
///
/// [`NotificationPrefsError::MutedUntil`] when `ts < 0`.
pub const fn validate_muted_until(ts: i64) -> Result<i64, NotificationPrefsError> {
    if ts < 0 {
        Err(NotificationPrefsError::MutedUntil)
    } else {
        Ok(ts)
    }
}

/// Validates and normalizes an optional custom notification title.
///
/// Blank text normalizes to `None`. Interior whitespace runs collapse to single spaces.
///
/// # Errors
///
/// [`NotificationPrefsError::CustomTitleNotOneLine`] or
/// [`NotificationPrefsError::CustomTitleTooLong`].
pub fn clean_custom_title(text: &str) -> Result<Option<String>, NotificationPrefsError> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if !is_plain(trimmed) {
        return Err(NotificationPrefsError::CustomTitleNotOneLine);
    }
    let normalized = collapsed(trimmed);
    if normalized.len() > MAX_CUSTOM_TITLE_BYTES
        || normalized.graphemes(true).count() > MAX_CUSTOM_TITLE_CHARS
    {
        return Err(NotificationPrefsError::CustomTitleTooLong);
    }
    Ok(Some(normalized))
}

/// Validates a `#RRGGBB` hex colour string and normalizes it to uppercase `#RRGGBB`.
///
/// # Errors
///
/// [`NotificationPrefsError::BadgeColor`] when `color` is not `#RRGGBB`.
pub fn clean_badge_color(color: &str) -> Result<String, NotificationPrefsError> {
    let trimmed = color.trim();
    let Some(digits) = trimmed.strip_prefix('#') else {
        return Err(NotificationPrefsError::BadgeColor);
    };
    if digits.len() != 6 || !digits.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(NotificationPrefsError::BadgeColor);
    }
    Ok(format!("#{}", digits.to_ascii_uppercase()))
}

/// Validates and trims a short badge glyph or emoji.
///
/// # Errors
///
/// [`NotificationPrefsError::BadgeGlyphEmpty`], [`NotificationPrefsError::BadgeGlyphNotOneLine`],
/// or [`NotificationPrefsError::BadgeGlyphTooLong`].
pub fn clean_badge_glyph(glyph: &str) -> Result<String, NotificationPrefsError> {
    let trimmed = glyph.trim();
    if trimmed.is_empty() {
        return Err(NotificationPrefsError::BadgeGlyphEmpty);
    }
    if !is_plain(trimmed) {
        return Err(NotificationPrefsError::BadgeGlyphNotOneLine);
    }
    if trimmed.len() > MAX_BADGE_GLYPH_BYTES
        || trimmed.graphemes(true).count() > MAX_BADGE_GLYPH_CHARS
    {
        return Err(NotificationPrefsError::BadgeGlyphTooLong);
    }
    Ok(trimmed.to_owned())
}

/// Validates a safe relative attachment or avatar image path.
///
/// Rejects absolute paths, `~` home prefixes, URLs, Windows separators, NULs, percent escapes,
/// hidden `.dotfiles`, `..` traversal segments, and non-image extensions.
///
/// # Errors
///
/// [`NotificationPrefsError::IconPath`] when `path` is unsafe or not an image path.
pub fn clean_image_path(path: &str) -> Result<String, NotificationPrefsError> {
    let trimmed = path.trim();
    if trimmed.is_empty()
        || trimmed.len() > MAX_ICON_PATH_BYTES
        || trimmed.starts_with(['/', '\\', '~'])
        || trimmed.contains(['\\', '\0', ':', '?', '#', '%'])
        || trimmed.chars().any(char::is_control)
    {
        return Err(NotificationPrefsError::IconPath);
    }
    let segments: Vec<&str> = trimmed.split('/').collect();
    if segments.is_empty() || segments.len() > MAX_ICON_PATH_SEGMENTS {
        return Err(NotificationPrefsError::IconPath);
    }
    for seg in &segments {
        if seg.is_empty()
            || *seg == "."
            || *seg == ".."
            || seg.contains("..")
            || seg.starts_with('.')
            || seg.starts_with(' ')
            || seg.ends_with(' ')
            || !seg
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ' '))
        {
            return Err(NotificationPrefsError::IconPath);
        }
    }
    let Some(last) = segments.last() else {
        return Err(NotificationPrefsError::IconPath);
    };
    if !last.contains('.') || last.ends_with('.') || FileKind::of(last) != FileKind::Image {
        return Err(NotificationPrefsError::IconPath);
    }
    Ok(trimmed.to_owned())
}

/// Validates and normalizes a [`RoomNotificationIcon`].
///
/// # Errors
///
/// Returns [`NotificationPrefsError`] if the badge glyph/colour or image path is invalid.
pub fn clean_icon(
    icon: RoomNotificationIcon,
) -> Result<RoomNotificationIcon, NotificationPrefsError> {
    match icon {
        RoomNotificationIcon::Badge { glyph, color } => Ok(RoomNotificationIcon::Badge {
            glyph: clean_badge_glyph(&glyph)?,
            color: clean_badge_color(&color)?,
        }),
        RoomNotificationIcon::Image { path } => Ok(RoomNotificationIcon::Image {
            path: clean_image_path(&path)?,
        }),
        RoomNotificationIcon::Geometry { shape, color } => Ok(RoomNotificationIcon::Geometry {
            shape: clean_geometry_shape(&shape)?,
            color: color.as_deref().map(clean_badge_color).transpose()?,
        }),
    }
}

/// Validates a geometry emblem key against [`ROOM_GEOMETRY_SHAPES`], trimmed and lowercased.
///
/// # Errors
///
/// [`NotificationPrefsError::GeometryShape`] when `shape` is not a known geometry key.
pub fn clean_geometry_shape(shape: &str) -> Result<String, NotificationPrefsError> {
    let key = shape.trim().to_ascii_lowercase();
    if ROOM_GEOMETRY_SHAPES.contains(&key.as_str()) {
        Ok(key)
    } else {
        Err(NotificationPrefsError::GeometryShape)
    }
}

fn collapsed(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_space = false;
    for c in text.chars() {
        if c.is_whitespace() {
            if !in_space {
                out.push(' ');
            }
            in_space = true;
        } else {
            out.push(c);
            in_space = false;
        }
    }
    out
}

fn is_plain(text: &str) -> bool {
    text.graphemes(true).all(|grapheme| {
        let last = grapheme.chars().count().saturating_sub(1);
        grapheme.chars().enumerate().all(|(at, c)| {
            if c.is_control() || matches!(c, '\u{2028}' | '\u{2029}') {
                return false;
            }
            !is_invisible(c) || (c == ZERO_WIDTH_JOINER && at < last)
        })
    })
}

const ZERO_WIDTH_JOINER: char = '\u{200D}';

fn is_invisible(c: char) -> bool {
    matches!(
        c,
        '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2069}' | '\u{FEFF}'
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ts(sec: i64) -> Timestamp {
        Timestamp::from_second(sec).unwrap()
    }

    #[test]
    fn defaults_and_enum_parsing() {
        let prefs = RoomNotificationPrefs::default();
        assert!(prefs.is_default());
        assert_eq!(prefs.mode, NotificationMode::All);
        assert_eq!(prefs.priority, NotificationPriority::Normal);
        assert_eq!(prefs.sound, NotificationSound::Default);
        assert_eq!(prefs.preview, NotificationPreview::Full);
        assert!(prefs.allows(NotificationImportance::Normal, ts(100)));
        assert!(prefs.allows(NotificationImportance::Important, ts(100)));

        for sound in NotificationSound::PRESETS {
            assert_eq!(NotificationSound::parse(sound.as_str()), Ok(sound));
            assert!(sound.apns_sound().is_some());
            assert!(sound.fcm_sound().is_some());
        }
        assert_eq!(NotificationSound::Silent.apns_sound(), None);
        assert_eq!(NotificationSound::Silent.fcm_sound(), None);
        assert!(NotificationMode::parse("nope").is_err());
        assert!(NotificationPriority::parse("urgent").is_err());
        assert!(NotificationSound::parse("bell").is_err());
        assert!(NotificationPreview::parse("snippet").is_err());
    }

    #[test]
    fn mute_window_and_important_filtering_follow_clock() {
        let now = ts(1_800_000_000);

        let muted_forever = RoomNotificationPrefs {
            mode: NotificationMode::Muted,
            ..RoomNotificationPrefs::default()
        };
        assert!(muted_forever.is_muted_at(now));
        assert!(!muted_forever.allows(NotificationImportance::Normal, now));
        assert!(!muted_forever.allows(NotificationImportance::Important, now));

        let muted_future = RoomNotificationPrefs {
            mode: NotificationMode::Muted,
            muted_until: Some(1_800_000_060),
            ..RoomNotificationPrefs::default()
        };
        assert_eq!(muted_future.effective_mode_at(now), NotificationMode::Muted);
        assert!(!muted_future.allows(NotificationImportance::Important, now));
        // Once expired, auto-treats as unmuted (`all`).
        assert_eq!(
            muted_future.effective_mode_at(ts(1_800_000_060)),
            NotificationMode::All
        );
        assert!(muted_future.allows(NotificationImportance::Normal, ts(1_800_000_060)));

        // Timed snooze even when `mode` is `all` or `important` suppresses until expiry,
        // then resumes `mode`.
        let important_snoozed = RoomNotificationPrefs {
            mode: NotificationMode::Important,
            muted_until: Some(1_800_000_060),
            ..RoomNotificationPrefs::default()
        };
        assert_eq!(
            important_snoozed.effective_mode_at(now),
            NotificationMode::Muted
        );
        assert!(!important_snoozed.allows(NotificationImportance::Important, now));
        assert_eq!(
            important_snoozed.effective_mode_at(ts(1_800_000_060)),
            NotificationMode::Important
        );
        assert!(!important_snoozed.allows(NotificationImportance::Normal, ts(1_800_000_060)));
        assert!(important_snoozed.allows(NotificationImportance::Important, ts(1_800_000_060)));
    }

    #[test]
    fn validates_title_badge_and_image_paths() {
        assert_eq!(clean_custom_title("   "), Ok(None));
        assert_eq!(
            clean_custom_title("  Ops   Alerts  "),
            Ok(Some("Ops Alerts".to_owned()))
        );
        assert_eq!(
            clean_custom_title(&"a".repeat(80)),
            Ok(Some("a".repeat(80)))
        );
        assert_eq!(
            clean_custom_title(&"a".repeat(81)),
            Err(NotificationPrefsError::CustomTitleTooLong)
        );
        assert_eq!(
            clean_custom_title("line1\nline2"),
            Err(NotificationPrefsError::CustomTitleNotOneLine)
        );

        assert_eq!(clean_badge_color("#3366ff"), Ok("#3366FF".to_owned()));
        for bad in ["#fff", "3366ff", "#12345G", "red", ""] {
            assert_eq!(
                clean_badge_color(bad),
                Err(NotificationPrefsError::BadgeColor),
                "{bad}"
            );
        }

        let astronaut = "\u{1F469}\u{200D}\u{1F680}";
        assert_eq!(clean_badge_glyph(astronaut), Ok(astronaut.to_owned()));
        assert_eq!(
            clean_badge_glyph("  "),
            Err(NotificationPrefsError::BadgeGlyphEmpty)
        );
        assert_eq!(
            clean_badge_glyph("ABCDE"),
            Err(NotificationPrefsError::BadgeGlyphTooLong)
        );
        assert_eq!(
            clean_badge_glyph("A\nB"),
            Err(NotificationPrefsError::BadgeGlyphNotOneLine)
        );

        for ok in [
            "avatars/ops.png",
            "room-1.webp",
            "uploads/2026/team_photo.jpeg",
            "1a2b3c4d-icon.jpg",
        ] {
            assert_eq!(clean_image_path(ok), Ok(ok.to_owned()), "{ok}");
        }
        for bad in [
            "",
            "../secret.png",
            "/etc/passwd.png",
            "~/avatar.png",
            "avatars/../secret.png",
            "avatars/..png",
            "avatars/sub\\pic.png",
            "https://example.com/icon.png",
            "avatars/%2e%2e/icon.png",
            "avatars/.hidden.png",
            "avatars/readme.txt",
            "avatars/png",
            "a/b/c/d/e.png",
            "avatars/pic.png?x=1",
        ] {
            assert_eq!(
                clean_image_path(bad),
                Err(NotificationPrefsError::IconPath),
                "{bad}"
            );
        }
    }

    #[test]
    fn validates_geometry_shape_and_optional_color() {
        assert_eq!(ROOM_GEOMETRY_SHAPES.len(), 16);
        for shape in ROOM_GEOMETRY_SHAPES {
            assert_eq!(clean_geometry_shape(shape), Ok(shape.to_owned()));
        }
        assert_eq!(clean_geometry_shape("  Orbit "), Ok("orbit".to_owned()));
        for bad in ["", "circle", "hexagon", "orb it", "../hex"] {
            assert_eq!(
                clean_geometry_shape(bad),
                Err(NotificationPrefsError::GeometryShape),
                "{bad}"
            );
        }

        let mono = clean_icon(RoomNotificationIcon::Geometry {
            shape: " HEX ".to_owned(),
            color: None,
        });
        assert_eq!(
            mono,
            Ok(RoomNotificationIcon::Geometry {
                shape: "hex".to_owned(),
                color: None,
            })
        );
        let tinted = clean_icon(RoomNotificationIcon::Geometry {
            shape: "prism".to_owned(),
            color: Some("#5b74a8".to_owned()),
        });
        assert_eq!(
            tinted,
            Ok(RoomNotificationIcon::Geometry {
                shape: "prism".to_owned(),
                color: Some("#5B74A8".to_owned()),
            })
        );
        assert_eq!(
            clean_icon(RoomNotificationIcon::Geometry {
                shape: "prism".to_owned(),
                color: Some("blue".to_owned()),
            }),
            Err(NotificationPrefsError::BadgeColor)
        );
    }

    #[test]
    fn geometry_icon_json_omits_missing_color() {
        let mono = RoomNotificationIcon::Geometry {
            shape: "orbit".to_owned(),
            color: None,
        };
        assert_eq!(
            mono.to_json_value(),
            json!({ "kind": "geometry", "shape": "orbit" })
        );
        let tinted = RoomNotificationIcon::Geometry {
            shape: "arch".to_owned(),
            color: Some("#3F8A8C".to_owned()),
        };
        assert_eq!(
            tinted.to_json_value(),
            json!({ "kind": "geometry", "shape": "arch", "color": "#3F8A8C" })
        );
    }
}
