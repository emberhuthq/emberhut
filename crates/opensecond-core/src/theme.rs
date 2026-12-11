//! The theme: a preset (an accent family on its neutrals), an appearance, an optional custom
//! accent, and layout/typography choices turned into the colour tokens every app draws with.
//! Monochrome, the default, is quiet ink on white in light mode and cream on warm charcoal in
//! dark mode; Pure Black and Liquid Glass are its true-black and translucent dark variants.
//! The earlier accent presets stay valid so a saved choice still resolves to its own colours.
//! An accent is held to WCAG AA (4.5:1) as text on the background and the surface and under its
//! own text: one too light for light mode is darkened, one too dark for dark mode lightened, a
//! step at a time, only as far as it needs. The choice also names a tint for the ember's face:
//! the colours its glowing coal is drawn in.

use std::fmt;

/// The presets' version: a client keeps its cache per version.
pub const VERSION: u32 = 3;

/// The preset a choice starts from.
pub const DEFAULT_PRESET: &str = "monochrome";

/// The token names, in the order the API lists them.
pub const NAMES: [&str; 14] = [
    "accent",
    "accentSoft",
    "onAccent",
    "background",
    "surface",
    "surfaceRaised",
    "border",
    "text",
    "muted",
    "faint",
    "success",
    "warn",
    "danger",
    "info",
];

/// The ember's tint a choice starts from: the brand's own colours.
pub const DEFAULT_TINT: &str = "ember";

/// The face's ink: its outline, eyes and smile, the same in every tint.
pub const FACE_INK: &str = "#2A2220";

/// A tint of the ember's face: the colours its glowing coal is drawn in and the lines over it.
/// The apps ship a picture in each (the presence orb, `assets/brand/README.md`, recoloured to
/// the tint); in the apps' own drawings the face's ink stays [`FACE_INK`] and reads AA on the inner glow,
/// where the eyes and the smile sit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Tint {
    /// Its id.
    pub id: &'static str,
    /// Its name, as shown.
    pub name: &'static str,
    /// The glow, centre to edge (at 0, 30, 62, 88 and 100% of the radius).
    pub glow: [&'static str; 5],
    /// The seam where the glow meets the charcoal.
    pub seam: &'static str,
    /// The embers in the charcoal.
    pub embers: &'static str,
    /// The cracks over the glow.
    pub cracks: &'static str,
    /// The cheeks (drawn at a quarter's opacity).
    pub cheeks: &'static str,
}

/// Every tint, the default first, in the order the API lists them.
pub const TINTS: [Tint; 4] = [
    Tint {
        id: "ember",
        name: "Ember",
        glow: ["#FFE4A0", "#FFB24E", "#FB7E2E", "#E0501E", "#C23C16"],
        seam: "#FFC870",
        embers: "#FF9A48",
        cracks: "#9A3414",
        cheeks: "#E2453A",
    },
    Tint {
        id: "amber",
        name: "Amber",
        glow: ["#FFF2C2", "#FFD466", "#F7B32B", "#DE8C12", "#B86A08"],
        seam: "#FFD07A",
        embers: "#FFAE45",
        cracks: "#8A5506",
        cheeks: "#E2453A",
    },
    Tint {
        id: "coral",
        name: "Coral",
        glow: ["#FFE8E0", "#FFBDB2", "#F08A8A", "#D9656D", "#B54653"],
        seam: "#FFD3CA",
        embers: "#FFB0A3",
        cracks: "#8A2A3A",
        cheeks: "#C42B45",
    },
    // A blue flame: still fire, burning hotter, with coral cheeks.
    Tint {
        id: "blue",
        name: "Blue flame",
        glow: ["#E6F0FF", "#A9C6FF", "#5B8DEF", "#3F6FD8", "#2B50B0"],
        seam: "#A9C6FF",
        embers: "#8DB3FF",
        cracks: "#1F3A80",
        cheeks: "#FF6A50",
    },
];

/// The contrast every accent is held to.
const AA: f64 = 4.5;
/// A preset: its accent in light and dark mode, both readable on its neutrals.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Preset {
    /// Its id.
    pub id: &'static str,
    /// Its name, as shown.
    pub name: &'static str,
    /// A short description for pickers.
    pub tagline: &'static str,
    /// The preset's grouping (`quiet`, `modern` or `classic`).
    pub group: &'static str,
    /// The accent in light mode.
    pub light: &'static str,
    /// The accent in dark mode.
    pub dark: &'static str,
    /// "Running" is blue (cyan when the accent is blue itself).
    blue_info: bool,
    /// Its neutrals in light and dark mode.
    neutrals: (&'static Neutrals, &'static Neutrals),
}

const fn classic_preset(
    id: &'static str,
    name: &'static str,
    tagline: &'static str,
    light: &'static str,
    dark: &'static str,
) -> Preset {
    Preset {
        id,
        name,
        tagline,
        group: "classic",
        light,
        dark,
        blue_info: true,
        neutrals: (&LIGHT, &DARK),
    }
}

const fn quiet_preset(
    id: &'static str,
    name: &'static str,
    tagline: &'static str,
    dark: &'static str,
    dark_neutrals: &'static Neutrals,
) -> Preset {
    Preset {
        id,
        name,
        tagline,
        group: "quiet",
        light: "#0A0A0A",
        dark,
        blue_info: true,
        neutrals: (&QUIET_LIGHT, dark_neutrals),
    }
}

const fn modern_preset(
    id: &'static str,
    name: &'static str,
    tagline: &'static str,
    light: &'static str,
    dark: &'static str,
    neutrals: (&'static Neutrals, &'static Neutrals),
) -> Preset {
    Preset {
        id,
        name,
        tagline,
        group: "modern",
        light,
        dark,
        blue_info: true,
        neutrals,
    }
}

/// Every preset, the default first, in the order the API lists them.
pub const PRESETS: [Preset; 17] = [
    quiet_preset(
        "monochrome",
        "Monochrome",
        "Quiet ink on white & warm charcoal",
        "#D6D2C7",
        &WARM_DARK,
    ),
    quiet_preset(
        "pure-black",
        "Pure Black",
        "True black with soft white ink",
        "#F5F5F5",
        &PURE_BLACK,
    ),
    quiet_preset(
        "liquid-glass",
        "Liquid Glass",
        "Translucent panes over a quiet field",
        "#F5F5F5",
        &GLASS_DARK,
    ),
    modern_preset(
        "linear",
        "Linear",
        "Crisp obsidian & indigo",
        "#4F46E5",
        "#818CF8",
        (&LINEAR_LIGHT, &LINEAR_DARK),
    ),
    modern_preset(
        "raycast",
        "Raycast",
        "Deep carbon & crimson",
        "#DC2626",
        "#FF6B6B",
        (&RAYCAST_LIGHT, &RAYCAST_DARK),
    ),
    Preset {
        blue_info: false,
        ..modern_preset(
            "arc",
            "Arc",
            "Midnight navy & cobalt",
            "#2563EB",
            "#60A5FA",
            (&ARC_LIGHT, &ARC_DARK),
        )
    },
    modern_preset(
        "obsidian",
        "Obsidian",
        "True OLED black & silver",
        "#232634",
        "#DCE0F0",
        (&OBSIDIAN_LIGHT, &OBSIDIAN_DARK),
    ),
    Preset {
        blue_info: false,
        ..modern_preset(
            "nord",
            "Nord",
            "Arctic slate & frost",
            "#0369A1",
            "#38BDF8",
            (&NORD_LIGHT, &NORD_DARK),
        )
    },
    modern_preset(
        "emerald",
        "Emerald",
        "Forest charcoal & emerald",
        "#047857",
        "#34D399",
        (&EMERALD_LIGHT, &EMERALD_DARK),
    ),
    Preset {
        neutrals: (&PAPER_LIGHT, &PAPER_DARK),
        ..classic_preset("paper", "Paper", "Warm kraft & ember", "#B83D0C", "#FF9A5A")
    },
    classic_preset(
        "graphite",
        "Graphite",
        "Neutral slate & monochrome",
        "#374151",
        "#D1D5DB",
    ),
    Preset {
        blue_info: false,
        ..classic_preset("blue", "Blue", "Classic slate & blue", "#2563EB", "#60A5FA")
    },
    classic_preset("teal", "Teal", "Classic slate & teal", "#0F766E", "#2DD4BF"),
    classic_preset(
        "green",
        "Green",
        "Classic slate & green",
        "#15803D",
        "#4ADE80",
    ),
    classic_preset(
        "orange",
        "Orange",
        "Classic slate & orange",
        "#C2410C",
        "#FB923C",
    ),
    classic_preset("rose", "Rose", "Classic slate & rose", "#BE185D", "#FB7EA8"),
    classic_preset(
        "purple",
        "Purple",
        "Classic slate & purple",
        "#7C3AED",
        "#A78BFA",
    ),
];

/// Light, dark, or as the system is.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Appearance {
    /// Follow the system.
    #[default]
    System,
    /// Always light.
    Light,
    /// Always dark.
    Dark,
}

impl Appearance {
    /// The word for it.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::Light => "light",
            Self::Dark => "dark",
        }
    }
}

/// Interface spacing density.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Density {
    /// Tighter padding and spacing.
    Compact,
    /// Balanced spacing (the default).
    #[default]
    Comfortable,
    /// Roomier padding and spacing.
    Spacious,
}

impl Density {
    /// The word for it.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Compact => "compact",
            Self::Comfortable => "comfortable",
            Self::Spacious => "spacious",
        }
    }
}

/// Corner rounding across cards, controls and inputs.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Radius {
    /// Crisp, tight corners.
    Sharp,
    /// Moderate rounding (the default).
    #[default]
    Balanced,
    /// Softer, rounder corners.
    Rounded,
}

impl Radius {
    /// The word for it.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Sharp => "sharp",
            Self::Balanced => "balanced",
            Self::Rounded => "rounded",
        }
    }
}

/// Preferred UI font family.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Font {
    /// Clean system sans-serif (the default).
    #[default]
    Sans,
    /// Geometric sans-serif.
    Geometric,
    /// Editorial serif.
    Editorial,
    /// Monospace throughout.
    Mono,
}

impl Font {
    /// The word for it.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Sans => "sans",
            Self::Geometric => "geometric",
            Self::Editorial => "editorial",
            Self::Mono => "mono",
        }
    }
}

/// Contrast level for derived borders and secondary text.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ContrastMode {
    /// Standard contrast (the default).
    #[default]
    Standard,
    /// Boosted border, muted and faint contrast.
    High,
}

impl ContrastMode {
    /// The word for it.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Standard => "standard",
            Self::High => "high",
        }
    }
}

/// How messages are framed in chat.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ChatStyle {
    /// Open editorial stream (the default).
    #[default]
    Open,
    /// Contained message bubbles.
    Bubbles,
}

impl ChatStyle {
    /// The word for it.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Bubbles => "bubbles",
        }
    }
}

/// Why a theme change was refused; its text is what the app shows.
#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum ThemeRefusal {
    /// The change is not an object.
    #[error(
        "theme: {{ preset?, appearance?, accent?, emberTint?, density?, radius?, font?, contrast?, chatStyle? }}"
    )]
    NotAChange,
    /// Not one of the presets.
    #[error("preset: one of {}", PresetIds)]
    Preset,
    /// Not an appearance.
    #[error("appearance: system, light or dark")]
    Appearance,
    /// Not a colour.
    #[error("accent: a hex colour like #3366FF (or null for the preset's own)")]
    Accent,
    /// Not one of the ember's tints.
    #[error("emberTint: one of {}", TintIds)]
    Tint,
    /// Not a density option.
    #[error("density: compact, comfortable or spacious")]
    Density,
    /// Not a radius option.
    #[error("radius: sharp, balanced or rounded")]
    Radius,
    /// Not a font option.
    #[error("font: sans, geometric, editorial or mono")]
    Font,
    /// Not a contrast option.
    #[error("contrast: standard or high")]
    Contrast,
    /// Not a chat style option.
    #[error("chatStyle: open or bubbles")]
    ChatStyle,
}

/// The presets' ids, comma separated.
struct PresetIds;

impl fmt::Display for PresetIds {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        for (n, preset) in PRESETS.iter().enumerate() {
            if n > 0 {
                f.write_str(", ")?;
            }
            f.write_str(preset.id)?;
        }
        Ok(())
    }
}

/// The tints' ids, comma separated.
struct TintIds;

impl fmt::Display for TintIds {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        for (n, tint) in TINTS.iter().enumerate() {
            if n > 0 {
                f.write_str(", ")?;
            }
            f.write_str(tint.id)?;
        }
        Ok(())
    }
}

/// The tint `asked` names (trimmed, in any case).
///
/// # Errors
///
/// [`ThemeRefusal::Tint`].
pub fn tint_id(asked: &str) -> Result<&'static str, ThemeRefusal> {
    let asked = asked.trim().to_lowercase();
    TINTS
        .iter()
        .find(|tint| tint.id == asked)
        .map(|tint| tint.id)
        .ok_or(ThemeRefusal::Tint)
}

/// The tint a saved choice names, or the default when it is one no longer offered (Rose and
/// Sage, the first tints, read as Ember).
#[must_use]
pub fn saved_tint(saved: &str) -> &'static str {
    tint_id(saved).unwrap_or(DEFAULT_TINT)
}

/// The preset `asked` names (trimmed, in any case).
///
/// # Errors
///
/// [`ThemeRefusal::Preset`].
pub fn preset_id(asked: &str) -> Result<&'static str, ThemeRefusal> {
    let asked = asked.trim().to_lowercase();
    PRESETS
        .iter()
        .find(|preset| preset.id == asked)
        .map(|preset| preset.id)
        .ok_or(ThemeRefusal::Preset)
}

/// The appearance `asked` names (trimmed, in any case).
///
/// # Errors
///
/// [`ThemeRefusal::Appearance`].
pub fn appearance(asked: &str) -> Result<Appearance, ThemeRefusal> {
    match asked.trim().to_lowercase().as_str() {
        "system" => Ok(Appearance::System),
        "light" => Ok(Appearance::Light),
        "dark" => Ok(Appearance::Dark),
        _ => Err(ThemeRefusal::Appearance),
    }
}

/// The density `asked` names (trimmed, in any case).
///
/// # Errors
///
/// [`ThemeRefusal::Density`].
pub fn density(asked: &str) -> Result<Density, ThemeRefusal> {
    match asked.trim().to_lowercase().as_str() {
        "compact" => Ok(Density::Compact),
        "comfortable" => Ok(Density::Comfortable),
        "spacious" => Ok(Density::Spacious),
        _ => Err(ThemeRefusal::Density),
    }
}

/// The radius `asked` names (trimmed, in any case).
///
/// # Errors
///
/// [`ThemeRefusal::Radius`].
pub fn radius(asked: &str) -> Result<Radius, ThemeRefusal> {
    match asked.trim().to_lowercase().as_str() {
        "sharp" => Ok(Radius::Sharp),
        "balanced" => Ok(Radius::Balanced),
        "rounded" => Ok(Radius::Rounded),
        _ => Err(ThemeRefusal::Radius),
    }
}

/// The font `asked` names (trimmed, in any case).
///
/// # Errors
///
/// [`ThemeRefusal::Font`].
pub fn font(asked: &str) -> Result<Font, ThemeRefusal> {
    match asked.trim().to_lowercase().as_str() {
        "sans" => Ok(Font::Sans),
        "geometric" => Ok(Font::Geometric),
        "editorial" => Ok(Font::Editorial),
        "mono" => Ok(Font::Mono),
        _ => Err(ThemeRefusal::Font),
    }
}

/// The contrast mode `asked` names (trimmed, in any case).
///
/// # Errors
///
/// [`ThemeRefusal::Contrast`].
pub fn contrast_mode(asked: &str) -> Result<ContrastMode, ThemeRefusal> {
    match asked.trim().to_lowercase().as_str() {
        "standard" => Ok(ContrastMode::Standard),
        "high" => Ok(ContrastMode::High),
        _ => Err(ThemeRefusal::Contrast),
    }
}

/// The chat style `asked` names (trimmed, in any case).
///
/// # Errors
///
/// [`ThemeRefusal::ChatStyle`].
pub fn chat_style(asked: &str) -> Result<ChatStyle, ThemeRefusal> {
    match asked.trim().to_lowercase().as_str() {
        "open" => Ok(ChatStyle::Open),
        "bubbles" => Ok(ChatStyle::Bubbles),
        _ => Err(ThemeRefusal::ChatStyle),
    }
}

/// The custom accent `asked` for: none (or blank) for the preset's own, else a colour.
///
/// # Errors
///
/// [`ThemeRefusal::Accent`] for anything but a hex colour.
pub fn accent(asked: Option<&str>) -> Result<Option<String>, ThemeRefusal> {
    match asked {
        None => Ok(None),
        Some(text) if text.trim().is_empty() => Ok(None),
        Some(text) => hex(text).map(Some).ok_or(ThemeRefusal::Accent),
    }
}

/// One appearance's colours, each `#RRGGBB`.
#[derive(Clone, Debug, PartialEq, Eq)]
#[expect(
    missing_docs,
    reason = "each field is the token of its name (see NAMES)"
)]
pub struct Palette {
    pub accent: String,
    pub accent_soft: String,
    pub on_accent: String,
    pub background: String,
    pub surface: String,
    pub surface_raised: String,
    pub border: String,
    pub text: String,
    pub muted: String,
    pub faint: String,
    pub success: String,
    pub warn: String,
    pub danger: String,
    pub info: String,
}

/// How readable one appearance's accent is (WCAG 2 ratios, rounded down to hundredths).
#[derive(Clone, Debug, PartialEq)]
pub struct Contrast {
    /// The accent as text on the background.
    pub accent_on_background: f64,
    /// The accent as text on the surface.
    pub accent_on_surface: f64,
    /// The text on the accent.
    pub on_accent: f64,
    /// The asked accent was moved to reach AA.
    pub adjusted: bool,
    /// The accent asked for.
    pub asked: String,
}

impl Contrast {
    /// Every ratio is AA (4.5:1) or more.
    #[must_use]
    pub fn is_aa(&self) -> bool {
        self.accent_on_background >= AA && self.accent_on_surface >= AA && self.on_accent >= AA
    }
}

/// The neutrals of one appearance: the grounds, the text levels, the status colours, and the
/// two colours text on an accent is drawn in.
#[derive(Debug, PartialEq, Eq)]
struct Neutrals {
    background: &'static str,
    surface: &'static str,
    surface_raised: &'static str,
    border: &'static str,
    text: &'static str,
    muted: &'static str,
    faint: &'static str,
    success: &'static str,
    warn: &'static str,
    danger: &'static str,
    blue: &'static str,
    cyan: &'static str,
    /// Text on an accent: whichever of these reads better.
    on_light: &'static str,
    on_dark: &'static str,
}

const LIGHT: Neutrals = Neutrals {
    background: "#F5F6F8",
    surface: "#FFFFFF",
    surface_raised: "#ECEEF1",
    border: "#D9DCE1",
    text: "#14171C",
    muted: "#5B6270",
    faint: "#646B76",
    success: "#166534",
    warn: "#985A00",
    danger: "#B91C1C",
    blue: "#1D4ED8",
    cyan: "#0E7490",
    on_light: "#FFFFFF",
    on_dark: "#0B0D10",
};

const DARK: Neutrals = Neutrals {
    background: "#0E1013",
    surface: "#17191D",
    surface_raised: "#202328",
    border: "#2C3036",
    text: "#E9EBEE",
    muted: "#9BA1AB",
    faint: "#8D939D",
    success: "#4ADE80",
    warn: "#FACC15",
    danger: "#F87171",
    blue: "#60A5FA",
    cyan: "#22D3EE",
    on_light: "#FFFFFF",
    on_dark: "#0B0D10",
};

/// Monochrome in light mode: white grounds, one tint, near-black ink.
const QUIET_LIGHT: Neutrals = Neutrals {
    background: "#FFFFFF",
    surface: "#FFFFFF",
    surface_raised: "#F2F2F2",
    border: "#E8E8E8",
    text: "#0A0A0A",
    muted: "#525252",
    faint: "#6B6B6B",
    success: "#157E3C",
    warn: "#A35200",
    danger: "#C81E1A",
    blue: "#1655A2",
    cyan: "#0E7490",
    on_light: "#FFFFFF",
    on_dark: "#0A0A0A",
};

/// Monochrome in dark mode: warm charcoal grounds and ivory ink.
const WARM_DARK: Neutrals = Neutrals {
    background: "#1D1D1B",
    surface: "#272725",
    surface_raised: "#32322F",
    border: "#343432",
    text: "#F4F3F0",
    muted: "#CFCFCC",
    faint: "#B6B5B3",
    success: "#7FB88A",
    warn: "#E0B45C",
    danger: "#F87272",
    blue: "#69A6E8",
    cyan: "#5CC8D0",
    on_light: "#FFFFFF",
    on_dark: "#1B1B18",
};

/// Pure Black in dark mode: true black grounds and white ink.
const PURE_BLACK: Neutrals = Neutrals {
    background: "#000000",
    surface: "#171717",
    surface_raised: "#212121",
    border: "#292929",
    text: "#FFFFFF",
    muted: "#CCCCCC",
    faint: "#B0B0B0",
    success: "#77B692",
    warn: "#D1A661",
    danger: "#D47D7D",
    blue: "#69A6E8",
    cyan: "#5CC8D0",
    on_light: "#FFFFFF",
    on_dark: "#0F0F0F",
};

/// Liquid Glass in dark mode: the opaque grounds its translucent panes fall back to.
const GLASS_DARK: Neutrals = Neutrals {
    background: "#0C0C0D",
    surface: "#161618",
    surface_raised: "#1D1D20",
    border: "#29292A",
    text: "#F7F7F7",
    muted: "#CFCFD0",
    faint: "#B3B3B3",
    success: "#77B692",
    warn: "#D1A661",
    danger: "#D47D7D",
    blue: "#69A6E8",
    cyan: "#5CC8D0",
    on_light: "#FFFFFF",
    on_dark: "#0F0F0F",
};

/// Linear in light mode: crisp alabaster grounds and deep slate-black ink.
const LINEAR_LIGHT: Neutrals = Neutrals {
    background: "#F9FAFB",
    surface: "#FFFFFF",
    surface_raised: "#F3F4F6",
    border: "#E5E7EB",
    text: "#111318",
    muted: "#525866",
    faint: "#616877",
    success: "#166534",
    warn: "#925400",
    danger: "#B91C1C",
    blue: "#1D4ED8",
    cyan: "#0E7490",
    on_light: "#FFFFFF",
    on_dark: "#0B0C0E",
};

/// Linear in dark mode: crisp obsidian grounds and high-clarity silver ink.
const LINEAR_DARK: Neutrals = Neutrals {
    background: "#0B0C0E",
    surface: "#111215",
    surface_raised: "#181A1F",
    border: "#23262E",
    text: "#F2F3F5",
    muted: "#9BA1AE",
    faint: "#858C9B",
    success: "#4ADE80",
    warn: "#FACC15",
    danger: "#F87171",
    blue: "#60A5FA",
    cyan: "#22D3EE",
    on_light: "#FFFFFF",
    on_dark: "#0B0C0E",
};

const RAYCAST_LIGHT: Neutrals = Neutrals {
    background: "#FAFAFC",
    surface: "#FFFFFF",
    surface_raised: "#F1F1F5",
    border: "#E2E2E9",
    text: "#121216",
    muted: "#52525E",
    faint: "#61616F",
    success: "#166534",
    warn: "#925400",
    danger: "#9F1239",
    blue: "#1D4ED8",
    cyan: "#0E7490",
    on_light: "#FFFFFF",
    on_dark: "#0D0D10",
};

const RAYCAST_DARK: Neutrals = Neutrals {
    background: "#0D0D10",
    surface: "#141419",
    surface_raised: "#1C1C24",
    border: "#2A2A35",
    text: "#F3F3F6",
    muted: "#A1A1B0",
    faint: "#88889A",
    success: "#4ADE80",
    warn: "#FBBF24",
    danger: "#FB7185",
    blue: "#60A5FA",
    cyan: "#22D3EE",
    on_light: "#FFFFFF",
    on_dark: "#0D0D10",
};

const ARC_LIGHT: Neutrals = Neutrals {
    background: "#F5F8FC",
    surface: "#FFFFFF",
    surface_raised: "#EBF1F9",
    border: "#D8E2F0",
    text: "#0F172A",
    muted: "#475569",
    faint: "#5C6B80",
    success: "#166534",
    warn: "#925400",
    danger: "#B91C1C",
    blue: "#1D4ED8",
    cyan: "#0E7490",
    on_light: "#FFFFFF",
    on_dark: "#0B0F1A",
};

const ARC_DARK: Neutrals = Neutrals {
    background: "#0B0F1A",
    surface: "#111726",
    surface_raised: "#192136",
    border: "#26324D",
    text: "#EDF2FA",
    muted: "#9AA8C2",
    faint: "#8796B2",
    success: "#4ADE80",
    warn: "#FACC15",
    danger: "#F87171",
    blue: "#60A5FA",
    cyan: "#22D3EE",
    on_light: "#FFFFFF",
    on_dark: "#0B0F1A",
};

const OBSIDIAN_LIGHT: Neutrals = Neutrals {
    background: "#FFFFFF",
    surface: "#F7F8FA",
    surface_raised: "#ECEEF2",
    border: "#D8DCE3",
    text: "#0A0B0E",
    muted: "#4B505C",
    faint: "#5E6472",
    success: "#166534",
    warn: "#925400",
    danger: "#B91C1C",
    blue: "#1D4ED8",
    cyan: "#0E7490",
    on_light: "#FFFFFF",
    on_dark: "#000000",
};

const OBSIDIAN_DARK: Neutrals = Neutrals {
    background: "#000000",
    surface: "#0A0B0E",
    surface_raised: "#14161B",
    border: "#242730",
    text: "#FFFFFF",
    muted: "#A1A7B5",
    faint: "#848B9B",
    success: "#4ADE80",
    warn: "#FACC15",
    danger: "#F87171",
    blue: "#60A5FA",
    cyan: "#22D3EE",
    on_light: "#FFFFFF",
    on_dark: "#000000",
};

const NORD_LIGHT: Neutrals = Neutrals {
    background: "#F4F7FA",
    surface: "#FFFFFF",
    surface_raised: "#E8EEF4",
    border: "#D5DFE9",
    text: "#1A212C",
    muted: "#4C586A",
    faint: "#5C687B",
    success: "#166534",
    warn: "#925400",
    danger: "#B91C1C",
    blue: "#1D4ED8",
    cyan: "#0E7490",
    on_light: "#FFFFFF",
    on_dark: "#151A22",
};

const NORD_DARK: Neutrals = Neutrals {
    background: "#151A22",
    surface: "#1C222D",
    surface_raised: "#242C3A",
    border: "#333E52",
    text: "#ECEFF4",
    muted: "#A7B4C9",
    faint: "#91A0B8",
    success: "#7FD89A",
    warn: "#F2C96B",
    danger: "#F87B87",
    blue: "#7AB8F5",
    cyan: "#67E8F9",
    on_light: "#FFFFFF",
    on_dark: "#151A22",
};

const EMERALD_LIGHT: Neutrals = Neutrals {
    background: "#F4FAF7",
    surface: "#FFFFFF",
    surface_raised: "#E8F3EE",
    border: "#D2E4DC",
    text: "#0F1F1A",
    muted: "#425C53",
    faint: "#546D64",
    success: "#166534",
    warn: "#925400",
    danger: "#B91C1C",
    blue: "#1D4ED8",
    cyan: "#0E7490",
    on_light: "#FFFFFF",
    on_dark: "#0A110F",
};

const EMERALD_DARK: Neutrals = Neutrals {
    background: "#0A110F",
    surface: "#101A17",
    surface_raised: "#172420",
    border: "#253832",
    text: "#ECF5F1",
    muted: "#98B3A9",
    faint: "#829D93",
    success: "#4ADE80",
    warn: "#FACC15",
    danger: "#F87171",
    blue: "#60A5FA",
    cyan: "#22D3EE",
    on_light: "#FFFFFF",
    on_dark: "#0A110F",
};

/// Paper in light mode: kraft paper for the window, cream cards, paper a shade deeper for what
/// is raised, the ink's own line at 12% on the paper, brown-black ink. Every text level and
/// status colour reads 4.5:1 on all three grounds (the green is a step deeper than the brand's
/// for it).
const PAPER_LIGHT: Neutrals = Neutrals {
    background: "#F6F0E6",
    surface: "#FFFDF9",
    surface_raised: "#EFE6D8",
    border: "#DCD6CD",
    text: "#1D1712",
    muted: "#65574C",
    faint: "#6E6055",
    success: "#2B7248",
    warn: "#8A5800",
    danger: "#A51D2D",
    blue: "#2B5F8E",
    cyan: "#1F6F78",
    on_light: "#FFF8EF",
    on_dark: "#1D1206",
};

/// Paper in dark mode: dark paper, its cards a shade lighter, a warm line at 10%, cream ink.
const PAPER_DARK: Neutrals = Neutrals {
    background: "#15110E",
    surface: "#211B16",
    surface_raised: "#261F19",
    border: "#2C2723",
    text: "#F6EEE5",
    muted: "#BDAE9F",
    faint: "#A39486",
    success: "#7FD19B",
    warn: "#E8B04A",
    danger: "#FF8089",
    blue: "#8DB8E0",
    cyan: "#6FCFD6",
    on_light: "#FFF8EF",
    on_dark: "#1D1206",
};

/// The colours of `preset` (the default preset when it is not one), with the `custom` accent
/// in place of its own, in dark mode or light, and how readable the accent is.
#[must_use]
pub fn resolve(preset: &str, custom: Option<&str>, dark: bool) -> (Palette, Contrast) {
    resolve_with_contrast(preset, custom, dark, ContrastMode::Standard)
}

/// The colours of `preset` (the default preset when it is not one), with the `custom` accent
/// in place of its own, in dark mode or light, under `contrast_mode`, and how readable the accent
/// is.
#[must_use]
pub fn resolve_with_contrast(
    preset: &str,
    custom: Option<&str>,
    dark: bool,
    contrast_mode: ContrastMode,
) -> (Palette, Contrast) {
    let preset = PRESETS
        .iter()
        .find(|p| p.id == preset)
        .or_else(|| PRESETS.iter().find(|p| p.id == DEFAULT_PRESET))
        .copied()
        .unwrap_or(PRESETS[0]);
    let n = if dark {
        preset.neutrals.1
    } else {
        preset.neutrals.0
    };
    let wanted = custom
        .and_then(hex)
        .unwrap_or_else(|| (if dark { preset.dark } else { preset.light }).to_owned());
    let mut accent = wanted.clone();
    for _ in 0..100 {
        if readable(&accent, n) {
            break;
        }
        accent = shift(&accent, if dark { 0.01 } else { -0.01 });
    }
    let on = on_colour(&accent, n);
    let blue_info = custom.map_or(preset.blue_info, |custom| !is_blue(custom));
    let contrast = Contrast {
        accent_on_background: round_down(ratio(&accent, n.background)),
        accent_on_surface: round_down(ratio(&accent, n.surface)),
        on_accent: round_down(ratio(on, &accent)),
        adjusted: accent != wanted,
        asked: wanted,
    };
    let (border, muted, faint) = match contrast_mode {
        ContrastMode::Standard => (n.border.to_owned(), n.muted.to_owned(), n.faint.to_owned()),
        ContrastMode::High => (
            mix(n.text, n.border, 0.42),
            mix(n.text, n.muted, 0.45),
            mix(n.text, n.faint, 0.35),
        ),
    };
    let palette = Palette {
        accent_soft: mix(&accent, n.surface, if dark { 0.22 } else { 0.12 }),
        on_accent: on.to_owned(),
        accent,
        background: n.background.to_owned(),
        surface: n.surface.to_owned(),
        surface_raised: n.surface_raised.to_owned(),
        border,
        text: n.text.to_owned(),
        muted,
        faint,
        success: n.success.to_owned(),
        warn: n.warn.to_owned(),
        danger: n.danger.to_owned(),
        info: (if blue_info { n.blue } else { n.cyan }).to_owned(),
    };
    (palette, contrast)
}

fn readable(accent: &str, n: &Neutrals) -> bool {
    ratio(accent, n.background) >= AA
        && ratio(accent, n.surface) >= AA
        && ratio(on_colour(accent, n), accent) >= AA
}

fn on_colour(accent: &str, n: &Neutrals) -> &'static str {
    if ratio(n.on_light, accent) >= ratio(n.on_dark, accent) {
        n.on_light
    } else {
        n.on_dark
    }
}

/// Rounded down, so a ratio never reads as passing a line it misses.
fn round_down(x: f64) -> f64 {
    (x * 100.0).floor() / 100.0
}

/// `#36f`, `3366FF`, ` #3366ff ` as `#3366FF`; anything else none.
#[must_use]
pub fn hex(text: &str) -> Option<String> {
    let digits = text.trim().trim_start_matches('#');
    let digits: String = if digits.len() == 3 {
        digits.chars().flat_map(|c| [c, c]).collect()
    } else {
        digits.to_owned()
    };
    (digits.len() == 6 && digits.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| format!("#{}", digits.to_ascii_uppercase()))
}

/// The red, green and blue of a `#RRGGBB` colour, 0 to 1 (black for anything else).
fn rgb(hex: &str) -> (f64, f64, f64) {
    let digits = hex.trim_start_matches('#');
    let channel = |at: usize| {
        digits
            .get(at..at + 2)
            .and_then(|pair| u8::from_str_radix(pair, 16).ok())
            .map_or(0.0, |value| f64::from(value) / 255.0)
    };
    (channel(0), channel(2), channel(4))
}

fn to_hex(r: f64, g: f64, b: f64) -> String {
    let byte = |c: f64| {
        // Halves to even.
        let scaled = (c.clamp(0.0, 1.0) * 255.0).round_ties_even();
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "clamped to 0..=255 first"
        )]
        let byte = scaled as u8;
        byte
    };
    format!("#{:02X}{:02X}{:02X}", byte(r), byte(g), byte(b))
}

/// A colour's relative luminance (WCAG 2), 0 to 1.
#[must_use]
pub fn luminance(hex: &str) -> f64 {
    let linear = |c: f64| {
        if c <= 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    };
    let (r, g, b) = rgb(hex);
    0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

/// The contrast ratio of two colours (WCAG 2), 1 to 21.
#[must_use]
pub fn ratio(a: &str, b: &str) -> f64 {
    let (la, lb) = (luminance(a), luminance(b));
    (la.max(lb) + 0.05) / (la.min(lb) + 0.05)
}

fn mix(a: &str, b: &str, share: f64) -> String {
    let (ar, ag, ab) = rgb(a);
    let (br, bg, bb) = rgb(b);
    to_hex(
        ar * share + br * (1.0 - share),
        ag * share + bg * (1.0 - share),
        ab * share + bb * (1.0 - share),
    )
}

#[expect(clippy::float_cmp, reason = "the channel that is the maximum, exactly")]
#[expect(
    clippy::many_single_char_names,
    reason = "the formula's own names: red, green, blue, hue, saturation, lightness"
)]
fn hsl(hex: &str) -> (f64, f64, f64) {
    let (r, g, b) = rgb(hex);
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let l = f64::midpoint(max, min);
    let d = max - min;
    if d == 0.0 {
        return (0.0, 0.0, l);
    }
    let s = if l > 0.5 {
        d / (2.0 - max - min)
    } else {
        d / (max + min)
    };
    let h = if max == r {
        (g - b) / d + if g < b { 6.0 } else { 0.0 }
    } else if max == g {
        (b - r) / d + 2.0
    } else {
        (r - g) / d + 4.0
    };
    (h * 60.0, s, l)
}

#[expect(
    clippy::many_single_char_names,
    reason = "the formula's own names: hue, saturation, lightness and its two helpers"
)]
fn from_hsl(h: f64, s: f64, l: f64) -> String {
    fn channel(p: f64, q: f64, mut t: f64) -> f64 {
        if t < 0.0 {
            t += 1.0;
        }
        if t > 1.0 {
            t -= 1.0;
        }
        if t < 1.0 / 6.0 {
            p + (q - p) * 6.0 * t
        } else if t < 0.5 {
            q
        } else if t < 2.0 / 3.0 {
            p + (q - p) * (2.0 / 3.0 - t) * 6.0
        } else {
            p
        }
    }
    if s == 0.0 {
        return to_hex(l, l, l);
    }
    let q = if l < 0.5 {
        l * (1.0 + s)
    } else {
        l + s - l * s
    };
    let p = 2.0 * l - q;
    let h = h / 360.0;
    to_hex(
        channel(p, q, h + 1.0 / 3.0),
        channel(p, q, h),
        channel(p, q, h - 1.0 / 3.0),
    )
}

fn shift(hex: &str, by: f64) -> String {
    let (h, s, l) = hsl(hex);
    from_hsl(h, s, (l + by).clamp(0.0, 1.0))
}

fn is_blue(hex: &str) -> bool {
    let (h, s, _) = hsl(hex);
    s > 0.2 && (190.0..=250.0).contains(&h)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hex_colours_are_written_in_full_and_upper_case() {
        assert_eq!(hex("#36f").as_deref(), Some("#3366FF"));
        assert_eq!(hex(" 3366ff ").as_deref(), Some("#3366FF"));
        assert_eq!(hex("#12345"), None);
        assert_eq!(hex("blue"), None);
    }

    #[test]
    fn the_blue_preset_resolves_to_its_colours() {
        let (light, contrast) = resolve("blue", None, false);
        assert_eq!(light.accent, "#2563EB");
        assert_eq!(light.accent_soft, "#E5ECFD");
        assert_eq!(light.on_accent, "#FFFFFF");
        assert_eq!(light.info, "#0E7490", "cyan: the accent is blue itself");
        assert!((contrast.accent_on_background - 4.77).abs() < 1e-9);
        assert!(contrast.is_aa());
        let (dark, contrast) = resolve("blue", None, true);
        assert_eq!(dark.accent_soft, "#27384E");
        assert_eq!(dark.on_accent, "#0B0D10");
        assert!((contrast.on_accent - 7.65).abs() < 1e-9);
        assert!(!contrast.adjusted);
    }

    #[test]
    fn the_monochrome_preset_is_the_default_and_resolves_to_its_colours() {
        assert_eq!(VERSION, 3);
        assert_eq!(DEFAULT_PRESET, "monochrome");
        assert_eq!(PRESETS[0].id, DEFAULT_PRESET);
        assert_eq!(PRESETS.len(), 17);
        let mut ids: Vec<&str> = PRESETS.iter().map(|preset| preset.id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), PRESETS.len());
        for preset in PRESETS {
            assert!(!preset.tagline.is_empty(), "{}", preset.id);
            assert!(
                matches!(preset.group, "quiet" | "modern" | "classic"),
                "{}: {}",
                preset.id,
                preset.group
            );
        }

        let (light, contrast) = resolve("monochrome", None, false);
        assert_eq!(light.accent, "#0A0A0A");
        assert_eq!(light.on_accent, "#FFFFFF");
        assert_eq!(light.background, "#FFFFFF");
        assert_eq!(light.text, "#0A0A0A");
        assert!(contrast.is_aa());
        assert!(!contrast.adjusted);

        let (dark, contrast) = resolve("monochrome", None, true);
        assert_eq!(dark.accent, "#D6D2C7");
        assert_eq!(dark.on_accent, "#1B1B18");
        assert_eq!(dark.background, "#1D1D1B");
        assert_eq!(dark.text, "#F4F3F0");
        assert!(contrast.is_aa());
        assert!(!contrast.adjusted);

        for (id, background, accent) in [
            ("pure-black", "#000000", "#F5F5F5"),
            ("liquid-glass", "#0C0C0D", "#F5F5F5"),
        ] {
            let (dark, contrast) = resolve(id, None, true);
            assert_eq!(dark.background, background, "{id}");
            assert_eq!(dark.accent, accent, "{id}");
            assert!(contrast.is_aa(), "{id}");
            assert!(!contrast.adjusted, "{id}");
            let (light, _) = resolve(id, None, false);
            assert_eq!(light.accent, "#0A0A0A", "{id} shares the light ink");
        }
    }

    #[test]
    fn the_earlier_linear_preset_still_resolves_to_its_colours() {
        let (light, contrast) = resolve("linear", None, false);
        assert_eq!(light.accent, "#4F46E5");
        assert_eq!(light.accent_soft, "#EAE9FC");
        assert_eq!(light.on_accent, "#FFFFFF");
        assert_eq!(light.background, "#F9FAFB");
        assert_eq!(light.surface, "#FFFFFF");
        assert_eq!(light.surface_raised, "#F3F4F6");
        assert_eq!(light.border, "#E5E7EB");
        assert_eq!(light.text, "#111318");
        assert_eq!(light.info, "#1D4ED8");
        assert!(contrast.is_aa());
        assert!(!contrast.adjusted);

        let (dark, contrast) = resolve("linear", None, true);
        assert_eq!(dark.accent, "#818CF8");
        assert_eq!(dark.accent_soft, "#2A2D47");
        assert_eq!(dark.on_accent, "#0B0C0E");
        assert_eq!(dark.background, "#0B0C0E");
        assert_eq!(dark.surface, "#111215");
        assert_eq!(dark.surface_raised, "#181A1F");
        assert_eq!(dark.border, "#23262E");
        assert_eq!(dark.text, "#F2F3F5");
        assert!(contrast.is_aa());
        assert!(!contrast.adjusted);
    }

    #[test]
    fn the_paper_preset_is_preserved_and_resolves_to_its_colours() {
        let (light, contrast) = resolve("paper", None, false);
        assert_eq!(light.accent, "#B83D0C");
        assert_eq!(light.on_accent, "#FFF8EF");
        assert_eq!(light.background, "#F6F0E6");
        assert_eq!(light.surface, "#FFFDF9");
        assert_eq!(light.text, "#1D1712");
        assert_eq!(light.info, "#2B5F8E");
        assert!(contrast.is_aa());
        assert!(!contrast.adjusted);
        let (dark, contrast) = resolve("paper", None, true);
        assert_eq!(dark.accent, "#FF9A5A");
        assert_eq!(dark.on_accent, "#1D1206");
        assert_eq!(dark.background, "#15110E");
        assert_eq!(dark.text, "#F6EEE5");
        assert!(contrast.is_aa());
        assert!(!contrast.adjusted);
    }

    #[test]
    fn every_presets_text_levels_read_aa_on_every_ground() {
        for preset in PRESETS.iter().map(|p| p.id) {
            for dark in [false, true] {
                for custom in [None, Some("#2563EB")] {
                    for mode in [ContrastMode::Standard, ContrastMode::High] {
                        every_text_level_reads_aa(preset, custom, dark, mode);
                    }
                }
            }
        }
    }

    /// Every text level and status colour of `preset` reads AA on all three grounds, and text
    /// reads AA on the accent and on its soft tint.
    fn every_text_level_reads_aa(
        preset: &str,
        custom: Option<&str>,
        dark: bool,
        mode: ContrastMode,
    ) {
        let (p, c) = resolve_with_contrast(preset, custom, dark, mode);
        assert!(c.is_aa(), "{preset} dark={dark} {custom:?} accent contrast");
        if custom.is_none() {
            assert!(
                !c.adjusted,
                "{preset} dark={dark}: built-in accent should pass AA unadjusted"
            );
        }
        let grounds = [
            ("background", &p.background),
            ("surface", &p.surface),
            ("surfaceRaised", &p.surface_raised),
        ];
        let inks = [
            ("text", &p.text),
            ("muted", &p.muted),
            ("faint", &p.faint),
            ("success", &p.success),
            ("warn", &p.warn),
            ("danger", &p.danger),
            ("info", &p.info),
        ];
        for (ground_name, ground) in grounds {
            for (ink_name, ink) in inks {
                let r = ratio(ink, ground);
                assert!(
                    r >= AA,
                    "{preset} dark={dark} mode={mode:?} {custom:?} {ink_name} {ink} on \
                     {ground_name} {ground}: {r:.2}"
                );
            }
        }
        let on_accent = ratio(&p.on_accent, &p.accent);
        assert!(
            on_accent >= AA,
            "{preset} dark={dark} {custom:?} on accent: {on_accent:.2}"
        );
        let on_soft = ratio(&p.text, &p.accent_soft);
        assert!(
            on_soft >= AA,
            "{preset} dark={dark} {custom:?} text on soft: {on_soft:.2}"
        );
    }

    #[test]
    fn high_contrast_boosts_border_muted_and_faint_cleanly() {
        for preset in PRESETS.iter().map(|p| p.id) {
            for dark in [false, true] {
                let (std_p, _) = resolve_with_contrast(preset, None, dark, ContrastMode::Standard);
                let (high_p, _) = resolve_with_contrast(preset, None, dark, ContrastMode::High);
                for (ground_name, ground) in [
                    ("background", &std_p.background),
                    ("surface", &std_p.surface),
                ] {
                    let high_border = ratio(&high_p.border, ground);
                    let std_border = ratio(&std_p.border, ground);
                    assert!(
                        high_border >= 3.0 && high_border > std_border,
                        "{preset} dark={dark} border on {ground_name}: high={high_border:.2} std={std_border:.2}"
                    );
                }
                for (ground_name, ground) in [
                    ("background", &std_p.background),
                    ("surface", &std_p.surface),
                    ("surfaceRaised", &std_p.surface_raised),
                ] {
                    let r_text = ratio(&high_p.text, ground);
                    let r_muted = ratio(&high_p.muted, ground);
                    let r_faint = ratio(&high_p.faint, ground);
                    assert!(
                        r_muted > ratio(&std_p.muted, ground)
                            && r_faint > ratio(&std_p.faint, ground),
                        "{preset} dark={dark} muted/faint boost on {ground_name}"
                    );
                    assert!(
                        r_text > r_muted && r_muted > r_faint,
                        "{preset} dark={dark} hierarchy on {ground_name}: text={r_text:.2} muted={r_muted:.2} faint={r_faint:.2}"
                    );
                }
            }
        }
    }

    #[test]
    fn a_blue_accent_on_paper_runs_in_cyan() {
        let (light, _) = resolve("paper", Some("#2563EB"), false);
        assert_eq!(light.info, PAPER_LIGHT.cyan);
        let (light, _) = resolve("paper", Some("#BE123C"), false);
        assert_eq!(light.info, PAPER_LIGHT.blue);
    }

    #[test]
    fn an_unreadable_accent_is_moved_until_it_reads() {
        let (light, contrast) = resolve("blue", Some("#FFFF00"), false);
        assert!(contrast.adjusted);
        assert_eq!(contrast.asked, "#FFFF00");
        assert_ne!(light.accent, "#FFFF00");
        assert!(ratio(&light.accent, LIGHT.background) >= AA);
        assert_eq!(
            light.info, LIGHT.blue,
            "yellow is not blue: running is blue"
        );
    }

    #[test]
    fn an_unknown_preset_is_the_default() {
        assert_eq!(
            resolve("nowhere", None, false),
            resolve("monochrome", None, false)
        );
    }

    #[test]
    fn changes_are_read_leniently() {
        assert_eq!(preset_id(" Teal "), Ok("teal"));
        assert_eq!(preset_id(" Linear "), Ok("linear"));
        assert_eq!(preset_id(" Pure-Black "), Ok("pure-black"));
        assert_eq!(
            preset_id("pink").unwrap_err().to_string(),
            "preset: one of monochrome, pure-black, liquid-glass, linear, raycast, arc, obsidian, nord, emerald, paper, graphite, blue, teal, green, orange, rose, purple"
        );
        assert_eq!(appearance("DARK"), Ok(Appearance::Dark));
        assert_eq!(appearance("dim"), Err(ThemeRefusal::Appearance));
        assert_eq!(accent(Some(" ")), Ok(None));
        assert_eq!(accent(Some("#abc")), Ok(Some("#AABBCC".to_owned())));
        assert_eq!(accent(Some("red")), Err(ThemeRefusal::Accent));
        assert_eq!(
            ThemeRefusal::NotAChange.to_string(),
            "theme: { preset?, appearance?, accent?, emberTint?, density?, radius?, font?, contrast?, chatStyle? }"
        );
        assert_eq!(tint_id(" Coral "), Ok("coral"));
        assert_eq!(
            tint_id("teal").unwrap_err().to_string(),
            "emberTint: one of ember, amber, coral, blue"
        );
        assert_eq!(
            tint_id("rose"),
            Err(ThemeRefusal::Tint),
            "an early tint, gone"
        );
        assert_eq!(saved_tint("rose"), DEFAULT_TINT);
        assert_eq!(saved_tint("sage"), DEFAULT_TINT);
        assert_eq!(saved_tint("blue"), "blue");

        assert_eq!(density(" Compact "), Ok(Density::Compact));
        assert_eq!(density("SPACIOUS"), Ok(Density::Spacious));
        assert_eq!(
            density("tiny").unwrap_err().to_string(),
            "density: compact, comfortable or spacious"
        );

        assert_eq!(radius(" Sharp "), Ok(Radius::Sharp));
        assert_eq!(radius("ROUNDED"), Ok(Radius::Rounded));
        assert_eq!(
            radius("pill").unwrap_err().to_string(),
            "radius: sharp, balanced or rounded"
        );

        assert_eq!(font(" Geometric "), Ok(Font::Geometric));
        assert_eq!(font("EDITORIAL"), Ok(Font::Editorial));
        assert_eq!(font("mono"), Ok(Font::Mono));
        assert_eq!(
            font("serif").unwrap_err().to_string(),
            "font: sans, geometric, editorial or mono"
        );

        assert_eq!(contrast_mode(" High "), Ok(ContrastMode::High));
        assert_eq!(contrast_mode("STANDARD"), Ok(ContrastMode::Standard));
        assert_eq!(
            contrast_mode("max").unwrap_err().to_string(),
            "contrast: standard or high"
        );

        assert_eq!(chat_style(" Bubbles "), Ok(ChatStyle::Bubbles));
        assert_eq!(chat_style("OPEN"), Ok(ChatStyle::Open));
        assert_eq!(
            chat_style("cards").unwrap_err().to_string(),
            "chatStyle: open or bubbles"
        );
    }

    #[test]
    fn the_default_tint_is_the_brands_own_colours() {
        assert_eq!(TINTS[0].id, DEFAULT_TINT);
        assert_eq!(
            TINTS[0].glow,
            ["#FFE4A0", "#FFB24E", "#FB7E2E", "#E0501E", "#C23C16"]
        );
        let mut ids: Vec<&str> = TINTS.iter().map(|tint| tint.id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), TINTS.len());
    }

    #[test]
    fn every_tint_keeps_the_face_readable() {
        // The eyes and the smile sit within the inner third of the glow: its first three stops
        // (to 62%) are all they are drawn on.
        for tint in TINTS {
            for stop in &tint.glow[..3] {
                let r = ratio(FACE_INK, stop);
                assert!(r >= AA, "{}: the ink on {stop}: {r:.2}", tint.id);
            }
            for colour in [tint.seam, tint.embers, tint.cracks, tint.cheeks] {
                assert!(hex(colour).is_some(), "{}: {colour}", tint.id);
            }
        }
    }
}
