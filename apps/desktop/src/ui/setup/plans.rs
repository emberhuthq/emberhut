//! Step 2, the model: what the ember thinks with, plans first. A row of three big boxes for the
//! plans a person already pays for (Claude, `ChatGPT` and Codex, Gemini), one picked; under it
//! what the pick needs, and every way with a key folded ("More ways"). Claude signs in through
//! Anthropic's own page on Emberhut here, and lists its accounts: who, which plan, which takes
//! the next work, and whether the ember moves to one with room when one runs out. `ChatGPT`'s
//! plan sign-in is coming (an `OpenAI` key works now); Google doesn't let other apps use a
//! Gemini plan's sign-in, so Gemini takes a key.

use gpui_kit::assets::IconName;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::switch::Switch;
use gpui_kit::component::{Disableable as _, Icon, Sizable as _};
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, BoxShadow, Context, Div, Role, SharedString, TestSupportExt as _, div, img, px, svg,
};

use super::SetupView;
use super::parts::{card, card_fill, chip, choice_mark, heading, line, meta, quiet_chip, title};
use crate::assets::CLAUDE_LOGO;
use crate::hut::HutAccount;
use crate::store::Store;
use crate::store::setup::SetupStep;
use crate::ui::palette::Pal;
use crate::ui::settings::parts::{note, tag};
use emberhut_api::agent_provider::ProviderKind;

/// Gemini's OpenAI-style address, for its key through "Another service".
pub(crate) const GEMINI_ADDRESS: &str = "https://generativelanguage.googleapis.com/v1beta/openai";

/// What the line under Later says.
pub(crate) const UNLIT: &str = "Your ember can't answer until it's lit.";

/// A model box's width, at most.
const BOX: f32 = 252.;

/// Which way with a key is unfolded.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Fold {
    /// An Anthropic API key.
    Claude,
    /// An `OpenAI` API key.
    ChatGpt,
    /// A Gemini API key, through "Another service".
    Gemini,
    /// `DeepSeek`, `OpenRouter`, Ollama, any other service.
    More,
}

impl Fold {
    /// The provider the picker opens on.
    fn kind(self) -> Option<ProviderKind> {
        match self {
            Self::Claude => Some(ProviderKind::Anthropic),
            Self::ChatGpt => Some(ProviderKind::OpenAi),
            Self::Gemini => Some(ProviderKind::OpenAiCompatible),
            Self::More => None,
        }
    }
}

/// The plan picked among the boxes.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum Pick {
    /// Claude, Pro or Max.
    #[default]
    Claude,
    /// `ChatGPT` and Codex, Plus or Pro.
    ChatGpt,
    /// Gemini.
    Gemini,
}

impl Pick {
    /// The way with a key it unfolds when picked.
    fn fold(self) -> Option<Fold> {
        match self {
            Self::Claude => None,
            Self::ChatGpt => Some(Fold::ChatGpt),
            Self::Gemini => Some(Fold::Gemini),
        }
    }
}

impl SetupView {
    /// Step 2: the headline, the plans' boxes, what the pick needs, and More ways.
    pub(super) fn model(&self, p: &Pal, cx: &Context<'_, Self>) -> impl IntoElement {
        let here = self.store.read(cx).signs_in_plans();
        let detail: AnyElement = match self.pick {
            Pick::Claude => self.claude_detail(p, cx).into_any_element(),
            Pick::ChatGpt => div()
                .flex()
                .flex_col()
                .items_center()
                .gap(px(8.))
                .child(note(
                    p,
                    "Signing in with your ChatGPT plan is on its way. An OpenAI API key works \
                     now.",
                ))
                .child(self.fold_link(Fold::ChatGpt, "Use an OpenAI API key", p, cx))
                .into_any_element(),
            Pick::Gemini => div()
                .flex()
                .flex_col()
                .items_center()
                .gap(px(8.))
                .child(note(
                    p,
                    "Google doesn't let other apps use a Gemini plan's sign-in, so this one \
                     takes a Gemini API key.",
                ))
                .child(self.fold_link(Fold::Gemini, "Use a Gemini API key", p, cx))
                .into_any_element(),
        };
        div()
            .id("setup-plans")
            .flex()
            .flex_col()
            .items_center()
            .child(heading(
                SetupStep::Light.headline(),
                SetupStep::Light.line(),
                p,
            ))
            .child(self.model_boxes(here, p, cx))
            .child(
                div()
                    .w_full()
                    .max_w(px(3. * BOX + 2. * 14.))
                    .flex()
                    .flex_col()
                    .items_center()
                    .text_center()
                    .gap(px(10.))
                    .px(px(4.))
                    .pt(px(18.))
                    .child(detail)
                    .child(self.fold_link(
                        Fold::More,
                        "More ways: an API key from Anthropic, OpenAI, DeepSeek or OpenRouter, \
                         or a local Ollama model",
                        p,
                        cx,
                    ))
                    .when_some(self.fold, |d, fold| {
                        d.child(
                            div()
                                .id("setup-key-picker")
                                .w_full()
                                .text_left()
                                .flex()
                                .flex_col()
                                .gap(px(8.))
                                .when(fold == Fold::Gemini, |d| {
                                    d.child(note(
                                        p,
                                        format!(
                                            "Under Another service, choose OpenAI-style, the \
                                             address {GEMINI_ADDRESS}, and your key from \
                                             aistudio.google.com."
                                        ),
                                    ))
                                })
                                .child(self.credentials.clone()),
                        )
                    }),
            )
            .child(div().h(px(22.)))
    }

    /// The plans' boxes in a row, the picked one lit.
    fn model_boxes(&self, here: bool, p: &Pal, cx: &Context<'_, Self>) -> impl IntoElement {
        div()
            .id("setup-plan-boxes")
            .role(Role::RadioGroup)
            .aria_label("What your ember thinks with")
            .w_full()
            .flex()
            .justify_center()
            .gap(px(14.))
            .px(px(32.))
            .mt(px(32.))
            .child(self.model_box(
                Pick::Claude,
                "setup-plan-claude",
                img(CLAUDE_LOGO).size(px(36.)).into_any_element(),
                "Claude",
                chip("Your plan", p.accent, false),
                if here {
                    "Your Pro or Max plan. Sign in on Anthropic's page."
                } else {
                    "Sign Claude Code in on your hut, or use an API key."
                },
                meta(IconName::Lock, "We never see your password", p.muted),
                p,
                cx,
            ))
            .child(
                self.model_box(
                    Pick::ChatGpt,
                    "setup-plan-chatgpt",
                    Icon::new(IconName::Bot)
                        .size(px(34.))
                        .text_color(p.text)
                        .into_any_element(),
                    "ChatGPT · Codex",
                    quiet_chip("Soon", p),
                    "Your Plus or Pro plan. Sign-in is on its way.",
                    meta(IconName::KeyRound, "An OpenAI key works now", p.muted),
                    p,
                    cx,
                ),
            )
            .child(
                self.model_box(
                    Pick::Gemini,
                    "setup-plan-gemini",
                    svg()
                        .path("setup/gemini.svg")
                        .size(px(34.))
                        .text_color(p.info)
                        .into_any_element(),
                    "Gemini",
                    div(),
                    "Google's Gemini, with a Gemini API key.",
                    meta(IconName::KeyRound, "Paste a key once", p.muted),
                    p,
                    cx,
                ),
            )
    }

    /// One plan's box: its glyph on its tile, its name and pill, its line and its own line.
    #[expect(
        clippy::too_many_arguments,
        reason = "a box's parts, each said once by the step that draws it"
    )]
    fn model_box(
        &self,
        pick: Pick,
        id: &'static str,
        glyph: AnyElement,
        name: &'static str,
        pill: Div,
        words: &'static str,
        own: Div,
        p: &Pal,
        cx: &Context<'_, Self>,
    ) -> impl IntoElement {
        let on = self.pick == pick;
        let view = cx.entity().downgrade();
        let store = self.store.clone();
        card(id, on, p)
            .flex_1()
            .min_w(px(190.))
            .max_w(px(BOX))
            .p(px(10.))
            .role(Role::RadioButton)
            .aria_label(SharedString::from(format!("{name}, {words}")))
            .aria_selected(on)
            .cursor_pointer()
            .child(
                super::parts::art(&[], (0., 0.), 96., on, false, p).child(
                    div()
                        .size(px(68.))
                        .rounded(px(18.))
                        .flex()
                        .items_center()
                        .justify_center()
                        .border_1()
                        .border_color(p.outline)
                        .bg(card_fill(p))
                        .shadow(vec![
                            BoxShadow::new(
                                px(0.),
                                px(6.),
                                gpui_kit::black().opacity(if p.dark { 0.28 } else { 0.06 }),
                            )
                            .blur_radius(px(18.)),
                        ])
                        .child(glyph),
                ),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(5.))
                    .px(px(6.))
                    .pt(px(12.))
                    .pb(px(4.))
                    .child(
                        div()
                            .flex()
                            .flex_wrap()
                            .items_center()
                            .gap(px(7.))
                            .child(title(name, 15., p.text))
                            .child(pill),
                    )
                    .child(line(words, p))
                    .child(div().pt(px(6.)).child(own)),
            )
            .child(choice_mark(on, p))
            .on_click(move |_, _, cx| {
                let fold = pick.fold();
                view.update(cx, |view, cx| {
                    view.pick = pick;
                    view.fold = fold;
                    cx.notify();
                })
                .ok();
                if let Some(kind) = fold.and_then(Fold::kind) {
                    store.update(cx, |store, cx| store.pick_provider(&kind, cx));
                }
            })
            .test_support()
    }

    /// What Claude needs under the boxes: its accounts, a sign-in under way, more accounts, the
    /// switch to move between them, and its key folded.
    fn claude_detail(&self, p: &Pal, cx: &Context<'_, Self>) -> Div {
        let store = self.store.read(cx);
        let plans = store.plans().clone();
        if !store.signs_in_plans() {
            return div()
                .flex()
                .flex_col()
                .items_center()
                .gap(px(8.))
                .child(note(
                    p,
                    "Your ember lives on another computer: sign Claude Code in there \
                     (claude auth login), or use an API key.",
                ))
                .child(self.fold_link(Fold::Claude, "Use an Anthropic API key instead", p, cx));
        }
        let entity = self.store.clone();
        let signed_in = plans.signed_in().count();
        let busy = plans.waiting.is_some() || plans.restarting;
        let cancel_store = self.store.clone();
        div()
            .w_full()
            .flex()
            .flex_col()
            .items_center()
            .gap(px(8.))
            .children(
                plans.accounts.iter().enumerate().map(|(at, account)| {
                    account_row(&self.store, account, at, &plans, signed_in, p)
                }),
            )
            .when_some(plans.waiting.as_ref(), |d, _| {
                d.child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(10.))
                        .child(working_line(
                            p,
                            "Finish signing in on Anthropic's page in your browser…",
                        ))
                        .child(
                            Button::new("setup-claude-cancel")
                                .ghost()
                                .small()
                                .label("Cancel")
                                .on_click(move |_, _, cx| {
                                    cancel_store.update(cx, Store::stop_waiting_for_sign_in);
                                }),
                        ),
                )
            })
            .when(plans.restarting, |d| {
                d.child(working_line(p, "Starting your ember on your plan…"))
            })
            .when_some(plans.problem.clone(), |d, why| {
                d.child(
                    div()
                        .id("setup-claude-problem")
                        .role(Role::Status)
                        .text_size(px(12.5))
                        .text_color(p.warn)
                        .child(why),
                )
            })
            .when(!plans.accounts.is_empty(), |d| {
                d.child(
                    div().flex().child(
                        Button::new("setup-claude-add")
                            .ghost()
                            .small()
                            .label("Add another Claude account")
                            .disabled(busy)
                            .on_click(move |_, _, cx| {
                                entity.update(cx, Store::sign_in_with_claude);
                            }),
                    ),
                )
            })
            .when(signed_in > 1, |d| {
                d.child(moves_row(&self.store, plans.moves, busy, p))
            })
            .child(self.fold_link(Fold::Claude, "Use an Anthropic API key instead", p, cx))
    }

    /// The model step's main button: Continue once lit (or when it was done before), else
    /// Sign in with Claude while Claude is picked on Emberhut here; none while a key's picker
    /// does the saving.
    pub(super) fn model_action(&self, cx: &Context<'_, Self>) -> Option<AnyElement> {
        let store = self.store.read(cx);
        let plans = store.plans();
        let busy = plans.waiting.is_some() || plans.restarting;
        let signed_in = plans.signed_in().count();
        let done = store.setup().is_done(SetupStep::Light);
        if (signed_in > 0 && store.setup_is_lit() && !busy) || done {
            let entity = self.store.clone();
            return Some(
                Button::new("setup-plans-continue")
                    .primary()
                    .label("Continue")
                    .disabled(busy)
                    .on_click(move |_, _, cx| entity.update(cx, Store::continue_lit))
                    .into_any_element(),
            );
        }
        if self.pick != Pick::Claude || !store.signs_in_plans() || !plans.accounts.is_empty() {
            return None;
        }
        let entity = self.store.clone();
        Some(
            Button::new("setup-claude-sign-in")
                .primary()
                .label("Sign in with Claude")
                .icon(IconName::ArrowUpRight)
                .disabled(busy)
                .on_click(move |_, _, cx| entity.update(cx, Store::sign_in_with_claude))
                .into_any_element(),
        )
    }

    /// A link that unfolds `fold` (or folds it again), opening the picker on its provider.
    fn fold_link(
        &self,
        fold: Fold,
        words: &'static str,
        p: &Pal,
        cx: &Context<'_, Self>,
    ) -> AnyElement {
        let open = self.fold == Some(fold);
        let view = cx.entity().downgrade();
        let store = self.store.clone();
        let id = match fold {
            Fold::Claude => "setup-fold-claude",
            Fold::ChatGpt => "setup-fold-chatgpt",
            Fold::Gemini => "setup-fold-gemini",
            Fold::More => "setup-fold-more",
        };
        div()
            .id(id)
            .role(Role::Button)
            .aria_label(words)
            .aria_expanded(open)
            .flex()
            .items_center()
            .gap(px(4.))
            .text_size(px(12.5))
            .text_color(p.accent)
            .cursor_pointer()
            .child(
                Icon::new(if open {
                    IconName::ChevronDown
                } else {
                    IconName::ChevronRight
                })
                .size(px(13.))
                .flex_none(),
            )
            .child(words)
            .test_support()
            .on_click(move |_, _, cx| {
                let next = if open { None } else { Some(fold) };
                view.update(cx, |view, cx| {
                    view.fold = next;
                    cx.notify();
                })
                .ok();
                if let Some(kind) = next.and_then(Fold::kind) {
                    store.update(cx, |store, cx| store.pick_provider(&kind, cx));
                }
            })
            .into_any_element()
    }
}

/// One Claude account: who, which plan, how it stands, and what can be done with it.
fn account_row(
    store: &gpui_kit::Entity<Store>,
    account: &HutAccount,
    at: usize,
    plans: &crate::store::setup::Plans,
    signed_in: usize,
    p: &Pal,
) -> impl IntoElement {
    let who: SharedString = account
        .email
        .clone()
        .unwrap_or_else(|| "Claude account".to_owned())
        .into();
    let waiting = plans.waiting.as_deref() == Some(account.id.as_str());
    let first_signed_in = plans
        .signed_in()
        .next()
        .is_some_and(|first| first.id == account.id);
    let (state, color) = account_state(account, plans, waiting, first_signed_in, p);
    let (first_store, remove_store, again_store) = (store.clone(), store.clone(), store.clone());
    let (first_id, remove_id, again_id) =
        (account.id.clone(), account.id.clone(), account.id.clone());
    let busy = plans.waiting.is_some() || plans.restarting;
    div()
        .id(SharedString::from(format!("setup-account-{}", account.id)))
        .role(Role::ListItem)
        .aria_label(SharedString::from(format!(
            "{who}, {}, {state}",
            account.plan_name()
        )))
        .w_full()
        .text_left()
        .flex()
        .items_center()
        .gap(px(10.))
        .px(px(12.))
        .py(px(8.))
        .rounded(px(10.))
        .bg(p.surface_raised)
        .child(div().size(px(7.)).rounded_full().bg(if account.signed_in {
            p.success
        } else {
            p.faint
        }))
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(8.))
                        .child(div().text_size(px(13.)).truncate().child(who))
                        .child(tag(account.plan_name(), p.muted)),
                )
                .child(div().text_size(px(11.5)).text_color(color).child(state)),
        )
        .when(!account.signed_in && !waiting, |d| {
            d.child(
                Button::new(SharedString::from(format!("setup-account-again-{at}")))
                    .ghost()
                    .small()
                    .label("Sign in again")
                    .disabled(busy)
                    .on_click(move |_, _, cx| {
                        again_store.update(cx, |store, cx| store.sign_in_again(&again_id, cx));
                    }),
            )
        })
        .when(
            account.signed_in && !first_signed_in && signed_in > 1,
            |d| {
                d.child(
                    Button::new(SharedString::from(format!("setup-account-first-{at}")))
                        .ghost()
                        .small()
                        .label("Use first")
                        .disabled(busy)
                        .on_click(move |_, _, cx| {
                            first_store.update(cx, |store, cx| store.put_plan_first(&first_id, cx));
                        }),
                )
            },
        )
        .child(
            Button::new(SharedString::from(format!("setup-account-remove-{at}")))
                .ghost()
                .small()
                .icon(IconName::X)
                .tooltip("Remove this account")
                .disabled(busy)
                .on_click(move |_, _, cx| {
                    remove_store.update(cx, |store, cx| store.remove_plan(&remove_id, cx));
                }),
        )
}

/// How account `account` stands, in words and their colour.
fn account_state(
    account: &HutAccount,
    plans: &crate::store::setup::Plans,
    waiting: bool,
    first_signed_in: bool,
    p: &Pal,
) -> (String, gpui_kit::Hsla) {
    let resting = plans.resting_until(&account.id).map(clock);
    if waiting {
        ("Signing in…".to_owned(), p.muted)
    } else if !account.signed_in {
        ("Not signed in".to_owned(), p.warn)
    } else if let Some(until) = resting {
        (
            until.map_or_else(
                || "Resting: at its limit".to_owned(),
                |until| format!("Resting until {until}"),
            ),
            p.warn,
        )
    } else if first_signed_in {
        ("Next work goes here".to_owned(), p.success)
    } else if plans.moves {
        ("Ready when the first runs out".to_owned(), p.muted)
    } else {
        ("Ready".to_owned(), p.muted)
    }
}

/// The switch that lets the ember move to an account with room when one runs out.
fn moves_row(store: &gpui_kit::Entity<Store>, on: bool, busy: bool, p: &Pal) -> Div {
    let store = store.clone();
    div()
        .w_full()
        .text_left()
        .flex()
        .items_center()
        .gap(px(10.))
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .child(
                    div()
                        .text_size(px(13.))
                        .child("When one runs out, move to an account with room"),
                )
                .child(note(
                    p,
                    "Off at first: Anthropic's limits assume one person's ordinary use.",
                )),
        )
        .child(
            Switch::new("setup-plans-move")
                .checked(on)
                .small()
                .disabled(busy)
                .on_click(move |on, _, cx| {
                    let on = *on;
                    store.update(cx, |store, cx| store.set_plans_move(on, cx));
                }),
        )
}

/// `at` (the server's time) as a time of day here, `15:00`.
fn clock(at: &str) -> Option<String> {
    let now = jiff::ZonedDateTime::now();
    let at: jiff::Timestamp = at.parse().ok()?;
    Some(
        at.to_zoned_datetime(now.time_zone().clone())
            .strftime("%H:%M")
            .to_string(),
    )
}

/// A line with a spinner: something under way.
fn working_line(p: &Pal, text: &'static str) -> Div {
    div()
        .flex()
        .items_center()
        .gap(px(8.))
        .text_size(px(12.5))
        .text_color(p.muted)
        .child(gpui_kit::component::spinner::Spinner::new().small())
        .child(text)
}
