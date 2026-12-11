//! Extensions, in hellos and `accept`: entries of a `u16` type, a `u16` length and that many
//! bytes, in ascending order of type, each type at most once, filling exactly their space.

/// One extension.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Extension {
    /// Its type.
    pub kind: u16,
    /// Its bytes.
    pub value: Vec<u8>,
}

/// A sequence of extensions, as read or to be written. Readers keep the types they don't know,
/// and ignore them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Extensions(Vec<Extension>);

/// A malformed sequence: an entry that runs past the end, or types out of order or repeated.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("malformed extensions")]
pub struct MalformedExtensions;

impl Extensions {
    /// No extensions.
    #[must_use]
    pub const fn new() -> Self {
        Self(Vec::new())
    }

    /// The extensions `entries`, which must be in ascending order of type, each once.
    ///
    /// # Errors
    ///
    /// [`MalformedExtensions`] when they aren't, or one is over 65,535 bytes.
    pub fn from_entries(entries: Vec<Extension>) -> Result<Self, MalformedExtensions> {
        let ascending = entries.windows(2).all(|pair| pair[0].kind < pair[1].kind);
        let fits = entries
            .iter()
            .all(|entry| u16::try_from(entry.value.len()).is_ok());
        if !ascending || !fits {
            return Err(MalformedExtensions);
        }
        Ok(Self(entries))
    }

    /// Reads a sequence that fills `bytes` exactly.
    ///
    /// # Errors
    ///
    /// [`MalformedExtensions`] when it doesn't, or when its types aren't ascending and unique.
    pub fn parse(mut bytes: &[u8]) -> Result<Self, MalformedExtensions> {
        let mut entries: Vec<Extension> = Vec::new();
        while !bytes.is_empty() {
            let [k0, k1, l0, l1, rest @ ..] = bytes else {
                return Err(MalformedExtensions);
            };
            let kind = u16::from_be_bytes([*k0, *k1]);
            let length = usize::from(u16::from_be_bytes([*l0, *l1]));
            if rest.len() < length || entries.last().is_some_and(|last| last.kind >= kind) {
                return Err(MalformedExtensions);
            }
            entries.push(Extension {
                kind,
                value: rest[..length].to_vec(),
            });
            bytes = &rest[length..];
        }
        Ok(Self(entries))
    }

    /// The entries, in order.
    #[must_use]
    pub fn entries(&self) -> &[Extension] {
        &self.0
    }

    /// The value of the entry of type `kind`, if there is one.
    #[must_use]
    pub fn get(&self, kind: u16) -> Option<&[u8]> {
        self.0
            .iter()
            .find(|entry| entry.kind == kind)
            .map(|entry| entry.value.as_slice())
    }

    /// The encoded length.
    #[must_use]
    pub fn len(&self) -> usize {
        self.0.iter().map(|entry| 4 + entry.value.len()).sum()
    }

    /// Whether there are none.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// Appends the encoding to `out`.
    pub(crate) fn write(&self, out: &mut Vec<u8>) {
        for entry in &self.0 {
            out.extend_from_slice(&entry.kind.to_be_bytes());
            // `from_entries` and `parse` bound every value to a u16's length.
            let length = u16::try_from(entry.value.len()).unwrap_or(u16::MAX);
            out.extend_from_slice(&length.to_be_bytes());
            out.extend_from_slice(&entry.value);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn entries_are_ascending_unique_and_exact() {
        let read = Extensions::parse(&[0, 1, 0, 1, 9, 0, 5, 0, 0]).unwrap();
        assert_eq!(read.get(1), Some(&[9][..]));
        assert_eq!(read.get(5), Some(&[][..]));
        assert_eq!(read.len(), 9);
        for malformed in [
            &[0, 1, 0, 2, 9][..],
            &[0, 1][..],
            &[0, 2, 0, 0, 0, 1, 0, 0][..],
            &[0, 1, 0, 0, 0, 1, 0, 0][..],
        ] {
            assert_eq!(Extensions::parse(malformed), Err(MalformedExtensions));
        }
        let mut out = Vec::new();
        read.write(&mut out);
        assert_eq!(out, [0, 1, 0, 1, 9, 0, 5, 0, 0]);
    }
}
