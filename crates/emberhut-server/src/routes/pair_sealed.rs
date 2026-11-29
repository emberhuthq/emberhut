//! Pairing through the relay, in a pairing session: `POST /api/auth/pair/sealed/start` and
//! `POST /api/auth/pair/sealed/finish` (`docs/sealed.md`, "Pairing in a sealed session"). The
//! code is never sent: four CPace slots, bound to the session's handshake hash, prove it.

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use emberhut_api::auth::AuthReply;
use emberhut_api::ids::InstallId;
use emberhut_api::sealed::{PairFinish, PairStart, PairStartAnswer, SLOTS};
use emberhut_core::DeviceDetails;
use emberhut_core::pairing::PairingRefusal;
use emberhut_identity::{Base64Bytes, CodeHash, UnixMillis};
use emberhut_sealed::CloseCode;
use emberhut_sealed::pairing::MachinePairing;

use crate::app::AppState;
use crate::error::{ApiError, refusal_message};
use crate::extract::{Invalid, JsonBody, Valid};
use crate::identity::Machine;
use crate::sealed::{Pairing, SealedPeer};
use crate::services::pairing::PairingError;

/// The sentence for a start or finish that broke the exchange's rules.
const FAILED: &str = "Pairing failed. Try again.";

fn refused(status: StatusCode, error: &str) -> Response {
    (status, Json(AuthReply::refused(status.as_u16(), error))).into_response()
}

/// Ends the pairing session's attempt with `pairing-over`, and answers `response`.
fn over(peer: &SealedPeer, response: Response) -> Response {
    *peer.pairing() = Pairing::Over;
    peer.close(CloseCode::PairingOver);
    response
}

/// The device's four CPace shares; the machine answers its own four and a confirmation tag
/// per slot. Only in a pairing session, once, within 10 s of its `accept`; the attempt counts
/// on the wrong-code brake from here.
#[utoipa::path(
    post,
    path = "/api/auth/pair/sealed/start",
    tag = "auth",
    request_body = PairStart,
    responses(
        (status = 200, description = "The machine's shares and tags", body = PairStartAnswer),
        (status = 400, description = "A share that doesn't decode, or a second start", body = AuthReply),
        (status = 401, description = "Not in a pairing session", body = AuthReply),
        (
            status = 429,
            description = "Too many wrong codes lately, for every caller",
            body = AuthReply,
            headers(("retry-after" = u64, description = "Seconds until a code is taken again"))
        ),
    )
)]
pub(super) async fn start(
    State(app): State<AppState>,
    peer: Option<Extension<SealedPeer>>,
    body: Result<JsonBody, Invalid>,
) -> Response {
    let Some(Extension(peer)) = peer.filter(|Extension(peer)| peer.row().is_none()) else {
        return ApiError::SignInRequired.into_response();
    };
    if !matches!(*peer.pairing(), Pairing::Waiting) {
        return over(&peer, refused(StatusCode::BAD_REQUEST, FAILED));
    }
    let Ok(JsonBody(body)) = body else {
        return over(&peer, refused(StatusCode::BAD_REQUEST, FAILED));
    };
    let Ok(start) = serde_json::from_value::<PairStart>(body) else {
        return over(&peer, refused(StatusCode::BAD_REQUEST, FAILED));
    };
    let (attempt, codes) = match app.pairing().sealed_start().await {
        Ok(started) => started,
        Err(error) => return over(&peer, ApiError::from(error).into_response()),
    };
    let Some(machine) = app.machine() else {
        return over(&peer, ApiError::Internal.into_response());
    };
    let shares = start.shares.map(Base64Bytes::into_bytes);
    let hashes: Vec<CodeHash> = codes
        .iter()
        .map(|(_, hash)| CodeHash::from_bytes(*hash.as_bytes()))
        .collect();
    match MachinePairing::answer(&machine.id(), peer.handshake_hash(), &shares, &hashes) {
        Ok((exchange, answer)) => {
            *peer.pairing() = Pairing::Started {
                exchange: Box::new(exchange),
                codes: codes.into_iter().map(|(id, _)| id).collect(),
                attempt,
            };
            Json(PairStartAnswer {
                ok: true,
                status: 200,
                shares: answer.shares.map(Base64Bytes::new),
                confirms: answer.confirms.map(Base64Bytes::new),
            })
            .into_response()
        }
        // The attempt stays counted.
        Err(_) => over(&peer, refused(StatusCode::BAD_REQUEST, FAILED)),
    }
}

/// The device's slot and its confirmation tag, with its install, name and model: the code is
/// used up and the device's row made, with the session's identity key on it, and the session
/// becomes the new row's device session. The answer is pairing's, with `machine` and the
/// first relay `ticket`.
#[utoipa::path(
    post,
    path = "/api/auth/pair/sealed/finish",
    tag = "auth",
    request_body = PairFinish,
    responses(
        (status = 200, description = "Paired: the device's session and its relay ticket", body = AuthReply),
        (status = 400, description = "No start in this session, or a slot that isn't 0 to 3", body = AuthReply),
        (status = 401, description = "The tag doesn't verify, or the code was used or expired meanwhile", body = AuthReply),
    )
)]
pub(super) async fn finish(
    State(app): State<AppState>,
    peer: Option<Extension<SealedPeer>>,
    body: Result<JsonBody, Invalid>,
) -> Response {
    let Some(Extension(peer)) = peer.filter(|Extension(peer)| peer.row().is_none()) else {
        return ApiError::SignInRequired.into_response();
    };
    let Ok(JsonBody(body)) = body else {
        return over(&peer, refused(StatusCode::BAD_REQUEST, FAILED));
    };
    let Ok(Valid(request)) = Valid::<PairFinish>::check(body) else {
        return over(&peer, refused(StatusCode::BAD_REQUEST, FAILED));
    };
    let started = std::mem::replace(&mut *peer.pairing(), Pairing::Over);
    let Pairing::Started {
        exchange,
        codes,
        attempt,
    } = started
    else {
        return over(&peer, refused(StatusCode::BAD_REQUEST, FAILED));
    };
    let slot = usize::from(request.slot);
    if slot >= SLOTS {
        return over(&peer, refused(StatusCode::BAD_REQUEST, FAILED));
    }
    let wrong = refusal_message(PairingRefusal::Unknown);
    let (Some(code), true) = (
        codes.get(slot),
        exchange.check(request.slot, request.confirm.as_bytes()),
    ) else {
        return over(&peer, refused(StatusCode::UNAUTHORIZED, &wrong));
    };
    let device = DeviceDetails::new(
        Some(&request.name),
        Some(&request.model),
        request.install.as_ref().map(InstallId::as_str),
    );
    let key = peer.key();
    let (session, change) = match app
        .pairing()
        .sealed_redeem(attempt, *code, &device, key.as_bytes())
        .await
    {
        Ok(paired) => paired,
        Err(PairingError::Refused(refusal)) => {
            return over(
                &peer,
                refused(StatusCode::UNAUTHORIZED, &refusal_message(refusal)),
            );
        }
        Err(error) => return over(&peer, ApiError::from(error).into_response()),
    };
    app.sealed().displaced(change);
    let now = UnixMillis::try_from(std::time::SystemTime::now()).unwrap_or(UnixMillis::MAX);
    let ticket = app.sealed().issue_ticket(session.device, now).await.ok();
    peer.paired(session.device);
    Json(AuthReply {
        machine: app.machine().map(Machine::identity),
        ticket,
        ..super::auth::accepted(&session)
    })
    .into_response()
}
