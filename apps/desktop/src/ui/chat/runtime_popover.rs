//! Anchored popover opened from the room header's runtime capsule (`Cmd+.` / `Ctrl+.` or click).
//!
//! Consolidates three per-room runtime configuration sections inside one popover:
//! 1. **Model**: workspace default or room override (with unavailable-on-target reasons).
//! 2. **Account & Usage**: selectable Claude accounts with live `5h`/`Week` bars, reset times,
//!    `Refresh`, and `Global default ▸` subview — OR a clean provider status card without fake
//!    usage bars for non-usage engines such as Gemini ACP.
//! 3. **Target**: active execution target summary, `Change ▸` into the full target picker, and
//!    an inline `"Answer from the server this time"` recovery action when a pinned hut is offline.

use emberhut_api::ember_model::{EmberModel, ModelBadge, Provider};
use emberhut_api::ids::RoomId;
use emberhut_api::room_account::{
    AccountMode, ProviderAccountInfo, ProviderStatus, RoomAccountOption, RoomAccountPage,
};
use emberhut_api::room_target::{RoomTargetChange, TargetBadge, UnavailableModel};
use emberhut_api::usage::UseAccountRequest;
use gpui_kit::TestSupportExt as _;
use gpui_kit::assets::IconName as AssetIcon;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::input::Escape;
use gpui_kit::component::{Disableable as _, Icon, Sizable as _};
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, App, Div, ElementId, Entity, EventEmitter, FocusHandle, Focusable, FontWeight,
    KeyBinding, MouseButton, Role, Stateful, Window, actions, div, px, relative,
};
use jiff::Timestamp;
use jiff::tz::TimeZone;

use super::runtime_capsule::is_offline_hut;
use crate::store::Store;
use crate::store::settings::ember_model::{choice_of, is_model};
use crate::store::working::usage::{Fill, fill, percent, resets, when};
use crate::ui::a11y::Accessible as _;
use crate::ui::palette::{Pal, pal};
use crate::ui::widgets::{dot, share};

const WIDTH: f32 = 356.;

actions!(chat, [ToggleRuntimePopover]);

#[cfg(target_os = "macos")]
const RUNTIME_KEY: &str = "cmd-.";
#[cfg(not(target_os = "macos"))]
const RUNTIME_KEY: &str = "ctrl-.";

/// Binds `Cmd+.` (macOS) / `Ctrl+.` (Linux/Windows) to open or close the runtime popover.
pub(super) fn bind_keys(cx: &mut App) {
    cx.bind_keys([KeyBinding::new(RUNTIME_KEY, ToggleRuntimePopover, None)]);
}

/// Events emitted by [`RuntimePopoverView`].
pub(super) enum RuntimePopoverEvent {
    Close,
    OpenTargetPicker,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Subview {
    Main,
    GlobalDefault,
}

/// Anchored popover for switching room model, account & usage, or target.
pub(crate) struct RuntimePopoverView {
    store: Entity<Store>,
    room: RoomId,
    focus: FocusHandle,
    subview: Subview,
}

impl EventEmitter<RuntimePopoverEvent> for RuntimePopoverView {}

impl Focusable for RuntimePopoverView {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl RuntimePopoverView {
    pub(crate) fn new(
        store: &Entity<Store>,
        room: RoomId,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> Self {
        store.update(cx, |store, cx| {
            store.load_ember_models(cx);
            store.load_room_target(room, cx);
            store.load_room_account(room, cx);
        });
        cx.observe_in(store, window, |this, store, _, cx| {
            let active = store.read(cx).room();
            if active == this.room {
                cx.notify();
            } else {
                this.room = active;
                this.subview = Subview::Main;
                cx.emit(RuntimePopoverEvent::Close);
            }
        })
        .detach();
        Self {
            store: store.clone(),
            room,
            focus: cx.focus_handle(),
            subview: Subview::Main,
        }
    }

    fn close(cx: &mut Context<'_, Self>) {
        cx.emit(RuntimePopoverEvent::Close);
    }

    fn model_section(&self, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        let held = self.store.read(cx);
        let models = held.ember_models().cloned();
        let badge = held.room_model();
        let problem = held.ember_models_problem().map(str::to_owned);
        let unavailable: Vec<UnavailableModel> = held
            .room_target_page(self.room)
            .map_or_default(|target| target.unavailable.clone());
        let room = self.room;
        let has_own = badge.as_ref().is_some_and(|b| b.own);

        let header = div()
            .flex()
            .items_center()
            .justify_between()
            .child(section_title("Model", p))
            .when(has_own, |d| {
                d.child(
                    Button::new("runtime-model-default")
                        .xsmall()
                        .ghost()
                        .label("Use default")
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.store.update(cx, |store, cx| {
                                store.choose_ember_model(Some(room), None, cx);
                                store.load_room_account(room, cx);
                            });
                        })),
                )
            });

        let body: AnyElement = match models {
            Some(page) => self.model_rows(&page, badge.as_ref(), &unavailable, p, cx),
            None => div()
                .text_size(px(12.))
                .text_color(if problem.is_some() { p.danger } else { p.muted })
                .child(problem.unwrap_or_else(|| "Loading models…".to_owned()))
                .into_any_element(),
        };

        div()
            .flex()
            .flex_col()
            .gap(px(6.))
            .child(header)
            .child(body)
    }

    fn model_rows(
        &self,
        page: &EmberModel,
        badge: Option<&ModelBadge>,
        unavailable: &[UnavailableModel],
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        let room = self.room;
        let active_own = badge.filter(|b| b.own);
        let mut col = div().flex().flex_col().gap(px(4.));
        for (ix, option) in page.options.iter().enumerate() {
            let choice = choice_of(option);
            let target_why = unavailable
                .iter()
                .find(|u| u.model == option.model)
                .map(|u| u.why.clone());
            let available = option.available && target_why.is_none();
            let why =
                target_why.or_else(|| (!option.available).then(|| option.why.clone()).flatten());
            let selected = badge.is_some_and(|b| is_model(&choice, b));
            let already_own = active_own.is_some_and(|own| is_model(&choice, own));
            let is_default =
                option.provider == page.default.provider && option.model == page.default.model;

            let row = option_row(
                ElementId::Name(format!("runtime-model-{ix}").into()),
                selected,
                available,
                p,
                div()
                    .flex()
                    .flex_col()
                    .gap(px(2.))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .justify_between()
                            .gap(px(6.))
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap(px(6.))
                                    .min_w_0()
                                    .child(
                                        div()
                                            .truncate()
                                            .text_size(px(12.5))
                                            .font_weight(if selected {
                                                FontWeight::SEMIBOLD
                                            } else {
                                                FontWeight::MEDIUM
                                            })
                                            .text_color(if available { p.text } else { p.faint })
                                            .child(option.label.clone()),
                                    )
                                    .when(is_default, |d| d.child(pill("Default", p.muted, p))),
                            )
                            .when(selected, |d| {
                                d.child(
                                    Icon::new(AssetIcon::Check)
                                        .size(px(13.))
                                        .text_color(p.accent),
                                )
                            }),
                    )
                    .when_some(why, |d, reason| {
                        d.child(div().text_size(px(11.)).text_color(p.faint).child(reason))
                    }),
            )
            .when(available, |row| {
                row.on_click(cx.listener(move |this, _, _, cx| {
                    if !already_own {
                        this.store.update(cx, |store, cx| {
                            store.choose_ember_model(Some(room), Some(choice.clone()), cx);
                            store.load_room_account(room, cx);
                        });
                    }
                }))
            })
            .test_support();
            col = col.child(row);
        }
        col.into_any_element()
    }

    fn account_section(&self, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        let held = self.store.read(cx);
        let page = held.room_account_page(self.room).cloned();
        let loading = held.room_account_loading(self.room);
        let changing = held.room_account_changing(self.room);
        let picking_global = held.usage_card().is_picking();
        let problem = held.room_account_problem().map(str::to_owned);
        let is_claude_model = held
            .room_model()
            .is_none_or(|m| m.provider == Provider::Claude);
        let selectable = page
            .as_ref()
            .is_some_and(|pg| pg.selectable && is_claude_model);

        let header = div()
            .flex()
            .items_center()
            .justify_between()
            .child(section_title(
                if selectable {
                    "Account & usage"
                } else {
                    "Provider"
                },
                p,
            ))
            .when(selectable, |d| {
                d.child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(4.))
                        .child(
                            Button::new("runtime-usage-refresh")
                                .xsmall()
                                .ghost()
                                .icon(Icon::new(AssetIcon::RotateCw).size(px(11.5)))
                                .label("Refresh")
                                .disabled(loading)
                                .on_click(cx.listener(|this, _, _, cx| {
                                    let room = this.room;
                                    this.store.update(cx, |store, cx| {
                                        store.check_usage_now();
                                        store.load_room_account(room, cx);
                                    });
                                })),
                        )
                        .child(
                            Button::new("runtime-global-default")
                                .xsmall()
                                .ghost()
                                .label("Global default ▸")
                                .disabled(picking_global)
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.subview = Subview::GlobalDefault;
                                    cx.notify();
                                })),
                        ),
                )
            });

        let body: AnyElement = match page {
            Some(page) if page.selectable && is_claude_model => {
                self.claude_accounts(&page, p, cx).into_any_element()
            }
            Some(page) => provider_info_card(&page, p).into_any_element(),
            None => div()
                .text_size(px(12.))
                .text_color(if problem.is_some() { p.danger } else { p.muted })
                .child(
                    problem
                        .clone()
                        .unwrap_or_else(|| "Loading account…".to_owned()),
                )
                .into_any_element(),
        };

        div()
            .flex()
            .flex_col()
            .gap(px(6.))
            .child(header)
            .when_some(
                problem.filter(|_| self.store.read(cx).room_account_page(self.room).is_some()),
                |d, msg| d.child(div().text_size(px(11.5)).text_color(p.danger).child(msg)),
            )
            .when(changing, |d| {
                d.child(
                    div()
                        .text_size(px(11.5))
                        .text_color(p.muted)
                        .child("Updating room account…"),
                )
            })
            .child(body)
    }

    fn claude_accounts(&self, page: &RoomAccountPage, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        let room = self.room;
        let (now, zone) = (Timestamp::now(), TimeZone::system());
        let follow_default = page.own.is_none();

        let default_row = option_row(
            "runtime-account-default",
            follow_default,
            true,
            p,
            div()
                .flex()
                .items_center()
                .justify_between()
                .gap(px(6.))
                .child(
                    div()
                        .text_size(px(12.5))
                        .font_weight(if follow_default {
                            FontWeight::SEMIBOLD
                        } else {
                            FontWeight::MEDIUM
                        })
                        .child(format!("Use default ({})", page.default_label)),
                )
                .when(follow_default, |d| {
                    d.child(
                        Icon::new(AssetIcon::Check)
                            .size(px(13.))
                            .text_color(p.accent),
                    )
                }),
        )
        .on_click(cx.listener(move |this, _, _, cx| {
            if !follow_default {
                this.store.update(cx, |store, cx| {
                    store.choose_room_account(room, None, cx);
                });
            }
        }))
        .test_support();

        let mut list = div().flex().flex_col().gap(px(5.)).child(default_row);
        for (ix, opt) in page.accounts.iter().enumerate() {
            list = list.child(self.claude_account_row(ix, opt, page, (now, &zone), p, cx));
        }
        list
    }

    fn claude_account_row(
        &self,
        ix: usize,
        opt: &RoomAccountOption,
        page: &RoomAccountPage,
        (now, zone): (Timestamp, &TimeZone),
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> impl IntoElement + use<> {
        let room = self.room;
        let pinned = page.own.as_deref() == Some(opt.id.as_str());
        let in_use = page.current.account_id.as_deref() == Some(opt.id.as_str());
        let limited_msg = opt
            .limited_until
            .as_ref()
            .and_then(|u| u.as_str().parse::<Timestamp>().ok())
            .filter(|u| *u > now)
            .map(|u| format!("out until {}", when(u, now, zone)));
        let selectable = opt.logged_in && opt.available_on_target;
        let opt_id = opt.id.clone();
        let top = claude_account_top(opt, pinned, in_use, limited_msg.as_deref(), selectable, p);
        let meters = claude_account_meters(opt, (now, zone), p);

        option_row(
            ElementId::Name(format!("runtime-account-{ix}").into()),
            pinned,
            selectable,
            p,
            div().flex().flex_col().gap(px(4.)).child(top).child(meters),
        )
        .when(selectable, |row| {
            row.on_click(cx.listener(move |this, _, _, cx| {
                if !pinned {
                    let id = opt_id.clone();
                    this.store.update(cx, |store, cx| {
                        store.choose_room_account(room, Some(id), cx);
                    });
                }
            }))
        })
        .test_support()
    }

    fn target_section(&self, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        let held = self.store.read(cx);
        let badge = held.room_target_badge();
        let problem = held.room_target_problem().map(str::to_owned);
        let room = self.room;
        let offline = badge.as_ref().is_some_and(is_offline_hut);

        let header = div()
            .flex()
            .items_center()
            .justify_between()
            .child(section_title("Execution target", p))
            .child(
                Button::new("runtime-target-change")
                    .xsmall()
                    .ghost()
                    .label("Change ▸")
                    .on_click(cx.listener(|_, _, _, cx| {
                        cx.emit(RuntimePopoverEvent::OpenTargetPicker);
                    })),
            );

        div()
            .flex()
            .flex_col()
            .gap(px(6.))
            .child(header)
            .child(target_summary_card(badge.as_ref(), offline, p))
            .when_some(problem, |d, msg| {
                d.child(div().text_size(px(11.5)).text_color(p.danger).child(msg))
            })
            .when(offline, |d| {
                d.child(
                    Button::new("runtime-target-server-once")
                        .small()
                        .primary()
                        .label("Answer from the server this time")
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.store.update(cx, |store, cx| {
                                store.choose_room_target(
                                    room,
                                    RoomTargetChange {
                                        target: None,
                                        server_once: true,
                                    },
                                    cx,
                                );
                            });
                        })),
                )
            })
    }

    fn global_default_view(&self, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        let held = self.store.read(cx);
        let page = held.room_account_page(self.room).cloned();
        let picking = held.usage_card().is_picking();

        let header = div()
            .flex()
            .items_center()
            .justify_between()
            .pb(px(8.))
            .border_b_1()
            .border_color(p.border)
            .child(
                Button::new("runtime-global-back")
                    .xsmall()
                    .ghost()
                    .icon(Icon::new(AssetIcon::ChevronLeft).size(px(13.)))
                    .label("Back")
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.subview = Subview::Main;
                        cx.notify();
                    })),
            )
            .child(
                div()
                    .text_size(px(13.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .child("Global default account"),
            );

        let mut list = div().flex().flex_col().gap(px(6.));
        if let Some(page) = page {
            list = list.child(Self::global_auto_row(&page, picking, p, cx));
            for (ix, opt) in page.accounts.iter().enumerate() {
                list = list.child(Self::global_pin_row(ix, opt, &page, picking, p, cx));
            }
        }

        div()
            .flex()
            .flex_col()
            .gap(px(10.))
            .child(header)
            .child(
                div()
                    .text_size(px(11.5))
                    .text_color(p.muted)
                    .child("Applies to every room using the workspace default."),
            )
            .child(list)
    }

    fn global_auto_row(
        page: &RoomAccountPage,
        picking: bool,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> impl IntoElement + use<> {
        let is_auto = page.default_mode == AccountMode::Auto;
        option_row(
            "runtime-global-auto",
            is_auto,
            !picking,
            p,
            div()
                .flex()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(2.))
                        .child(
                            div()
                                .text_size(px(12.5))
                                .font_weight(FontWeight::SEMIBOLD)
                                .child("Auto (most room)"),
                        )
                        .child(div().text_size(px(11.)).text_color(p.muted).child(
                            "Automatically uses the Claude account with the most headroom.",
                        )),
                )
                .when(is_auto, |d| {
                    d.child(
                        Icon::new(AssetIcon::Check)
                            .size(px(13.))
                            .text_color(p.accent),
                    )
                }),
        )
        .when(!picking, |row| {
            row.on_click(cx.listener(|this, _, _, cx| {
                this.store.update(cx, |store, cx| {
                    store.use_account(UseAccountRequest::auto(), cx);
                });
                this.subview = Subview::Main;
                cx.notify();
            }))
        })
        .test_support()
    }

    fn global_pin_row(
        ix: usize,
        opt: &RoomAccountOption,
        page: &RoomAccountPage,
        picking: bool,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> impl IntoElement + use<> {
        let pinned = page.default_mode == AccountMode::Pinned
            && page.default_pin.as_deref() == Some(opt.id.as_str());
        let enabled = !picking && opt.logged_in && (opt.scope.is_empty() || opt.scope == "any");
        let opt_id = opt.id.clone();
        option_row(
            ElementId::Name(format!("runtime-global-pin-{ix}").into()),
            pinned,
            enabled,
            p,
            div()
                .flex()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(6.))
                        .child(
                            div()
                                .text_size(px(12.5))
                                .font_weight(if pinned {
                                    FontWeight::SEMIBOLD
                                } else {
                                    FontWeight::MEDIUM
                                })
                                .text_color(if enabled { p.text } else { p.faint })
                                .child(opt.name.clone()),
                        )
                        .when(opt.best, |d| d.child(pill("most room", p.success, p))),
                )
                .when(pinned, |d| {
                    d.child(
                        Icon::new(AssetIcon::Check)
                            .size(px(13.))
                            .text_color(p.accent),
                    )
                }),
        )
        .when(enabled, |row| {
            row.on_click(cx.listener(move |this, _, _, cx| {
                let id = opt_id.clone();
                this.store.update(cx, |store, cx| {
                    store.use_account(UseAccountRequest::pin(id), cx);
                });
                this.subview = Subview::Main;
                cx.notify();
            }))
        })
        .test_support()
    }
}

fn claude_account_top(
    opt: &RoomAccountOption,
    pinned: bool,
    in_use: bool,
    limited_msg: Option<&str>,
    selectable: bool,
    p: &Pal,
) -> Div {
    div()
        .flex()
        .items_center()
        .justify_between()
        .gap(px(6.))
        .child(
            div()
                .flex()
                .items_center()
                .gap(px(5.))
                .flex_wrap()
                .child(
                    div()
                        .text_size(px(12.5))
                        .font_weight(if pinned || in_use {
                            FontWeight::SEMIBOLD
                        } else {
                            FontWeight::MEDIUM
                        })
                        .text_color(if selectable { p.text } else { p.faint })
                        .child(opt.name.clone()),
                )
                .when(opt.best && limited_msg.is_none(), |d| {
                    d.child(pill("most room", p.success, p))
                })
                .when(in_use, |d| d.child(pill("In use", p.accent, p)))
                .when_some(limited_msg.map(str::to_owned), |d, msg| {
                    d.child(pill(msg, p.danger, p))
                }),
        )
        .when(pinned, |d| {
            d.child(
                Icon::new(AssetIcon::Check)
                    .size(px(13.))
                    .text_color(p.accent),
            )
        })
}

fn claude_account_meters(
    opt: &RoomAccountOption,
    (now, zone): (Timestamp, &TimeZone),
    p: &Pal,
) -> AnyElement {
    if !opt.logged_in {
        return div()
            .text_size(px(11.5))
            .text_color(p.danger)
            .child("Not logged in")
            .into_any_element();
    }
    if !opt.available_on_target {
        return div()
            .text_size(px(11.5))
            .text_color(p.muted)
            .child(
                opt.unavailable_why
                    .clone()
                    .unwrap_or_else(|| "Not signed in on this target".to_owned()),
            )
            .into_any_element();
    }
    div()
        .flex()
        .flex_col()
        .gap(px(3.))
        .child(compact_bar(
            "5h",
            opt.used_5h,
            resets(opt.resets_5h.as_ref(), now, zone),
            p,
        ))
        .child(compact_bar(
            "7d",
            opt.used_7d,
            resets(opt.resets_7d.as_ref(), now, zone),
            p,
        ))
        .into_any_element()
}

fn target_summary_card(badge: Option<&TargetBadge>, offline: bool, p: &Pal) -> Div {
    let icon = if offline {
        AssetIcon::WifiOff
    } else if badge.is_some_and(|t| t.machine.is_some()) {
        AssetIcon::Laptop
    } else {
        AssetIcon::Server
    };
    let label = badge.map_or_else(|| "Server".to_owned(), |t| t.label.clone());
    let subtitle = if offline {
        if badge.is_some_and(|t| t.waiting) {
            "Offline · waiting for hut to reconnect".to_owned()
        } else {
            "Offline".to_owned()
        }
    } else if badge.is_some_and(|t| t.own) {
        "Pinned for this room".to_owned()
    } else {
        "Automatic (Server)".to_owned()
    };

    div()
        .flex()
        .items_center()
        .justify_between()
        .gap(px(8.))
        .px(px(10.))
        .py(px(7.))
        .rounded(px(8.))
        .border_1()
        .border_color(if offline {
            p.warn.opacity(0.55)
        } else {
            p.border
        })
        .bg(if offline {
            p.warn.opacity(0.08)
        } else {
            p.card
        })
        .child(
            div()
                .flex()
                .items_center()
                .gap(px(8.))
                .min_w_0()
                .child(Icon::new(icon).size(px(14.)).text_color(if offline {
                    p.warn
                } else {
                    p.muted
                }))
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .min_w_0()
                        .child(
                            div()
                                .truncate()
                                .text_size(px(12.5))
                                .font_weight(FontWeight::MEDIUM)
                                .child(label),
                        )
                        .child(
                            div()
                                .text_size(px(11.))
                                .text_color(if offline { p.warn } else { p.muted })
                                .child(subtitle),
                        ),
                ),
        )
        .child(dot(if offline { p.warn } else { p.success }, 7.))
}

fn provider_info_card(page: &RoomAccountPage, p: &Pal) -> impl IntoElement + use<> {
    let info: ProviderAccountInfo = page
        .provider_info
        .clone()
        .or_else(|| page.current.provider_info.clone())
        .unwrap_or_else(|| ProviderAccountInfo {
            kind: page.provider.clone(),
            label: page.default_label.clone(),
            plan: None,
            auth_mode: None,
            status: ProviderStatus::Connected,
            note: None,
            supports_usage: false,
        });

    let (status_label, status_color) = match info.status {
        ProviderStatus::Limited => ("Limited", p.danger),
        ProviderStatus::Expired => ("Expired", p.danger),
        ProviderStatus::Unconfigured => ("Not configured", p.warn),
        _ => ("Connected", p.success),
    };

    div()
        .id("runtime-provider-card")
        .flex()
        .flex_col()
        .gap(px(6.))
        .px(px(10.))
        .py(px(8.))
        .rounded(px(8.))
        .border_1()
        .border_color(p.border)
        .bg(p.card)
        .child(
            div()
                .flex()
                .items_center()
                .justify_between()
                .gap(px(6.))
                .child(
                    div()
                        .text_size(px(12.5))
                        .font_weight(FontWeight::SEMIBOLD)
                        .child(info.label),
                )
                .child(pill(status_label, status_color, p)),
        )
        .when(info.plan.is_some() || info.auth_mode.is_some(), |d| {
            let meta = [info.plan.as_deref(), info.auth_mode.as_deref()]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(" · ");
            d.child(div().text_size(px(11.5)).text_color(p.muted).child(meta))
        })
        .when_some(info.note, |d, note| {
            d.child(div().text_size(px(11.5)).text_color(p.muted).child(note))
        })
        .test_support()
}

fn section_title(label: &'static str, p: &Pal) -> Div {
    div()
        .text_size(px(11.))
        .font_weight(FontWeight::SEMIBOLD)
        .text_color(p.muted)
        .child(label)
}

fn pill(text: impl Into<gpui_kit::SharedString>, color: gpui_kit::Hsla, p: &Pal) -> Div {
    let _ = p;
    div()
        .px(px(5.))
        .py(px(1.))
        .rounded(px(5.))
        .bg(color.opacity(0.14))
        .text_size(px(10.5))
        .font_weight(FontWeight::MEDIUM)
        .text_color(color)
        .child(text.into())
}

fn option_row(
    id: impl Into<ElementId>,
    selected: bool,
    enabled: bool,
    p: &Pal,
    content: Div,
) -> Stateful<Div> {
    div()
        .id(id)
        .px(px(10.))
        .py(px(7.))
        .rounded(px(8.))
        .border_1()
        .border_color(if selected {
            p.accent.opacity(0.65)
        } else {
            p.border
        })
        .bg(if selected {
            p.accent.opacity(0.08)
        } else {
            p.card
        })
        .when(enabled, |d| d.cursor_pointer().hover(|h| h.bg(p.hover)))
        .child(content)
}

fn compact_bar(label: &'static str, used: Option<f64>, resets_text: String, p: &Pal) -> Div {
    let color = match fill(used) {
        Fill::Green => p.success,
        Fill::Amber => p.warn,
        Fill::Red => p.danger,
    };
    let width = share(used.unwrap_or(0.) / 100.);
    div()
        .flex()
        .items_center()
        .gap(px(6.))
        .text_size(px(11.))
        .child(div().w(px(22.)).text_color(p.muted).child(label))
        .child(
            div().flex_1().h(px(5.)).rounded_full().bg(p.border).child(
                div()
                    .h_full()
                    .rounded_full()
                    .bg(color)
                    .w(relative(width))
                    .when(width > 0., |d| d.min_w(px(5.))),
            ),
        )
        .child(
            div()
                .w(px(30.))
                .flex()
                .justify_end()
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(if used.unwrap_or(0.) > 70. {
                    color
                } else {
                    p.text
                })
                .child(percent(used)),
        )
        .when(!resets_text.is_empty(), |d| {
            d.child(
                div()
                    .max_w(px(110.))
                    .truncate()
                    .text_color(p.muted)
                    .child(resets_text),
            )
        })
}

fn divider(p: &Pal) -> Div {
    div().h(px(1.)).w_full().bg(p.border)
}

impl Render for RuntimePopoverView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let p = pal(cx);
        let content = match self.subview {
            Subview::Main => div()
                .flex()
                .flex_col()
                .gap(px(12.))
                .child(self.model_section(&p, cx))
                .child(divider(&p))
                .child(self.account_section(&p, cx))
                .child(divider(&p))
                .child(self.target_section(&p, cx)),
            Subview::GlobalDefault => self.global_default_view(&p, cx),
        };

        div()
            .absolute()
            .inset_0()
            .flex()
            .justify_end()
            .items_start()
            .pt(px(50.))
            .pr(px(20.))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|_, _, _, cx| Self::close(cx)),
            )
            .child(
                div()
                    .id("runtime-popover")
                    .read_as(Role::Dialog, "Room runtime settings")
                    .track_focus(&self.focus)
                    .capture_action(cx.listener(|this, _: &Escape, _, cx| {
                        cx.stop_propagation();
                        match this.subview {
                            Subview::GlobalDefault => {
                                this.subview = Subview::Main;
                                cx.notify();
                            }
                            Subview::Main => Self::close(cx),
                        }
                    }))
                    .capture_action(cx.listener(|_, _: &ToggleRuntimePopover, _, cx| {
                        cx.stop_propagation();
                        Self::close(cx);
                    }))
                    .w(px(WIDTH))
                    .max_h(px(580.))
                    .overflow_y_scroll()
                    .p(px(14.))
                    .rounded(px(14.))
                    .border_1()
                    .border_color(p.border)
                    .bg(p.surface_raised)
                    .shadow_lg()
                    .occlude()
                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .child(content)
                    .test_support(),
            )
    }
}
