//! Strict loopback SSRF guard, redirect blocker, and bounded HTTP client for external
//! out-of-process plugins (`ADR 0042` Phase 3).

use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;

use reqwest::Client;
use url::{Host, Url};

use crate::http::tls_config;

/// Maximum manifest JSON response accepted from an external plugin (`256 KiB`).
pub(crate) const MAX_MANIFEST_BYTES: usize = 256 * 1024;

/// Maximum hook JSON response accepted from an external plugin (`128 KiB`).
pub(crate) const MAX_HOOK_BYTES: usize = 128 * 1024;

/// Maximum MCP JSON-RPC response accepted from an external plugin (`512 KiB`).
pub(crate) const MAX_MCP_BYTES: usize = 512 * 1024;

/// Maximum proxied HTTP response accepted from an external plugin (`1 MiB`).
pub(crate) const MAX_PROXY_BYTES: usize = 1024 * 1024;

/// Errors raised by external plugin validation, lifecycle enforcement, SSRF checks, or loopback
/// transport.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum ExternalPluginError {
    /// Endpoint URL could not be parsed.
    #[error("invalid external plugin URL: {0}")]
    InvalidUrl(String),
    /// Endpoint violated the strict loopback-only SSRF policy.
    #[error("SSRF protection blocked non-loopback endpoint: {0}")]
    SsrfBlocked(String),
    /// Manifest failed structural or capability validation.
    #[error("invalid external plugin manifest: {0}")]
    InvalidManifest(String),
    /// Relative path failed traversal/safety checks.
    #[error("invalid external plugin relative path: {0}")]
    InvalidPath(String),
    /// Configuration update was not a JSON object or was invalid.
    #[error("invalid external plugin configuration: {0}")]
    InvalidConfig(String),
    /// Approval or request referenced an unknown or undeclared capability.
    #[error("undeclared external plugin capability: {0}")]
    UndeclaredCapability(String),
    /// Action requires a capability not approved for this external plugin.
    #[error("external plugin '{plugin_id}' lacks approved capability '{capability}'")]
    CapabilityDenied {
        /// Plugin identifier.
        plugin_id: String,
        /// Denied capability wire name.
        capability: String,
    },
    /// Plugin cannot be activated or proxied before explicit capability approval.
    #[error("external plugin '{0}' capabilities must be approved before enabling")]
    NotApproved(String),
    /// Proxy/hook call attempted against a disabled external plugin.
    #[error("external plugin '{0}' is disabled")]
    Disabled(String),
    /// No external plugin matches this identifier.
    #[error("external plugin '{0}' is not installed")]
    NotFound(String),
    /// External plugin identifier collides with an installed or built-in plugin.
    #[error("external plugin '{0}' is already installed or reserved")]
    AlreadyInstalled(String),
    /// Upstream returned an HTTP redirect (3xx), which is strictly forbidden.
    #[error("external plugin returned forbidden HTTP redirect ({0})")]
    RedirectBlocked(u16),
    /// Upstream response exceeded the maximum allowed byte cap.
    #[error("external plugin response exceeded {limit} byte limit")]
    ResponseTooLarge {
        /// Maximum permitted response size in bytes.
        limit: usize,
    },
    /// Upstream loopback server could not be reached or timed out.
    #[error("external plugin endpoint unreachable: {0}")]
    UpstreamUnreachable(String),
    /// Upstream loopback server returned an unexpected error status or invalid payload.
    #[error("external plugin returned HTTP {status}: {message}")]
    UpstreamFailed {
        /// HTTP status code returned by the external plugin.
        status: u16,
        /// Diagnostic summary.
        message: String,
    },
    /// Database or internal host failure.
    #[error("external plugin storage failure: {0}")]
    Storage(String),
}

/// Validates that `raw` is strictly an `http://` or `https://` URL targeting `127.0.0.1`,
/// `[::1]`, or `localhost`, with no embedded credentials, query string, or fragment.
///
/// # Errors
///
/// [`ExternalPluginError::InvalidUrl`] or [`ExternalPluginError::SsrfBlocked`].
pub(crate) fn validate_loopback_base_url(raw: &str) -> Result<Url, ExternalPluginError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(ExternalPluginError::InvalidUrl(
            "endpoint URL cannot be empty".to_owned(),
        ));
    }
    let mut parsed =
        Url::parse(trimmed).map_err(|err| ExternalPluginError::InvalidUrl(err.to_string()))?;

    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err(ExternalPluginError::SsrfBlocked(format!(
            "unsupported scheme '{scheme}'; only http and https loopback URLs are allowed"
        )));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(ExternalPluginError::SsrfBlocked(
            "embedded URL credentials are forbidden".to_owned(),
        ));
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err(ExternalPluginError::InvalidUrl(
            "base endpoint URL must not include a query string or fragment".to_owned(),
        ));
    }

    let is_loopback_host = match parsed.host() {
        Some(Host::Ipv4(ip)) => ip == Ipv4Addr::LOCALHOST,
        Some(Host::Ipv6(ip)) => ip == Ipv6Addr::LOCALHOST,
        Some(Host::Domain(domain)) => domain.eq_ignore_ascii_case("localhost"),
        None => false,
    };
    if !is_loopback_host {
        let host = parsed.host_str().unwrap_or("<missing>");
        return Err(ExternalPluginError::SsrfBlocked(format!(
            "host '{host}' is not allowed; only 127.0.0.1, [::1], or localhost is permitted"
        )));
    }

    let normalized_path = parsed.path().trim_end_matches('/').to_owned();
    parsed.set_path(&normalized_path);
    Ok(parsed)
}

/// Validates a plugin-relative path starting with `/` (rejects traversal, schemes, query/hash,
/// backslashes, and encoded dots/slashes).
///
/// # Errors
///
/// [`ExternalPluginError::InvalidPath`].
pub(crate) fn validate_relative_path(raw: &str) -> Result<String, ExternalPluginError> {
    if raw.is_empty() || raw.len() > 512 {
        return Err(ExternalPluginError::InvalidPath(
            "path must be 1..=512 bytes".to_owned(),
        ));
    }
    if raw.chars().any(char::is_control) {
        return Err(ExternalPluginError::InvalidPath(
            "control characters are not permitted in paths".to_owned(),
        ));
    }
    if !raw.starts_with('/') {
        return Err(ExternalPluginError::InvalidPath(
            "path must begin with '/'".to_owned(),
        ));
    }
    if raw.starts_with("//")
        || raw.contains('\\')
        || raw.contains('?')
        || raw.contains('#')
        || raw.contains('@')
    {
        return Err(ExternalPluginError::InvalidPath(format!(
            "path '{raw}' contains forbidden characters"
        )));
    }
    let lower = raw.to_ascii_lowercase();
    if lower.contains("%2e") || lower.contains("%2f") || lower.contains("%5c") {
        return Err(ExternalPluginError::InvalidPath(format!(
            "encoded traversal segments are not permitted in '{raw}'"
        )));
    }
    for segment in raw.split('/') {
        if segment == "." || segment == ".." {
            return Err(ExternalPluginError::InvalidPath(format!(
                "path traversal segment '{segment}' is forbidden"
            )));
        }
    }
    Ok(raw.to_owned())
}

/// Joins a validated relative `path` onto a validated loopback `base` URL without altering the
/// host, port, or scheme.
///
/// # Errors
///
/// [`ExternalPluginError::InvalidPath`].
pub(crate) fn join_endpoint_path(base: &Url, path: &str) -> Result<Url, ExternalPluginError> {
    let valid_path = validate_relative_path(path)?;
    let mut url = base.clone();
    let prefix = url.path().trim_end_matches('/');
    let combined = format!("{prefix}{valid_path}");
    url.set_path(&combined);
    url.set_query(None);
    url.set_fragment(None);
    Ok(url)
}

/// Builds a `reqwest::Client` pinned to loopback resolution for `"localhost"`, with HTTP
/// redirects disabled, environment proxies disabled, and preconfigured `ring` TLS.
///
/// # Errors
///
/// [`ExternalPluginError::UpstreamUnreachable`].
pub(crate) fn build_loopback_client(timeout: Duration) -> Result<Client, ExternalPluginError> {
    let tls =
        tls_config().map_err(|err| ExternalPluginError::UpstreamUnreachable(err.to_string()))?;
    let localhost_addrs = [
        SocketAddr::from((Ipv4Addr::LOCALHOST, 0)),
        SocketAddr::from((Ipv6Addr::LOCALHOST, 0)),
    ];
    Client::builder()
        .tls_backend_preconfigured(tls)
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .timeout(timeout)
        .connect_timeout(timeout.min(Duration::from_secs(2)))
        .resolve_to_addrs("localhost", &localhost_addrs)
        .build()
        .map_err(|err| ExternalPluginError::UpstreamUnreachable(err.to_string()))
}

/// Executes `request`, verifies the remote peer IP is loopback, rejects 3xx redirects, and reads
/// at most `max_bytes` from the response stream.
///
/// # Errors
///
/// [`ExternalPluginError`] when transport fails, peer is non-loopback, redirect is attempted, or
/// payload exceeds `max_bytes`.
pub(crate) async fn send_bounded(
    request: reqwest::RequestBuilder,
    max_bytes: usize,
) -> Result<(u16, Vec<u8>), ExternalPluginError> {
    let mut response = request
        .send()
        .await
        .map_err(|err| ExternalPluginError::UpstreamUnreachable(err.to_string()))?;

    if let Some(remote) = response.remote_addr()
        && !remote.ip().is_loopback()
    {
        return Err(ExternalPluginError::SsrfBlocked(format!(
            "connected peer {} is not loopback",
            remote.ip()
        )));
    }

    let status = response.status();
    if status.is_redirection() {
        return Err(ExternalPluginError::RedirectBlocked(status.as_u16()));
    }

    if let Some(len) = response.content_length()
        && usize::try_from(len).is_ok_and(|n| n > max_bytes)
    {
        return Err(ExternalPluginError::ResponseTooLarge { limit: max_bytes });
    }

    let mut buf = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|err| ExternalPluginError::UpstreamUnreachable(err.to_string()))?
    {
        let Some(next_len) = buf.len().checked_add(chunk.len()) else {
            return Err(ExternalPluginError::ResponseTooLarge { limit: max_bytes });
        };
        if next_len > max_bytes {
            return Err(ExternalPluginError::ResponseTooLarge { limit: max_bytes });
        }
        buf.extend_from_slice(&chunk);
    }

    Ok((status.as_u16(), buf))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback_url_validation_accepts_only_explicit_loopback_hosts() {
        assert_eq!(
            validate_loopback_base_url("http://127.0.0.1:43120/")
                .unwrap()
                .as_str(),
            "http://127.0.0.1:43120/"
        );
        assert_eq!(
            validate_loopback_base_url("http://[::1]:43120")
                .unwrap()
                .as_str(),
            "http://[::1]:43120/"
        );
        assert_eq!(
            validate_loopback_base_url("http://localhost:43120/plugin/")
                .unwrap()
                .as_str(),
            "http://localhost:43120/plugin"
        );
        assert!(validate_loopback_base_url("https://localhost:8443").is_ok());

        let rfc1918_a = format!("http://{}:8080", Ipv4Addr::new(10, 0, 0, 1));
        let rfc1918_c = format!("http://{}:8080", Ipv4Addr::new(192, 168, 1, 10));
        for blocked in [
            "http://example.com:8080",
            "http://169.254.169.254/latest/meta-data",
            rfc1918_a.as_str(),
            rfc1918_c.as_str(),
            "http://203.0.113.10:8080",
            "http://0.0.0.0:8080",
            "http://127.0.0.2:8080",
            "http://localhost.evil.com:8080",
            "http://user:pass@127.0.0.1:8080",
            "file:///etc/passwd",
            "ftp://127.0.0.1/file",
            "ws://127.0.0.1:8080",
        ] {
            let err = validate_loopback_base_url(blocked).unwrap_err();
            assert!(
                matches!(err, ExternalPluginError::SsrfBlocked(_)),
                "expected SsrfBlocked for {blocked}, got {err:?}"
            );
        }

        assert!(matches!(
            validate_loopback_base_url("http://127.0.0.1:8080?x=1"),
            Err(ExternalPluginError::InvalidUrl(_))
        ));
    }

    #[test]
    fn relative_path_validation_blocks_traversal_and_schemes() {
        assert_eq!(
            validate_relative_path("/slots/demo-rail").unwrap(),
            "/slots/demo-rail"
        );
        for bad in [
            "",
            "relative/path",
            "//evil.com/path",
            "/a/../b",
            "/..",
            "/%2e%2e/secret",
            "/a\\b",
            "/a?x=1",
            "/a#frag",
            "/a@evil",
            "/a\nb",
        ] {
            assert!(
                matches!(
                    validate_relative_path(bad),
                    Err(ExternalPluginError::InvalidPath(_))
                ),
                "expected InvalidPath for {bad:?}"
            );
        }
    }
}
