//! A side's static key: an X25519 key made at start and at least every 24 hours, never written
//! to disk, and its statement signed by the side's identity key.

use std::fmt;
use std::time::Duration;

use curve25519_dalek::montgomery::MontgomeryPoint;
use opensecond_identity::{
    PublicKey, Role, STATIC_KEY_LEN, SealedStaticStatement, SecretKey, Signature, UnixMillis,
};
use zeroize::Zeroizing;

use crate::extensions::Extensions;
use crate::hello::Hello;

/// How long a side keeps one static key before making the next: 24 hours.
pub const RENEW_AFTER: Duration = Duration::from_hours(24);

/// A static key, its statement's `expires`, and the identity key's signature over the statement.
#[derive(Clone)]
pub struct StaticKey {
    role: Role,
    secret: Zeroizing<[u8; STATIC_KEY_LEN]>,
    public: [u8; STATIC_KEY_LEN],
    identity: PublicKey,
    expires: UnixMillis,
    signature: Signature,
}

/// The operating system gave no randomness.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("the operating system can't provide randomness")]
pub struct RandomError;

impl StaticKey {
    /// A new static key for `role`, signed by `identity`, made at `now`: its statement expires
    /// 48 hours later.
    ///
    /// # Errors
    ///
    /// [`RandomError`] when the operating system can't provide randomness.
    pub fn generate(
        identity: &SecretKey,
        role: Role,
        now: UnixMillis,
    ) -> Result<Self, RandomError> {
        let mut secret = Zeroizing::new([0_u8; STATIC_KEY_LEN]);
        getrandom::getrandom(secret.as_mut()).map_err(|_| RandomError)?;
        let expires = later(now, SealedStaticStatement::LIFETIME);
        Ok(Self::from_secret(identity, role, *secret, expires))
    }

    /// The static key whose secret is `secret`, its statement expiring at `expires`. For keys
    /// that must be the same each time (the vectors); a live side uses [`StaticKey::generate`].
    #[must_use]
    pub fn from_secret(
        identity: &SecretKey,
        role: Role,
        secret: [u8; STATIC_KEY_LEN],
        expires: UnixMillis,
    ) -> Self {
        let public = MontgomeryPoint::mul_base_clamped(secret).to_bytes();
        let statement = SealedStaticStatement::new(role, public, expires);
        Self {
            role,
            secret: Zeroizing::new(secret),
            public,
            identity: identity.public_key(),
            expires,
            signature: identity.sign(&statement),
        }
    }

    /// Whose key it is.
    #[must_use]
    pub const fn role(&self) -> Role {
        self.role
    }

    /// The X25519 public key.
    #[must_use]
    pub const fn public(&self) -> &[u8; STATIC_KEY_LEN] {
        &self.public
    }

    /// The identity key that signed it.
    #[must_use]
    pub const fn identity(&self) -> &PublicKey {
        &self.identity
    }

    /// When its statement expires.
    #[must_use]
    pub const fn expires(&self) -> UnixMillis {
        self.expires
    }

    /// Whether it is due to be replaced at `now`: 24 hours after it was made.
    #[must_use]
    pub fn is_due(&self, now: UnixMillis) -> bool {
        let made = self
            .expires
            .get()
            .saturating_sub(duration_millis(SealedStaticStatement::LIFETIME));
        now.get() >= made.saturating_add(duration_millis(RENEW_AFTER))
    }

    /// The hello that presents it, with `extensions`.
    #[must_use]
    pub fn hello(&self, extensions: Extensions) -> Hello {
        Hello {
            identity: self.identity,
            expires: self.expires,
            signature: self.signature,
            extensions,
        }
    }

    pub(crate) fn secret(&self) -> &[u8; STATIC_KEY_LEN] {
        &self.secret
    }
}

impl fmt::Debug for StaticKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("StaticKey")
            .field("role", &self.role)
            .field("identity", &self.identity)
            .field("expires", &self.expires)
            .finish_non_exhaustive()
    }
}

fn duration_millis(duration: Duration) -> u64 {
    u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
}

/// `time` plus `duration`, held within the times a statement can carry.
pub(crate) fn later(time: UnixMillis, duration: Duration) -> UnixMillis {
    let millis = time.get().saturating_add(duration_millis(duration));
    UnixMillis::new(millis).unwrap_or(time)
}

#[cfg(test)]
mod tests {
    use opensecond_identity::Statement;

    use super::*;

    #[test]
    fn a_static_key_is_signed_by_its_identity_and_renewed_daily() {
        let identity = SecretKey::from_bytes(&[3; 32]);
        let now = UnixMillis::new(1_795_561_073_000).unwrap();
        let key = StaticKey::generate(&identity, Role::Machine, now).unwrap();
        let statement = SealedStaticStatement::new(Role::Machine, *key.public(), key.expires());
        let hello = key.hello(Extensions::new());
        assert_eq!(
            identity.public_key().verify(&statement, &hello.signature),
            Ok(())
        );
        assert_eq!(statement.to_bytes().len(), 87);
        assert!(!key.is_due(now));
        assert!(key.is_due(later(now, RENEW_AFTER)));
        assert!(format!("{key:?}").contains("StaticKey"));
    }
}
