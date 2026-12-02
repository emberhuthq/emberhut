//! Unified room runtime capsule replacing separate target and model chips.
//!
//! Renders `[Target · Model · micro-bars ⌄]` inside a single `28px` hairline control:
//! - Shows an accent override indicator dot when model, account, or target differs from default.
//! - Shows stacked `5h` and `7d` micro-meters ONLY for usage-backed providers (such as Claude),
//!   and NEVER renders synthetic or placeholder bars on Gemini ACP or API-key providers.
//! - Surfaces offline-hut, unavailable-model, and rate-limit warnings directly in the trigger.

use emberhut_api::ember_model::{ModelBadge, Provider};
use emberhut_api::room_account::RoomAccountBadge;
use emberhut_api::room_target::TargetBadge;
use gpui_kit::TestSupportExt as _;
use gpui_kit::assets::IconName as AssetIcon;
use gpui_kit::component::Icon;
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::prelude::*;
use gpui_kit::{App, ClickEvent, Div, Entity, FontWeight, Hsla, Window, div, px, relative};
use jiff::Timestamp;

use crate::store::Store;
use crate::store::working::usage::{Fill, fill, percent};
use crate::ui::a11y::Accessible as _;
use crate::ui::palette::Pal;
use crate::ui::widgets::{dot, share};

/// Selector and element id for the room runtime capsule trigger.
pub(crate) const RUNTIME_CAPSULE: &str = "room-runtime-capsule";

/// Element id for the per-room override indicator dot inside the capsule.
pub(crate) const RUNTIME_CAPSULE_OWN: &str = "room-runtime-capsule-own";

/// Element id for the stacked 5h / 7d micro-meters inside the capsule (Claude usage only).
pub(crate) const RUNTIME_MICRO_METERS: &str = "room-runtime-micro-meters";

/// Whether `badge` represents an offline pinned hut (never true for Server or an online hut).
#[must_use]
pub(super) fn is_offline_hut(badge: &TargetBadge) -> bool {
    badge.machine.is_some() && !badge.online
}

/// Whether `badge` belongs to a provider that exposes live 5h/7d quota meters.
#[must_use]
pub(super) fn supports_usage(badge: &RoomAccountBadge) -> bool {
    badge.provider == "claude"
        && badge
            .provider_info
            .as_ref()
            .is_none_or(|info| info.supports_usage)
}

/// Whether `badge` is currently rate-limited past `now`.
#[must_use]
pub(super) fn is_limited(badge: &RoomAccountBadge, now: Timestamp) -> bool {
    badge
        .limited_until
        .as_ref()
        .and_then(|until| until.as_str().parse::<Timestamp>().ok())
        .is_some_and(|until| until > now)
}

/// Accessible label and tooltip summarizing target, model, account/usage, and warnings.
#[must_use]
pub(super) fn capsule_words(
    model: Option<&ModelBadge>,
    account: Option<&RoomAccountBadge>,
    target: Option<&TargetBadge>,
    problem: Option<&str>,
    now: Timestamp,
) -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(target) = target {
        if is_offline_hut(target) {
            parts.push(format!("{} (offline)", target.label));
        } else {
            parts.push(target.label.clone());
        }
    }
    if let Some(model) = model {
        if model.available {
            parts.push(model.label.clone());
        } else {
            parts.push(format!("{} (unavailable)", model.label));
        }
    }
    if let Some(account) = account {
        if supports_usage(account) {
            if is_limited(account, now) {
                parts.push(format!("{} · out of quota", account.label));
            } else if account.used_5h.is_some() || account.used_7d.is_some() {
                parts.push(format!(
                    "{} · 5h {}, 7d {}",
                    account.label,
                    percent(account.used_5h),
                    percent(account.used_7d)
                ));
            } else {
                parts.push(account.label.clone());
            }
        } else if let Some(info) = &account.provider_info {
            parts.push(info.label.clone());
        } else if !account.label.is_empty() {
            parts.push(account.label.clone());
        }
    }
    let has_own = model.is_some_and(|m| m.own)
        || account.is_some_and(|a| a.own)
        || target.is_some_and(|t| t.own);
    if has_own {
        parts.push("room override".to_owned());
    }
    if let Some(problem) = problem {
        parts.push(problem.to_owned());
    }
    if parts.is_empty() {
        "Room runtime settings".to_owned()
    } else {
        parts.join(" · ")
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum CapsuleTone {
    Normal,
    Warn,
    Danger,
}

fn capsule_tone(
    model: Option<&ModelBadge>,
    account: Option<&RoomAccountBadge>,
    target: Option<&TargetBadge>,
    problem: Option<&str>,
    now: Timestamp,
) -> CapsuleTone {
    let quota_danger = account
        .filter(|badge| supports_usage(badge))
        .is_some_and(|badge| {
            is_limited(badge, now)
                || badge.used_5h.is_some_and(|v| v > 90.)
                || badge.used_7d.is_some_and(|v| v > 90.)
        });
    if quota_danger {
        return CapsuleTone::Danger;
    }
    let warn = target.is_some_and(is_offline_hut)
        || model.is_some_and(|m| !m.available)
        || problem.is_some()
        || account
            .filter(|badge| supports_usage(badge))
            .is_some_and(|badge| !badge.available || badge.used_5h.is_some_and(|v| v >= 75.));
    if warn {
        CapsuleTone::Warn
    } else {
        CapsuleTone::Normal
    }
}

fn target_icon(target: Option<&TargetBadge>, warn: bool) -> AssetIcon {
    if target.is_some_and(is_offline_hut) {
        AssetIcon::WifiOff
    } else if warn {
        AssetIcon::TriangleAlert
    } else if target.is_some_and(|t| t.machine.is_some()) {
        AssetIcon::Laptop
    } else {
        AssetIcon::Server
    }
}

fn fill_color(used: Option<f64>, p: &Pal) -> Hsla {
    match fill(used) {
        Fill::Green => p.success,
        Fill::Amber => p.warn,
        Fill::Red => p.danger,
    }
}

fn micro_bar(used: Option<f64>, p: &Pal) -> Div {
    let width = share(used.unwrap_or(0.) / 100.);
    let bar_color = fill_color(used, p);
    div()
        .w(px(16.))
        .h(px(2.5))
        .rounded_full()
        .bg(p.border)
        .child(
            div()
                .h_full()
                .rounded_full()
                .bg(bar_color)
                .w(relative(width))
                .when(width > 0., |d| d.min_w(px(2.5))),
        )
}

fn micro_meters(
    badge: &RoomAccountBadge,
    compact: bool,
    now: Timestamp,
    p: &Pal,
) -> impl IntoElement + use<> {
    let limited = is_limited(badge, now);
    div()
        .id(RUNTIME_MICRO_METERS)
        .flex_none()
        .flex()
        .items_center()
        .gap(px(4.))
        .when(limited && !compact, |d| {
            d.child(
                div()
                    .text_size(px(10.5))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(p.danger)
                    .child("Limited"),
            )
        })
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(2.))
                .child(micro_bar(badge.used_5h, p))
                .child(micro_bar(badge.used_7d, p)),
        )
        .test_support()
}

fn capsule_colors(tone: CapsuleTone, open: bool, p: &Pal) -> (Hsla, Hsla, Hsla, Hsla) {
    match tone {
        CapsuleTone::Danger => (
            p.danger.opacity(0.55),
            p.danger.opacity(0.08),
            p.danger,
            p.danger,
        ),
        CapsuleTone::Warn => (p.warn.opacity(0.55), p.warn.opacity(0.08), p.warn, p.warn),
        CapsuleTone::Normal if open => (p.accent.opacity(0.55), p.hover, p.text, p.text),
        CapsuleTone::Normal => (p.border, p.surface_raised, p.muted, p.text),
    }
}

fn capsule_labels(
    target_label: Option<String>,
    model_label: Option<String>,
    tone: CapsuleTone,
    text_color: Hsla,
    compact: bool,
    p: &Pal,
) -> Div {
    let has_sep = target_label.is_some() && model_label.is_some();
    div()
        .flex()
        .items_center()
        .min_w_0()
        .gap(px(if compact { 4. } else { 6. }))
        .when_some(target_label, |d, label| {
            d.child(
                div()
                    .max_w(px(if compact { 60. } else { 116. }))
                    .truncate()
                    .text_color(if tone == CapsuleTone::Normal {
                        p.muted
                    } else {
                        text_color
                    })
                    .child(label),
            )
        })
        .when(has_sep, |d| d.child(div().text_color(p.faint).child("·")))
        .when_some(model_label, |d, label| {
            d.child(
                div()
                    .max_w(px(if compact { 64. } else { 140. }))
                    .truncate()
                    .child(label),
            )
        })
}

/// Unified `28px` hairline capsule consolidating target, model, and usage/provider state.
pub(super) fn runtime_capsule<F: Fn(&ClickEvent, &mut Window, &mut App) + 'static>(
    store: &Entity<Store>,
    open: bool,
    compact: bool,
    p: &Pal,
    cx: &App,
    on_toggle: F,
) -> Option<impl IntoElement + use<F>> {
    let held = store.read(cx);
    let model = held.room_model();
    let target = held.room_target_badge();
    let account = held.room_account_badge();
    if model.is_none() && target.is_none() && account.is_none() {
        return None;
    }
    let problem = held
        .room_target_problem()
        .or_else(|| held.ember_models_problem())
        .or_else(|| held.room_account_problem())
        .map(str::to_owned);
    let now = Timestamp::now();
    let words = capsule_words(
        model.as_ref(),
        account.as_ref(),
        target.as_ref(),
        problem.as_deref(),
        now,
    );
    let tone = capsule_tone(
        model.as_ref(),
        account.as_ref(),
        target.as_ref(),
        problem.as_deref(),
        now,
    );
    let (border_color, bg_color, icon_color, text_color) = capsule_colors(tone, open, p);
    let own = model.as_ref().is_some_and(|m| m.own)
        || account.as_ref().is_some_and(|a| a.own)
        || target.as_ref().is_some_and(|t| t.own);
    let target_label = target
        .as_ref()
        .filter(|t| !compact || is_offline_hut(t))
        .map(|t| t.label.clone());
    let model_label = model.as_ref().map(|m| m.label.clone());
    // Stacked micro-meters are strictly shown ONLY for usage-backed providers with numeric data.
    let show_meters = account.as_ref().filter(|badge| {
        model
            .as_ref()
            .is_none_or(|m| m.provider == Provider::Claude)
            && supports_usage(badge)
            && (badge.used_5h.is_some() || badge.used_7d.is_some() || is_limited(badge, now))
    });
    let icon = target_icon(target.as_ref(), tone != CapsuleTone::Normal);
    let tip = words.clone();
    Some(
        div()
            .id(RUNTIME_CAPSULE)
            .button_named(words)
            .tooltip(move |window, cx| Tooltip::new(tip.clone()).build(window, cx))
            .aria_expanded(open)
            .cursor_pointer()
            .flex_none()
            .h(px(28.))
            .px(px(if compact { 6. } else { 9. }))
            .flex()
            .items_center()
            .gap(px(if compact { 4. } else { 6. }))
            .rounded(px(8.))
            .border_1()
            .border_color(border_color)
            .bg(bg_color)
            .hover(|d| d.bg(p.hover))
            .active(|d| d.bg(p.pressed))
            .text_size(px(12.))
            .font_weight(FontWeight::MEDIUM)
            .text_color(text_color)
            .child(Icon::new(icon).size(px(13.)).text_color(icon_color))
            .child(capsule_labels(
                target_label,
                model_label,
                tone,
                text_color,
                compact,
                p,
            ))
            .when(own, |d| {
                d.child(
                    div()
                        .id(RUNTIME_CAPSULE_OWN)
                        .flex_none()
                        .child(dot(p.accent, 6.))
                        .test_support(),
                )
            })
            .when_some(show_meters, |d, badge| {
                d.child(micro_meters(badge, compact, now, p))
            })
            .child(
                Icon::new(AssetIcon::ChevronDown)
                    .size(px(11.))
                    .text_color(p.faint),
            )
            .on_click(on_toggle)
            .test_support(),
    )
}

#[cfg(test)]
mod tests {
    use emberhut_api::ember_model::Provider;
    use emberhut_api::room_account::{AccountMode, ProviderAccountInfo, ProviderStatus};

    use super::*;

    fn claude_badge() -> RoomAccountBadge {
        RoomAccountBadge {
            provider: "claude".to_owned(),
            mode: AccountMode::Auto,
            own: false,
            account_id: Some("max-1".to_owned()),
            label: "Auto · Max 1".to_owned(),
            target_machine: None,
            used_5h: Some(42.0),
            resets_5h: None,
            used_7d: Some(19.0),
            resets_7d: None,
            limited_until: None,
            limited_why: None,
            available: true,
            fallback_label: None,
            checked: None,
            provider_info: None,
        }
    }

    #[test]
    fn gemini_provider_never_reports_usage_support() {
        let gemini = RoomAccountBadge {
            provider: "gemini".to_owned(),
            mode: AccountMode::ProviderManaged,
            own: false,
            account_id: None,
            label: "Google AI Ultra".to_owned(),
            target_machine: None,
            used_5h: Some(95.0),
            resets_5h: None,
            used_7d: None,
            resets_7d: None,
            limited_until: None,
            limited_why: None,
            available: true,
            fallback_label: None,
            checked: None,
            provider_info: Some(ProviderAccountInfo {
                kind: "gemini".to_owned(),
                label: "Google AI Ultra".to_owned(),
                plan: None,
                auth_mode: None,
                status: ProviderStatus::Connected,
                note: None,
                supports_usage: false,
            }),
        };
        assert!(!supports_usage(&gemini));
        let words = capsule_words(
            Some(&ModelBadge {
                provider: Provider::Gemini,
                model: "gemini-pro-orchestrator-neon".to_owned(),
                label: "Gemini Neon".to_owned(),
                own: true,
                available: true,
            }),
            Some(&gemini),
            Some(&TargetBadge::server()),
            None,
            Timestamp::UNIX_EPOCH,
        );
        assert!(words.contains("Gemini Neon"));
        assert!(words.contains("Google AI Ultra"));
        assert!(!words.contains("95%"));
    }

    #[test]
    fn claude_badge_summarizes_windows_and_override() {
        let mut badge = claude_badge();
        badge.own = true;
        assert!(supports_usage(&badge));
        let words = capsule_words(
            Some(&ModelBadge {
                provider: Provider::Claude,
                model: "claude-opus-5-5".to_owned(),
                label: "Claude Opus 5.5".to_owned(),
                own: false,
                available: true,
            }),
            Some(&badge),
            Some(&TargetBadge::server()),
            None,
            Timestamp::UNIX_EPOCH,
        );
        assert!(words.contains("5h 42%"));
        assert!(words.contains("7d 19%"));
        assert!(words.contains("room override"));
    }
}
