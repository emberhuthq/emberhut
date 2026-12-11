//! Who approves: the owner, one or more external approvers, or nobody; and how an external
//! approver is reached and recognised.

use std::borrow::Cow;
use std::collections::HashSet;
use std::fmt;

use url::Url;

use crate::agents::{is_slack_id, is_slug};
use crate::secret_link::SecretName;

/// The longest approver name, in characters.
pub const APPROVER_NAME_MAX: usize = 80;
/// Most external approvers that a single policy may name.
pub const POLICY_APPROVERS_MAX: usize = 16;

/// The words an [`Approver`] is written as that no approver's id may be.
const RESERVED: [&str; 2] = [Approver::OWNER, Approver::NOBODY];

/// An external approver's id: a slug like an agent's (1 to 40 of `a-z`, `0-9` and `-`, not
/// starting with `-`), and never `owner` or `none`, which name the other approvers.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct ApproverId(String);

/// Text that is not an approver's id.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[error(
    "{0:?} is not an approver's id: 1 to 40 of a-z, 0-9 and '-', not starting with '-', and \
     not 'owner' or 'none'"
)]
pub struct InvalidApproverId(pub String);

impl ApproverId {
    /// The id, if `text` is one.
    ///
    /// # Errors
    ///
    /// [`InvalidApproverId`].
    pub fn parse(text: &str) -> Result<Self, InvalidApproverId> {
        if is_slug(text) && !RESERVED.contains(&text) {
            Ok(Self(text.to_owned()))
        } else {
            Err(InvalidApproverId(text.to_owned()))
        }
    }

    /// The id as text.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for ApproverId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// Why a group of external approvers can't be used on one policy.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum ApproverGroupError {
    /// No approver was named.
    #[error("at least one approver is required")]
    Empty,
    /// Too many external approvers on one policy.
    #[error("at most {max} approvers may be named on one policy")]
    TooMany {
        /// The limit.
        max: usize,
    },
    /// The same approver was named more than once.
    #[error("approver {0:?} is named twice")]
    Duplicate(ApproverId),
}

/// Who approves an action.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Approver {
    /// The owner, from a signed-in device.
    Owner,
    /// One external approver, by id.
    External(ApproverId),
    /// Two or more external approvers; any one may decide (first decision wins). Never for
    /// the fixed core.
    AnyOf(Vec<ApproverId>),
    /// Nobody: the action needs no approval. Never for the fixed core.
    Nobody,
}

impl Approver {
    /// How [`Approver::Owner`] is written.
    pub const OWNER: &'static str = "owner";
    /// How [`Approver::Nobody`] is written.
    pub const NOBODY: &'static str = "none";

    /// Builds an external approver (`External` for one id, `AnyOf` for 2..=[`POLICY_APPROVERS_MAX`]),
    /// preserving order and rejecting empty, over-long, or duplicate lists.
    ///
    /// # Errors
    ///
    /// [`ApproverGroupError`].
    pub fn from_externals<I>(ids: I) -> Result<Self, ApproverGroupError>
    where
        I: IntoIterator<Item = ApproverId>,
    {
        let mut out = Vec::new();
        let mut seen = HashSet::new();
        for id in ids {
            if !seen.insert(id.clone()) {
                return Err(ApproverGroupError::Duplicate(id));
            }
            out.push(id);
            if out.len() > POLICY_APPROVERS_MAX {
                return Err(ApproverGroupError::TooMany {
                    max: POLICY_APPROVERS_MAX,
                });
            }
        }
        match out.len() {
            0 => Err(ApproverGroupError::Empty),
            1 => Ok(Self::External(out.remove(0))),
            _ => Ok(Self::AnyOf(out)),
        }
    }

    /// All external approver ids named here (`&[]` for `Owner` or `Nobody`).
    #[must_use]
    pub fn external_ids(&self) -> &[ApproverId] {
        match self {
            Self::External(id) => std::slice::from_ref(id),
            Self::AnyOf(ids) => ids.as_slice(),
            Self::Owner | Self::Nobody => &[],
        }
    }

    /// Whether `id` is among the external approvers named here.
    #[must_use]
    pub fn contains_external(&self, id: &ApproverId) -> bool {
        self.external_ids().contains(id)
    }

    /// Whether one or more external approvers are named.
    #[must_use]
    pub fn is_external(&self) -> bool {
        !self.external_ids().is_empty()
    }

    /// How it is written in the database and on the wire: `owner`, `none`, an approver's id,
    /// or comma-separated approver ids.
    #[must_use]
    pub fn as_str(&self) -> Cow<'_, str> {
        match self {
            Self::Owner => Cow::Borrowed(Self::OWNER),
            Self::Nobody => Cow::Borrowed(Self::NOBODY),
            Self::External(id) => Cow::Borrowed(id.as_str()),
            Self::AnyOf(ids) => {
                let mut joined = String::new();
                for (index, id) in ids.iter().enumerate() {
                    if index > 0 {
                        joined.push(',');
                    }
                    joined.push_str(id.as_str());
                }
                Cow::Owned(joined)
            }
        }
    }

    /// The approver written as `text` (`owner`, `none`, one id, or comma-separated unique ids).
    ///
    /// ```
    /// use opensecond_core::approvals::{Approver, ApproverId};
    ///
    /// assert_eq!(Approver::parse("owner"), Ok(Approver::Owner));
    /// assert_eq!(Approver::parse("none"), Ok(Approver::Nobody));
    /// assert_eq!(
    ///     Approver::parse("example-lead"),
    ///     Ok(Approver::External(ApproverId::parse("example-lead").unwrap()))
    /// );
    /// assert_eq!(
    ///     Approver::parse("example-lead,example-peer"),
    ///     Ok(Approver::AnyOf(vec![
    ///         ApproverId::parse("example-lead").unwrap(),
    ///         ApproverId::parse("example-peer").unwrap(),
    ///     ]))
    /// );
    /// ```
    ///
    /// # Errors
    ///
    /// [`InvalidApproverId`] for text that is neither word nor valid approver id(s).
    pub fn parse(text: &str) -> Result<Self, InvalidApproverId> {
        match text {
            Self::OWNER => Ok(Self::Owner),
            Self::NOBODY => Ok(Self::Nobody),
            _ if !text.contains(',') => ApproverId::parse(text).map(Self::External),
            _ => {
                let mut ids = Vec::new();
                for part in text.split(',') {
                    ids.push(
                        ApproverId::parse(part).map_err(|_| InvalidApproverId(text.to_owned()))?,
                    );
                }
                Self::from_externals(ids).map_err(|_| InvalidApproverId(text.to_owned()))
            }
        }
    }

    /// The role an agent is told, never the approver's identity: "the owner", "the approver",
    /// "an approver", or "nobody".
    #[must_use]
    pub fn role(&self) -> &'static str {
        match self {
            Self::Owner => "the owner",
            Self::External(_) => "the approver",
            Self::AnyOf(_) => "an approver",
            Self::Nobody => "nobody",
        }
    }
}

impl fmt::Display for Approver {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.as_str())
    }
}

/// An approver's Slack identity: the team and the user whose button clicks count.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct SlackIdentity {
    /// The team's id (`T0EXAMPLE`).
    pub workspace: String,
    /// The user's id (`U0APPROVER`).
    pub user: String,
}

/// An approver's own app: where requests are posted, and the secret both sides sign with.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WebhookTarget {
    /// Where requests are posted: an `https` URL.
    pub url: Url,
    /// The secret file holding the key both sides sign with.
    pub secret: SecretName,
}

/// An external approver as the owner set them up.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ApproverRecord {
    /// Its id.
    pub id: ApproverId,
    /// Its name, as the apps show it.
    pub name: String,
    /// Where its Slack DMs go and whose clicks count.
    pub slack: Option<SlackIdentity>,
    /// Its own app.
    pub webhook: Option<WebhookTarget>,
    /// A signed link may be sent to it.
    pub link: bool,
}

/// Why an approver can't be what was asked.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum ApproverError {
    /// Its name is blank or too long.
    #[error("an approver's name is 1 to {APPROVER_NAME_MAX} characters")]
    Name,
    /// A Slack team or user id that is not one.
    #[error("a Slack team or user id is capital letters and digits")]
    Slack,
    /// A webhook URL that is not `https`.
    #[error("a webhook's URL is https, with a host")]
    WebhookUrl,
    /// No way to reach it: no Slack, no webhook.
    #[error("an approver is reached through Slack, a webhook, or both")]
    Unreachable,
}

impl ApproverRecord {
    /// Checks the approver: a name, well-formed Slack ids, an `https` webhook, and at least one
    /// way to reach them (a link alone has nowhere to go: it is sent through Slack or the
    /// webhook).
    ///
    /// # Errors
    ///
    /// [`ApproverError`].
    pub fn validate(&self) -> Result<(), ApproverError> {
        let name = self.name.trim();
        if name.is_empty() || self.name.chars().count() > APPROVER_NAME_MAX {
            return Err(ApproverError::Name);
        }
        if let Some(slack) = &self.slack
            && !(is_slack_id(&slack.workspace) && is_slack_id(&slack.user))
        {
            return Err(ApproverError::Slack);
        }
        if let Some(webhook) = &self.webhook
            && (webhook.url.scheme() != "https" || webhook.url.host().is_none())
        {
            return Err(ApproverError::WebhookUrl);
        }
        if self.slack.is_none() && self.webhook.is_none() {
            return Err(ApproverError::Unreachable);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record() -> ApproverRecord {
        ApproverRecord {
            id: ApproverId::parse("example-lead").unwrap(),
            name: "Example Lead".to_owned(),
            slack: Some(SlackIdentity {
                workspace: "T0EXAMPLE".to_owned(),
                user: "U0APPROVER".to_owned(),
            }),
            webhook: Some(WebhookTarget {
                url: Url::parse("https://approvals.example.com/hook").unwrap(),
                secret: SecretName::parse("example-webhook").unwrap(),
            }),
            link: true,
        }
    }

    #[test]
    fn ids_are_slugs_and_not_the_reserved_words() {
        assert!(ApproverId::parse("example-lead").is_ok());
        for bad in ["owner", "none", "", "Lead", "-a"] {
            assert_eq!(
                ApproverId::parse(bad),
                Err(InvalidApproverId(bad.to_owned()))
            );
        }
    }

    #[test]
    fn approvers_round_trip() {
        let a = ApproverId::parse("a").unwrap();
        let b = ApproverId::parse("b").unwrap();
        for approver in [
            Approver::Owner,
            Approver::Nobody,
            Approver::External(a.clone()),
            Approver::AnyOf(vec![a.clone(), b.clone()]),
        ] {
            assert_eq!(Approver::parse(&approver.as_str()), Ok(approver.clone()));
            assert_eq!(approver.to_string(), approver.as_str());
        }
        assert_eq!(
            Approver::from_externals([a.clone()]),
            Ok(Approver::External(a.clone()))
        );
        assert_eq!(
            Approver::from_externals(Vec::new()),
            Err(ApproverGroupError::Empty)
        );
        assert_eq!(
            Approver::from_externals([a.clone(), a]),
            Err(ApproverGroupError::Duplicate(
                ApproverId::parse("a").unwrap()
            ))
        );
        assert!(Approver::parse("Owner").is_err());
        assert!(Approver::parse("a,a").is_err());
        assert!(Approver::parse("a,owner").is_err());
        assert!(Approver::parse("a,").is_err());
    }

    #[test]
    fn an_agent_hears_a_role_only() {
        let external = Approver::External(ApproverId::parse("example-lead").unwrap());
        let group = Approver::AnyOf(vec![
            ApproverId::parse("example-lead").unwrap(),
            ApproverId::parse("example-peer").unwrap(),
        ]);
        assert_eq!(external.role(), "the approver");
        assert_eq!(group.role(), "an approver");
        assert_eq!(Approver::Owner.role(), "the owner");
        assert!(group.contains_external(&ApproverId::parse("example-peer").unwrap()));
    }

    #[test]
    fn records_are_checked() {
        assert_eq!(record().validate(), Ok(()));
        let mut r = record();
        r.name = " ".to_owned();
        assert_eq!(r.validate(), Err(ApproverError::Name));
        let mut r = record();
        r.slack = Some(SlackIdentity {
            workspace: "T0EXAMPLE".to_owned(),
            user: "someone".to_owned(),
        });
        assert_eq!(r.validate(), Err(ApproverError::Slack));
        let mut r = record();
        if let Some(webhook) = &mut r.webhook {
            webhook.url = Url::parse("http://approvals.example.com/hook").unwrap();
        }
        assert_eq!(r.validate(), Err(ApproverError::WebhookUrl));
        let mut r = record();
        r.slack = None;
        r.webhook = None;
        assert_eq!(r.validate(), Err(ApproverError::Unreachable));
        let mut r = record();
        r.webhook = None;
        assert_eq!(r.validate(), Ok(()), "Slack alone reaches them");
    }
}
