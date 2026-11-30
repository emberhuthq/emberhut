//! Owner settings for configured agents, external approvers, multi-approver policies, and
//! verified per-agent trusted requesters.

use std::sync::Arc;

use emberhut_api::agents::{
    Agent, AgentChange, AgentPage, Approver, ApproverChange, ChannelKind, PoliciesRequest, Policy,
    TrustedRequester, TrustedRequestersPage,
};
use emberhut_api::approvals::ActionKind;
use emberhut_api::ids::{ApproverId, ConfiguredAgentId};
use emberhut_api::patch::Patch;
use gpui_kit::AppContext as _;
use gpui_kit::Context;

use crate::backend::Error;
use crate::store::{Store, update_or_log};

/// Fixed-core action kinds that always remain strictly owner-only.
pub(crate) const FIXED_CORE_KINDS: [ActionKind; 5] = [
    ActionKind::Payment,
    ActionKind::Secret,
    ActionKind::Credential,
    ActionKind::AccountSecurity,
    ActionKind::AsOwner,
];

/// Non-fixed-core action kinds whose approval policy an owner can configure per agent.
pub(crate) const CONFIGURABLE_KINDS: [ActionKind; 6] = [
    ActionKind::Post,
    ActionKind::Send,
    ActionKind::Merge,
    ActionKind::Deploy,
    ActionKind::Create,
    ActionKind::OtherOutward,
];

/// Loaded state for Settings -> Agents.
#[derive(Clone, Debug, Default)]
pub(crate) struct AgentsSettings {
    pub(crate) agents: Vec<Agent>,
    pub(crate) selected: Option<ConfiguredAgentId>,
    pub(crate) selected_page: Option<AgentPage>,
    pub(crate) approvers: Vec<Approver>,
    pub(crate) trusted_requesters: Vec<TrustedRequester>,
    pub(crate) loading: bool,
    pub(crate) saving: bool,
    pub(crate) problem: Option<String>,
}

/// How an action policy is resolved for UI inspection and toggling.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum PolicyTarget {
    Owner,
    None,
    External(Vec<String>),
}

/// Resolves the effective target for `kind` from `policies` (defaulting to `Owner`).
#[must_use]
pub(crate) fn policy_target(policies: &[Policy], kind: &ActionKind) -> PolicyTarget {
    if kind.is_fixed_core() {
        return PolicyTarget::Owner;
    }
    let Some(policy) = policies.iter().find(|item| &item.kind == kind) else {
        return PolicyTarget::Owner;
    };
    if !policy.approvers.is_empty() {
        return PolicyTarget::External(policy.approvers.clone());
    }
    match policy.approver.trim() {
        "" | "owner" => PolicyTarget::Owner,
        "none" => PolicyTarget::None,
        single if !single.contains(',') => PolicyTarget::External(vec![single.to_owned()]),
        csv => PolicyTarget::External(
            csv.split(',')
                .map(str::trim)
                .filter(|id| !id.is_empty())
                .map(ToOwned::to_owned)
                .collect(),
        ),
    }
}

fn target_to_policy(kind: &ActionKind, target: &PolicyTarget) -> Option<Policy> {
    if kind.is_fixed_core() {
        return None;
    }
    match target {
        PolicyTarget::Owner => None,
        PolicyTarget::None => Some(Policy {
            kind: kind.clone(),
            approver: "none".to_owned(),
            approvers: Vec::new(),
        }),
        PolicyTarget::External(ids) => match ids.as_slice() {
            [] => None,
            [single] => Some(Policy {
                kind: kind.clone(),
                approver: single.clone(),
                approvers: Vec::new(),
            }),
            many => Some(Policy {
                kind: kind.clone(),
                approver: String::new(),
                approvers: many.to_vec(),
            }),
        },
    }
}

/// Sets `kind`'s policy to `Owner` or `None` while keeping all other kinds intact; fixed-core
/// kinds are ignored so they always stay owner-only.
#[must_use]
pub(crate) fn with_policy_mode(
    policies: &[Policy],
    kind: &ActionKind,
    target: &PolicyTarget,
) -> Vec<Policy> {
    let mut next: Vec<Policy> = policies
        .iter()
        .filter(|policy| &policy.kind != kind && !policy.kind.is_fixed_core())
        .cloned()
        .collect();
    if let Some(updated) = target_to_policy(kind, target) {
        next.push(updated);
    }
    next
}

/// Toggles one external `approver_id` on `kind`: adding/removing cleanly between single and multi
/// approver policies, or reverting to `Owner` if the last approver is toggled off.
#[must_use]
pub(crate) fn toggle_policy_approver(
    policies: &[Policy],
    kind: &ActionKind,
    approver_id: &str,
) -> Vec<Policy> {
    if kind.is_fixed_core() {
        return policies
            .iter()
            .filter(|policy| !policy.kind.is_fixed_core())
            .cloned()
            .collect();
    }
    let mut current = match policy_target(policies, kind) {
        PolicyTarget::External(ids) => ids,
        PolicyTarget::Owner | PolicyTarget::None => Vec::new(),
    };
    if let Some(pos) = current.iter().position(|id| id == approver_id) {
        current.remove(pos);
    } else {
        current.push(approver_id.to_owned());
    }
    let next_target = if current.is_empty() {
        PolicyTarget::Owner
    } else {
        PolicyTarget::External(current)
    };
    with_policy_mode(policies, kind, &next_target)
}

/// Filters trusted requesters belonging to `agent`.
#[must_use]
pub(crate) fn requesters_for_agent<'a>(
    all: &'a [TrustedRequester],
    agent: &ConfiguredAgentId,
) -> Vec<&'a TrustedRequester> {
    all.iter()
        .filter(|row| row.agent.as_ref() == Some(agent))
        .collect()
}

/// Adds or replaces a verified trusted requester for `agent` without disturbing other agents'
/// rows.
#[must_use]
pub(crate) fn upsert_agent_requester(
    all: &[TrustedRequester],
    agent: &ConfiguredAgentId,
    label: &str,
    channel_kind: ChannelKind,
    workspace: Option<String>,
    user: &str,
) -> Vec<TrustedRequester> {
    let label = label.trim().to_owned();
    let user = user.trim().to_owned();
    let workspace = workspace
        .map(|ws| ws.trim().to_owned())
        .filter(|ws| !ws.is_empty());
    let mut next: Vec<TrustedRequester> = all
        .iter()
        .filter(|row| {
            !(row.agent.as_ref() == Some(agent)
                && row.channel_kind.as_ref() == Some(&channel_kind)
                && row.workspace == workspace
                && row.user.as_deref() == Some(user.as_str()))
        })
        .cloned()
        .collect();
    next.push(TrustedRequester {
        requester: label,
        agent: Some(agent.clone()),
        channel_kind: Some(channel_kind),
        workspace,
        user: Some(user),
    });
    next
}

/// Removes one trusted requester matching `entry` from `all`.
#[must_use]
pub(crate) fn remove_agent_requester(
    all: &[TrustedRequester],
    entry: &TrustedRequester,
) -> Vec<TrustedRequester> {
    let mut removed = false;
    all.iter()
        .filter(|row| {
            if !removed && *row == entry {
                removed = true;
                false
            } else {
                true
            }
        })
        .cloned()
        .collect()
}

fn error_message(error: &Error) -> String {
    error
        .server_message()
        .map_or_else(|| error.to_string(), str::to_owned)
}

#[derive(Debug)]
struct LoadedBundle {
    agents: Vec<Agent>,
    selected: Option<ConfiguredAgentId>,
    page: Option<AgentPage>,
    approvers: Vec<Approver>,
    requesters: Vec<TrustedRequester>,
}

fn pick_selected(
    agents: &[Agent],
    preferred: Option<&ConfiguredAgentId>,
) -> Option<ConfiguredAgentId> {
    if let Some(id) = preferred
        && agents.iter().any(|agent| &agent.id == id)
    {
        return Some(id.clone());
    }
    agents
        .iter()
        .find(|agent| !agent.is_main())
        .or_else(|| agents.first())
        .map(|agent| agent.id.clone())
}

impl Store {
    /// Current state for Settings -> Agents.
    #[must_use]
    pub(crate) fn agents_settings(&self) -> &AgentsSettings {
        &self.settings.agents
    }

    /// Loads agents, selected agent detail, external approvers, and trusted requesters.
    pub(crate) fn load_agents_settings(&mut self, cx: &mut Context<'_, Self>) {
        if self.settings.agents.loading {
            return;
        }
        self.settings.agents.loading = true;
        self.settings.agents.problem = None;
        let preferred = self.settings.agents.selected.clone();
        let backend = Arc::clone(&self.backend);
        cx.spawn(async move |this, cx| {
            let result = cx
                .background_spawn(async move {
                    let agents = backend.agents()?.agents;
                    let selected = pick_selected(&agents, preferred.as_ref());
                    let page = match &selected {
                        Some(id) => Some(backend.agent(id)?),
                        None => None,
                    };
                    let approvers = backend.approvers()?.approvers;
                    let requesters = backend.trusted_requesters()?.requesters;
                    Ok::<_, Error>(LoadedBundle {
                        agents,
                        selected,
                        page,
                        approvers,
                        requesters,
                    })
                })
                .await;
            update_or_log(&this, cx, |store, cx| {
                let state = &mut store.settings.agents;
                state.loading = false;
                match result {
                    Ok(bundle) => {
                        state.agents = bundle.agents;
                        state.selected = bundle.selected;
                        state.selected_page = bundle.page;
                        state.approvers = bundle.approvers;
                        state.trusted_requesters = bundle.requesters;
                        state.problem = None;
                    }
                    Err(err) => state.problem = Some(error_message(&err)),
                }
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }

    /// Selects another agent and fetches its full configuration page.
    pub(crate) fn select_agent_settings(
        &mut self,
        id: ConfiguredAgentId,
        cx: &mut Context<'_, Self>,
    ) {
        self.settings.agents.selected = Some(id.clone());
        self.settings.agents.problem = None;
        let backend = Arc::clone(&self.backend);
        cx.spawn(async move |this, cx| {
            let result = cx.background_spawn(async move { backend.agent(&id) }).await;
            update_or_log(&this, cx, |store, cx| {
                match result {
                    Ok(page) => {
                        store.settings.agents.selected = Some(page.agent.id.clone());
                        store.settings.agents.selected_page = Some(page);
                        store.settings.agents.problem = None;
                    }
                    Err(err) => store.settings.agents.problem = Some(error_message(&err)),
                }
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }

    /// Updates a configured agent's persona and enabled toggle.
    pub(crate) fn save_agent_details(
        &mut self,
        id: ConfiguredAgentId,
        persona: Option<String>,
        enabled: bool,
        cx: &mut Context<'_, Self>,
    ) {
        let patch = persona
            .map(|text| text.trim().to_owned())
            .filter(|text| !text.is_empty())
            .map_or(Patch::Clear, Patch::Set);
        let change = AgentChange {
            persona: patch,
            enabled: Some(enabled),
            ..AgentChange::default()
        };
        self.run_agent_mutation(cx, move |backend| {
            let page = backend.update_agent(&id, &change)?;
            Ok(move |state: &mut AgentsSettings| {
                if let Some(row) = state.agents.iter_mut().find(|a| a.id == page.agent.id) {
                    *row = page.agent.clone();
                }
                state.selected_page = Some(page);
            })
        });
    }

    /// Replaces the selected agent's approval policies.
    pub(crate) fn save_agent_policies(
        &mut self,
        id: ConfiguredAgentId,
        policies: Vec<Policy>,
        cx: &mut Context<'_, Self>,
    ) {
        let request = PoliciesRequest { policies };
        self.run_agent_mutation(cx, move |backend| {
            let page = backend.replace_agent_policies(&id, &request)?;
            Ok(move |state: &mut AgentsSettings| {
                state.selected_page = Some(page);
            })
        });
    }

    /// Creates a new external approver.
    pub(crate) fn create_approver(&mut self, approver: Approver, cx: &mut Context<'_, Self>) {
        self.run_agent_mutation(cx, move |backend| {
            let created = backend.create_approver(&approver)?;
            Ok(move |state: &mut AgentsSettings| {
                state.approvers.push(created);
            })
        });
    }

    /// Updates an existing external approver.
    pub(crate) fn update_approver(
        &mut self,
        id: ApproverId,
        change: ApproverChange,
        cx: &mut Context<'_, Self>,
    ) {
        self.run_agent_mutation(cx, move |backend| {
            let updated = backend.update_approver(&id, &change)?;
            Ok(move |state: &mut AgentsSettings| {
                if let Some(row) = state.approvers.iter_mut().find(|a| a.id == updated.id) {
                    *row = updated;
                }
            })
        });
    }

    /// Deletes an unused external approver.
    pub(crate) fn delete_approver(&mut self, id: ApproverId, cx: &mut Context<'_, Self>) {
        self.run_agent_mutation(cx, move |backend| {
            let approvers = backend.delete_approver(&id)?.approvers;
            Ok(move |state: &mut AgentsSettings| {
                state.approvers = approvers;
            })
        });
    }

    /// Replaces the trusted requesters list on the server.
    pub(crate) fn save_trusted_requesters(
        &mut self,
        requesters: Vec<TrustedRequester>,
        cx: &mut Context<'_, Self>,
    ) {
        let request = TrustedRequestersPage { requesters };
        self.run_agent_mutation(cx, move |backend| {
            let saved = backend.replace_trusted_requesters(&request)?.requesters;
            Ok(move |state: &mut AgentsSettings| {
                state.trusted_requesters = saved;
            })
        });
    }

    fn run_agent_mutation<F, Apply>(&mut self, cx: &mut Context<'_, Self>, work: F)
    where
        F: FnOnce(Arc<dyn crate::backend::Backend>) -> Result<Apply, Error> + Send + 'static,
        Apply: FnOnce(&mut AgentsSettings) + Send + 'static,
    {
        if self.settings.agents.saving {
            return;
        }
        self.settings.agents.saving = true;
        self.settings.agents.problem = None;
        let (backend, kicker) = (Arc::clone(&self.backend), self.kicker.clone());
        cx.spawn(async move |this, cx| {
            let result = cx.background_spawn(async move { work(backend) }).await;
            kicker.kick();
            update_or_log(&this, cx, |store, cx| {
                let state = &mut store.settings.agents;
                state.saving = false;
                match result {
                    Ok(apply) => {
                        apply(state);
                        state.problem = None;
                    }
                    Err(err) => state.problem = Some(error_message(&err)),
                }
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn multi_approver_and_legacy_policies_round_trip_without_touching_fixed_core() {
        let initial = vec![Policy {
            kind: ActionKind::Post,
            approver: "lead-a".to_owned(),
            approvers: Vec::new(),
        }];
        assert_eq!(
            policy_target(&initial, &ActionKind::Post),
            PolicyTarget::External(vec!["lead-a".to_owned()])
        );
        // Adding a second approver promotes cleanly to multi-approver `approvers`.
        let multi = toggle_policy_approver(&initial, &ActionKind::Post, "lead-b");
        assert_eq!(
            policy_target(&multi, &ActionKind::Post),
            PolicyTarget::External(vec!["lead-a".to_owned(), "lead-b".to_owned()])
        );
        let post = multi.iter().find(|p| p.kind == ActionKind::Post).unwrap();
        assert_eq!(post.approver, "");
        assert_eq!(post.approvers, vec!["lead-a", "lead-b"]);

        // Removing one drops cleanly back to single `approver` for backwards compatibility.
        let single = toggle_policy_approver(&multi, &ActionKind::Post, "lead-a");
        let post = single.iter().find(|p| p.kind == ActionKind::Post).unwrap();
        assert_eq!(post.approver, "lead-b");
        assert_eq!(post.approvers, Vec::<String>::new());

        // Fixed-core kinds always remain Owner regardless of attempted policy updates.
        let locked = toggle_policy_approver(&single, &ActionKind::Payment, "lead-a");
        assert_eq!(
            policy_target(&locked, &ActionKind::Payment),
            PolicyTarget::Owner
        );
        assert!(locked.iter().all(|p| !p.kind.is_fixed_core()));
    }

    #[test]
    fn trusted_requesters_are_scoped_per_agent_and_preserve_others() {
        let agent_a = ConfiguredAgentId::new("client-a");
        let agent_b = ConfiguredAgentId::new("client-b");
        let start = vec![TrustedRequester {
            requester: "Peer B".to_owned(),
            agent: Some(agent_b.clone()),
            channel_kind: Some(ChannelKind::Slack),
            workspace: Some("T0EXAMPLE".to_owned()),
            user: Some("U0B".to_owned()),
        }];
        let added = upsert_agent_requester(
            &start,
            &agent_a,
            "Lead A",
            ChannelKind::Slack,
            Some("T0EXAMPLE".to_owned()),
            "U0TRUSTED",
        );
        assert_eq!(added.len(), 2);
        assert_eq!(requesters_for_agent(&added, &agent_a).len(), 1);
        assert_eq!(requesters_for_agent(&added, &agent_b).len(), 1);

        let a_row = requesters_for_agent(&added, &agent_a)[0].clone();
        let after_remove = remove_agent_requester(&added, &a_row);
        assert_eq!(after_remove, start);
    }
}
