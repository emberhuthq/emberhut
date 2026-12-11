//! Persisted unified failover pools (`provider_pools`) and structured failover history
//! (`failover_events`).

use jiff::Timestamp;
use opensecond_core::RoomId;
use opensecond_core::failover::FailoverEvent;
use opensecond_core::providers::continuation::ContinuationOutcome;
use opensecond_core::providers::pools::{DEFAULT_COOLDOWN_SECS, PoolId, PoolMember, PoolPolicy};
use opensecond_core::providers::{DriverKind, InstanceId};
use sea_orm::sea_query::OnConflict;
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, ColumnTrait, DatabaseConnection, EntityTrait, QueryFilter,
    QueryOrder, QuerySelect,
};
use serde::{Deserialize, Serialize};

use crate::entity::{failover_event, provider_pool};
use crate::time::{instant, millis};
use crate::{DbError, begin_write};

/// Maximum retained failover events before pruning the oldest rows.
const MAX_FAILOVER_EVENTS: u64 = 2_000;
/// Default page limit when querying failover history.
const DEFAULT_HISTORY_LIMIT: u64 = 50;
/// Maximum page limit when querying failover history.
const MAX_HISTORY_LIMIT: u64 = 200;

/// One persisted pool policy and its timestamps.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StoredPool {
    /// Unified pool policy.
    pub policy: PoolPolicy,
    /// When created.
    pub created_at: Timestamp,
    /// When last updated.
    pub updated_at: Timestamp,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredMember {
    instance_id: String,
    device: String,
    order: i64,
    #[serde(default)]
    groups: Vec<String>,
    #[serde(default)]
    groups_only: bool,
    #[serde(default)]
    opt_in: bool,
    #[serde(default = "yes")]
    enabled: bool,
}

const fn yes() -> bool {
    true
}

/// Manages unified failover pool policies (`provider_pools`).
#[derive(Clone, Debug)]
pub struct PoolStore {
    conn: DatabaseConnection,
}

impl PoolStore {
    pub(crate) const fn new(conn: DatabaseConnection) -> Self {
        Self { conn }
    }

    /// Lists all configured pools, sorted by label then id.
    ///
    /// # Errors
    /// [`DbError::Query`], [`DbError::CorruptValue`], or [`DbError::InstantOutOfRange`].
    pub async fn all(&self) -> Result<Vec<StoredPool>, DbError> {
        let rows = provider_pool::Entity::find()
            .order_by_asc(provider_pool::Column::Label)
            .order_by_asc(provider_pool::Column::Id)
            .all(&self.conn)
            .await?;
        rows.into_iter().map(pool_from_row).collect()
    }

    /// Loads one pool by `id`.
    ///
    /// # Errors
    /// [`DbError::Query`], [`DbError::CorruptValue`], or [`DbError::InstantOutOfRange`].
    pub async fn get(&self, id: &str) -> Result<Option<StoredPool>, DbError> {
        provider_pool::Entity::find_by_id(id.to_owned())
            .one(&self.conn)
            .await?
            .map(pool_from_row)
            .transpose()
    }

    /// Creates or replaces a pool inside an immediate write transaction, keeping existing
    /// `created_at` when updating.
    ///
    /// # Errors
    /// [`DbError::Query`], [`DbError::CorruptValue`], or [`DbError::InstantOutOfRange`].
    pub async fn upsert(&self, policy: &PoolPolicy, now: Timestamp) -> Result<StoredPool, DbError> {
        let txn = begin_write(&self.conn).await?;
        let existing = provider_pool::Entity::find_by_id(policy.id.as_str().to_owned())
            .one(&txn)
            .await?;
        let created_at = existing.map_or_else(|| millis(now), |row| row.created_at);
        let updated_at = millis(now);
        let groups_json = serde_json::to_string(&policy.groups).unwrap_or_else(|_| "[]".to_owned());
        let stored_members: Vec<StoredMember> = policy
            .sorted_members()
            .into_iter()
            .map(|m| StoredMember {
                instance_id: m.instance_id.as_str().to_owned(),
                device: m.device.clone(),
                order: m.order,
                groups: m.groups.clone(),
                groups_only: m.groups_only,
                opt_in: m.opt_in,
                enabled: m.enabled,
            })
            .collect();
        let members_json =
            serde_json::to_string(&stored_members).unwrap_or_else(|_| "[]".to_owned());
        let cooldown = i64::try_from(policy.default_cooldown_secs).unwrap_or(3600);

        let model = provider_pool::ActiveModel {
            id: Set(policy.id.as_str().to_owned()),
            label: Set(policy.label.clone()),
            continuation_family: Set(policy.continuation_family.clone()),
            driver: Set(policy.driver.as_str().to_owned()),
            device: Set(policy.device.clone()),
            groups_json: Set(groups_json),
            groups_only: Set(policy.groups_only),
            enabled: Set(policy.enabled),
            default_cooldown_secs: Set(cooldown),
            relink_on_failover: Set(policy.relink_on_failover),
            members_json: Set(members_json),
            created_at: Set(created_at),
            updated_at: Set(updated_at),
        };
        provider_pool::Entity::insert(model)
            .on_conflict(
                OnConflict::column(provider_pool::Column::Id)
                    .update_columns([
                        provider_pool::Column::Label,
                        provider_pool::Column::ContinuationFamily,
                        provider_pool::Column::Driver,
                        provider_pool::Column::Device,
                        provider_pool::Column::GroupsJson,
                        provider_pool::Column::GroupsOnly,
                        provider_pool::Column::Enabled,
                        provider_pool::Column::DefaultCooldownSecs,
                        provider_pool::Column::RelinkOnFailover,
                        provider_pool::Column::MembersJson,
                        provider_pool::Column::UpdatedAt,
                    ])
                    .to_owned(),
            )
            .exec(&txn)
            .await?;
        let row = provider_pool::Entity::find_by_id(policy.id.as_str().to_owned())
            .one(&txn)
            .await?
            .ok_or_else(|| DbError::CorruptValue {
                column: "provider_pools.id",
                value: policy.id.to_string(),
            })?;
        txn.commit().await?;
        pool_from_row(row)
    }

    /// Inserts `policy` only if no pool with its id already exists (used when seeding
    /// `--agent-accounts` on boot). Returns `true` when inserted.
    ///
    /// # Errors
    /// [`DbError::Query`] or [`DbError::CorruptValue`].
    pub async fn seed_if_absent(
        &self,
        policy: &PoolPolicy,
        now: Timestamp,
    ) -> Result<bool, DbError> {
        let txn = begin_write(&self.conn).await?;
        let exists = provider_pool::Entity::find_by_id(policy.id.as_str().to_owned())
            .one(&txn)
            .await?
            .is_some();
        if exists {
            txn.commit().await?;
            return Ok(false);
        }
        let now_ms = millis(now);
        let groups_json = serde_json::to_string(&policy.groups).unwrap_or_else(|_| "[]".to_owned());
        let stored_members: Vec<StoredMember> = policy
            .sorted_members()
            .into_iter()
            .map(|m| StoredMember {
                instance_id: m.instance_id.as_str().to_owned(),
                device: m.device.clone(),
                order: m.order,
                groups: m.groups.clone(),
                groups_only: m.groups_only,
                opt_in: m.opt_in,
                enabled: m.enabled,
            })
            .collect();
        let members_json =
            serde_json::to_string(&stored_members).unwrap_or_else(|_| "[]".to_owned());
        let cooldown = i64::try_from(policy.default_cooldown_secs).unwrap_or(3600);
        provider_pool::ActiveModel {
            id: Set(policy.id.as_str().to_owned()),
            label: Set(policy.label.clone()),
            continuation_family: Set(policy.continuation_family.clone()),
            driver: Set(policy.driver.as_str().to_owned()),
            device: Set(policy.device.clone()),
            groups_json: Set(groups_json),
            groups_only: Set(policy.groups_only),
            enabled: Set(policy.enabled),
            default_cooldown_secs: Set(cooldown),
            relink_on_failover: Set(policy.relink_on_failover),
            members_json: Set(members_json),
            created_at: Set(now_ms),
            updated_at: Set(now_ms),
        }
        .insert(&txn)
        .await?;
        txn.commit().await?;
        Ok(true)
    }

    /// Deletes a pool by `id`. Returns `true` if a row was removed.
    ///
    /// # Errors
    /// [`DbError::Query`].
    pub async fn delete(&self, id: &str) -> Result<bool, DbError> {
        let deleted = provider_pool::Entity::delete_by_id(id.to_owned())
            .exec(&self.conn)
            .await?;
        Ok(deleted.rows_affected > 0)
    }
}

fn pool_from_row(row: provider_pool::Model) -> Result<StoredPool, DbError> {
    let id = PoolId::new(row.id.clone()).map_err(|_| DbError::CorruptValue {
        column: "provider_pools.id",
        value: row.id,
    })?;
    let groups: Vec<String> = serde_json::from_str(&row.groups_json).unwrap_or_default();
    let stored_members: Vec<StoredMember> =
        serde_json::from_str(&row.members_json).unwrap_or_default();
    let mut members = Vec::with_capacity(stored_members.len());
    for member in stored_members {
        let instance_id =
            InstanceId::new(member.instance_id.clone()).map_err(|_| DbError::CorruptValue {
                column: "provider_pools.members_json",
                value: member.instance_id,
            })?;
        members.push(PoolMember {
            instance_id,
            device: member.device,
            order: member.order,
            groups: member.groups,
            groups_only: member.groups_only,
            opt_in: member.opt_in,
            enabled: member.enabled,
        });
    }
    let default_cooldown_secs =
        u64::try_from(row.default_cooldown_secs).unwrap_or(DEFAULT_COOLDOWN_SECS);
    Ok(StoredPool {
        policy: PoolPolicy {
            id,
            label: row.label,
            continuation_family: row.continuation_family,
            driver: DriverKind::from(row.driver.as_str()),
            device: row.device,
            groups,
            groups_only: row.groups_only,
            enabled: row.enabled,
            default_cooldown_secs,
            relink_on_failover: row.relink_on_failover,
            members,
        },
        created_at: instant(row.created_at)?,
        updated_at: instant(row.updated_at)?,
    })
}

/// Filter options when reading failover history.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FailoverQuery {
    /// Only events for this pool id.
    pub pool_id: Option<String>,
    /// Only events where `from_instance` or `to_instance` matches.
    pub instance: Option<String>,
    /// Only events on this device.
    pub device: Option<String>,
    /// Only events for this room id.
    pub room_id: Option<RoomId>,
    /// Cursor pagination: only events with `id < before_id`.
    pub before_id: Option<i64>,
    /// Maximum rows to return (`0` uses default 50, capped at 200).
    pub limit: u64,
}

/// Persists and queries structured failover history events (`failover_events`).
#[derive(Clone, Debug)]
pub struct FailoverEventStore {
    conn: DatabaseConnection,
}

impl FailoverEventStore {
    pub(crate) const fn new(conn: DatabaseConnection) -> Self {
        Self { conn }
    }

    /// Appends a failover event and keeps at most `2000` newest rows.
    ///
    /// # Errors
    /// [`DbError::Query`], [`DbError::CorruptValue`], or [`DbError::InstantOutOfRange`].
    pub async fn record(&self, event: &FailoverEvent) -> Result<FailoverEvent, DbError> {
        let txn = begin_write(&self.conn).await?;
        let inserted = failover_event::ActiveModel {
            at: Set(millis(event.at)),
            pool_id: Set(event.pool_id.clone()),
            continuation_family: Set(event.continuation_family.clone()),
            driver: Set(event.driver.as_str().to_owned()),
            device: Set(event.device.clone()),
            room_id: Set(event.room_id.map(RoomId::get)),
            session_id: Set(event.session_id.clone()),
            from_instance: Set(event.from_instance.clone()),
            to_instance: Set(event.to_instance.clone()),
            reason: Set(event.reason.clone()),
            outcome: Set(event.outcome.as_str().to_owned()),
            detail: Set(event.detail.clone()),
            resume_at: Set(event.resume_at.map(millis)),
            ..Default::default()
        }
        .insert(&txn)
        .await?;

        let keep_boundary: Option<i64> = failover_event::Entity::find()
            .select_only()
            .column(failover_event::Column::Id)
            .order_by_desc(failover_event::Column::At)
            .order_by_desc(failover_event::Column::Id)
            .offset(MAX_FAILOVER_EVENTS)
            .limit(1)
            .into_tuple::<i64>()
            .one(&txn)
            .await?;
        if let Some(boundary_id) = keep_boundary {
            let stale_ids: Vec<i64> = failover_event::Entity::find()
                .select_only()
                .column(failover_event::Column::Id)
                .order_by_desc(failover_event::Column::At)
                .order_by_desc(failover_event::Column::Id)
                .offset(MAX_FAILOVER_EVENTS)
                .into_tuple::<i64>()
                .all(&txn)
                .await?;
            let _ = boundary_id;
            if !stale_ids.is_empty() {
                failover_event::Entity::delete_many()
                    .filter(failover_event::Column::Id.is_in(stale_ids))
                    .exec(&txn)
                    .await?;
            }
        }
        txn.commit().await?;
        event_from_row(inserted)
    }

    /// Queries failover events newest first. Returns `(events, has_more)`.
    ///
    /// # Errors
    /// [`DbError::Query`], [`DbError::CorruptValue`], or [`DbError::InstantOutOfRange`].
    pub async fn query(
        &self,
        filter: &FailoverQuery,
    ) -> Result<(Vec<FailoverEvent>, bool), DbError> {
        let limit = if filter.limit == 0 {
            DEFAULT_HISTORY_LIMIT
        } else {
            filter.limit.min(MAX_HISTORY_LIMIT)
        };
        let mut select = failover_event::Entity::find();
        if let Some(pool) = &filter.pool_id {
            select = select.filter(failover_event::Column::PoolId.eq(pool.clone()));
        }
        if let Some(instance) = &filter.instance {
            select = select.filter(
                sea_orm::Condition::any()
                    .add(failover_event::Column::FromInstance.eq(instance.clone()))
                    .add(failover_event::Column::ToInstance.eq(instance.clone())),
            );
        }
        if let Some(device) = &filter.device {
            select = select.filter(failover_event::Column::Device.eq(device.clone()));
        }
        if let Some(room) = filter.room_id {
            select = select.filter(failover_event::Column::RoomId.eq(room.get()));
        }
        if let Some(before) = filter.before_id {
            select = select.filter(failover_event::Column::Id.lt(before));
        }

        let mut rows = select
            .order_by_desc(failover_event::Column::At)
            .order_by_desc(failover_event::Column::Id)
            .limit(limit + 1)
            .all(&self.conn)
            .await?;

        let limit_usize = usize::try_from(limit).unwrap_or(usize::MAX);
        let has_more = rows.len() > limit_usize;
        if has_more {
            rows.truncate(limit_usize);
        }
        let events = rows
            .into_iter()
            .map(event_from_row)
            .collect::<Result<Vec<_>, _>>()?;
        Ok((events, has_more))
    }
}

fn event_from_row(row: failover_event::Model) -> Result<FailoverEvent, DbError> {
    let outcome = ContinuationOutcome::parse(&row.outcome).ok_or(DbError::CorruptValue {
        column: "failover_events.outcome",
        value: row.outcome,
    })?;
    Ok(FailoverEvent {
        id: row.id,
        at: instant(row.at)?,
        pool_id: row.pool_id,
        continuation_family: row.continuation_family,
        driver: DriverKind::from(row.driver.as_str()),
        device: row.device,
        room_id: row.room_id.map(RoomId::new),
        session_id: row.session_id,
        from_instance: row.from_instance,
        to_instance: row.to_instance,
        reason: row.reason,
        outcome,
        detail: row.detail,
        resume_at: row.resume_at.map(instant).transpose()?,
    })
}
