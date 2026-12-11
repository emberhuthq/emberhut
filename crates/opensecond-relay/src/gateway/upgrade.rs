//! The gateway's two paths, and the WebSocket upgrade on them: the relay parses HTTP only for
//! these upgrades (and the directory's API), never for device traffic.
//!
//! Before an upgrade, the relay refuses with a plain HTTP answer that carries
//! `OpenSecond-Relay-Error` and the contract's error body. It never negotiates an extension, so
//! `permessage-deflate` is refused by leaving it out of the answer: sealed bytes don't compress.

use std::sync::Arc;

use axum::body::Body;
use http::{HeaderValue, Request, Response, StatusCode, header};
use hyper_util::rt::TokioIo;
use opensecond_identity::MachineId;
use tokio_tungstenite::WebSocketStream;
use tokio_tungstenite::tungstenite::handshake::derive_accept_key;
use tokio_tungstenite::tungstenite::protocol::{Role, WebSocketConfig};

use super::limit::{ClientAddr, retry_secs};
use super::wire::{SEALED_PATH, UPLINK_PATH};
use super::{Gateway, MAX_MESSAGE, MAX_WRITE, device, uplink};

/// The header on the relay's own refusals.
pub use opensecond_api::headers::OPENSECOND_RELAY_ERROR as RELAY_ERROR;

/// Which of the gateway's paths a request is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum GatewayRoute {
    /// `/v1/uplink`.
    Uplink,
    /// `/v1/sealed/<id>`, with a well-formed id.
    Sealed(MachineId),
    /// `/v1/sealed/...` with something that isn't an id.
    BadId,
}

/// The gateway route `path` names, if it is one of the gateway's.
pub(crate) fn route(path: &str) -> Option<GatewayRoute> {
    if path == UPLINK_PATH {
        return Some(GatewayRoute::Uplink);
    }
    let id = path.strip_prefix(SEALED_PATH)?;
    Some(match id.parse() {
        Ok(id) => GatewayRoute::Sealed(id),
        Err(_) => GatewayRoute::BadId,
    })
}

/// A plain HTTP refusal: `status`, `OpenSecond-Relay-Error: <word>`, and `{"error": ...}`.
pub(crate) fn refusal(
    status: StatusCode,
    word: &'static str,
    retry: Option<u32>,
) -> Response<Body> {
    let sentence = match word {
        "unknown-path" => "The relay has no such path.",
        "upgrade-required" => "This path takes a WebSocket.",
        "too-large" => "The request's head is too large.",
        "limit" => "Too many failed attempts from this address; try again later.",
        _ => "The relay refused the request.",
    };
    let body = serde_json::json!({ "error": sentence }).to_string();
    let mut response = Response::new(Body::from(body));
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    headers.insert(RELAY_ERROR, HeaderValue::from_static(word));
    if let Some(retry) = retry {
        headers.insert(header::RETRY_AFTER, HeaderValue::from(retry));
    }
    response
}

/// The `Sec-WebSocket-Key` of a well-formed WebSocket upgrade (RFC 6455, section 4.2.1), if
/// `request` is one.
fn upgrade_key<B>(request: &Request<B>) -> Option<HeaderValue> {
    let headers = request.headers();
    let has_token = |name: header::HeaderName, token: &str| {
        headers.get_all(name).iter().any(|value| {
            value.to_str().is_ok_and(|value| {
                value
                    .split(',')
                    .any(|part| part.trim().eq_ignore_ascii_case(token))
            })
        })
    };
    let is_upgrade = request.method() == http::Method::GET
        && request.version() == http::Version::HTTP_11
        && has_token(header::CONNECTION, "upgrade")
        && has_token(header::UPGRADE, "websocket")
        && headers
            .get(header::SEC_WEBSOCKET_VERSION)
            .is_some_and(|version| version == "13");
    if !is_upgrade {
        return None;
    }
    headers.get(header::SEC_WEBSOCKET_KEY).cloned()
}

/// The WebSocket settings of every connection the relay accepts: an 8 KiB read buffer, each
/// message written out as it is sent with at most 64 KiB waiting, and messages and frames
/// over 64 KiB refused (1009).
pub(crate) fn ws_config() -> WebSocketConfig {
    WebSocketConfig::default()
        .read_buffer_size(8 * 1024)
        .write_buffer_size(0)
        .max_write_buffer_size(MAX_MESSAGE + MAX_WRITE)
        .max_message_size(Some(MAX_MESSAGE))
        .max_frame_size(Some(MAX_MESSAGE))
}

/// A WebSocket over an upgraded HTTP/1.1 connection.
pub(crate) type Socket = WebSocketStream<TokioIo<hyper::upgrade::Upgraded>>;

impl Gateway {
    /// Answers a request for one of the gateway's paths, from `client`.
    pub(crate) fn handle(
        self: &Arc<Self>,
        route: GatewayRoute,
        mut request: Request<hyper::body::Incoming>,
        client: ClientAddr,
    ) -> Response<Body> {
        let refuse = |status: StatusCode, word: &'static str, retry: Option<u32>| {
            self.metrics.refused(status.as_str());
            refusal(status, word, retry)
        };
        let id = match route {
            GatewayRoute::BadId => return refuse(StatusCode::NOT_FOUND, "unknown-path", None),
            GatewayRoute::Uplink => None,
            GatewayRoute::Sealed(id) => Some(id),
        };
        let Some(key) = upgrade_key(&request) else {
            return refuse(StatusCode::UPGRADE_REQUIRED, "upgrade-required", None);
        };
        let over_limit = self.may_handshake(client).err();
        if let (Some(wait), Some(_)) = (over_limit, id) {
            self.metrics.limit_hit("failed-handshakes");
            return refuse(
                StatusCode::TOO_MANY_REQUESTS,
                "limit",
                Some(retry_secs(wait)),
            );
        }
        let upgrade = hyper::upgrade::on(&mut request);
        let gateway = Arc::clone(self);
        tokio::spawn(async move {
            let upgraded = match upgrade.await {
                Ok(upgraded) => upgraded,
                Err(error) => {
                    tracing::debug!(%error, "an upgrade didn't complete");
                    return;
                }
            };
            let socket = WebSocketStream::from_raw_socket(
                TokioIo::new(upgraded),
                Role::Server,
                Some(ws_config()),
            )
            .await;
            match id {
                None => uplink::run(gateway, socket, client, over_limit).await,
                Some(id) => device::run(gateway, socket, id, client).await,
            }
        });
        let mut response = Response::new(Body::empty());
        *response.status_mut() = StatusCode::SWITCHING_PROTOCOLS;
        let headers = response.headers_mut();
        headers.insert(header::CONNECTION, HeaderValue::from_static("upgrade"));
        headers.insert(header::UPGRADE, HeaderValue::from_static("websocket"));
        if let Ok(accept) = HeaderValue::from_str(&derive_accept_key(key.as_bytes())) {
            headers.insert(header::SEC_WEBSOCKET_ACCEPT, accept);
        }
        response
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_route_by_their_letter() {
        assert_eq!(route("/v1/uplink"), Some(GatewayRoute::Uplink));
        assert_eq!(route("/v1/uplink/"), None);
        let id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        assert_eq!(
            route(&format!("/v1/sealed/{id}")),
            Some(GatewayRoute::Sealed(id.parse().unwrap()))
        );
        for bad in [
            "/v1/sealed/",
            "/v1/sealed/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            "/v1/sealed/a",
        ] {
            assert_eq!(route(bad), Some(GatewayRoute::BadId), "{bad}");
        }
        assert_eq!(route("/v1/machines"), None);
    }

    #[test]
    fn only_a_websocket_upgrade_has_a_key() {
        let key = {
            use base64::Engine as _;
            base64::engine::general_purpose::STANDARD.encode([7_u8; 16])
        };
        let upgrade = |extra: &[(&str, &str)]| {
            let mut builder = Request::get("/v1/uplink")
                .header("connection", "keep-alive, Upgrade")
                .header("upgrade", "websocket")
                .header("sec-websocket-version", "13")
                .header("sec-websocket-key", key.as_str());
            for (name, value) in extra {
                builder = builder.header(*name, *value);
            }
            builder.body(()).unwrap()
        };
        assert!(upgrade_key(&upgrade(&[])).is_some());
        let mut post = upgrade(&[]);
        *post.method_mut() = http::Method::POST;
        assert!(upgrade_key(&post).is_none());
        let mut old = upgrade(&[]);
        old.headers_mut()
            .insert("sec-websocket-version", HeaderValue::from_static("8"));
        assert!(upgrade_key(&old).is_none());
    }
}
