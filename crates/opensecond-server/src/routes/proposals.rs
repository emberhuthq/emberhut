//! `POST /api/rooms/{id}/proposals/{proposal_id}/start` and `.../dismiss`: the person's answer
//! to a task the assistant proposed under one of its replies.

use axum::Json;
use axum::extract::rejection::PathRejection;
use axum::extract::{Path, State};
use opensecond_api::error::ErrorBody;
use opensecond_api::ids::ProposalId;
use opensecond_api::proposals::ProposalReply;
use opensecond_core::RoomId;

use crate::app::AppState;
use crate::error::ApiError;
use crate::extract::SignedIn;
use crate::services::task_threads::TaskThreadError;

/// The room and proposal a path names, both positive.
fn ids(path: Result<Path<(i64, i64)>, PathRejection>) -> Result<(RoomId, ProposalId), ApiError> {
    let refused =
        || TaskThreadError::Refused("Room and proposal ids must be positive numbers".to_owned());
    let Path((room, proposal)) = path.map_err(|_| refused())?;
    if room <= 0 || proposal <= 0 {
        return Err(refused().into());
    }
    Ok((RoomId::new(room), ProposalId::new(proposal)))
}

/// Starts a proposed task: branches its answer into a task thread whose worker starts now.
/// Starting one already started answers it as it is.
#[utoipa::path(
    post,
    path = "/api/rooms/{id}/proposals/{proposal_id}/start",
    tag = "tasks",
    security(("bearer" = [])),
    params(
        ("id" = i64, Path, description = "The room the proposal was made in"),
        ("proposal_id" = i64, Path, description = "The proposal's id")
    ),
    responses(
        (status = 200, description = "The proposal, started, with its task and thread", body = ProposalReply),
        (status = 400, description = "Invalid room or proposal id, or the answer can't be branched", body = ErrorBody),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
        (status = 404, description = "No such proposal in this room", body = ErrorBody),
    )
)]
pub(super) async fn start(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    path: Result<Path<(i64, i64)>, PathRejection>,
) -> Result<Json<ProposalReply>, ApiError> {
    SignedIn::acting(device)?;
    let (room, proposal) = ids(path)?;
    let proposal = app
        .proposals()
        .start(room, proposal, app.task_threads())
        .await?;
    Ok(Json(ProposalReply { ok: true, proposal }))
}

/// Sets a proposed task aside (Not now). One already started stays started.
#[utoipa::path(
    post,
    path = "/api/rooms/{id}/proposals/{proposal_id}/dismiss",
    tag = "tasks",
    security(("bearer" = [])),
    params(
        ("id" = i64, Path, description = "The room the proposal was made in"),
        ("proposal_id" = i64, Path, description = "The proposal's id")
    ),
    responses(
        (status = 200, description = "The proposal as it is now", body = ProposalReply),
        (status = 400, description = "Invalid room or proposal id", body = ErrorBody),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
        (status = 404, description = "No such proposal in this room", body = ErrorBody),
    )
)]
pub(super) async fn dismiss(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    path: Result<Path<(i64, i64)>, PathRejection>,
) -> Result<Json<ProposalReply>, ApiError> {
    SignedIn::acting(device)?;
    let (room, proposal) = ids(path)?;
    let proposal = app.proposals().dismiss(room, proposal).await?;
    Ok(Json(ProposalReply { ok: true, proposal }))
}
