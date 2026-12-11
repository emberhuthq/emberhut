//! Pairing in a sealed session (`docs/sealed.md`, "Pairing in a sealed session"): four CPace
//! slots, one per outstanding code, so the code itself is never sent.
//!
//! The device runs an initiator per slot, all with its one code; the machine runs a responder
//! per slot, each with one of its outstanding codes (newest first) or, for a slot without one,
//! a random password, so every slot does the same work. Only the slot whose code is the
//! device's gives both sides one key; its tags confirm it.

use curve25519_dalek::scalar::Scalar;
use opensecond_identity::{CodeHash, MachineId, Role, sealed_confirm, sealed_pair_channel};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

use crate::cpace::{CpaceError, confirm_tag, generator, isk, sample_scalar, share, shared_point};

/// The number of slots.
pub const SLOTS: usize = 4;

/// The four shares or tags of one side.
pub type Four = [[u8; 32]; SLOTS];

fn slot_byte(slot: usize) -> u8 {
    u8::try_from(slot).unwrap_or(u8::MAX)
}

/// One slot's ISK, and the confirmation tags it gives.
fn slot_key(
    sid: &[u8; 32],
    slot: usize,
    k: &[u8; 32],
    ya: &[u8; 32],
    yb: &[u8; 32],
) -> Zeroizing<[u8; 64]> {
    let ad = [slot_byte(slot)];
    isk(sid, k, ya, &ad, yb, &ad)
}

fn tag(key: &[u8; 64], role: Role, slot: usize, sid: &[u8; 32]) -> [u8; 32] {
    confirm_tag(key, &sealed_confirm(role, slot_byte(slot), sid))
}

/// The device's side of a pairing attempt, after it sent `start`.
pub struct DevicePairing {
    sid: [u8; 32],
    scalars: [Scalar; SLOTS],
    shares: Four,
}

impl std::fmt::Debug for DevicePairing {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DevicePairing").finish_non_exhaustive()
    }
}

/// No slot's tag verified: the code is wrong (or used, or expired).
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("That code isn't right. Check it, or make a new one.")]
pub struct WrongCode;

impl DevicePairing {
    /// Starts an attempt to pair with `machine` in the session whose handshake hash is `sid`,
    /// with the code typed as `typed`; gives the four shares for `start`.
    ///
    /// # Errors
    ///
    /// [`CpaceError`] when there is no randomness (or, impossibly, the generator is the
    /// identity).
    pub fn start(
        machine: &MachineId,
        sid: [u8; 32],
        typed: &str,
    ) -> Result<(Self, Four), CpaceError> {
        let scalars = [
            sample_scalar()?,
            sample_scalar()?,
            sample_scalar()?,
            sample_scalar()?,
        ];
        Self::start_with(machine, sid, &CodeHash::of_typed(typed), scalars)
    }

    pub(crate) fn start_with(
        machine: &MachineId,
        sid: [u8; 32],
        code: &CodeHash,
        scalars: [Scalar; SLOTS],
    ) -> Result<(Self, Four), CpaceError> {
        let g = generator(code.as_bytes(), &sealed_pair_channel(machine), &sid)?;
        let shares = scalars.map(|y| share(&y, &g));
        Ok((
            Self {
                sid,
                scalars,
                shares,
            },
            shares,
        ))
    }

    /// Finishes with the machine's shares and tags: the slot whose tag verifies, and the
    /// device's own tag for it, for `finish`.
    ///
    /// # Errors
    ///
    /// [`WrongCode`] when none does.
    pub fn finish(&self, shares: &Four, confirms: &Four) -> Result<(u8, [u8; 32]), WrongCode> {
        for slot in 0..SLOTS {
            let Ok(k) = shared_point(&self.scalars[slot], &shares[slot]) else {
                continue;
            };
            let key = slot_key(&self.sid, slot, &k, &self.shares[slot], &shares[slot]);
            let expected = tag(&key, Role::Machine, slot, &self.sid);
            if bool::from(expected.ct_eq(&confirms[slot])) {
                return Ok((slot_byte(slot), tag(&key, Role::Device, slot, &self.sid)));
            }
        }
        Err(WrongCode)
    }
}

/// The machine's side of a pairing attempt, after it answered `start`.
pub struct MachinePairing {
    sid: [u8; 32],
    keys: [Zeroizing<[u8; 64]>; SLOTS],
    codes: usize,
}

impl std::fmt::Debug for MachinePairing {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MachinePairing")
            .field("codes", &self.codes)
            .finish_non_exhaustive()
    }
}

/// What the machine answers `start` with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StartAnswer {
    /// Its share for each slot.
    pub shares: Four,
    /// Its confirmation tag for each slot.
    pub confirms: Four,
}

impl MachinePairing {
    /// Answers `start`'s `shares` in the session whose handshake hash is `sid`, giving slots
    /// 0 upwards to `codes` (the outstanding codes' stored hashes, newest first; at most four
    /// are used) and a random password to each slot without one.
    ///
    /// # Errors
    ///
    /// [`CpaceError::Share`] when a share doesn't decode or gives the identity (the attempt
    /// answers 400 and stays counted); [`CpaceError::Random`] without randomness.
    pub fn answer(
        machine: &MachineId,
        sid: [u8; 32],
        shares: &Four,
        codes: &[CodeHash],
    ) -> Result<(Self, StartAnswer), CpaceError> {
        let scalars = [
            sample_scalar()?,
            sample_scalar()?,
            sample_scalar()?,
            sample_scalar()?,
        ];
        let mut fillers = [[0_u8; 32]; SLOTS];
        for filler in &mut fillers {
            getrandom::getrandom(filler).map_err(|_| CpaceError::Random)?;
        }
        Self::answer_with(machine, sid, shares, codes, scalars, fillers)
    }

    pub(crate) fn answer_with(
        machine: &MachineId,
        sid: [u8; 32],
        shares: &Four,
        codes: &[CodeHash],
        scalars: [Scalar; SLOTS],
        fillers: Four,
    ) -> Result<(Self, StartAnswer), CpaceError> {
        let channel = sealed_pair_channel(machine);
        let mut answer = StartAnswer {
            shares: [[0; 32]; SLOTS],
            confirms: [[0; 32]; SLOTS],
        };
        let mut keys: [Zeroizing<[u8; 64]>; SLOTS] =
            std::array::from_fn(|_| Zeroizing::new([0; 64]));
        for slot in 0..SLOTS {
            let prs = codes
                .get(slot)
                .map_or(fillers[slot], |code| *code.as_bytes());
            let g = generator(&prs, &channel, &sid)?;
            let yb = share(&scalars[slot], &g);
            let k = shared_point(&scalars[slot], &shares[slot])?;
            let key = slot_key(&sid, slot, &k, &shares[slot], &yb);
            answer.shares[slot] = yb;
            answer.confirms[slot] = tag(&key, Role::Machine, slot, &sid);
            keys[slot] = key;
        }
        Ok((
            Self {
                sid,
                keys,
                codes: codes.len().min(SLOTS),
            },
            answer,
        ))
    }

    /// Whether `confirm` is the device's tag for `slot`, a slot with a code; the code is
    /// `codes[slot]` of [`MachinePairing::answer`].
    #[must_use]
    pub fn check(&self, slot: u8, confirm: &[u8; 32]) -> bool {
        let slot = usize::from(slot);
        if slot >= self.codes {
            return false;
        }
        let expected = tag(&self.keys[slot], Role::Device, slot, &self.sid);
        bool::from(expected.ct_eq(confirm))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn machine() -> MachineId {
        opensecond_identity::SecretKey::from_bytes(&[3; 32]).machine_id()
    }

    #[test]
    fn the_right_codes_slot_confirms_on_both_sides() {
        let sid = [7; 32];
        let (device, shares) = DevicePairing::start(&machine(), sid, "abcd-efgh").unwrap();
        let codes = [
            CodeHash::of_typed("WXYZ-2345"),
            CodeHash::of_typed("ABCD-EFGH"),
        ];
        let (pairing, answer) = MachinePairing::answer(&machine(), sid, &shares, &codes).unwrap();
        let (slot, confirm) = device.finish(&answer.shares, &answer.confirms).unwrap();
        assert_eq!(slot, 1);
        assert!(pairing.check(slot, &confirm));
        assert!(!pairing.check(0, &confirm));
        assert!(
            !pairing.check(3, &confirm),
            "a slot without a code never pairs"
        );
    }

    #[test]
    fn a_wrong_code_or_another_session_confirms_nothing() {
        let (device, shares) = DevicePairing::start(&machine(), [7; 32], "abcd-efgh").unwrap();
        let codes = [CodeHash::of_typed("WXYZ-2345")];
        let (_, answer) = MachinePairing::answer(&machine(), [7; 32], &shares, &codes).unwrap();
        assert_eq!(
            device.finish(&answer.shares, &answer.confirms),
            Err(WrongCode)
        );
        let right = [CodeHash::of_typed("abcd-efgh")];
        let (_, elsewhere) = MachinePairing::answer(&machine(), [8; 32], &shares, &right).unwrap();
        assert_eq!(
            device.finish(&elsewhere.shares, &elsewhere.confirms),
            Err(WrongCode),
            "the handshake hash binds the attempt to its session"
        );
    }

    #[test]
    fn a_share_that_gives_the_identity_is_refused() {
        let codes = [CodeHash::of_typed("ABCD-EFGH")];
        let shares = [[0; 32]; SLOTS];
        assert_eq!(
            MachinePairing::answer(&machine(), [7; 32], &shares, &codes).unwrap_err(),
            CpaceError::Share
        );
    }
}
