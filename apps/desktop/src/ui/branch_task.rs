//! "Branch as task" modal sheet: branches any room message into a tracked task and anchored
//! task thread, inheriting the parent room's model and execution target.

use emberhut_api::ids::{MessageId, RoomId};
use emberhut_api::task_thread::BranchTaskRequest;
use gpui_kit::component::Sizable as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::input::{Escape, Input, InputEvent, InputState, Textarea, TextareaState};
use gpui_kit::component::switch::Switch;
use gpui_kit::prelude::*;
use gpui_kit::{Action, Div, Entity, EventEmitter, FocusHandle, FontWeight, Role, Window, div, px};

use super::a11y::Accessible as _;
use super::palette::{Pal, pal};
use super::window::MainWindow;
use crate::store::Store;

const WIDTH: f32 = 520.;
const TOP: f32 = 70.;

/// Opens the "Branch as task" modal for `message`.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = tasks, no_json)]
pub(crate) struct BranchAsTask {
    /// Source message id to anchor on.
    pub(crate) message: MessageId,
    /// Excerpt used to prefill the proposed task title.
    pub(crate) excerpt: String,
}

/// Outcome emitted by [`BranchTaskView`] to its host window.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum BranchEvent {
    /// Dismissed without creating a task.
    Close,
    /// Task and anchored thread `room` were created; switch into it.
    Branched(RoomId),
}

/// Modal card prompting for title, optional extra instructions, and immediate worker start.
pub(crate) struct BranchTaskView {
    store: Entity<Store>,
    message: MessageId,
    title: Entity<InputState>,
    brief: Entity<TextareaState>,
    start: bool,
    focus: FocusHandle,
    busy: bool,
    problem: Option<String>,
}

impl EventEmitter<BranchEvent> for BranchTaskView {}

impl BranchTaskView {
    /// Builds the sheet prefilled from `excerpt`.
    pub(crate) fn new(
        store: Entity<Store>,
        message: MessageId,
        excerpt: &str,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> Self {
        let initial = Store::branch_title_from_text(excerpt);
        let title = cx.new(|cx| {
            let mut state = InputState::new(window, cx).placeholder("Task title");
            state.set_value(initial, window, cx);
            state
        });
        let brief = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(2, 5)
                .placeholder("Extra instructions (optional)")
        });
        title.update(cx, |input, cx| input.focus(window, cx));
        cx.subscribe_in(&title, window, |this, _, event: &InputEvent, _, cx| {
            if let InputEvent::PressEnter { .. } = event {
                this.submit(cx);
            }
        })
        .detach();
        Self {
            store,
            message,
            title,
            brief,
            start: true,
            focus: cx.focus_handle(),
            busy: false,
            problem: None,
        }
    }

    fn submit(&mut self, cx: &mut Context<'_, Self>) {
        if self.busy {
            return;
        }
        let title = self.title.read(cx).value().trim().to_owned();
        if title.is_empty() {
            self.problem = Some("Give the task a title.".to_owned());
            cx.notify();
            return;
        }
        let brief = self.brief.read(cx).value().trim().to_owned();
        let request = BranchTaskRequest {
            title: Some(title),
            brief: (!brief.is_empty()).then_some(brief),
            model: None,
            target: None,
            start: self.start,
        };
        self.busy = true;
        self.problem = None;
        let message = self.message;
        let task = self
            .store
            .update(cx, |store, cx| store.branch_message(message, request, cx));
        cx.spawn(async move |this, cx| {
            let result = task.await;
            this.update(cx, |this, cx| {
                this.busy = false;
                match result {
                    Ok(reply) => cx.emit(BranchEvent::Branched(reply.room)),
                    Err(problem) => this.problem = Some(problem),
                }
                cx.notify();
            })
            .inspect_err(|error| log::debug!("branch dialog closed: {error}"))
            .ok();
        })
        .detach();
        cx.notify();
    }

    fn form(&self, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        div()
            .flex()
            .flex_col()
            .gap(px(12.))
            .p(px(16.))
            .child(
                div()
                    .text_size(px(15.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .child("Branch as task"),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(4.))
                    .child(div().text_size(px(12.)).text_color(p.muted).child("Title"))
                    .child(Input::new(&self.title)),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(4.))
                    .child(
                        div()
                            .text_size(px(12.))
                            .text_color(p.muted)
                            .child("Brief / extra context"),
                    )
                    .child(Textarea::new(&self.brief)),
            )
            .child(
                Switch::new("branch-start-worker")
                    .small()
                    .label("Start worker immediately")
                    .checked(self.start)
                    .on_click(cx.listener(|this, on, _, cx| {
                        this.start = *on;
                        cx.notify();
                    })),
            )
            .when_some(self.problem.clone(), |d, problem| {
                d.child(
                    div()
                        .id("branch-task-problem")
                        .announced(problem.clone())
                        .text_size(px(12.))
                        .text_color(p.danger)
                        .child(problem),
                )
            })
            .child(
                div()
                    .flex()
                    .justify_end()
                    .gap(px(8.))
                    .child(
                        Button::new("branch-cancel")
                            .label("Cancel")
                            .ghost()
                            .on_click(cx.listener(|_, _, _, cx| cx.emit(BranchEvent::Close))),
                    )
                    .child(
                        Button::new("branch-submit")
                            .label(if self.busy {
                                "Branching\u{2026}"
                            } else {
                                "Branch as task"
                            })
                            .primary()
                            .on_click(cx.listener(|this, _, _, cx| this.submit(cx))),
                    ),
            )
    }
}

impl Render for BranchTaskView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let p = pal(cx);
        div()
            .absolute()
            .inset_0()
            .flex()
            .justify_center()
            .bg(gpui_kit::black().opacity(0.12))
            .occlude()
            .on_mouse_down(
                gpui_kit::MouseButton::Left,
                cx.listener(|_, _, _, cx| cx.emit(BranchEvent::Close)),
            )
            .child(
                div()
                    .id("branch-as-task-dialog")
                    .read_as(Role::Dialog, "Branch as task")
                    .track_focus(&self.focus)
                    .key_context("BranchTask")
                    .capture_action(cx.listener(|_, _: &Escape, _, cx| {
                        cx.stop_propagation();
                        cx.emit(BranchEvent::Close);
                    }))
                    .mt(px(TOP))
                    .w(px(WIDTH))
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
                    .child(self.form(&p, cx)),
            )
    }
}

impl MainWindow {
    /// Opens the "Branch as task" sheet over `self` for `action`.
    pub(super) fn open_branch_sheet(
        &mut self,
        action: &BranchAsTask,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let view = cx.new(|cx| {
            BranchTaskView::new(
                self.store.clone(),
                action.message,
                &action.excerpt,
                window,
                cx,
            )
        });
        cx.subscribe_in(&view, window, |this, _, event, window, cx| {
            this.branch_sheet = None;
            if let BranchEvent::Branched(room) = *event {
                this.open(crate::store::Page::Room(room), window, cx);
            } else {
                this.keep_focus(window, cx);
            }
            cx.notify();
        })
        .detach();
        self.branch_sheet = Some(view);
        cx.notify();
    }
}
