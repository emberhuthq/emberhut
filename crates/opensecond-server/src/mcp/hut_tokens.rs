//! Per-(room, hut) bearer tokens for `/mcp/hut` (ADR 0038).
//!
//! Each pinned room session on a hut gets an in-memory hashed token scoped to `(room, machine)`.
//! Tokens are stored only as SHA-256 hashes alongside their issued plain value in memory, so a
//! server restart, target change, or forgotten runner immediately invalidates prior hut tokens.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use opensecond_core::{RandomError, RandomSource, RoomId, SecretHash, Token};

/// In-memory store of scoped room-hut MCP tokens. Cheap to clone; clones share state.
#[derive(Clone, Debug)]
pub struct HutTokens {
    random: Arc<dyn RandomSource>,
    inner: Arc<Mutex<Tokens>>,
}

#[derive(Debug, Default)]
struct Tokens {
    by_pair: HashMap<(RoomId, String), Token>,
    by_hash: HashMap<[u8; 32], (RoomId, String)>,
}

impl HutTokens {
    /// Creates an empty hut token store using `random` to mint new tokens.
    #[must_use]
    pub fn new(random: Arc<dyn RandomSource>) -> Self {
        Self {
            random,
            inner: Arc::default(),
        }
    }

    /// Returns the existing token for `(room, machine)` or issues a fresh one.
    ///
    /// # Errors
    ///
    /// [`RandomError`] if randomness generation fails.
    pub fn issue(&self, room: RoomId, machine: &str) -> Result<Token, RandomError> {
        let mut tokens = self.tokens();
        let key = (room, machine.to_owned());
        if let Some(token) = tokens.by_pair.get(&key) {
            return Ok(token.clone());
        }
        let token = Token::generate(self.random.as_ref())?;
        tokens.by_hash.insert(*token.hash().as_bytes(), key.clone());
        tokens.by_pair.insert(key, token.clone());
        Ok(token)
    }

    /// Verifies `presented` in constant-hash-lookup time and returns `(room, machine)` if active.
    #[must_use]
    pub fn verify(&self, presented: &str) -> Option<(RoomId, String)> {
        let hash = SecretHash::of(presented);
        self.tokens().by_hash.get(hash.as_bytes()).cloned()
    }

    /// Revokes every hut token issued for `room` (e.g. when its target changes).
    pub fn revoke_room(&self, room: RoomId) {
        let mut tokens = self.tokens();
        let victims: Vec<(RoomId, String)> = tokens
            .by_pair
            .keys()
            .filter(|(r, _)| *r == room)
            .cloned()
            .collect();
        for key in victims {
            if let Some(token) = tokens.by_pair.remove(&key) {
                tokens.by_hash.remove(token.hash().as_bytes());
            }
        }
    }

    /// Revokes every hut token issued for `machine` (e.g. when the runner is forgotten).
    pub fn revoke_machine(&self, machine: &str) {
        let mut tokens = self.tokens();
        let victims: Vec<(RoomId, String)> = tokens
            .by_pair
            .keys()
            .filter(|(_, m)| m == machine)
            .cloned()
            .collect();
        for key in victims {
            if let Some(token) = tokens.by_pair.remove(&key) {
                tokens.by_hash.remove(token.hash().as_bytes());
            }
        }
    }

    fn tokens(&self) -> MutexGuard<'_, Tokens> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests {
    use opensecond_core::OsRandom;

    use super::*;

    #[test]
    fn issues_verifies_and_revokes_per_room_and_machine() {
        let tokens = HutTokens::new(Arc::new(OsRandom));
        let room_a = RoomId::new(2);
        let room_b = RoomId::new(3);

        let tok_a1 = tokens.issue(room_a, "workstation").unwrap();
        let tok_a1_again = tokens.issue(room_a, "workstation").unwrap();
        assert_eq!(tok_a1.as_str(), tok_a1_again.as_str());
        assert_eq!(
            tokens.verify(tok_a1.as_str()),
            Some((room_a, "workstation".to_owned()))
        );

        let laptop_a = tokens.issue(room_a, "laptop").unwrap();
        let laptop_b = tokens.issue(room_b, "laptop").unwrap();
        assert_ne!(tok_a1.as_str(), laptop_a.as_str());
        assert_ne!(laptop_a.as_str(), laptop_b.as_str());

        tokens.revoke_room(room_a);
        assert_eq!(tokens.verify(tok_a1.as_str()), None);
        assert_eq!(tokens.verify(laptop_a.as_str()), None);
        assert_eq!(
            tokens.verify(laptop_b.as_str()),
            Some((room_b, "laptop".to_owned()))
        );

        tokens.revoke_machine("laptop");
        assert_eq!(tokens.verify(laptop_b.as_str()), None);
    }
}
