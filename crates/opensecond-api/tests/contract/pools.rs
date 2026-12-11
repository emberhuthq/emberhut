//! Contract tests for `/api/pools`, `/api/pools/failover-history`, `/api/providers/preferences`,
//! and P4 extensions to `/api/providers` and `/api/rooms/{id}/picker`.

use opensecond_api::pools::{ContinuationOutcome, FailoverHistoryPage, PoolWrite, PoolsPage};
use opensecond_api::providers::picker::{PickerChange, PickerPage, ProviderPreferences};
use opensecond_api::providers::{ProviderDriver, ProviderInstance, ProviderPatch, ProviderWrite};
use serde_json::json;

#[test]
fn pools_and_failover_history_round_trip_camel_case() {
    let page: PoolsPage = serde_json::from_value(json!({
        "pools": [
            {
                "id": "codex-home",
                "label": "Codex Home",
                "continuationFamily": "codex:~/.codex",
                "driver": "codex",
                "device": "runner",
                "groups": ["work"],
                "groupsOnly": false,
                "enabled": true,
                "defaultCooldownSecs": 3600,
                "relinkOnFailover": true,
                "members": [
                    {
                        "instanceId": "codex-1",
                        "device": "runner",
                        "label": "Codex Main",
                        "initials": "CM",
                        "accent": "#2563eb",
                        "driver": "codex",
                        "order": 0,
                        "enabled": true,
                        "canWork": true,
                        "used5h": 18.5,
                        "used7d": 42.0
                    }
                ],
                "updatedAt": "2026-12-11T00:00:00Z"
            }
        ],
        "unreachable": []
    }))
    .unwrap();
    assert_eq!(page.pools[0].driver, ProviderDriver::Codex);
    assert_eq!(page.pools[0].members[0].used_5h, Some(18.5));
    let round: PoolsPage = serde_json::from_value(serde_json::to_value(&page).unwrap()).unwrap();
    assert_eq!(round, page);

    let write: PoolWrite = serde_json::from_value(json!({
        "label": "Server Claude",
        "continuationFamily": "claude",
        "driver": "claude",
        "device": "server",
        "enabled": true,
        "defaultCooldownSecs": 1800,
        "relinkOnFailover": true,
        "members": [
            {
                "instanceId": "personal",
                "device": "server",
                "order": 0,
                "enabled": true
            }
        ]
    }))
    .unwrap();
    assert_eq!(write.default_cooldown_secs, Some(1800));

    let history: FailoverHistoryPage = serde_json::from_value(json!({
        "events": [
            {
                "id": 9,
                "at": "2026-12-11T00:05:00Z",
                "poolId": "codex-home",
                "continuationFamily": "codex:~/.codex",
                "driver": "codex",
                "device": "runner",
                "roomId": 1,
                "sessionId": "r-12",
                "fromInstance": "codex-1",
                "fromLabel": "Codex Main",
                "toInstance": "codex-2",
                "toLabel": "Codex Backup",
                "reason": "rate_limit_exceeded",
                "outcome": "resumed_shared",
                "detail": "resumed thread across shadow homes"
            }
        ],
        "hasMore": true
    }))
    .unwrap();
    assert_eq!(
        history.events[0].outcome,
        ContinuationOutcome::ResumedShared
    );
    let history_round: FailoverHistoryPage =
        serde_json::from_value(serde_json::to_value(&history).unwrap()).unwrap();
    assert_eq!(history_round, history);
}

#[test]
fn provider_preferences_and_picker_extensions_round_trip() {
    let prefs: ProviderPreferences = serde_json::from_value(json!({
        "favorites": [{ "instanceId": "personal", "model": "claude-opus-5-5" }],
        "modelOrder": { "personal": ["claude-opus-5-5", "claude-sonnet-5-5"] },
        "hiddenModels": [{ "instanceId": "personal", "model": "claude-haiku-5-5" }],
        "defaultChat": { "instanceId": "personal", "model": "claude-opus-5-5" },
        "defaultTasks": { "instanceId": "codex-1", "model": "gpt-5" }
    }))
    .unwrap();
    let prefs_round: ProviderPreferences =
        serde_json::from_value(serde_json::to_value(&prefs).unwrap()).unwrap();
    assert_eq!(prefs_round, prefs);

    let picker: PickerPage = serde_json::from_value(json!({
        "instances": [],
        "pools": [
            {
                "id": "server-claude",
                "label": "Server Claude",
                "driver": "claude",
                "continuationFamily": "claude",
                "device": "server",
                "memberIds": ["personal", "work"],
                "activeInstanceId": "personal"
            }
        ],
        "favorites": [{ "instanceId": "personal", "model": "claude-opus-5-5" }],
        "modelOrder": { "personal": ["claude-opus-5-5"] },
        "hiddenModels": [],
        "ceiling": "auto"
    }))
    .unwrap();
    assert_eq!(picker.pools[0].member_ids, ["personal", "work"]);

    let change: PickerChange = serde_json::from_value(json!({
        "startAfresh": true,
        "modelOrder": { "personal": ["claude-sonnet-5-5", "claude-opus-5-5"] }
    }))
    .unwrap();
    assert!(change.start_afresh);
    assert!(change.model_order.is_some());
}

#[test]
fn provider_instance_patch_and_write_accept_policy_and_quota_fields() {
    let inst: ProviderInstance = serde_json::from_value(json!({
        "id": "personal",
        "driver": "claude",
        "continuationFamily": "claude",
        "device": "pc",
        "label": "Personal",
        "initials": "PE",
        "enabled": true,
        "optIn": true,
        "used5h": 12.0,
        "used7d": 35.0,
        "health": { "installed": true, "auth": "authenticated" },
        "source": "runner"
    }))
    .unwrap();
    assert!(inst.opt_in);
    assert_eq!(inst.used_5h, Some(12.0));

    let patch: ProviderPatch = serde_json::from_value(json!({
        "order": 2,
        "groups": ["client"],
        "groupsOnly": true,
        "optIn": false
    }))
    .unwrap();
    assert_eq!(patch.order, Some(2));
    let write: ProviderWrite = serde_json::from_value(json!({
        "order": 1,
        "optIn": true
    }))
    .unwrap();
    assert_eq!(write.opt_in, Some(true));
}
