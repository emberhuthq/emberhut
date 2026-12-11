//! Devices' identity keys and their live relay tickets (`devices.identity_key`,
//! `devices.relay_ticket`).

use jiff::Timestamp;
use opensecond_core::DeviceId;
use opensecond_core::session::idle_before;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, ConnectionTrait, DatabaseConnection, EntityTrait, QueryFilter};

use crate::entity::device;
use crate::time::millis;
use crate::{DbError, begin_write, sessions};

/// A ticket id's length in bytes.
const TICKET_LEN: usize = 16;

/// What giving a row a key displaced.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct KeyChange {
    /// Rows the key was on before, now signed out (their sessions must close).
    pub replaced: Vec<DeviceId>,
    /// The live tickets of the rows whose key changed or went, to retire at the relay.
    pub retired: Vec<[u8; TICKET_LEN]>,
}

/// Reads and writes devices' identity keys and relay tickets.
#[derive(Clone, Debug)]
pub struct DeviceKeyStore {
    conn: DatabaseConnection,
}

fn ticket_of(bytes: Option<Vec<u8>>) -> Option<[u8; TICKET_LEN]> {
    bytes.and_then(|bytes| bytes.try_into().ok())
}

impl DeviceKeyStore {
    pub(crate) fn new(conn: DatabaseConnection) -> Self {
        Self { conn }
    }

    /// The active row (not signed out, seen within the idle limit at `now`) whose identity key
    /// is `key`, if there is one.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn find(&self, key: &[u8; 32], now: Timestamp) -> Result<Option<DeviceId>, DbError> {
        let row = device::Entity::find()
            .filter(device::Column::IdentityKey.eq(key.to_vec()))
            .filter(device::Column::RevokedAt.is_null())
            .filter(device::Column::SeenAt.gte(millis(idle_before(now))))
            .one(&self.conn)
            .await?;
        Ok(row.map(|row| DeviceId::new(row.id)))
    }

    /// Puts `key` on `device`'s row at `now`. A row the key was on is signed out first (a
    /// pairing that proves a key already on a row replaces that row); the tickets of every row
    /// whose key this changes are returned to retire.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn set(
        &self,
        device: DeviceId,
        key: &[u8; 32],
        now: Timestamp,
    ) -> Result<KeyChange, DbError> {
        let txn = begin_write(&self.conn).await?;
        let change = set_in(&txn, device, key, now).await?;
        txn.commit().await?;
        Ok(change)
    }

    /// Records `ticket` as `device`'s live ticket; the one it replaces, to retire.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn issue_ticket(
        &self,
        device: DeviceId,
        ticket: [u8; TICKET_LEN],
    ) -> Result<Option<[u8; TICKET_LEN]>, DbError> {
        let txn = begin_write(&self.conn).await?;
        let previous = device::Entity::find_by_id(device.get())
            .one(&txn)
            .await?
            .and_then(|row| ticket_of(row.relay_ticket));
        device::Entity::update_many()
            .col_expr(device::Column::RelayTicket, Expr::value(ticket.to_vec()))
            .filter(device::Column::Id.eq(device.get()))
            .exec(&txn)
            .await?;
        txn.commit().await?;
        Ok(previous.filter(|previous| *previous != ticket))
    }

    /// Clears `device`'s key and ticket (it was signed out, or lapsed); the ticket, to retire.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn forget(&self, device: DeviceId) -> Result<Option<[u8; TICKET_LEN]>, DbError> {
        let txn = begin_write(&self.conn).await?;
        let previous = device::Entity::find_by_id(device.get())
            .one(&txn)
            .await?
            .and_then(|row| ticket_of(row.relay_ticket));
        device::Entity::update_many()
            .col_expr(
                device::Column::IdentityKey,
                Expr::value(Option::<Vec<u8>>::None),
            )
            .col_expr(
                device::Column::RelayTicket,
                Expr::value(Option::<Vec<u8>>::None),
            )
            .filter(device::Column::Id.eq(device.get()))
            .exec(&txn)
            .await?;
        txn.commit().await?;
        Ok(previous)
    }
}

/// [`DeviceKeyStore::set`] inside `txn`.
pub(crate) async fn set_in<C: ConnectionTrait>(
    txn: &C,
    device: DeviceId,
    key: &[u8; 32],
    now: Timestamp,
) -> Result<KeyChange, DbError> {
    let mut change = KeyChange::default();
    let holders = device::Entity::find()
        .filter(
            sea_orm::Condition::any()
                .add(device::Column::IdentityKey.eq(key.to_vec()))
                .add(device::Column::Id.eq(device.get())),
        )
        .all(txn)
        .await?;
    for holder in holders {
        change.retired.extend(ticket_of(holder.relay_ticket));
        if holder.id != device.get() && holder.identity_key.as_deref() == Some(&key[..]) {
            change.replaced.push(DeviceId::new(holder.id));
        }
    }
    for replaced in &change.replaced {
        sessions::sign_out_in(txn, *replaced, now).await?;
    }
    device::Entity::update_many()
        .col_expr(device::Column::IdentityKey, Expr::value(key.to_vec()))
        .col_expr(
            device::Column::RelayTicket,
            Expr::value(Option::<Vec<u8>>::None),
        )
        .filter(device::Column::Id.eq(device.get()))
        .exec(txn)
        .await?;
    Ok(change)
}

#[cfg(test)]
mod tests {
    use opensecond_core::DeviceDetails;
    use opensecond_core::session::IssuedTokens;

    use super::*;
    use crate::Database;

    async fn database() -> (tempfile::TempDir, Database) {
        let dir = tempfile::tempdir().unwrap();
        let url = crate::DatabaseUrl::from_path(&dir.path().join("opensecond.db")).unwrap();
        let db = Database::connect(&url).await.unwrap();
        (dir, db)
    }

    fn now() -> Timestamp {
        "2026-11-29T12:00:00Z".parse().unwrap()
    }

    async fn device(db: &Database, install: &str) -> DeviceId {
        let details = DeviceDetails::new(Some(install), Some("linux"), Some(install));
        let tokens = IssuedTokens::issue(&opensecond_core::OsRandom, now()).unwrap();
        db.sessions().open(&details, &tokens, now()).await.unwrap()
    }

    #[tokio::test]
    async fn a_key_is_on_one_row_and_a_proof_elsewhere_replaces_that_row() {
        let (_dir, db) = database().await;
        let keys = db.device_keys();
        let first = device(&db, "zr-first").await;
        let second = device(&db, "zr-second").await;
        assert_eq!(
            keys.set(first, &[7; 32], now()).await.unwrap(),
            KeyChange::default()
        );
        assert_eq!(keys.find(&[7; 32], now()).await.unwrap(), Some(first));
        assert_eq!(keys.issue_ticket(first, [1; 16]).await.unwrap(), None);
        assert_eq!(
            keys.issue_ticket(first, [2; 16]).await.unwrap(),
            Some([1; 16])
        );
        let change = keys.set(second, &[7; 32], now()).await.unwrap();
        assert_eq!(change.replaced, vec![first]);
        assert_eq!(change.retired, vec![[2; 16]]);
        assert_eq!(keys.find(&[7; 32], now()).await.unwrap(), Some(second));
        assert_eq!(keys.forget(second).await.unwrap(), None);
        assert_eq!(keys.find(&[7; 32], now()).await.unwrap(), None);
    }

    #[tokio::test]
    async fn a_signed_out_or_idle_row_has_no_key_to_find() {
        let (_dir, db) = database().await;
        let keys = db.device_keys();
        let device = device(&db, "zr-one").await;
        keys.set(device, &[3; 32], now()).await.unwrap();
        let later = now() + jiff::SignedDuration::from_hours(24 * 15);
        assert_eq!(keys.find(&[3; 32], later).await.unwrap(), None, "idle");
        db.sessions().sign_out(device, now()).await.unwrap();
        assert_eq!(
            keys.find(&[3; 32], now()).await.unwrap(),
            None,
            "signed out"
        );
    }
}
