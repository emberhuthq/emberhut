//! Times as a person reads them: `5m ago`, `in 2h`, from the server's RFC 3339 timestamps.

use std::time::SystemTime;

use opensecond_api::time::Timestamp;
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

/// A timestamp's instant; `None` for one that doesn't read.
pub(crate) fn instant(at: &Timestamp) -> Option<SystemTime> {
    OffsetDateTime::parse(at.as_str(), &Rfc3339)
        .ok()
        .map(SystemTime::from)
}

/// How far `at` is from `now`, short: `now`, `5m ago`, `in 2h`, `3d ago`.
pub(crate) fn relative(at: SystemTime, now: SystemTime) -> String {
    let (seconds, past) = match now.duration_since(at) {
        Ok(ago) => (ago.as_secs(), true),
        Err(ahead) => (ahead.duration().as_secs(), false),
    };
    if seconds < 45 {
        return "now".to_owned();
    }
    let span = match seconds {
        0..3_600 => format!("{}m", seconds.div_ceil(60).max(1)),
        3_600..86_400 => format!("{}h", seconds / 3_600),
        86_400..2_592_000 => format!("{}d", seconds / 86_400),
        _ => format!("{}mo", seconds / 2_592_000),
    };
    if past {
        format!("{span} ago")
    } else {
        format!("in {span}")
    }
}

/// A timestamp from `now`, or the text as the server sent it when it doesn't read.
pub(crate) fn since(at: &Timestamp, now: SystemTime) -> String {
    instant(at).map_or_else(|| at.as_str().to_owned(), |at| relative(at, now))
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[test]
    fn spans_read_short() {
        let now = SystemTime::UNIX_EPOCH + Duration::from_secs(10_000_000);
        let ago = |seconds| relative(now - Duration::from_secs(seconds), now);
        assert_eq!(ago(10), "now");
        assert_eq!(ago(300), "5m ago");
        assert_eq!(ago(7_200), "2h ago");
        assert_eq!(ago(3 * 86_400), "3d ago");
        assert_eq!(relative(now + Duration::from_mins(90), now), "in 1h");
    }

    #[test]
    fn server_timestamps_read() {
        let at = Timestamp::new("1970-04-26T17:46:40Z");
        assert_eq!(
            instant(&at),
            Some(SystemTime::UNIX_EPOCH + Duration::from_secs(10_000_000))
        );
        assert_eq!(since(&Timestamp::new("soon"), SystemTime::now()), "soon");
    }
}
