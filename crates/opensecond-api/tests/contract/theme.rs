//! The theme page, its changes and their answers.

use opensecond_api::theme::{
    AccentChange, Appearance, ChatStyle, ContrastMode, Density, Font, Preset, Radius, ThemeChange,
    ThemeChoice, ThemePage, ThemeSetReply,
};
use serde_json::json;

use crate::support::{assert_round_trip, fixture, from_value, with_unknown_fields};

#[test]
fn the_theme_page_round_trips() {
    let page: ThemePage = assert_round_trip("theme_page.json");
    assert_eq!(page.version, 3);
    assert_eq!(page.choice.appearance, Appearance::Dark);
    assert_eq!(page.choice.density, Density::Comfortable);
    assert_eq!(page.choice.radius, Radius::Balanced);
    assert_eq!(page.choice.font, Font::Sans);
    assert_eq!(page.choice.contrast, ContrastMode::Standard);
    assert_eq!(page.choice.chat_style, ChatStyle::Open);
    assert_eq!(page.presets[0].id, "monochrome", "the default first");
    assert_eq!(
        page.presets[0].tagline.as_deref(),
        Some("Quiet ink on white & warm charcoal")
    );
    assert_eq!(page.presets[0].group.as_deref(), Some("quiet"));
    assert_eq!(page.tokens.light.accent_soft, "#E5ECFD");
    assert!(page.contrast.aa);
    assert_eq!(page.names.len(), 14);
    assert_eq!(page.choice.ember_tint, "amber");
    assert_eq!(page.tints[0].id, "ember", "the default first");
}

#[test]
fn the_theme_page_tolerates_unknown_fields() {
    let mut body = fixture("theme_page.json");
    with_unknown_fields(&mut body);
    assert_eq!(
        from_value::<ThemePage>(body),
        from_value::<ThemePage>(fixture("theme_page.json"))
    );
}

#[test]
fn a_theme_change_round_trips() {
    let change: ThemeChange = assert_round_trip("theme_change.json");
    assert_eq!(change.accent, AccentChange::Reset);
    assert_eq!(change.ember_tint.as_deref(), Some("blue"));
    assert_eq!(change.density, Some(Density::Compact));
    assert_eq!(change.radius, Some(Radius::Rounded));
    assert_eq!(change.font, Some(Font::Geometric));
    assert_eq!(change.contrast, Some(ContrastMode::High));
    assert_eq!(change.chat_style, Some(ChatStyle::Bubbles));
    assert!(change.preview);
    let reply: ThemeSetReply = assert_round_trip("theme_set_reply.json");
    assert!(reply.ok);
    assert_eq!(
        reply.page,
        from_value::<ThemePage>(fixture("theme_page.json"))
    );
}

#[test]
fn a_presets_colours_come_from_the_page() {
    let page: ThemePage = from_value(fixture("theme_page.json"));
    let linear = page.preset_tokens("linear").unwrap();
    assert_eq!(
        (
            linear.light.accent.as_str(),
            linear.light.background.as_str()
        ),
        ("#4F46E5", "#F9FAFB")
    );
    assert_eq!(
        (linear.dark.accent.as_str(), linear.dark.background.as_str()),
        ("#818CF8", "#0B0C0E")
    );
    let graphite = page.preset_tokens("graphite").unwrap();
    assert_eq!(graphite.light.accent, "#374151");
    assert_eq!(graphite.dark.accent, "#D1D5DB");
    let paper = page.preset_tokens("paper").unwrap();
    assert_eq!(
        (paper.light.accent.as_str(), paper.light.background.as_str()),
        ("#B83D0C", "#F6F0E6"),
        "paper: ember on kraft paper"
    );
    assert_eq!(paper.dark.background, "#15110E");
    assert_eq!(
        page.preset_tokens("blue").unwrap(),
        page.tokens,
        "the page's own choice is blue, uncustomised"
    );
    assert!(page.preset_tokens("nowhere").is_none());
}

#[test]
fn legacy_v1_choices_and_presets_deserialize_with_defaults() {
    let legacy_choice: ThemeChoice = from_value(json!({
        "preset": "paper",
        "appearance": "light",
        "accent": null,
        "at": null
    }));
    assert_eq!(legacy_choice.preset, "paper");
    assert_eq!(legacy_choice.ember_tint, "ember");
    assert_eq!(legacy_choice.density, Density::Comfortable);
    assert_eq!(legacy_choice.radius, Radius::Balanced);
    assert_eq!(legacy_choice.font, Font::Sans);
    assert_eq!(legacy_choice.contrast, ContrastMode::Standard);
    assert_eq!(legacy_choice.chat_style, ChatStyle::Open);

    let tokens = fixture("theme_page.json")["tokens"].clone();
    let legacy_preset: Preset = from_value(json!({
        "id": "blue",
        "name": "Blue",
        "light": tokens["light"],
        "dark": tokens["dark"]
    }));
    assert_eq!(legacy_preset.tagline, None);
    assert_eq!(legacy_preset.group, None);
}
