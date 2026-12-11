//! Hellos: the payload of messages 2 and 3 (`docs/sealed.md`, "A hello"), and the checks of the
//! static statement it carries.

use opensecond_identity::{
    PublicKey, Role, STATIC_KEY_LEN, SealedStaticStatement, Signature, StaticWindowError,
    UnixMillis,
};

use crate::extensions::{Extensions, MalformedExtensions};

/// A hello's length without extensions.
pub const HELLO_LEN: usize = 106;

/// A side's hello: its identity key and its static statement's `expires` and signature. The
/// static key itself is the handshake's (Noise's `rs`), never repeated here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hello {
    /// The sender's identity key.
    pub identity: PublicKey,
    /// The static statement's `expires`.
    pub expires: UnixMillis,
    /// The identity key's signature over the static statement.
    pub signature: Signature,
    /// Its extensions; version 1 defines none.
    pub extensions: Extensions,
}

/// A hello that doesn't read.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum HelloError {
    /// Shorter than its fields, or not exactly its extensions' length.
    #[error("a hello of the wrong length")]
    Length,
    /// Its extensions are malformed.
    #[error(transparent)]
    Extensions(#[from] MalformedExtensions),
    /// The identity key isn't a key (not a point, or a weak one).
    #[error("a hello's identity key doesn't read")]
    Key,
    /// `expires` is beyond the times a statement can carry.
    #[error("a hello's expires is out of range")]
    Expires,
}

/// A static statement that doesn't pass.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum StatementError {
    /// The signature doesn't verify under the hello's identity key, for this role and key.
    #[error("the static statement's signature doesn't verify")]
    Signature,
    /// The time window fails: a clock is wrong, or the statement is stale.
    #[error(transparent)]
    Window(#[from] StaticWindowError),
}

impl Hello {
    /// The hello's bytes.
    #[must_use]
    pub fn encode(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(HELLO_LEN + self.extensions.len());
        out.extend_from_slice(self.identity.as_bytes());
        out.extend_from_slice(&self.expires.get().to_be_bytes());
        out.extend_from_slice(&self.signature.to_bytes());
        let length = u16::try_from(self.extensions.len()).unwrap_or(u16::MAX);
        out.extend_from_slice(&length.to_be_bytes());
        self.extensions.write(&mut out);
        out
    }

    /// Reads a hello.
    ///
    /// # Errors
    ///
    /// [`HelloError`] when it doesn't read.
    pub fn parse(bytes: &[u8]) -> Result<Self, HelloError> {
        let (identity, rest) = bytes.split_first_chunk::<32>().ok_or(HelloError::Length)?;
        let (expires, rest) = rest.split_first_chunk::<8>().ok_or(HelloError::Length)?;
        let (signature, rest) = rest.split_first_chunk::<64>().ok_or(HelloError::Length)?;
        let (length, rest) = rest.split_first_chunk::<2>().ok_or(HelloError::Length)?;
        if rest.len() != usize::from(u16::from_be_bytes(*length)) {
            return Err(HelloError::Length);
        }
        let extensions = Extensions::parse(rest)?;
        let identity = PublicKey::from_bytes(identity).map_err(|_| HelloError::Key)?;
        let expires =
            UnixMillis::new(u64::from_be_bytes(*expires)).map_err(|_| HelloError::Expires)?;
        Ok(Self {
            identity,
            expires,
            signature: Signature::from_bytes(signature),
            extensions,
        })
    }

    /// Checks the static statement: signed by the hello's identity key, for `role` and the
    /// handshake's static key `static_key`, with a time window that passes at `now`.
    ///
    /// # Errors
    ///
    /// [`StatementError`] when it doesn't pass.
    pub fn check(
        &self,
        role: Role,
        static_key: &[u8; STATIC_KEY_LEN],
        now: UnixMillis,
    ) -> Result<(), StatementError> {
        let statement = SealedStaticStatement::new(role, *static_key, self.expires);
        self.identity
            .verify(&statement, &self.signature)
            .map_err(|_| StatementError::Signature)?;
        statement.check_window(now)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use opensecond_identity::SecretKey;

    use super::*;
    use crate::static_key::StaticKey;

    #[test]
    fn a_hello_reads_back_and_its_statement_is_checked() {
        let identity = SecretKey::from_bytes(&[4; 32]);
        let now = UnixMillis::new(1_795_561_073_000).unwrap();
        let key = StaticKey::generate(&identity, Role::Device, now).unwrap();
        let hello = key.hello(Extensions::new());
        let bytes = hello.encode();
        assert_eq!(bytes.len(), HELLO_LEN);
        let read = Hello::parse(&bytes).unwrap();
        assert_eq!(read, hello);
        assert_eq!(read.check(Role::Device, key.public(), now), Ok(()));
        assert_eq!(
            read.check(Role::Machine, key.public(), now),
            Err(StatementError::Signature),
            "the role is signed"
        );
        assert_eq!(
            read.check(Role::Device, &[9; 32], now),
            Err(StatementError::Signature),
            "the static key is signed"
        );
        assert_eq!(Hello::parse(&bytes[..105]), Err(HelloError::Length));
    }
}
