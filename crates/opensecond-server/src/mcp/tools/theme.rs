//! `theme`: the apps' colour theme, read or changed by the assistant.

use serde::Deserialize;
use serde_json::{Map, Value};

use super::{Tool, ToolContext, ToolError, ToolOutput};
use crate::services::theme::ThemeError;

/// Reads the theme choice, or changes the parts given.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Theme;

/// `theme`'s arguments: each one given changes, the rest stay; none given reads the choice.
#[derive(Clone, Debug, Default, Deserialize, utoipa::ToSchema, garde::Validate)]
pub(crate) struct ThemeArgs {
    /// The preset (accent family): monochrome (the default: Light and Warm Dark), pure-black,
    /// liquid-glass, or an earlier one (linear, raycast, arc, obsidian, nord, emerald, paper,
    /// graphite, blue, teal, green, orange, rose or purple).
    #[garde(length(max = 32))]
    preset: Option<String>,
    /// Light, dark, or as the system is.
    #[garde(skip)]
    appearance: Option<ThemeAppearance>,
    /// A custom accent colour (`#3366FF`, `#36F`) in place of the preset's own; an empty
    /// string goes back to the preset's own.
    #[garde(length(max = 16))]
    accent: Option<String>,
    /// Interface spacing density.
    #[garde(skip)]
    density: Option<ThemeDensity>,
    /// Corner rounding across cards, controls and inputs.
    #[garde(skip)]
    radius: Option<ThemeRadius>,
    /// Preferred UI font family.
    #[garde(skip)]
    font: Option<ThemeFont>,
    /// Contrast level for derived borders and secondary text.
    #[garde(skip)]
    contrast: Option<ThemeContrast>,
    /// How messages are framed in chat.
    #[serde(rename = "chatStyle")]
    #[garde(skip)]
    chat_style: Option<ThemeChatStyle>,
}

/// An appearance, as the tool takes it.
#[derive(Clone, Copy, Debug, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "lowercase")]
enum ThemeAppearance {
    /// As the system is.
    System,
    /// Always light.
    Light,
    /// Always dark.
    Dark,
}

impl ThemeAppearance {
    fn as_str(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::Light => "light",
            Self::Dark => "dark",
        }
    }
}

/// Interface spacing density, as the tool takes it.
#[derive(Clone, Copy, Debug, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "lowercase")]
enum ThemeDensity {
    /// Tighter padding and spacing.
    Compact,
    /// Balanced spacing (the default).
    Comfortable,
    /// Roomier padding and spacing.
    Spacious,
}

impl ThemeDensity {
    fn as_str(self) -> &'static str {
        match self {
            Self::Compact => "compact",
            Self::Comfortable => "comfortable",
            Self::Spacious => "spacious",
        }
    }
}

/// Corner rounding, as the tool takes it.
#[derive(Clone, Copy, Debug, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "lowercase")]
enum ThemeRadius {
    /// Crisp, tight corners.
    Sharp,
    /// Moderate rounding (the default).
    Balanced,
    /// Softer, rounder corners.
    Rounded,
}

impl ThemeRadius {
    fn as_str(self) -> &'static str {
        match self {
            Self::Sharp => "sharp",
            Self::Balanced => "balanced",
            Self::Rounded => "rounded",
        }
    }
}

/// Preferred UI font, as the tool takes it.
#[derive(Clone, Copy, Debug, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "lowercase")]
enum ThemeFont {
    /// Clean system sans-serif (the default).
    Sans,
    /// Geometric sans-serif.
    Geometric,
    /// Editorial serif.
    Editorial,
    /// Monospace throughout.
    Mono,
}

impl ThemeFont {
    fn as_str(self) -> &'static str {
        match self {
            Self::Sans => "sans",
            Self::Geometric => "geometric",
            Self::Editorial => "editorial",
            Self::Mono => "mono",
        }
    }
}

/// Contrast mode, as the tool takes it.
#[derive(Clone, Copy, Debug, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "lowercase")]
enum ThemeContrast {
    /// Standard contrast (the default).
    Standard,
    /// Boosted border, muted and faint contrast.
    High,
}

impl ThemeContrast {
    fn as_str(self) -> &'static str {
        match self {
            Self::Standard => "standard",
            Self::High => "high",
        }
    }
}

/// Chat framing style, as the tool takes it.
#[derive(Clone, Copy, Debug, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "lowercase")]
enum ThemeChatStyle {
    /// Open editorial stream (the default).
    Open,
    /// Contained message bubbles.
    Bubbles,
}

impl ThemeChatStyle {
    fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Bubbles => "bubbles",
        }
    }
}

impl Tool for Theme {
    type Args = ThemeArgs;

    fn name(&self) -> &'static str {
        "theme"
    }

    fn description(&self) -> &'static str {
        "The apps' colour theme and appearance settings, the same on every device of the user's. \
         Without arguments: the current choice (preset — monochrome by default, appearance, custom \
         accent, density, radius, font, contrast, chatStyle) and whether its accent reads well \
         (WCAG AA). With any argument: changes those, keeps the rest, and every app follows at \
         once. A custom accent that reads badly is darkened or lightened until it reads; the \
         answer says so."
    }

    async fn call(&self, ctx: &ToolContext, args: ThemeArgs) -> Result<ToolOutput, ToolError> {
        let theme = ctx.app.theme();
        let mut change = Map::new();
        if let Some(preset) = args.preset {
            change.insert("preset".to_owned(), Value::from(preset));
        }
        if let Some(appearance) = args.appearance {
            change.insert("appearance".to_owned(), Value::from(appearance.as_str()));
        }
        if let Some(accent) = args.accent {
            change.insert("accent".to_owned(), Value::from(accent));
        }
        if let Some(density) = args.density {
            change.insert("density".to_owned(), Value::from(density.as_str()));
        }
        if let Some(radius) = args.radius {
            change.insert("radius".to_owned(), Value::from(radius.as_str()));
        }
        if let Some(font) = args.font {
            change.insert("font".to_owned(), Value::from(font.as_str()));
        }
        if let Some(contrast) = args.contrast {
            change.insert("contrast".to_owned(), Value::from(contrast.as_str()));
        }
        if let Some(chat_style) = args.chat_style {
            change.insert("chatStyle".to_owned(), Value::from(chat_style.as_str()));
        }
        let choice = if change.is_empty() {
            theme.choice().await.map_err(ToolError::failed)?
        } else {
            theme
                .change(&Value::Object(change), false)
                .await
                .map_err(|error| match error {
                    ThemeError::Refused(refusal) => ToolError::refused(refusal.to_string()),
                    other => ToolError::failed(other),
                })?
        };
        let page = crate::services::theme::page(&choice);
        ToolOutput::json(&serde_json::json!({
            "choice": page.choice,
            "accent": { "light": page.tokens.light.accent, "dark": page.tokens.dark.accent },
            "adjusted": page.contrast.light.adjusted || page.contrast.dark.adjusted,
            "aa": page.contrast.aa,
        }))
    }
}
