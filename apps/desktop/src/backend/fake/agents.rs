//! Scripted, in-memory configured agents, external approvers, policies and trusted requesters
//! for tests.

use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};

use emberhut_api::agents::{
    Agent, AgentChange, AgentPage, AgentsPage, Approver, ApproverChange, ApproversPage,
    PoliciesRequest, TrustedRequester, TrustedRequestersPage,
};
use emberhut_api::ids::{ApproverId, ConfiguredAgentId, RoomId};
use emberhut_api::patch::Patch;

use super::super::Error;

/// What [`super::FakeBackend`] holds for agents, external approvers and trusted requesters.
#[derive(Debug)]
pub(crate) struct AgentReplies {
    state: Mutex<FakeAgentsState>,
}

#[derive(Debug)]
struct FakeAgentsState {
    agents: Vec<Agent>,
    pages: HashMap<ConfiguredAgentId, AgentPage>,
    approvers: Vec<Approver>,
    requesters: Vec<TrustedRequester>,
}

impl Default for AgentReplies {
    fn default() -> Self {
        let main = Agent {
            id: ConfiguredAgentId::new("main"),
            name: "Main".to_owned(),
            persona: None,
            principal: "Owner".to_owned(),
            room: RoomId::MAIN,
            project: None,
            spend_cap_cents: None,
            spend_currency: None,
            enabled: true,
            worker_shell: true,
            pending_approvals: 0,
        };
        let mut pages = HashMap::new();
        pages.insert(
            main.id.clone(),
            AgentPage {
                agent: main.clone(),
                channels: Vec::new(),
                tools: Vec::new(),
                accounts: Vec::new(),
                policies: Vec::new(),
            },
        );
        Self {
            state: Mutex::new(FakeAgentsState {
                agents: vec![main],
                pages,
                approvers: Vec::new(),
                requesters: Vec::new(),
            }),
        }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn apply_patch(slot: &mut Option<String>, patch: &Patch<String>) {
    match patch {
        Patch::Keep => {}
        Patch::Clear => *slot = None,
        Patch::Set(value) => *slot = Some(value.clone()),
    }
}

fn refused(status: u16, message: &str) -> Error {
    Error::Refused {
        status: Some(status),
        message: Some(message.to_owned()),
    }
}

impl AgentReplies {
    /// Seeds a configured agent page (adding or replacing it cleanly).
    pub(crate) fn seed_agent(&self, page: AgentPage) {
        let mut state = lock(&self.state);
        if let Some(existing) = state
            .agents
            .iter_mut()
            .find(|agent| agent.id == page.agent.id)
        {
            *existing = page.agent.clone();
        } else {
            state.agents.push(page.agent.clone());
        }
        state.pages.insert(page.agent.id.clone(), page);
    }

    /// Seeds external approvers.
    pub(crate) fn seed_approvers(&self, approvers: Vec<Approver>) {
        lock(&self.state).approvers = approvers;
    }

    /// Seeds trusted requesters.
    pub(crate) fn seed_requesters(&self, requesters: Vec<TrustedRequester>) {
        lock(&self.state).requesters = requesters;
    }

    pub(super) fn list(&self) -> AgentsPage {
        AgentsPage {
            agents: lock(&self.state).agents.clone(),
        }
    }

    pub(super) fn get(&self, id: &ConfiguredAgentId) -> Result<AgentPage, Error> {
        lock(&self.state)
            .pages
            .get(id)
            .cloned()
            .ok_or_else(|| refused(404, "No such agent"))
    }

    pub(super) fn update(
        &self,
        id: &ConfiguredAgentId,
        change: &AgentChange,
    ) -> Result<AgentPage, Error> {
        let mut state = lock(&self.state);
        if id.is_main() && (change.name.is_some() || !matches!(change.persona, Patch::Keep)) {
            return Err(refused(400, "The default agent keeps its name and persona"));
        }
        let page = state
            .pages
            .get_mut(id)
            .ok_or_else(|| refused(404, "No such agent"))?;
        if let Some(name) = &change.name {
            page.agent.name.clone_from(name);
        }
        apply_patch(&mut page.agent.persona, &change.persona);
        if let Some(principal) = &change.principal {
            page.agent.principal.clone_from(principal);
        }
        if let Some(enabled) = change.enabled {
            page.agent.enabled = enabled;
        }
        if let Some(worker_shell) = change.worker_shell {
            page.agent.worker_shell = worker_shell;
        }
        let updated = page.clone();
        if let Some(row) = state.agents.iter_mut().find(|row| row.id == *id) {
            *row = updated.agent.clone();
        }
        Ok(updated)
    }

    pub(super) fn replace_policies(
        &self,
        id: &ConfiguredAgentId,
        policies: &PoliciesRequest,
    ) -> Result<AgentPage, Error> {
        let mut state = lock(&self.state);
        if policies.policies.iter().any(|policy| {
            policy.kind.is_fixed_core()
                && (!policy.approvers.is_empty()
                    || (!policy.approver.is_empty() && policy.approver != "owner"))
        }) {
            return Err(refused(400, "Fixed-core kinds must stay owner-only"));
        }
        let page = state
            .pages
            .get_mut(id)
            .ok_or_else(|| refused(404, "No such agent"))?;
        page.policies.clone_from(&policies.policies);
        Ok(page.clone())
    }

    pub(super) fn approvers(&self) -> ApproversPage {
        ApproversPage {
            approvers: lock(&self.state).approvers.clone(),
        }
    }

    pub(super) fn create_approver(&self, approver: &Approver) -> Result<Approver, Error> {
        let mut state = lock(&self.state);
        if state
            .approvers
            .iter()
            .any(|existing| existing.id == approver.id)
        {
            return Err(refused(409, "An approver with that id already exists"));
        }
        state.approvers.push(approver.clone());
        Ok(approver.clone())
    }

    pub(super) fn update_approver(
        &self,
        id: &ApproverId,
        change: &ApproverChange,
    ) -> Result<Approver, Error> {
        let mut state = lock(&self.state);
        let row = state
            .approvers
            .iter_mut()
            .find(|existing| existing.id == *id)
            .ok_or_else(|| refused(404, "No such approver"))?;
        if let Some(name) = &change.name {
            row.name.clone_from(name);
        }
        apply_patch(&mut row.slack_workspace, &change.slack_workspace);
        apply_patch(&mut row.slack_user, &change.slack_user);
        apply_patch(&mut row.webhook_url, &change.webhook_url);
        apply_patch(&mut row.webhook_secret, &change.webhook_secret);
        if let Some(link) = change.link {
            row.link = link;
        }
        Ok(row.clone())
    }

    pub(super) fn delete_approver(&self, id: &ApproverId) -> Result<ApproversPage, Error> {
        let mut state = lock(&self.state);
        let target = id.as_str();
        let in_use = state.pages.values().any(|page| {
            page.policies.iter().any(|policy| {
                policy.approver == target
                    || policy.approvers.iter().any(|item| item == target)
                    || policy
                        .approver
                        .split(',')
                        .map(str::trim)
                        .any(|item| item == target)
            })
        });
        if in_use {
            return Err(refused(409, "A policy names this approver"));
        }
        let before = state.approvers.len();
        state.approvers.retain(|existing| existing.id != *id);
        if state.approvers.len() == before {
            return Err(refused(404, "No such approver"));
        }
        Ok(ApproversPage {
            approvers: state.approvers.clone(),
        })
    }

    pub(super) fn trusted_requesters(&self) -> TrustedRequestersPage {
        TrustedRequestersPage {
            requesters: lock(&self.state).requesters.clone(),
        }
    }

    pub(super) fn replace_trusted_requesters(
        &self,
        requesters: &TrustedRequestersPage,
    ) -> TrustedRequestersPage {
        let mut state = lock(&self.state);
        state.requesters.clone_from(&requesters.requesters);
        TrustedRequestersPage {
            requesters: state.requesters.clone(),
        }
    }
}
