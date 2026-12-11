//! CPace (draft-irtf-cfrg-cpace-21) on ristretto255 with SHA-512, initiator-responder, without
//! the optional session-id output (`docs/sealed.md`, "CPace"). The draft's appendix B.3 vectors
//! check it.

use curve25519_dalek::ristretto::{CompressedRistretto, RistrettoPoint};
use curve25519_dalek::scalar::Scalar;
use curve25519_dalek::traits::Identity;
use hmac::{Hmac, KeyInit, Mac};
use sha2::{Digest, Sha256, Sha512};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

/// The group's domain-separation identifier.
pub const DSI: &[u8] = b"CPaceRistretto255";
/// The ISK's domain-separation identifier: `DSI || "_ISK"`.
pub const DSI_ISK: &[u8] = b"CPaceRistretto255_ISK";
/// SHA-512's input block size, which the generator string's zero padding fills to.
const BLOCK: usize = 128;

/// A CPace step that can't go on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum CpaceError {
    /// The generator is the identity (a correct map never gives it).
    #[error("CPace's generator is the identity")]
    Generator,
    /// The peer's share doesn't decode, or the shared point is the identity: the slot aborts.
    #[error("a CPace share that gives the identity")]
    Share,
    /// The operating system gave no randomness for a scalar.
    #[error("no randomness for a CPace scalar")]
    Random,
}

/// `prepend_len(x)`: the LEB128 length of `x`, then `x`.
fn prepend_len(x: &[u8], out: &mut Vec<u8>) {
    let mut length = x.len();
    loop {
        let byte = u8::try_from(length & 0x7f).unwrap_or(0);
        length >>= 7;
        if length == 0 {
            out.push(byte);
            break;
        }
        out.push(byte | 0x80);
    }
    out.extend_from_slice(x);
}

/// `lv_cat(parts…)`.
fn lv_cat(parts: &[&[u8]]) -> Vec<u8> {
    let mut out = Vec::new();
    for part in parts {
        prepend_len(part, &mut out);
    }
    out
}

/// The generator string: `lv_cat(DSI, PRS, zero_bytes(len_zpad), CI, sid)`.
#[must_use]
pub fn generator_string(prs: &[u8], ci: &[u8], sid: &[u8]) -> Vec<u8> {
    let length_of = |x: &[u8]| {
        let mut out = Vec::new();
        prepend_len(x, &mut out);
        out.len()
    };
    let used = length_of(prs) + length_of(DSI);
    let zpad = BLOCK.saturating_sub(1 + used);
    lv_cat(&[DSI, prs, &vec![0; zpad], ci, sid])
}

/// The generator `g`: RFC 9496's element derivation from 64 uniform bytes, on
/// `SHA-512(generator string)`.
///
/// # Errors
///
/// [`CpaceError::Generator`] when it is the identity.
pub fn generator(prs: &[u8], ci: &[u8], sid: &[u8]) -> Result<RistrettoPoint, CpaceError> {
    let hash: [u8; 64] = Sha512::digest(generator_string(prs, ci, sid)).into();
    let g = RistrettoPoint::from_uniform_bytes(&hash);
    if g == RistrettoPoint::identity() {
        return Err(CpaceError::Generator);
    }
    Ok(g)
}

/// `sample_scalar` on 32 bytes: the top 4 bits of the last cleared, read little-endian; below
/// 2^252, so below the group order. `None` for zero, which is drawn again.
#[must_use]
pub fn scalar_from_bytes(mut bytes: [u8; 32]) -> Option<Scalar> {
    bytes[31] &= 0x0f;
    let scalar = Option::<Scalar>::from(Scalar::from_canonical_bytes(bytes))?;
    (scalar != Scalar::ZERO).then_some(scalar)
}

/// `sample_scalar` from the operating system's randomness.
///
/// # Errors
///
/// [`CpaceError::Random`] when there is none.
pub fn sample_scalar() -> Result<Scalar, CpaceError> {
    loop {
        let mut bytes = Zeroizing::new([0_u8; 32]);
        getrandom::getrandom(bytes.as_mut()).map_err(|_| CpaceError::Random)?;
        if let Some(scalar) = scalar_from_bytes(*bytes) {
            return Ok(scalar);
        }
    }
}

/// A share: `encode(y · g)`.
#[must_use]
pub fn share(y: &Scalar, g: &RistrettoPoint) -> [u8; 32] {
    (y * g).compress().to_bytes()
}

/// `scalar_mult_vfy(y, X)`: the identity's encoding when `X` doesn't decode (RFC 9496 refuses
/// non-canonical encodings), else `encode(y · X)`.
#[must_use]
pub fn scalar_mult_vfy(y: &Scalar, x: &[u8; 32]) -> [u8; 32] {
    CompressedRistretto(*x)
        .decompress()
        .map_or([0; 32], |point| (y * point).compress().to_bytes())
}

/// `K`, refusing the identity: `scalar_mult_vfy(y, X)`, which aborts the slot when it is 32 zero
/// bytes.
///
/// # Errors
///
/// [`CpaceError::Share`] then.
pub fn shared_point(y: &Scalar, x: &[u8; 32]) -> Result<[u8; 32], CpaceError> {
    let k = scalar_mult_vfy(y, x);
    if bool::from(k.ct_eq(&[0; 32])) {
        return Err(CpaceError::Share);
    }
    Ok(k)
}

/// The intermediate session key: `SHA-512(lv_cat(DSI_ISK, sid, K) || lv_cat(Ya, ADa) ||
/// lv_cat(Yb, ADb))`.
#[must_use]
pub fn isk(
    sid: &[u8],
    k: &[u8; 32],
    ya: &[u8],
    ada: &[u8],
    yb: &[u8],
    adb: &[u8],
) -> Zeroizing<[u8; 64]> {
    let mut input = lv_cat(&[DSI_ISK, sid, k]);
    input.extend_from_slice(&lv_cat(&[ya, ada]));
    input.extend_from_slice(&lv_cat(&[yb, adb]));
    Zeroizing::new(Sha512::digest(&input).into())
}

/// A slot's confirmation tag: HMAC-SHA-256 keyed by its ISK, over `confirm_input`
/// (`sealed_confirm` in `opensecond-identity`).
#[must_use]
pub fn confirm_tag(isk: &[u8; 64], confirm_input: &[u8]) -> [u8; 32] {
    // The ISK is 64 bytes, SHA-256's block size: HMAC's own key length.
    let mut mac = <Hmac<Sha256> as KeyInit>::new(&(*isk).into());
    mac.update(confirm_input);
    mac.finalize().into_bytes().into()
}

/// `SHA-256(code)` of a typed code, normalised: the pairing's password, as the machine stores
/// it.
#[must_use]
pub fn prs_of_code(typed: &str) -> [u8; 32] {
    *opensecond_identity::CodeHash::of_typed(typed).as_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(text: &str) -> Vec<u8> {
        (0..text.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
            .collect()
    }

    fn arr(text: &str) -> [u8; 32] {
        hex(text).try_into().unwrap()
    }

    #[test]
    fn the_drafts_ristretto255_vectors() {
        let prs = b"Password";
        let ci = hex("0b415f696e69746961746f720b425f726573706f6e646572");
        let sid = hex("7e4b4791d6a8ef019b936c79fb7f2c57");
        assert_eq!(generator_string(prs, &ci, &sid).len(), 170);
        let g = generator(prs, &ci, &sid).unwrap();
        assert_eq!(
            g.compress().to_bytes(),
            arr("222b6b195fe84b1652badb6f6a3ae3d24341e7306967f0b8115b40d5698c7e56")
        );
        let ya = Option::<Scalar>::from(Scalar::from_canonical_bytes(arr(
            "da3d23700a9e5699258aef94dc060dfda5ebb61f02a5ea77fad53f4ff0976d08",
        )))
        .unwrap();
        let yb = Option::<Scalar>::from(Scalar::from_canonical_bytes(arr(
            "d2316b454718c35362d83d69df6320f38578ed5984651435e2949762d900b80d",
        )))
        .unwrap();
        let share_a = share(&ya, &g);
        let share_b = share(&yb, &g);
        assert_eq!(
            share_a,
            arr("d6bac480f2c386c394efc7c47adb9925dcd2630b64f240c50f8d0eec482b9157")
        );
        assert_eq!(
            share_b,
            arr("3ea7e0b19560d7c0b0f5734f63b955286dfa8232b5ebe63324e2d9e7433f7258")
        );
        let k = shared_point(&ya, &share_b).unwrap();
        assert_eq!(k, shared_point(&yb, &share_a).unwrap());
        assert_eq!(
            k,
            arr("80b69a8a76457ab6a4d7f887a4bf6b55a2f80ac19c333f917a05fc9887c8b40f")
        );
        let key = isk(&sid, &k, &share_a, b"ADa", &share_b, b"ADb");
        assert_eq!(
            key.to_vec(),
            hex(
                "b69effbf61b51d56401c0f65601abe428de8206feaaf0e32198896dcae7b35cd2b38950a39dfd5d4a79164614c2984f7daa460b588c1e80c3fa2068af7900447"
            )
        );
    }

    #[test]
    fn invalid_shares_give_the_identity() {
        let s = Option::<Scalar>::from(Scalar::from_canonical_bytes(arr(
            "7cd0e075fa7955ba52c02759a6c90dbbfc10e6d40aea8d283e407d88cf538a05",
        )))
        .unwrap();
        let x = arr("2c3c6b8c4f3800e7aef6864025b4ed79bd599117e427c41bd47d93d654b4a51c");
        assert_eq!(
            scalar_mult_vfy(&s, &x),
            arr("7c13645fe790a468f62c39beb7388e541d8405d1ade69d1778c5fe3e7f6b600e")
        );
        for invalid in [
            arr("2b3c6b8c4f3800e7aef6864025b4ed79bd599117e427c41bd47d93d654b4a51c"),
            [0; 32],
        ] {
            assert_eq!(scalar_mult_vfy(&s, &invalid), [0; 32]);
            assert_eq!(shared_point(&s, &invalid), Err(CpaceError::Share));
        }
    }

    #[test]
    fn scalars_clear_the_top_bits_and_refuse_zero() {
        assert!(scalar_from_bytes([0; 32]).is_none());
        let mut bytes = [0xff; 32];
        bytes[31] = 0xff;
        assert!(scalar_from_bytes(bytes).is_some());
        assert_eq!(generator_string(&[7; 32], &[1; 60], &[2; 32]).len(), 222);
    }
}
