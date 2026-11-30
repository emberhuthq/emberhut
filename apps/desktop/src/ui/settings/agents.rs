//! Settings -> Agents: inspect configured agents, edit personas, manage external approvers,
//! assign single or multi-approver policies per action kind, and configure verified per-agent
//! trusted requesters.

use emberhut_api::agents::{
    Agent, AgentPage, Approver, ApproverChange, ChannelKind, Policy, TrustedRequester,
};
use emberhut_api::ids::{ApproverId, ConfiguredAgentId};
use emberhut_api::patch::Patch;
use gpui_kit::assets::IconName;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::component::switch::Switch;
use gpui_kit::component::{Disableable as _, Sizable as _};
use gpui_kit::prelude::*;
use gpui_kit::{AnyElement, Div, ElementId, Entity, FontWeight, Window, div, px};

use super::parts::{note, page_body, problem_line, section, tag};
use crate::prose::direction;
use crate::store::Store;
use crate::store::approvals::words::kind_name;
use crate::store::settings::agents::{
    AgentsSettings, CONFIGURABLE_KINDS, FIXED_CORE_KINDS, PolicyTarget, policy_target,
    remove_agent_requester, requesters_for_agent, toggle_policy_approver, upsert_agent_requester,
    with_policy_mode,
};
use crate::ui::palette::{Pal, pal};

#[derive(Clone, Debug, PartialEq, Eq)]
enum ApproverForm {
    New,
    Edit(ApproverId),
}

/// The Settings -> Agents page.
pub(crate) struct AgentsPane {
    store: Entity<Store>,
    synced: Option<(ConfiguredAgentId, Option<String>, bool, Vec<Policy>)>,
    persona: Entity<InputState>,
    draft_enabled: bool,
    draft_policies: Vec<Policy>,
    approver_form: Option<ApproverForm>,
    approver_id: Entity<InputState>,
    approver_name: Entity<InputState>,
    approver_workspace: Entity<InputState>,
    approver_user: Entity<InputState>,
    approver_link: bool,
    requester_form_open: bool,
    requester_label: Entity<InputState>,
    requester_kind: ChannelKind,
    requester_workspace: Entity<InputState>,
    requester_user: Entity<InputState>,
}

impl AgentsPane {
    /// Creates the Agents settings view backed by `store`.
    pub(crate) fn new(
        store: Entity<Store>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> Self {
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        Self {
            store,
            synced: None,
            persona: cx
                .new(|cx| InputState::new(window, cx).placeholder("Agent persona / system prompt")),
            draft_enabled: true,
            draft_policies: Vec::new(),
            approver_form: None,
            approver_id: cx
                .new(|cx| InputState::new(window, cx).placeholder("Id (e.g. finance-lead)")),
            approver_name: cx.new(|cx| InputState::new(window, cx).placeholder("Display name")),
            approver_workspace: cx
                .new(|cx| InputState::new(window, cx).placeholder("Slack workspace id (optional)")),
            approver_user: cx
                .new(|cx| InputState::new(window, cx).placeholder("Slack user id (optional)")),
            approver_link: true,
            requester_form_open: false,
            requester_label: cx.new(|cx| InputState::new(window, cx).placeholder("Display label")),
            requester_kind: ChannelKind::Slack,
            requester_workspace: cx
                .new(|cx| InputState::new(window, cx).placeholder("Workspace id (for Slack)")),
            requester_user: cx
                .new(|cx| InputState::new(window, cx).placeholder("Verified channel user id")),
        }
    }

    fn sync(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let Some(page) = self.store.read(cx).agents_settings().selected_page.clone() else {
            return;
        };
        let key = (
            page.agent.id.clone(),
            page.agent.persona.clone(),
            page.agent.enabled,
            page.policies.clone(),
        );
        if self.synced.as_ref() == Some(&key) {
            return;
        }
        let persona_text = page.agent.persona.clone().unwrap_or_default();
        self.persona
            .update(cx, |input, cx| input.set_value(persona_text, window, cx));
        self.draft_enabled = page.agent.enabled;
        self.draft_policies.clone_from(&page.policies);
        self.synced = Some(key);
    }

    fn start_new_approver(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        self.approver_form = Some(ApproverForm::New);
        self.approver_link = true;
        for field in [
            &self.approver_id,
            &self.approver_name,
            &self.approver_workspace,
            &self.approver_user,
        ] {
            field.update(cx, |input, cx| input.set_value("", window, cx));
        }
        cx.notify();
    }

    fn start_edit_approver(
        &mut self,
        approver: &Approver,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.approver_form = Some(ApproverForm::Edit(approver.id.clone()));
        self.approver_link = approver.link;
        let id = approver.id.as_str().to_owned();
        let name = approver.name.clone();
        let ws = approver.slack_workspace.clone().unwrap_or_default();
        let user = approver.slack_user.clone().unwrap_or_default();
        self.approver_id
            .update(cx, |input, cx| input.set_value(id, window, cx));
        self.approver_name
            .update(cx, |input, cx| input.set_value(name, window, cx));
        self.approver_workspace
            .update(cx, |input, cx| input.set_value(ws, window, cx));
        self.approver_user
            .update(cx, |input, cx| input.set_value(user, window, cx));
        cx.notify();
    }

    fn save_approver(&mut self, cx: &mut Context<'_, Self>) {
        let name = self.approver_name.read(cx).value().trim().to_owned();
        let workspace = opt_trimmed(self.approver_workspace.read(cx).value().as_ref());
        let user = opt_trimmed(self.approver_user.read(cx).value().as_ref());
        let link = self.approver_link;
        match self.approver_form.take() {
            Some(ApproverForm::New) => {
                let raw_id = self.approver_id.read(cx).value().trim().to_owned();
                let approver = Approver {
                    id: ApproverId::new(raw_id),
                    name,
                    slack_workspace: workspace,
                    slack_user: user,
                    webhook_url: None,
                    webhook_secret: None,
                    link,
                };
                self.store
                    .update(cx, |store, cx| store.create_approver(approver, cx));
            }
            Some(ApproverForm::Edit(id)) => {
                let change = ApproverChange {
                    name: (!name.is_empty()).then_some(name),
                    slack_workspace: opt_to_patch(workspace),
                    slack_user: opt_to_patch(user),
                    link: Some(link),
                    ..ApproverChange::default()
                };
                self.store
                    .update(cx, |store, cx| store.update_approver(id, change, cx));
            }
            None => {}
        }
        cx.notify();
    }

    fn save_requester(
        &mut self,
        agent: &ConfiguredAgentId,
        all: &[TrustedRequester],
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let label = self.requester_label.read(cx).value().trim().to_owned();
        let ws = opt_trimmed(self.requester_workspace.read(cx).value().as_ref());
        let user = self.requester_user.read(cx).value().trim().to_owned();
        let updated =
            upsert_agent_requester(all, agent, &label, self.requester_kind.clone(), ws, &user);
        self.requester_form_open = false;
        for field in [
            &self.requester_label,
            &self.requester_workspace,
            &self.requester_user,
        ] {
            field.update(cx, |input, cx| input.set_value("", window, cx));
        }
        self.store
            .update(cx, |store, cx| store.save_trusted_requesters(updated, cx));
    }

    fn agents_section(&self, state: &AgentsSettings, p: &Pal, cx: &mut Context<'_, Self>) -> Div {
        if state.agents.is_empty() {
            let line = if state.loading {
                "Loading agents…"
            } else {
                "No agents configured yet."
            };
            return section(
                p,
                "Agents",
                None,
                vec![note(p, line).into_any_element()],
                None,
            );
        }
        let pills = div().flex().flex_wrap().gap(px(6.)).children(
            state
                .agents
                .iter()
                .map(|agent| Self::agent_chip(agent, state.selected.as_ref(), cx)),
        );
        let mut rows = vec![pills.into_any_element()];
        if let Some(page) = &state.selected_page {
            rows.push(self.selected_agent_editor(page, state.saving, p, cx));
        }
        section(p, "Agents", Some(state.agents.len()), rows, None)
    }

    fn agent_chip(
        agent: &Agent,
        selected: Option<&ConfiguredAgentId>,
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        let active = selected == Some(&agent.id);
        let suffix = if !agent.enabled {
            " (Off)"
        } else if agent.is_main() {
            " (default)"
        } else {
            ""
        };
        let label = format!("{}{suffix}", direction::marked(&agent.name));
        let id = agent.id.clone();
        let btn = Button::new(ElementId::Name(format!("agent-select-{}", agent.id).into()))
            .small()
            .label(label);
        let btn = if active { btn.primary() } else { btn.outline() };
        btn.on_click(cx.listener(move |this, _, _, cx| {
            let id = id.clone();
            this.store
                .update(cx, |store, cx| store.select_agent_settings(id, cx));
        }))
        .into_any_element()
    }

    fn selected_agent_editor(
        &self,
        page: &AgentPage,
        saving: bool,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        let agent = &page.agent;
        let head = div()
            .flex()
            .items_center()
            .justify_between()
            .gap(px(8.))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(2.))
                    .child(
                        div()
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_size(px(13.))
                            .child(direction::marked(&agent.name)),
                    )
                    .child(note(
                        p,
                        format!(
                            "Works for {} · id {}",
                            direction::marked(&agent.principal),
                            agent.id
                        ),
                    )),
            );
        if agent.is_main() {
            return div()
                .flex()
                .flex_col()
                .gap(px(8.))
                .child(head)
                .child(note(
                    p,
                    "The default agent keeps its own system persona, owner-only policies, and full tool access.",
                ))
                .into_any_element();
        }
        let agent_id = agent.id.clone();
        div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(head)
            .child(
                Switch::new(ElementId::Name(format!("agent-enabled-{agent_id}").into()))
                    .checked(self.draft_enabled)
                    .label("Enabled")
                    .on_click(cx.listener(|this, on, _, cx| {
                        this.draft_enabled = *on;
                        cx.notify();
                    })),
            )
            .child(note(p, "Persona"))
            .child(Input::new(&self.persona))
            .child(
                div().flex().justify_end().child(
                    Button::new("agent-save-details")
                        .small()
                        .primary()
                        .label("Save agent")
                        .disabled(saving)
                        .on_click(cx.listener(move |this, _, _, cx| {
                            let persona = this.persona.read(cx).value().to_string();
                            let enabled = this.draft_enabled;
                            let id = agent_id.clone();
                            this.store.update(cx, |store, cx| {
                                store.save_agent_details(id, Some(persona), enabled, cx);
                            });
                        })),
                ),
            )
            .into_any_element()
    }

    fn policies_section(
        &self,
        page: &AgentPage,
        approvers: &[Approver],
        saving: bool,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> Div {
        let mut rows: Vec<AnyElement> = FIXED_CORE_KINDS
            .iter()
            .map(|kind| {
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap(px(8.))
                    .child(div().text_size(px(13.)).child(kind_name(kind)))
                    .child(tag("You (fixed core)", p.warn))
                    .into_any_element()
            })
            .collect();
        if !page.agent.is_main() {
            for kind in &CONFIGURABLE_KINDS {
                rows.push(self.policy_row(kind, approvers, p, cx));
            }
            let id = page.agent.id.clone();
            rows.push(
                div()
                    .flex()
                    .justify_end()
                    .child(
                        Button::new("agent-save-policies")
                            .small()
                            .primary()
                            .label("Save policies")
                            .disabled(saving)
                            .on_click(cx.listener(move |this, _, _, cx| {
                                let id = id.clone();
                                let policies = this.draft_policies.clone();
                                this.store.update(cx, |store, cx| {
                                    store.save_agent_policies(id, policies, cx);
                                });
                            })),
                    )
                    .into_any_element(),
            );
        }
        section(
            p,
            "Approval policies",
            None,
            rows,
            Some("Fixed-core actions (payments, secrets, credentials, account security, acting as owner) always wait on you. Pick You, None, or one or more external approvers for each other kind.".to_owned()),
        )
    }

    fn policy_row(
        &self,
        kind: &emberhut_api::approvals::ActionKind,
        approvers: &[Approver],
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        let target = policy_target(&self.draft_policies, kind);
        let is_owner = target == PolicyTarget::Owner;
        let is_none = target == PolicyTarget::None;
        let selected_externals = match &target {
            PolicyTarget::External(ids) => ids.as_slice(),
            _ => &[],
        };
        let summary = match &target {
            PolicyTarget::Owner => "You".to_owned(),
            PolicyTarget::None => "No approval".to_owned(),
            PolicyTarget::External(ids) if ids.len() == 1 => format!("Approver: {}", ids[0]),
            PolicyTarget::External(ids) => format!("Any of {} approvers", ids.len()),
        };
        let mut choices = div().flex().flex_wrap().gap(px(6.));
        let k_owner = kind.clone();
        let owner_btn = Button::new(ElementId::Name(format!("policy-{kind}-owner").into()))
            .small()
            .label("You");
        let owner_btn = if is_owner {
            owner_btn.primary()
        } else {
            owner_btn.outline()
        };
        choices = choices.child(owner_btn.on_click(cx.listener(move |this, _, _, cx| {
            this.draft_policies =
                with_policy_mode(&this.draft_policies, &k_owner, &PolicyTarget::Owner);
            cx.notify();
        })));
        let k_none = kind.clone();
        let none_btn = Button::new(ElementId::Name(format!("policy-{kind}-none").into()))
            .small()
            .label("None");
        let none_btn = if is_none {
            none_btn.primary()
        } else {
            none_btn.outline()
        };
        choices = choices.child(none_btn.on_click(cx.listener(move |this, _, _, cx| {
            this.draft_policies =
                with_policy_mode(&this.draft_policies, &k_none, &PolicyTarget::None);
            cx.notify();
        })));
        for approver in approvers {
            let app_id = approver.id.as_str().to_owned();
            let picked = selected_externals.iter().any(|id| id == &app_id);
            let k_app = kind.clone();
            let id_copy = app_id.clone();
            let chip = Button::new(ElementId::Name(format!("policy-{kind}-{app_id}").into()))
                .small()
                .label(direction::marked(&approver.name));
            let chip = if picked {
                chip.primary()
            } else {
                chip.outline()
            };
            choices = choices.child(chip.on_click(cx.listener(move |this, _, _, cx| {
                this.draft_policies =
                    toggle_policy_approver(&this.draft_policies, &k_app, &id_copy);
                cx.notify();
            })));
        }
        div()
            .flex()
            .flex_col()
            .gap(px(6.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .text_size(px(13.))
                            .font_weight(FontWeight::MEDIUM)
                            .child(kind_name(kind)),
                    )
                    .child(note(p, summary)),
            )
            .child(choices)
            .into_any_element()
    }

    fn approvers_section(
        &self,
        state: &AgentsSettings,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> Div {
        let mut rows: Vec<AnyElement> = state
            .approvers
            .iter()
            .map(|approver| Self::approver_row(approver, state.saving, p, cx))
            .collect();
        if rows.is_empty() {
            rows.push(note(p, "No external approvers configured yet.").into_any_element());
        }
        if let Some(form) = &self.approver_form {
            rows.push(self.approver_editor(form, state.saving, p, cx));
        } else {
            rows.push(
                div()
                    .child(
                        Button::new("approver-add")
                            .small()
                            .outline()
                            .icon(IconName::Plus)
                            .label("Add external approver")
                            .on_click(cx.listener(|this, _, window, cx| {
                                this.start_new_approver(window, cx);
                            })),
                    )
                    .into_any_element(),
            );
        }
        section(
            p,
            "External approvers",
            Some(state.approvers.len()),
            rows,
            None,
        )
    }

    fn approver_row(
        approver: &Approver,
        saving: bool,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        let detail = match (&approver.slack_workspace, &approver.slack_user) {
            (Some(ws), Some(user)) => format!("{} · Slack {ws} / {user}", approver.id),
            _ if approver.link => format!("{} · signed approval links", approver.id),
            _ => approver.id.as_str().to_owned(),
        };
        let copy = approver.clone();
        let del_id = approver.id.clone();
        div()
            .flex()
            .items_center()
            .justify_between()
            .gap(px(8.))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(2.))
                    .child(
                        div()
                            .text_size(px(13.))
                            .font_weight(FontWeight::MEDIUM)
                            .child(direction::marked(&approver.name)),
                    )
                    .child(note(p, detail)),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .child(
                        Button::new(ElementId::Name(
                            format!("approver-edit-{}", approver.id).into(),
                        ))
                        .small()
                        .outline()
                        .label("Edit")
                        .disabled(saving)
                        .on_click(cx.listener(
                            move |this, _, window, cx| {
                                this.start_edit_approver(&copy, window, cx);
                            },
                        )),
                    )
                    .child(
                        Button::new(ElementId::Name(
                            format!("approver-delete-{}", approver.id).into(),
                        ))
                        .small()
                        .ghost()
                        .danger()
                        .label("Remove")
                        .disabled(saving)
                        .on_click(cx.listener(move |this, _, _, cx| {
                            let id = del_id.clone();
                            this.store
                                .update(cx, |store, cx| store.delete_approver(id, cx));
                        })),
                    ),
            )
            .into_any_element()
    }

    fn approver_editor(
        &self,
        form: &ApproverForm,
        saving: bool,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        let is_new = *form == ApproverForm::New;
        div()
            .flex()
            .flex_col()
            .gap(px(6.))
            .child(note(
                p,
                if is_new {
                    "New external approver"
                } else {
                    "Edit external approver"
                },
            ))
            .when(is_new, |d| d.child(Input::new(&self.approver_id)))
            .child(Input::new(&self.approver_name))
            .child(Input::new(&self.approver_workspace))
            .child(Input::new(&self.approver_user))
            .child(
                Switch::new("approver-link-switch")
                    .checked(self.approver_link)
                    .label("Allow signed approval links")
                    .on_click(cx.listener(|this, on, _, cx| {
                        this.approver_link = *on;
                        cx.notify();
                    })),
            )
            .child(
                div()
                    .flex()
                    .justify_end()
                    .gap(px(6.))
                    .child(
                        Button::new("approver-cancel")
                            .small()
                            .ghost()
                            .label("Cancel")
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.approver_form = None;
                                cx.notify();
                            })),
                    )
                    .child(
                        Button::new("approver-save")
                            .small()
                            .primary()
                            .label("Save approver")
                            .disabled(saving)
                            .on_click(cx.listener(|this, _, _, cx| this.save_approver(cx))),
                    ),
            )
            .into_any_element()
    }

    fn requesters_section(
        &self,
        agent: &Agent,
        all: &[TrustedRequester],
        saving: bool,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> Div {
        let scoped = requesters_for_agent(all, &agent.id);
        let mut rows: Vec<AnyElement> = scoped
            .iter()
            .enumerate()
            .map(|(i, row)| Self::requester_row(i, row, all, saving, p, cx))
            .collect();
        if rows.is_empty() {
            rows.push(
                note(p, "No verified trusted requesters bound to this agent yet.")
                    .into_any_element(),
            );
        }
        if self.requester_form_open {
            rows.push(self.requester_editor(&agent.id, all, saving, p, cx));
        } else {
            rows.push(
                div()
                    .child(
                        Button::new("requester-add")
                            .small()
                            .outline()
                            .icon(IconName::Plus)
                            .label("Add verified trusted requester")
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.requester_form_open = true;
                                cx.notify();
                            })),
                    )
                    .into_any_element(),
            );
        }
        section(
            p,
            "Verified trusted requesters",
            Some(scoped.len()),
            rows,
            Some("Matched only against server-verified inbound sender identities (never spoofable display names). Fixed-core actions still require your own approval.".to_owned()),
        )
    }

    fn requester_row(
        index: usize,
        row: &TrustedRequester,
        all: &[TrustedRequester],
        saving: bool,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        let identity = match (&row.channel_kind, &row.workspace, &row.user) {
            (Some(kind), Some(ws), Some(user)) => format!("{} · {ws} / {user}", kind.as_str()),
            (Some(kind), None, Some(user)) => format!("{} · {user}", kind.as_str()),
            _ => "Legacy display-name match".to_owned(),
        };
        let updated = remove_agent_requester(all, row);
        div()
            .flex()
            .items_center()
            .justify_between()
            .gap(px(8.))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(2.))
                    .child(
                        div()
                            .text_size(px(13.))
                            .font_weight(FontWeight::MEDIUM)
                            .child(direction::marked(&row.requester)),
                    )
                    .child(note(p, identity)),
            )
            .child(
                Button::new(ElementId::Name(format!("requester-remove-{index}").into()))
                    .small()
                    .ghost()
                    .danger()
                    .label("Remove")
                    .disabled(saving)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        let next = updated.clone();
                        this.store.update(cx, |store, cx| {
                            store.save_trusted_requesters(next, cx);
                        });
                    })),
            )
            .into_any_element()
    }

    fn requester_editor(
        &self,
        agent: &ConfiguredAgentId,
        all: &[TrustedRequester],
        saving: bool,
        p: &Pal,
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        let kinds = [
            ("Slack", ChannelKind::Slack),
            ("WhatsApp", ChannelKind::WhatsApp),
            ("App", ChannelKind::App),
        ];
        let picker = div()
            .flex()
            .gap(px(6.))
            .children(kinds.into_iter().map(|(label, kind)| {
                let active = self.requester_kind == kind;
                let k_click = kind.clone();
                let btn = Button::new(ElementId::Name(
                    format!("req-kind-{}", kind.as_str()).into(),
                ))
                .small()
                .label(label);
                let btn = if active { btn.primary() } else { btn.outline() };
                btn.on_click(cx.listener(move |this, _, _, cx| {
                    this.requester_kind = k_click.clone();
                    cx.notify();
                }))
            }));
        let agent = agent.clone();
        let all = all.to_vec();
        div()
            .flex()
            .flex_col()
            .gap(px(6.))
            .child(note(p, "New verified trusted requester"))
            .child(picker)
            .child(Input::new(&self.requester_label))
            .when(self.requester_kind == ChannelKind::Slack, |d| {
                d.child(Input::new(&self.requester_workspace))
            })
            .child(Input::new(&self.requester_user))
            .child(
                div()
                    .flex()
                    .justify_end()
                    .gap(px(6.))
                    .child(
                        Button::new("requester-cancel")
                            .small()
                            .ghost()
                            .label("Cancel")
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.requester_form_open = false;
                                cx.notify();
                            })),
                    )
                    .child(
                        Button::new("requester-save")
                            .small()
                            .primary()
                            .label("Add requester")
                            .disabled(saving)
                            .on_click(cx.listener(move |this, _, window, cx| {
                                this.save_requester(&agent, &all, window, cx);
                            })),
                    ),
            )
            .into_any_element()
    }
}

impl Render for AgentsPane {
    fn render(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        self.sync(window, cx);
        let p = pal(cx);
        let state = self.store.read(cx).agents_settings().clone();
        let problem = state.problem.clone();
        let mut content = div()
            .flex()
            .flex_col()
            .gap(px(18.))
            .children(problem.map(|msg| problem_line(&p, msg)))
            .child(self.agents_section(&state, &p, cx));
        if let Some(page) = &state.selected_page {
            content =
                content.child(self.policies_section(page, &state.approvers, state.saving, &p, cx));
            if !page.agent.is_main() {
                content = content.child(self.requesters_section(
                    &page.agent,
                    &state.trusted_requesters,
                    state.saving,
                    &p,
                    cx,
                ));
            }
        }
        content = content.child(self.approvers_section(&state, &p, cx));
        div()
            .size_full()
            .flex()
            .flex_col()
            .child(page_body("agents-scroll", content))
    }
}

fn opt_trimmed(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

fn opt_to_patch(value: Option<String>) -> Patch<String> {
    match value {
        Some(v) => Patch::Set(v),
        None => Patch::Clear,
    }
}
