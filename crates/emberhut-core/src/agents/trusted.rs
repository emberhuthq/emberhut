//! Trusted requesters: people whose requests on a task count as the owner's own request, for
//! the job's grant. They never cover the fixed core or anything said in the owner's name; that
//! is the approvals' rule, not this list's.

use std::collections::HashSet;

use super::channel::ChannelKind;
use super::error::{AgentError, text_field};
use super::id::AgentId;
use super::is_slack_id;

/// The longest requester name, in characters.
pub const REQUESTER_MAX: usize = 120;
/// The longest verified external user id, in characters.
pub const TRUSTED_USER_MAX: usize = 256;

/// A server-verified external sender identity from an authenticated inbound bridge.
///
/// Only the server attaches this to inbound turns and created tasks; an agent cannot forge or
/// override it.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct VerifiedIdentity {
    /// Which channel kind the sender belongs to (`slack`, `whatsapp`, `app`).
    pub kind: ChannelKind,
    /// The Slack team's id (`T0EXAMPLE`); `None` for non-Slack channels.
    pub workspace: Option<String>,
    /// The external user id in that channel (for Slack, a Slack user id such as `U0EXAMPLE`).
    pub user: String,
}

impl VerifiedIdentity {
    /// Checks the external identity fields for `kind`.
    ///
    /// # Errors
    ///
    /// A short reason why the identity is malformed.
    pub fn validate(&self) -> Result<(), &'static str> {
        match self.kind {
            ChannelKind::Slack => {
                if !self.workspace.as_deref().is_some_and(is_slack_id) {
                    return Err("a verified Slack requester needs its workspace id");
                }
                if !is_slack_id(&self.user) {
                    return Err("a verified Slack requester needs a Slack user id");
                }
            }
            ChannelKind::WhatsApp | ChannelKind::App => {
                if self.workspace.is_some() {
                    return Err("only a verified Slack requester has a workspace");
                }
                if self.user.trim().is_empty()
                    || self.user.chars().count() > TRUSTED_USER_MAX
                    || self
                        .user
                        .chars()
                        .any(|c| c.is_whitespace() || c.is_control())
                {
                    return Err("a verified requester user id must be 1 to 256 non-space chars");
                }
            }
        }
        Ok(())
    }
}

/// A person whose requests count as the owner's own, for one agent or for all.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct TrustedRequester {
    /// The name a task's request carries, or a label for the verified identity.
    pub requester: String,
    /// The agent whose tasks it counts for; none: every agent's (legacy name-based only).
    pub agent: Option<AgentId>,
    /// Optional server-verified external identity bound to this requester.
    ///
    /// Entries without an identity only match legacy display-name requests (used solely for the
    /// default agent); entries with an identity only match server-verified inbound attribution.
    pub identity: Option<VerifiedIdentity>,
}

impl TrustedRequester {
    /// Whether an imported or default-agent display-name `requester` on a task of `agent` matches
    /// a legacy (unverified-name) entry.
    ///
    /// Entries bound to a [`VerifiedIdentity`] never match unverified display names.
    #[must_use]
    pub fn covers(&self, requester: &str, agent: &AgentId) -> bool {
        self.identity.is_none()
            && self.requester == requester
            && self.agent.as_ref().is_none_or(|a| a == agent)
    }

    /// Whether a server-verified external sender `identity` on a task of `agent` counts as the
    /// owner's own request.
    #[must_use]
    pub fn covers_verified(&self, identity: &VerifiedIdentity, agent: &AgentId) -> bool {
        self.identity.as_ref() == Some(identity) && self.agent.as_ref().is_none_or(|a| a == agent)
    }
}

#[derive(Hash, PartialEq, Eq)]
enum SeenRequester<'a> {
    Name(&'a str, Option<&'a AgentId>),
    Identity(&'a VerifiedIdentity, Option<&'a AgentId>),
}

/// Checks the whole list: each name says something and is not too long, any verified external
/// identity is valid and not bound to the default agent, and no entry is listed twice.
///
/// # Errors
///
/// [`AgentError::Requester`] naming the first one refused.
pub fn validate_requesters(requesters: &[TrustedRequester]) -> Result<(), AgentError> {
    let mut seen = HashSet::new();
    for (index, requester) in requesters.iter().enumerate() {
        text_field(&requester.requester, "requester", REQUESTER_MAX).map_err(|_| {
            AgentError::Requester {
                index,
                why: "a name of 1 to 120 characters",
            }
        })?;
        if let Some(identity) = &requester.identity {
            identity
                .validate()
                .map_err(|why| AgentError::Requester { index, why })?;
            if requester.agent.as_ref().is_some_and(AgentId::is_main) {
                return Err(AgentError::Requester {
                    index,
                    why: "the default agent does not take external channel identities",
                });
            }
            if !seen.insert(SeenRequester::Identity(identity, requester.agent.as_ref())) {
                return Err(AgentError::Requester {
                    index,
                    why: "listed twice",
                });
            }
        } else if !seen.insert(SeenRequester::Name(
            requester.requester.as_str(),
            requester.agent.as_ref(),
        )) {
            return Err(AgentError::Requester {
                index,
                why: "listed twice",
            });
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn trusted(name: &str, agent: Option<&str>) -> TrustedRequester {
        TrustedRequester {
            requester: name.to_owned(),
            agent: agent.map(|a| AgentId::parse(a).unwrap()),
            identity: None,
        }
    }

    fn slack_trusted(name: &str, agent: &str, workspace: &str, user: &str) -> TrustedRequester {
        TrustedRequester {
            requester: name.to_owned(),
            agent: Some(AgentId::parse(agent).unwrap()),
            identity: Some(VerifiedIdentity {
                kind: ChannelKind::Slack,
                workspace: Some(workspace.to_owned()),
                user: user.to_owned(),
            }),
        }
    }

    #[test]
    fn covers_its_agent_or_all() {
        let a = AgentId::parse("client-a").unwrap();
        let b = AgentId::parse("client-b").unwrap();
        assert!(trusted("Example Person", None).covers("Example Person", &a));
        assert!(trusted("Example Person", Some("client-a")).covers("Example Person", &a));
        assert!(!trusted("Example Person", Some("client-a")).covers("Example Person", &b));
        assert!(!trusted("Example Person", None).covers("Someone Else", &a));
    }

    #[test]
    fn verified_identity_never_matches_unverified_name() {
        let a = AgentId::parse("client-a").unwrap();
        let b = AgentId::parse("client-b").unwrap();
        let entry = slack_trusted("Example Person", "client-a", "T0EXAMPLE", "U0TRUSTED");
        let id = entry.identity.as_ref().unwrap().clone();
        assert!(!entry.covers("Example Person", &a));
        assert!(entry.covers_verified(&id, &a));
        assert!(!entry.covers_verified(&id, &b));
        assert!(!trusted("Example Person", Some("client-a")).covers_verified(&id, &a));
    }

    #[test]
    fn the_list_is_checked() {
        assert_eq!(
            validate_requesters(&[
                trusted("Example Person", None),
                trusted("Example Person", Some("client-a")),
            ]),
            Ok(())
        );
        assert!(matches!(
            validate_requesters(&[trusted(" ", None)]),
            Err(AgentError::Requester { index: 0, .. })
        ));
        assert_eq!(
            validate_requesters(&[trusted("A", None), trusted("A", None)]),
            Err(AgentError::Requester {
                index: 1,
                why: "listed twice"
            })
        );
        assert_eq!(
            validate_requesters(&[
                slack_trusted("Same Label", "client-a", "T0EXAMPLE", "U0TRUSTED1"),
                slack_trusted("Same Label", "client-a", "T0EXAMPLE", "U0TRUSTED2"),
            ]),
            Ok(())
        );
        assert_eq!(
            validate_requesters(&[
                slack_trusted("One", "client-a", "T0EXAMPLE", "U0TRUSTED1"),
                slack_trusted("Two", "client-a", "T0EXAMPLE", "U0TRUSTED1"),
            ]),
            Err(AgentError::Requester {
                index: 1,
                why: "listed twice",
            })
        );
        assert!(matches!(
            validate_requesters(&[TrustedRequester {
                requester: "Bad".to_owned(),
                agent: Some(AgentId::parse("client-a").unwrap()),
                identity: Some(VerifiedIdentity {
                    kind: ChannelKind::Slack,
                    workspace: Some("T0EXAMPLE".to_owned()),
                    user: "not-slack".to_owned(),
                }),
            }]),
            Err(AgentError::Requester { index: 0, .. })
        ));
    }
}
