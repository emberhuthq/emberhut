//! The room's target picker overlay: chooses `Auto (…)` or pins a hut, folder on that hut
//! (chosen from recent folders or typed directly), and optional per-room worktree.

use emberhut_api::ids::{MachineId, RoomId};
use emberhut_api::room_target::{PinnedTarget, RoomTarget, RoomTargetChange, RoomTargetPage};
use gpui_kit::assets::IconName as AssetIcon;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::input::{Escape, Input, InputEvent, InputState};
use gpui_kit::component::{Disableable as _, Icon, IconName};
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, App, Div, Entity, EventEmitter, FocusHandle, Focusable, FontWeight, Role,
    TestSupportExt as _, Window, div, px,
};

use crate::store::Store;
use crate::ui::a11y::Accessible as _;
use crate::ui::palette::{Pal, pal};
use crate::ui::widgets::{dot, icon};

/// Emitted when the target picker should close.
pub(super) enum TargetPickerEvent {
    Close,
}

/// Modal card over the chat for choosing a room's execution target.
pub(crate) struct TargetPickerView {
    store: Entity<Store>,
    room: RoomId,
    selected_hut: Option<MachineId>,
    cwd: Entity<InputState>,
    worktree: bool,
    seeded: bool,
    focus: FocusHandle,
}

impl EventEmitter<TargetPickerEvent> for TargetPickerView {}

impl TargetPickerView {
    pub(crate) fn new(
        store: &Entity<Store>,
        room: RoomId,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> Self {
        let cwd = cx.new(|cx| InputState::new(window, cx).placeholder("~/repo"));
        let mut view = Self {
            store: store.clone(),
            room,
            selected_hut: None,
            cwd: cwd.clone(),
            worktree: false,
            seeded: false,
            focus: cx.focus_handle(),
        };
        if let Some(page) = store.read(cx).room_target_page(room).cloned() {
            view.seed_from_page(&page, window, cx);
        }
        store.update(cx, |store, cx| {
            store.load_room_target(room, cx);
        });
        cx.observe_in(store, window, |this, store, window, cx| {
            if !this.seeded
                && let Some(page) = store.read(cx).room_target_page(this.room).cloned()
            {
                this.seed_from_page(&page, window, cx);
            }
            cx.notify();
        })
        .detach();
        cx.subscribe_in(&cwd, window, |this, _, event: &InputEvent, _, cx| {
            if let InputEvent::PressEnter { .. } = event {
                this.apply_pinned(cx);
            } else if let InputEvent::Change = event {
                cx.notify();
            }
        })
        .detach();
        view
    }

    fn seed_from_page(
        &mut self,
        page: &RoomTargetPage,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.seeded = true;
        if let RoomTarget::Pinned(pinned) = &page.target {
            self.selected_hut = Some(pinned.machine.clone());
            self.worktree = pinned.worktree;
            self.cwd.update(cx, |input, cx| {
                input.set_value(pinned.cwd.clone(), window, cx);
            });
            let machine = pinned.machine.clone();
            self.store.update(cx, |store, cx| {
                store.load_hut_folders(machine, cx);
            });
        }
    }

    fn select_hut(&mut self, machine: MachineId, window: &mut Window, cx: &mut Context<'_, Self>) {
        self.selected_hut = Some(machine.clone());
        if self.cwd.read(cx).value().trim().is_empty() {
            self.cwd.update(cx, |input, cx| {
                input.set_value("~/".to_owned(), window, cx);
            });
        }
        self.store.update(cx, |store, cx| {
            store.load_hut_folders(machine, cx);
        });
        let focus = self.cwd.read(cx).focus_handle(cx);
        window.focus(&focus, cx);
        cx.notify();
    }

    fn choose_auto(&self, cx: &mut Context<'_, Self>) {
        let room = self.room;
        self.store.update(cx, |store, cx| {
            store.choose_room_target(
                room,
                RoomTargetChange {
                    target: Some(RoomTarget::Auto),
                    server_once: false,
                },
                cx,
            );
        });
        cx.emit(TargetPickerEvent::Close);
    }

    fn apply_pinned(&self, cx: &mut Context<'_, Self>) {
        let Some(machine) = self.selected_hut.clone() else {
            return;
        };
        let cwd = self.cwd.read(cx).value().trim().to_owned();
        if cwd.is_empty() {
            return;
        }
        let room = self.room;
        let worktree = self.worktree;
        self.store.update(cx, |store, cx| {
            store.choose_room_target(
                room,
                RoomTargetChange {
                    target: Some(RoomTarget::Pinned(PinnedTarget {
                        machine,
                        cwd,
                        worktree,
                    })),
                    server_once: false,
                },
                cx,
            );
        });
        cx.emit(TargetPickerEvent::Close);
    }

    fn header(p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        div()
            .flex()
            .items_center()
            .justify_between()
            .px(px(16.))
            .py(px(12.))
            .border_b_1()
            .border_color(p.border)
            .child(
                div()
                    .text_size(px(14.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .child("Execution target"),
            )
            .child(
                div()
                    .id("target-picker-close")
                    .button_named("Close")
                    .cursor_pointer()
                    .rounded(px(6.))
                    .p(px(4.))
                    .hover(|d| d.bg(p.hover))
                    .child(Icon::new(AssetIcon::X).size(px(14.)).text_color(p.muted))
                    .on_click(cx.listener(|_, _, _, cx| cx.emit(TargetPickerEvent::Close)))
                    .test_support(),
            )
    }

    fn pinnable_body(&self, page: &RoomTargetPage, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        let is_auto = page.target == RoomTarget::Auto && self.selected_hut.is_none();
        let auto_label = if page.current.own {
            "Auto (Server)".to_owned()
        } else {
            format!("Auto ({})", page.current.label)
        };
        let auto_row = div()
            .id("target-auto")
            .button_named(auto_label.clone())
            .flex()
            .items_center()
            .justify_between()
            .px(px(10.))
            .py(px(8.))
            .rounded(px(8.))
            .cursor_pointer()
            .hover(|d| d.bg(p.hover))
            .child(div().text_size(px(13.)).child(auto_label))
            .when(is_auto, |d| d.child(icon(IconName::Check, p.accent, 14.)))
            .on_click(cx.listener(|this, _, _, cx| this.choose_auto(cx)))
            .test_support();

        let huts_list = self.huts_section(page, p, cx);
        let folder_block = self
            .selected_hut
            .as_ref()
            .map(|machine| self.folder_section(machine, p, cx));

        div()
            .flex()
            .flex_col()
            .gap(px(10.))
            .p(px(16.))
            .child(auto_row)
            .child(huts_list)
            .children(folder_block)
    }

    fn huts_section(&self, page: &RoomTargetPage, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        let rows: Vec<AnyElement> = page
            .huts
            .iter()
            .enumerate()
            .map(|(ix, hut)| {
                let selected = self.selected_hut.as_ref() == Some(&hut.machine);
                let machine = hut.machine.clone();
                let status_color = if hut.online { p.success } else { p.warn };
                div()
                    .id(("target-hut", ix))
                    .button_named(hut.label.clone())
                    .flex()
                    .items_center()
                    .justify_between()
                    .px(px(10.))
                    .py(px(7.))
                    .rounded(px(8.))
                    .cursor_pointer()
                    .when(selected, |d| d.bg(p.hover))
                    .hover(|d| d.bg(p.hover))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(8.))
                            .child(dot(status_color, 7.))
                            .child(div().text_size(px(13.)).child(hut.label.clone()))
                            .when(!hut.online, |d| {
                                d.child(
                                    div()
                                        .text_size(px(11.5))
                                        .text_color(p.warn)
                                        .child("offline"),
                                )
                            }),
                    )
                    .when(selected, |d| d.child(icon(IconName::Check, p.accent, 14.)))
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.select_hut(machine.clone(), window, cx);
                    }))
                    .test_support()
                    .into_any_element()
            })
            .collect();
        div()
            .flex()
            .flex_col()
            .gap(px(4.))
            .child(
                div()
                    .px(px(4.))
                    .text_size(px(11.5))
                    .text_color(p.faint)
                    .child("Huts"),
            )
            .when(rows.is_empty(), |d| {
                d.child(
                    div()
                        .px(px(10.))
                        .py(px(6.))
                        .text_size(px(12.5))
                        .text_color(p.muted)
                        .child("No huts connected yet."),
                )
            })
            .children(rows)
    }

    fn folder_section(&self, machine: &MachineId, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        let folders = self.store.read(cx).hut_folders(machine.as_str()).to_vec();
        let can_pin = !self.cwd.read(cx).value().trim().is_empty();
        let suggestions: Vec<AnyElement> = folders
            .into_iter()
            .take(5)
            .enumerate()
            .map(|(ix, path)| {
                let picked = path.clone();
                div()
                    .id(("target-folder", ix))
                    .button_named(path.clone())
                    .px(px(8.))
                    .py(px(3.))
                    .rounded(px(8.))
                    .border_1()
                    .border_color(p.border)
                    .text_size(px(11.5))
                    .text_color(p.muted)
                    .cursor_pointer()
                    .hover(|d| d.bg(p.hover))
                    .child(path)
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.cwd.update(cx, |input, cx| {
                            input.set_value(picked.clone(), window, cx);
                        });
                        cx.notify();
                    }))
                    .test_support()
                    .into_any_element()
            })
            .collect();

        div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .pt(px(4.))
            .border_t_1()
            .border_color(p.border)
            .child(
                div()
                    .text_size(px(11.5))
                    .text_color(p.faint)
                    .child("Folder on hut"),
            )
            .child(Input::new(&self.cwd))
            .when(!suggestions.is_empty(), |d| {
                d.child(div().flex().flex_wrap().gap(px(6.)).children(suggestions))
            })
            .child(
                div()
                    .id("target-worktree")
                    .button_named("Use its own git worktree")
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .py(px(4.))
                    .cursor_pointer()
                    .child(
                        Icon::new(AssetIcon::GitBranch)
                            .size(px(13.))
                            .text_color(if self.worktree { p.accent } else { p.muted }),
                    )
                    .child(
                        div()
                            .flex_1()
                            .text_size(px(12.5))
                            .child("Use its own git worktree"),
                    )
                    .when(self.worktree, |d| {
                        d.child(icon(IconName::Check, p.accent, 14.))
                    })
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.worktree = !this.worktree;
                        cx.notify();
                    }))
                    .test_support(),
            )
            .child(
                div()
                    .flex()
                    .justify_end()
                    .gap(px(8.))
                    .pt(px(4.))
                    .child(
                        Button::new("target-cancel")
                            .ghost()
                            .label("Cancel")
                            .on_click(cx.listener(|_, _, _, cx| cx.emit(TargetPickerEvent::Close))),
                    )
                    .child(
                        Button::new("target-save")
                            .primary()
                            .label("Pin here")
                            .disabled(!can_pin)
                            .on_click(cx.listener(|this, _, _, cx| this.apply_pinned(cx))),
                    ),
            )
    }
}

impl Focusable for TargetPickerView {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl Render for TargetPickerView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let p = pal(cx);
        let store = self.store.read(cx);
        let page = store.room_target_page(self.room).cloned();
        let problem = store.room_target_problem().map(str::to_owned);
        let body = match page {
            None => div()
                .p(px(16.))
                .text_size(px(13.))
                .text_color(p.muted)
                .child("Reading execution targets…"),
            Some(page) if !page.pinnable => div()
                .flex()
                .flex_col()
                .gap(px(10.))
                .p(px(16.))
                .child(
                    div().text_size(px(13.)).text_color(p.muted).child(
                        page.why
                            .unwrap_or_else(|| "This room stays on the server.".to_owned()),
                    ),
                )
                .child(
                    div().flex().justify_end().child(
                        Button::new("target-done")
                            .primary()
                            .label("OK")
                            .on_click(cx.listener(|_, _, _, cx| cx.emit(TargetPickerEvent::Close))),
                    ),
                ),
            Some(page) => self.pinnable_body(&page, &p, cx),
        };

        div()
            .absolute()
            .inset_0()
            .flex()
            .justify_center()
            .items_start()
            .pt(px(64.))
            .bg(gpui_kit::black().opacity(0.14))
            .occlude()
            .on_mouse_down(
                gpui_kit::MouseButton::Left,
                cx.listener(|_, _, _, cx| cx.emit(TargetPickerEvent::Close)),
            )
            .child(
                div()
                    .id("target-picker")
                    .read_as(Role::Dialog, "Execution target")
                    .track_focus(&self.focus)
                    .capture_action(cx.listener(|_, _: &Escape, _, cx| {
                        cx.stop_propagation();
                        cx.emit(TargetPickerEvent::Close);
                    }))
                    .w(px(380.))
                    .flex()
                    .flex_col()
                    .rounded(px(16.))
                    .border_1()
                    .border_color(p.border)
                    .bg(p.surface_raised)
                    .shadow_lg()
                    .occlude()
                    .on_mouse_down(gpui_kit::MouseButton::Left, |_, _, cx| {
                        cx.stop_propagation();
                    })
                    .child(Self::header(&p, cx))
                    .when_some(problem, |d, msg| {
                        d.child(
                            div()
                                .px(px(16.))
                                .pt(px(10.))
                                .text_size(px(12.))
                                .text_color(p.danger)
                                .child(msg),
                        )
                    })
                    .child(body)
                    .test_support(),
            )
    }
}
