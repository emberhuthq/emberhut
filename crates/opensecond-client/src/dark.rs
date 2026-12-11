//! The Dark room: its chat with its streamed answers.

use std::io::BufReader;

use opensecond_api::dark::{DarkEvent, DarkRequest, DarkRoom};
use opensecond_api::error::OkReply;
use opensecond_api::paths;

use crate::exchange;
use crate::live;
use crate::{Client, Error};

impl Client {
    /// The Dark room (`GET /api/dark`).
    ///
    /// # Errors
    ///
    /// [`Error::SignInRequired`], [`Error::Status`], the transport's and decoding errors.
    pub fn dark(&self) -> Result<DarkRoom, Error> {
        exchange::json(self.get(paths::DARK, "")?)
    }

    /// Writes in the Dark room (`POST /api/dark`): the answer's events to `on_event` as it is
    /// written, until the server ends the stream. The answer is kept on the server even when
    /// the stream breaks off.
    ///
    /// # Errors
    ///
    /// [`Error::Status`] 400 for a blank message, 409 while an answer is being written, each
    /// with the server's words; the transport's errors when the stream breaks off.
    pub fn send_dark(
        &self,
        request: &DarkRequest,
        on_event: impl FnMut(DarkEvent),
    ) -> Result<(), Error> {
        let response = self.post_events(paths::DARK, request)?;
        live::follow_events(
            BufReader::new(response.into_body()),
            self.or_stopped(|| false),
            on_event,
        )
        .map(drop)
    }

    /// Deletes everything said in the Dark room (`DELETE /api/dark`).
    ///
    /// # Errors
    ///
    /// [`Error::Status`] 409 while an answer is being written; [`Error::SignInRequired`], the
    /// transport's and decoding errors.
    pub fn clear_dark(&self) -> Result<(), Error> {
        let _: OkReply = exchange::json(self.delete(paths::DARK)?)?;
        Ok(())
    }
}
