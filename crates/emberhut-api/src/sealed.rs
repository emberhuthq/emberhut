//! Sealed sessions (`docs/sealed.md`): the versions spoken, and the two routes a pairing session
//! is served, where a device pairs through the relay with CPace and never sends the code.
//!
//! The session itself (the Noise handshake, records, CPace) is `emberhut-sealed`'s; this module
//! has only what crosses the contract inside a session as JSON.

use serde::{Deserialize, Serialize};

use emberhut_identity::Base64Bytes;

use crate::ids::InstallId;

/// The sealed versions this build speaks, ascending: the route list's `sealed`.
pub const VERSIONS: &[u8] = &[1];

/// The number of slots in a sealed pairing attempt: one per outstanding code, at most four.
pub const SLOTS: usize = 4;

/// `POST`: a pairing session's CPace shares ([`PairStart`], [`PairStartAnswer`]).
pub const PAIR_START: &str = "/api/auth/pair/sealed/start";
/// `POST`: a pairing session's slot and confirmation ([`PairFinish`]), answered with
/// [`crate::auth::AuthReply`], `machine` and `ticket` included.
pub const PAIR_FINISH: &str = "/api/auth/pair/sealed/finish";

/// A CPace share: a ristretto255 element's 32-byte encoding.
pub type Share = Base64Bytes<32>;
/// A slot's confirmation tag: HMAC-SHA-256, 32 bytes.
pub type Confirm = Base64Bytes<32>;

/// `POST /api/auth/pair/sealed/start`: the device's share for each slot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct PairStart {
    /// Four shares (`Ya`), base64url, one per slot.
    #[cfg_attr(feature = "openapi", schema(value_type = [String; 4]))]
    pub shares: [Share; SLOTS],
}

/// The 200 answer to [`PairStart`]: the machine's share and confirmation tag for each slot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct PairStartAnswer {
    /// Always true on a 200.
    pub ok: bool,
    /// 200.
    pub status: u16,
    /// Four shares (`Yb`), base64url, one per slot.
    #[cfg_attr(feature = "openapi", schema(value_type = [String; 4]))]
    pub shares: [Share; SLOTS],
    /// Four of the machine's confirmation tags, one per slot.
    #[cfg_attr(feature = "openapi", schema(value_type = [String; 4]))]
    pub confirms: [Confirm; SLOTS],
}

/// `POST /api/auth/pair/sealed/finish`: the slot whose tag verified, the device's own tag for
/// it, and the device's description, read as in [`crate::auth::PairRequest`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct PairFinish {
    /// The slot: 0 to 3.
    #[cfg_attr(feature = "validate", garde(range(max = 3)))]
    pub slot: u8,
    /// The device's confirmation tag for the slot.
    #[cfg_attr(feature = "openapi", schema(value_type = String))]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub confirm: Confirm,
    /// This installation, as in pairing.
    #[serde(
        default,
        deserialize_with = "crate::serde_util::empty_as_none",
        skip_serializing_if = "Option::is_none"
    )]
    #[cfg_attr(feature = "validate", garde(dive))]
    pub install: Option<InstallId>,
    /// The device's name, as in pairing: at most 60 UTF-16 units.
    #[serde(default, deserialize_with = "crate::serde_util::null_as_default")]
    #[cfg_attr(feature = "validate", garde(length(utf16, max = 60)))]
    pub name: String,
    /// The kind of device, as in pairing: at most 40 UTF-16 units.
    #[serde(default, deserialize_with = "crate::serde_util::null_as_default")]
    #[cfg_attr(feature = "validate", garde(length(utf16, max = 40)))]
    pub model: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_start_has_four_shares() {
        let share = Base64Bytes::new([1; 32]);
        let json = serde_json::json!({ "shares": [share, share, share, share] });
        let start: PairStart = serde_json::from_value(json).unwrap();
        assert_eq!(start.shares, [share; SLOTS]);
        let three = serde_json::json!({ "shares": [share, share, share] });
        assert!(serde_json::from_value::<PairStart>(three).is_err());
    }

    #[test]
    fn a_finish_reads_like_pairing() {
        let json = serde_json::json!({
            "slot": 0, "confirm": Base64Bytes::new([2; 32]), "install": "", "name": null,
            "model": "linux"
        });
        let finish: PairFinish = serde_json::from_value(json).unwrap();
        assert_eq!(
            (finish.slot, finish.install, finish.name.as_str()),
            (0, None, "")
        );
    }
}
