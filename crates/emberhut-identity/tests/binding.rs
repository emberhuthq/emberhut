//! What emberhut's binding fixes on the wire: the literal prefixes, the pairing address, the
//! documented encodings, and the signature rule of the shared vectors.

#![expect(clippy::unwrap_used, reason = "tests")]

use ed25519_dalek::VerifyingKey;
use emberhut_identity::statement::prefix;
use emberhut_identity::{
    Host, MachineId, PairingLink, PublicKey, Role, Scheme, SealedStaticStatement, Statement,
    UnixMillis, sealed_confirm, sealed_pair_channel, sealed_prologue,
};

#[test]
fn the_prefixes_are_the_documented_ones() {
    assert_eq!(
        [
            prefix::MACHINE_ID,
            prefix::PROBE,
            prefix::RELAY_AUTH,
            prefix::LINK,
            prefix::UNLINK,
            prefix::RELAY_TICKET,
            prefix::DEVICE_KEY,
            prefix::KEY_HANDOVER,
            prefix::SEALED_STATIC,
            prefix::SEALED_PROLOGUE,
            prefix::SEALED_PAIR,
            prefix::SEALED_CONFIRM,
        ],
        [
            "emberhut machine id v1",
            "emberhut probe v1",
            "emberhut relay auth v1",
            "emberhut link v1",
            "emberhut unlink v1",
            "emberhut relay ticket v1",
            "emberhut device key v1",
            "emberhut key handover v1",
            "emberhut sealed static v1",
            "emberhut sealed prologue v1",
            "emberhut sealed pair v1",
            "emberhut sealed confirm v1",
        ]
    );
}

#[test]
fn pairing_links_point_at_emberhut() {
    let id: MachineId = "aaaabbbbccccddddeeeeffffgggghhhh".parse().unwrap();
    let link = PairingLink::new(id, "ABCD-EFGH", vec!["http://192.0.2.1:18990".to_owned()]);
    let url = link.unwrap().to_url();
    assert_eq!(
        url,
        "https://emberhut.com/pair#id=aaaabbbbccccddddeeeeffffgggghhhh&code=ABCD-EFGH\
         &route=http%3A%2F%2F192.0.2.1%3A18990"
    );
    assert!(PairingLink::parse(&url).is_ok());
    assert!(PairingLink::parse(&url.replace("emberhut.com", "example.com")).is_err());
}

#[test]
fn the_documented_sealed_encodings() {
    let expires = UnixMillis::new(1_795_561_073_000).unwrap();
    let bytes = SealedStaticStatement::new(Role::Machine, [0x11; 32], expires).to_bytes();
    assert_eq!(bytes.len(), 85);
    assert_eq!(&bytes[..26], b"emberhut sealed static v1\0");
    assert_eq!(&bytes[77..], [0, 0, 1, 0xa2, 0x0f, 0xc7, 0xa9, 0x68]);

    let machine: MachineId = "aaaabbbbccccddddeeeeffffgggghhhh".parse().unwrap();
    let host = Host::normalize("relay.example.org", Scheme::Https).unwrap();
    let prologue = sealed_prologue(&machine, &host);
    assert_eq!(prologue.len(), 94);
    assert_eq!(&prologue[..28], b"emberhut sealed prologue v1\0");
    assert_eq!(sealed_pair_channel(&machine).len(), 60);
    assert!(sealed_confirm(Role::Device, 1, &[0; 32]).starts_with(b"emberhut sealed confirm v1\0"));
}

fn hex<const N: usize>(text: &serde_json::Value) -> [u8; N] {
    let text = text.as_str().unwrap();
    assert_eq!(text.len(), 2 * N);
    std::array::from_fn(|i| u8::from_str_radix(&text[2 * i..2 * i + 2], 16).unwrap())
}

/// The speccheck cases ("Taming the many `EdDSAs`") of the shared vectors. They sign raw messages,
/// which no public function verifies (only statements are), so this applies the rule's two
/// halves: this crate's key check, then ed25519-dalek's strict verification.
#[test]
fn the_speccheck_cases_follow_the_rule() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../emberhut-api/tests/fixtures/connect/signatures.json");
    let vectors: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let cases = vectors["speccheck"].as_array().unwrap();
    assert_eq!(cases.len(), 12);
    for case in cases {
        let key = hex(&case["publicKey"]);
        let message: [u8; 32] = hex(&case["message"]);
        let signature = ed25519_dalek::Signature::from_bytes(&hex(&case["signature"]));
        let accepted = PublicKey::from_bytes(&key).is_ok()
            && VerifyingKey::from_bytes(&key)
                .is_ok_and(|key| key.verify_strict(&message, &signature).is_ok());
        assert_eq!(Some(accepted), case["accept"].as_bool(), "{case}");
    }
}
