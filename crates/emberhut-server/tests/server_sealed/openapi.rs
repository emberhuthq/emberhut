//! Sealed-session `OpenAPI` status-coverage shard (`server_sealed`), verifying every documented
//! status for the CPace sealed pairing endpoints while keeping `emberhut_sealed`/`tokio_tungstenite`
//! test unwind tables isolated from `tests/server`.

use crate::openapi_common::{Covered, OpenApiShard, assert_shard_covered};

const COVERED: &[Covered] = &[
    Covered {
        method: "POST",
        path: emberhut_api::sealed::PAIR_START,
        status: 200,
        name: "a_sealed_pairing_pairs_through_its_two_routes",
        test: crate::sealed::a_sealed_pairing_pairs_through_its_two_routes,
    },
    Covered {
        method: "POST",
        path: emberhut_api::sealed::PAIR_FINISH,
        status: 200,
        name: "a_sealed_pairing_pairs_through_its_two_routes",
        test: crate::sealed::a_sealed_pairing_pairs_through_its_two_routes,
    },
    Covered {
        method: "POST",
        path: emberhut_api::sealed::PAIR_START,
        status: 400,
        name: "sealed_pairing_refuses_what_breaks_its_rules",
        test: crate::sealed::sealed_pairing_refuses_what_breaks_its_rules,
    },
    Covered {
        method: "POST",
        path: emberhut_api::sealed::PAIR_START,
        status: 401,
        name: "sealed_pairing_refuses_what_breaks_its_rules",
        test: crate::sealed::sealed_pairing_refuses_what_breaks_its_rules,
    },
    Covered {
        method: "POST",
        path: emberhut_api::sealed::PAIR_FINISH,
        status: 400,
        name: "sealed_pairing_refuses_what_breaks_its_rules",
        test: crate::sealed::sealed_pairing_refuses_what_breaks_its_rules,
    },
    Covered {
        method: "POST",
        path: emberhut_api::sealed::PAIR_FINISH,
        status: 401,
        name: "sealed_pairing_refuses_what_breaks_its_rules",
        test: crate::sealed::sealed_pairing_refuses_what_breaks_its_rules,
    },
    Covered {
        method: "POST",
        path: emberhut_api::sealed::PAIR_START,
        status: 429,
        name: "sealed_pairing_counts_on_the_wrong_code_brake",
        test: crate::sealed::sealed_pairing_counts_on_the_wrong_code_brake,
    },
];

#[test]
fn every_documented_status_is_exercised() {
    assert_shard_covered(COVERED, OpenApiShard::Sealed);
}
