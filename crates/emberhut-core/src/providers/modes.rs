//! Access modes: how much an agent may do without asking, ranked so a ceiling can hold.
//!
//! A selection asks for a mode; what runs is [`ModePolicy::effective`]: the highest mode no
//! higher than asked that the driver and the instance both allow and the owner's ceiling
//! permits. The server clamps every selection it stores, so an app can never raise a room or a
//! task past the ceiling, whatever it sends. Proof's fixed approvals and the outward-step guard
//! sit above every mode: no mode loosens them.

use std::fmt;

/// How much an agent may do without asking, least first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "kebab-case"))]
pub enum RuntimeMode {
    /// Asks before every edit and command.
    Supervised,
    /// Edits files on its own; asks before commands.
    AutoEdits,
    /// Edits and runs commands on its own; asks for what its policy marks risky.
    Auto,
    /// Never asks.
    Full,
}

impl RuntimeMode {
    /// Every mode, least first.
    pub const ALL: [Self; 4] = [Self::Supervised, Self::AutoEdits, Self::Auto, Self::Full];

    /// Its word on the wire.
    #[must_use]
    pub const fn word(self) -> &'static str {
        match self {
            Self::Supervised => "supervised",
            Self::AutoEdits => "auto-edits",
            Self::Auto => "auto",
            Self::Full => "full",
        }
    }

    /// Its name in words.
    #[must_use]
    pub const fn label(self) -> &'static str {
        match self {
            Self::Supervised => "Ask first",
            Self::AutoEdits => "Auto-accept edits",
            Self::Auto => "Auto",
            Self::Full => "Full access",
        }
    }

    /// The mode a word names.
    #[must_use]
    pub fn parse(word: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|m| m.word() == word)
    }

    /// Claude Code's `--permission-mode` for it.
    #[must_use]
    pub const fn claude_permission_mode(self) -> &'static str {
        match self {
            Self::Supervised => "default",
            Self::AutoEdits => "acceptEdits",
            Self::Auto => "auto",
            Self::Full => "bypassPermissions",
        }
    }
}

impl fmt::Display for RuntimeMode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.word())
    }
}

/// What kind of work a mode is for: each has its own ceiling.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ModeScope {
    /// A room's assistant, answering the owner.
    Room,
    /// An agent task or worker, running on its own.
    Agent,
}

/// The owner's ceilings on access modes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
pub struct ModePolicy {
    /// The most a room's assistant may run with.
    pub rooms: RuntimeMode,
    /// The most an agent task or worker may run with.
    pub agents: RuntimeMode,
}

impl Default for ModePolicy {
    /// Rooms as today (full access, under Proof); agents one step below.
    fn default() -> Self {
        Self {
            rooms: RuntimeMode::Full,
            agents: RuntimeMode::Auto,
        }
    }
}

/// Why a mode can't be picked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ModeRefusal {
    /// The driver or the instance doesn't offer it.
    NotOffered,
    /// It is above the owner's ceiling.
    AboveCeiling(RuntimeMode),
}

impl fmt::Display for ModeRefusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotOffered => f.write_str("This provider doesn't offer it."),
            Self::AboveCeiling(c) => write!(f, "Above the owner's ceiling ({}).", c.label()),
        }
    }
}

impl ModePolicy {
    /// The ceiling for `scope`.
    #[must_use]
    pub const fn ceiling(&self, scope: ModeScope) -> RuntimeMode {
        match scope {
            ModeScope::Room => self.rooms,
            ModeScope::Agent => self.agents,
        }
    }

    /// Whether `mode` can be picked where the driver offers `driver` and the instance narrows
    /// to `instance` (empty: whatever the driver offers), and why not.
    ///
    /// # Errors
    /// [`ModeRefusal`].
    pub fn check(
        &self,
        scope: ModeScope,
        mode: RuntimeMode,
        driver: &[RuntimeMode],
        instance: &[RuntimeMode],
    ) -> Result<(), ModeRefusal> {
        let offered = driver.contains(&mode) && (instance.is_empty() || instance.contains(&mode));
        if !offered {
            return Err(ModeRefusal::NotOffered);
        }
        let ceiling = self.ceiling(scope);
        if mode > ceiling {
            return Err(ModeRefusal::AboveCeiling(ceiling));
        }
        Ok(())
    }

    /// The mode that runs when `requested` is asked for (none: the highest allowed): the
    /// highest allowed mode no higher than it, or the lowest allowed when none is that low.
    /// `None` when nothing is allowed at all.
    #[must_use]
    pub fn effective(
        &self,
        scope: ModeScope,
        requested: Option<RuntimeMode>,
        driver: &[RuntimeMode],
        instance: &[RuntimeMode],
    ) -> Option<RuntimeMode> {
        let allowed: Vec<RuntimeMode> = RuntimeMode::ALL
            .into_iter()
            .filter(|&m| self.check(scope, m, driver, instance).is_ok())
            .collect();
        let want = requested.unwrap_or(RuntimeMode::Full);
        allowed
            .iter()
            .rev()
            .find(|&&m| m <= want)
            .or_else(|| allowed.first())
            .copied()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use RuntimeMode::{Auto, AutoEdits, Full, Supervised};

    #[test]
    fn modes_are_ranked_and_named() {
        assert!(Supervised < AutoEdits && AutoEdits < Auto && Auto < Full);
        for m in RuntimeMode::ALL {
            assert_eq!(RuntimeMode::parse(m.word()), Some(m));
        }
        assert_eq!(RuntimeMode::parse("root"), None);
    }

    #[test]
    fn a_request_never_escapes_the_ceiling() {
        let policy = ModePolicy {
            rooms: Auto,
            agents: AutoEdits,
        };
        let all = &RuntimeMode::ALL;
        assert_eq!(
            policy.effective(ModeScope::Room, Some(Full), all, &[]),
            Some(Auto)
        );
        assert_eq!(
            policy.effective(ModeScope::Agent, Some(Full), all, &[]),
            Some(AutoEdits)
        );
        assert_eq!(
            policy.effective(ModeScope::Room, Some(Supervised), all, &[]),
            Some(Supervised)
        );
        assert_eq!(
            policy.effective(ModeScope::Room, None, all, &[]),
            Some(Auto)
        );
        assert_eq!(
            policy.check(ModeScope::Room, Full, all, &[]),
            Err(ModeRefusal::AboveCeiling(Auto))
        );
    }

    #[test]
    fn an_instance_narrows_what_its_driver_offers() {
        let policy = ModePolicy::default();
        let all = &RuntimeMode::ALL;
        let only_safe = &[Supervised, AutoEdits];
        assert_eq!(
            policy.effective(ModeScope::Room, Some(Full), all, only_safe),
            Some(AutoEdits)
        );
        assert_eq!(
            policy.check(ModeScope::Room, Auto, all, only_safe),
            Err(ModeRefusal::NotOffered)
        );
        // Nothing low enough: the lowest allowed.
        assert_eq!(
            policy.effective(ModeScope::Room, Some(Supervised), all, &[Auto, Full]),
            Some(Auto)
        );
        assert_eq!(policy.effective(ModeScope::Room, None, &[], &[]), None);
    }
}
