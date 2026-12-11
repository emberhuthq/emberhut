//! Reconciles legacy `plan_steps` rows so completed parent groups do not remain stuck in
//! non-finished states and closed (`done` or `canceled`) tasks do not retain active `doing` steps.
//!
//! Runs idempotently on `up`:
//! 1. Rolls up any unfinished top-level parent step whose sub-steps are all `done` or `skipped`.
//! 2. Moves leaf `doing` steps on `done` tasks to `done`, and on `canceled` tasks to `skipped`.
//! 3. Rolls up parents again in case step 2 finished their last sub-step.
//! 4. Clears any remaining `doing` parent steps on `done` (`done`) and `canceled` (`skipped`) tasks.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;

#[derive(DeriveMigrationName)]
pub(super) struct Migration;

const ROLLUP_PARENTS_SQL: &str = r"
UPDATE plan_steps
SET
    state = CASE
        WHEN EXISTS (
            SELECT 1 FROM plan_steps AS child
            WHERE child.issue = plan_steps.issue
              AND child.parent = plan_steps.step
              AND child.state = 'done'
        ) THEN 'done'
        ELSE 'skipped'
    END,
    finished = COALESCE(
        (
            SELECT MAX(child.finished) FROM plan_steps AS child
            WHERE child.issue = plan_steps.issue
              AND child.parent = plan_steps.step
        ),
        plan_steps.updated
    ),
    updated = MAX(
        plan_steps.updated,
        COALESCE(
            (
                SELECT MAX(child.finished) FROM plan_steps AS child
                WHERE child.issue = plan_steps.issue
                  AND child.parent = plan_steps.step
            ),
            plan_steps.updated
        )
    )
WHERE parent IS NULL
  AND state NOT IN ('done', 'skipped')
  AND EXISTS (
      SELECT 1 FROM plan_steps AS child
      WHERE child.issue = plan_steps.issue
        AND child.parent = plan_steps.step
  )
  AND NOT EXISTS (
      SELECT 1 FROM plan_steps AS child
      WHERE child.issue = plan_steps.issue
        AND child.parent = plan_steps.step
        AND child.state NOT IN ('done', 'skipped')
  )
";

const CLOSE_DONE_LEAF_DOING_SQL: &str = r"
UPDATE plan_steps
SET
    state = 'done',
    finished = COALESCE(
        plan_steps.finished,
        (SELECT issues.done_at FROM issues WHERE issues.id = plan_steps.issue),
        (SELECT issues.updated FROM issues WHERE issues.id = plan_steps.issue),
        plan_steps.updated
    ),
    updated = MAX(
        plan_steps.updated,
        COALESCE(
            (SELECT issues.done_at FROM issues WHERE issues.id = plan_steps.issue),
            (SELECT issues.updated FROM issues WHERE issues.id = plan_steps.issue),
            plan_steps.updated
        )
    )
WHERE state = 'doing'
  AND (
      parent IS NOT NULL
      OR NOT EXISTS (
          SELECT 1 FROM plan_steps AS child
          WHERE child.issue = plan_steps.issue
            AND child.parent = plan_steps.step
      )
  )
  AND EXISTS (
      SELECT 1 FROM issues
      WHERE issues.id = plan_steps.issue
        AND issues.status = 'done'
  )
";

const CLOSE_CANCELED_LEAF_DOING_SQL: &str = r"
UPDATE plan_steps
SET
    state = 'skipped',
    finished = COALESCE(
        plan_steps.finished,
        (SELECT issues.updated FROM issues WHERE issues.id = plan_steps.issue),
        plan_steps.updated
    ),
    updated = MAX(
        plan_steps.updated,
        COALESCE(
            (SELECT issues.updated FROM issues WHERE issues.id = plan_steps.issue),
            plan_steps.updated
        )
    )
WHERE state = 'doing'
  AND (
      parent IS NOT NULL
      OR NOT EXISTS (
          SELECT 1 FROM plan_steps AS child
          WHERE child.issue = plan_steps.issue
            AND child.parent = plan_steps.step
      )
  )
  AND EXISTS (
      SELECT 1 FROM issues
      WHERE issues.id = plan_steps.issue
        AND issues.status = 'canceled'
  )
";

const CLOSE_DONE_REMAINING_DOING_SQL: &str = r"
UPDATE plan_steps
SET
    state = 'done',
    finished = COALESCE(
        plan_steps.finished,
        (SELECT issues.done_at FROM issues WHERE issues.id = plan_steps.issue),
        (SELECT issues.updated FROM issues WHERE issues.id = plan_steps.issue),
        plan_steps.updated
    ),
    updated = MAX(
        plan_steps.updated,
        COALESCE(
            (SELECT issues.done_at FROM issues WHERE issues.id = plan_steps.issue),
            (SELECT issues.updated FROM issues WHERE issues.id = plan_steps.issue),
            plan_steps.updated
        )
    )
WHERE state = 'doing'
  AND EXISTS (
      SELECT 1 FROM issues
      WHERE issues.id = plan_steps.issue
        AND issues.status = 'done'
  )
";

const CLOSE_CANCELED_REMAINING_DOING_SQL: &str = r"
UPDATE plan_steps
SET
    state = 'skipped',
    finished = COALESCE(
        plan_steps.finished,
        (SELECT issues.updated FROM issues WHERE issues.id = plan_steps.issue),
        plan_steps.updated
    ),
    updated = MAX(
        plan_steps.updated,
        COALESCE(
            (SELECT issues.updated FROM issues WHERE issues.id = plan_steps.issue),
            plan_steps.updated
        )
    )
WHERE state = 'doing'
  AND EXISTS (
      SELECT 1 FROM issues
      WHERE issues.id = plan_steps.issue
        AND issues.status = 'canceled'
  )
";

#[async_trait]
#[expect(
    elided_lifetimes_in_paths,
    reason = "async_trait matches the trait's signature, which elides SchemaManager's lifetime"
)]
impl MigrationTrait for Migration {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        let conn = manager.get_connection();
        for statement in [
            ROLLUP_PARENTS_SQL,
            CLOSE_DONE_LEAF_DOING_SQL,
            CLOSE_CANCELED_LEAF_DOING_SQL,
            ROLLUP_PARENTS_SQL,
            CLOSE_DONE_REMAINING_DOING_SQL,
            CLOSE_CANCELED_REMAINING_DOING_SQL,
        ] {
            conn.execute_unprepared(statement).await?;
        }
        Ok(())
    }

    async fn down(&self, _manager: &SchemaManager) -> Result<(), DbErr> {
        Ok(())
    }
}
