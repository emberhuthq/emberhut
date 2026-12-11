//! Where a room's turns run (ADR 0038): its execution target, beside its model.
//!
//! `auto` is the project's default hut (when the project names one), else the server's own
//! machine; a pinned target is a runner's machine and a folder on it, optionally with a
//! worktree of the room's own. `GET /api/rooms/{id}/target` gives the room's target, what it
//! resolves to now and the huts to choose from; `POST /api/rooms/{id}/target` sets it, or asks
//! for the waiting messages to be answered on the server's machine this once. Setting it needs
//! a signed-in device in either auth mode. Main, an agent's room and a family member's room
//! can't be pinned. The state carries the open room's target as `roomTarget`, for the room's
//! header.

use serde::{Deserialize, Serialize};

use crate::ids::{MachineId, RoomId};

/// A room's own target: `"auto"`, or a hut and a folder on it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub enum RoomTarget {
    /// The project's default hut, else the server's own machine.
    #[default]
    Auto,
    /// A runner's machine and a folder on it.
    Pinned(PinnedTarget),
}

/// A pinned target: the hut, the folder, and whether the room gets a worktree of its own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct PinnedTarget {
    /// The runner's machine.
    pub machine: MachineId,
    /// The folder on it (`~/` is the home folder there).
    pub cwd: String,
    /// The room works in a git worktree of its own, made from `cwd`'s checkout.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub worktree: bool,
}

impl RoomTarget {
    /// The pinned target, when it is one.
    #[must_use]
    pub const fn pinned(&self) -> Option<&PinnedTarget> {
        match self {
            Self::Auto => None,
            Self::Pinned(pinned) => Some(pinned),
        }
    }
}

/// `auto`'s one word on the wire.
pub const AUTO: &str = "auto";

impl Serialize for RoomTarget {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Auto => serializer.serialize_str(AUTO),
            Self::Pinned(pinned) => pinned.serialize(serializer),
        }
    }
}

impl<'de> Deserialize<'de> for RoomTarget {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Wire {
            Word(String),
            Pinned(PinnedTarget),
        }
        match Wire::deserialize(deserializer)? {
            Wire::Word(word) if word == AUTO => Ok(Self::Auto),
            Wire::Word(_) => Err(serde::de::Error::custom(
                "a target is \"auto\" or { machine, cwd, worktree? }",
            )),
            Wire::Pinned(pinned) => Ok(Self::Pinned(pinned)),
        }
    }
}

#[cfg(feature = "openapi")]
impl utoipa::PartialSchema for RoomTarget {
    /// `"auto"`, or a [`PinnedTarget`].
    fn schema() -> utoipa::openapi::RefOr<utoipa::openapi::schema::Schema> {
        use utoipa::openapi::schema::{ObjectBuilder, OneOfBuilder, Type};
        OneOfBuilder::new()
            .item(
                ObjectBuilder::new()
                    .schema_type(Type::String)
                    .enum_values(Some([AUTO])),
            )
            .item(utoipa::openapi::Ref::from_schema_name("PinnedTarget"))
            .description(Some("`auto`, or a hut and a folder on it"))
            .into()
    }
}

#[cfg(feature = "openapi")]
impl utoipa::ToSchema for RoomTarget {
    fn schemas(
        schemas: &mut Vec<(
            String,
            utoipa::openapi::RefOr<utoipa::openapi::schema::Schema>,
        )>,
    ) {
        schemas.push((
            <PinnedTarget as utoipa::ToSchema>::name().into_owned(),
            <PinnedTarget as utoipa::PartialSchema>::schema(),
        ));
        <PinnedTarget as utoipa::ToSchema>::schemas(schemas);
    }
}

/// The open room's target, as its header shows it (the state's `roomTarget`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct TargetBadge {
    /// What the chip says: `Server`, or the hut's name and the folder's last part
    /// (`workstation · api`).
    pub label: String,
    /// The hut; none: the server's own machine.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<MachineId>,
    /// The folder on the hut.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    /// Whether the hut can take a turn now (the server's machine always can).
    pub online: bool,
    /// The room chose it (a dot on the chip); `false`: `auto`.
    pub own: bool,
    /// Messages wait for the hut to come online: the room offers `Answer from the server this
    /// time` and `Change target`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub waiting: bool,
}

impl TargetBadge {
    /// The server's own machine, as `auto` resolves it with no project hut.
    #[must_use]
    pub fn server() -> Self {
        Self {
            label: SERVER_LABEL.to_owned(),
            machine: None,
            folder: None,
            online: true,
            own: false,
            waiting: false,
        }
    }
}

/// What the target chip says for the server's own machine.
pub const SERVER_LABEL: &str = "Server";

/// A hut the picker lists.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct TargetHut {
    /// Its runner's machine.
    pub machine: MachineId,
    /// Its name for people.
    pub label: String,
    /// Whether it can take a turn now.
    pub online: bool,
    /// Its runner has the ACP engine, so the ACP agent's models run there.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub acp: bool,
}

/// A model the room's target can't run, and why, for the model chip to grey it out and offer
/// to set it up.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
pub struct UnavailableModel {
    /// The model's id.
    pub model: String,
    /// Why not, in one plain line (`Gemini isn't set up on Workstation yet`).
    pub why: String,
    /// What the device lacks to run it (`acp`: Gemini's CLI; `claude`: Claude Code or its
    /// sign-in).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub missing_engine: Option<crate::engine_setup::SetupEngine>,
    /// The device, as guided setup names it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine: Option<MachineId>,
    /// The device's name for people.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_label: Option<String>,
    /// Guided setup can install or sign in what is missing there.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub can_auto_setup: bool,
    /// Another online device that runs the model already.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fallback_machine: Option<MachineId>,
    /// That device's name for people.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fallback_label: Option<String>,
}

/// `GET /api/rooms/{id}/target` (and `POST`'s answer): the room's own target, what it runs on
/// now, the huts to choose from and the models its target can't run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RoomTargetPage {
    /// The room.
    pub room: RoomId,
    /// Its own choice (`auto` when it has none).
    pub target: RoomTarget,
    /// What it resolves to now.
    pub current: TargetBadge,
    /// Whether the room may be pinned: Main, an agent's room and a family member's room can't.
    pub pinnable: bool,
    /// Why it can't, when it can't.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
    /// The huts, in the runners' order. Their recent folders come from `GET
    /// /api/runner/folders?machine=`.
    #[serde(default)]
    pub huts: Vec<TargetHut>,
    /// The models the current target can't run.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unavailable: Vec<UnavailableModel>,
}

/// `POST /api/rooms/{id}/target`: a new target (`"auto"` or `{ machine, cwd, worktree? }`), or
/// `{ "serverOnce": true }` to answer the messages waiting for an offline hut on the server's
/// machine this time, leaving the target as it is. A target that can't be chosen is refused
/// with 400.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
pub struct RoomTargetChange {
    /// The new target; none with `serverOnce`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<RoomTarget>,
    /// Answer what waits on the server's machine this time.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub server_once: bool,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_target_is_auto_or_a_hut_and_a_folder() {
        let auto: RoomTarget =
            serde_json::from_value(json!("auto")).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(auto, RoomTarget::Auto);
        assert_eq!(
            serde_json::to_value(&auto).unwrap_or_default(),
            json!("auto")
        );
        let pinned: RoomTarget =
            serde_json::from_value(json!({ "machine": "workstation", "cwd": "~/api" }))
                .unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(
            pinned
                .pinned()
                .map(|p| (p.machine.as_str(), p.cwd.as_str(), p.worktree)),
            Some(("workstation", "~/api", false))
        );
        assert_eq!(
            serde_json::to_value(&pinned).unwrap_or_default(),
            json!({ "machine": "workstation", "cwd": "~/api" })
        );
        assert!(serde_json::from_value::<RoomTarget>(json!("server")).is_err());
        assert!(serde_json::from_value::<RoomTarget>(json!({ "machine": "x" })).is_err());
    }

    #[test]
    fn a_change_is_a_target_or_the_server_once() {
        let change: RoomTargetChange =
            serde_json::from_value(json!({ "serverOnce": true })).unwrap_or_else(|e| panic!("{e}"));
        assert!(change.server_once);
        assert_eq!(change.target, None);
        let change: RoomTargetChange = serde_json::from_value(
            json!({ "target": { "machine": "laptop", "cwd": "/src", "worktree": true } }),
        )
        .unwrap_or_else(|e| panic!("{e}"));
        assert!(!change.server_once);
        assert!(
            change
                .target
                .as_ref()
                .and_then(RoomTarget::pinned)
                .is_some_and(|p| p.worktree)
        );
    }

    #[test]
    fn the_server_badge_is_online_and_not_the_rooms_own() {
        assert_eq!(
            serde_json::to_value(TargetBadge::server()).unwrap_or_default(),
            json!({ "label": "Server", "online": true, "own": false })
        );
    }
}
