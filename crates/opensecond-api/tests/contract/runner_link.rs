//! A runner's own connection to the server: the frames the server's requests and the runner's
//! answers go in, and a pairing without an address of its own.

use opensecond_api::runner::link::{CHUNK_BODY, CHUNK_HEADER, Chunk, FromRunner, ToRunner};
use opensecond_api::runner::pairing::{PairRunner, dials_out_only};
use serde::{Deserialize, Serialize};

use crate::support::{assert_round_trip, from_value};

/// The fixture: frames each way.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Frames {
    to_runner: Vec<ToRunner>,
    from_runner: Vec<FromRunner>,
}

#[test]
fn the_frames_keep_their_shape() {
    let frames: Frames = assert_round_trip("runner_link_frames.json");
    let [
        ToRunner::Request(send),
        ToRunner::Request(live),
        ToRunner::Request(upload),
        ..,
    ] = frames.to_runner.as_slice()
    else {
        panic!("three requests first: {:?}", frames.to_runner);
    };
    assert_eq!((send.id, send.method.as_str()), (1, "POST"));
    assert!(send.body.is_some() && !send.streamed);
    assert_eq!(live.query, "after=12");
    assert!(upload.streamed && upload.body.is_none());
    assert_eq!(frames.to_runner[3], ToRunner::End { id: 3 });
    assert_eq!(frames.to_runner[4], ToRunner::Cancel { id: 2 });
    assert_eq!(
        frames.from_runner[3],
        FromRunner::End {
            id: 5,
            error: Some("the file couldn't be read".to_owned())
        }
    );
}

#[test]
fn a_body_part_is_a_kind_byte_an_id_and_its_bytes() {
    let message = Chunk::body(u64::MAX - 1, b"part");
    assert_eq!(message.len(), CHUNK_HEADER + 4);
    assert_eq!(message[0], CHUNK_BODY);
    let chunk = Chunk::parse(&message).unwrap();
    assert_eq!(
        (chunk.kind, chunk.id, chunk.bytes),
        (CHUNK_BODY, u64::MAX - 1, &b"part"[..])
    );
    assert!(Chunk::parse(&message[..CHUNK_HEADER - 1]).is_none());
}

#[test]
fn a_runner_that_only_dials_out_pairs_without_an_address() {
    for url in ["", "connect", " connect "] {
        assert!(dials_out_only(url), "{url:?}");
    }
    assert!(!dials_out_only("http://192.0.2.7:8806"));
    let pair: PairRunner = from_value(serde_json::json!({
        "code": "ABCD-EFGH", "name": "laptop", "platform": "linux", "version": "1.4.0"
    }));
    assert_eq!(pair.url, "", "left out, it is empty");
}
