//! The setup's view tests: the pills and the hut's cards in the window's place, another hut's
//! pairing form, the model's boxes and picker, the ways a phone reaches the hut, the hub of
//! extras (the ember holding still under Reduce Motion, Say hello, another hut), the quiet line
//! over the chat, and the words on its screens.

use std::sync::Arc;

use emberhut_api::setup::{SetupItemId, SetupState};
use gpui_kit::test::TestWindowExt as _;
use gpui_kit::{ElementId, TestAppContext, VisualTestContext, size};
use serde_json::json;

use super::hub::HUB_FOOT;
use super::hut::FOOTER;
use super::reach::{REACH_LINES, REASSURANCE};
use super::steps::{FIND_HINT, FIND_TITLE, SHARE_LINE, WHATSAPP_NEXT};
use super::*;
use crate::backend::fake::setup::page;
use crate::backend::fake::{Call, FakeBackend};
use crate::hut::KeepLit;
use crate::store::Reconnect;
use crate::store::gate::Gate;
use crate::store::setup::tests::FakeHome;
use crate::store::setup::{LocalHome, NoLocalHome, SetupStep};
use crate::ui::report::ReportSize;
use crate::ui::sign_in::PAIRING_HINT;
use crate::ui::window::MainWindow;

/// A main window over a store on `backend`, with the setup begun as on a fresh install
/// (`fresh`) or not.
fn open<'a>(
    backend: &Arc<FakeBackend>,
    fresh: bool,
    cx: &'a mut TestAppContext,
) -> (Entity<Store>, &'a mut VisualTestContext) {
    open_with(backend, fresh, NoLocalHome, cx)
}

/// [`open`], with `home` as Emberhut on this computer.
fn open_with<'a>(
    backend: &Arc<FakeBackend>,
    fresh: bool,
    home: impl LocalHome + 'static,
    cx: &'a mut TestAppContext,
) -> (Entity<Store>, &'a mut VisualTestContext) {
    cx.update(|cx| {
        gpui_kit::init(cx);
        cx.set_global(Pal::new(&crate::theme::built_in(), false));
    });
    let shared = Arc::clone(backend) as Arc<dyn crate::backend::Backend>;
    let store =
        cx.new(|_| Store::for_setup_tests(shared, None, std::rc::Rc::new(home), Reconnect::none()));
    store.update(cx, |store, cx| store.begin_setup(fresh, cx));
    let (_, cx) = cx.add_window_view(|window, cx| {
        MainWindow::new(store.clone(), ReportSize::default(), window, cx)
    });
    cx.simulate_resize(size(px(1280.), px(860.)));
    cx.run_until_parked();
    (store, cx)
}

fn shows(cx: &mut VisualTestContext, id: &'static str) -> bool {
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.try_find(id).is_some()
    })
}

fn label(cx: &mut VisualTestContext, id: &'static str) -> String {
    cx.update(|window, _| {
        window
            .find(id)
            .label()
            .map_or_else(String::new, str::to_owned)
    })
}

#[gpui_kit::test]
fn a_fresh_install_shows_the_pills_and_the_huts_cards(cx: &mut TestAppContext) {
    let backend = Arc::new(FakeBackend::new([]));
    let (store, cx) = open(&backend, true, cx);
    assert_eq!(store.read_with(cx, |store, _| store.gate()), Gate::Setup);
    for pill in ["hut", "model", "reach", "extras"] {
        let id = ElementId::Name(format!("setup-pill-{pill}").into());
        cx.update(|window, cx| {
            window.render_frame(cx);
            assert!(window.try_find(id.clone()).is_some(), "the {pill} pill");
        });
    }
    assert!(!shows(cx, "setup-rail"), "no rail of steps");
    assert!(shows(cx, "setup-home-here"));
    assert!(shows(cx, "setup-home-elsewhere"));
    assert!(
        shows(cx, "setup-home-cloud"),
        "a hut in the cloud, coming soon"
    );
    assert!(shows(cx, "setup-cloud-notify"));
    assert!(!shows(cx, "ember"), "no sidebar behind the setup");
    assert_eq!(label(cx, "setup-pill-hut"), "Hut, now");
    assert_eq!(label(cx, "setup-pill-model"), "Model");
    // A pill ahead doesn't open its stage.
    cx.update(|window, cx| window.click("setup-pill-model", cx));
    assert_eq!(
        store.read_with(cx, |store, _| store.setup().open()),
        Some(SetupStep::Home)
    );
}

#[gpui_kit::test]
fn another_computer_leads_into_the_pairing_form(cx: &mut TestAppContext) {
    let backend = Arc::new(FakeBackend::new([]));
    let (store, cx) = open(&backend, true, cx);
    assert!(!shows(cx, "setup-find"));
    cx.update(|window, cx| window.click("setup-home-elsewhere", cx));
    cx.update(|window, cx| window.click("setup-continue", cx));
    assert!(shows(cx, "setup-find"), "Find your ember");
    // Without a home here, Continue on Here says so and offers the same form.
    store.update(cx, |store, cx| {
        store.choose_home(crate::store::setup::HomeChoice::Here, cx);
    });
    assert!(!shows(cx, "setup-find"));
    cx.update(|window, cx| window.click("setup-continue", cx));
    cx.run_until_parked();
    assert!(shows(cx, "setup-home-problem"));
    assert!(shows(cx, "setup-find"));
}

#[gpui_kit::test]
fn light_it_shows_the_picker_and_saving_lights_the_ember(cx: &mut TestAppContext) {
    let backend = Arc::new(FakeBackend::new([]).with_session());
    backend
        .setup
        .push_page(Ok(page(&[(SetupItemId::Provider, SetupState::Missing)])));
    let (store, cx) = open(&backend, false, cx);
    store.update(cx, |store, cx| {
        store.take_state_for_tests(crate::fixtures::state(json!({})), cx);
    });
    cx.run_until_parked();
    assert_eq!(
        store.read_with(cx, |store, _| store.setup().open()),
        Some(SetupStep::Light)
    );
    assert!(shows(cx, "setup-plan-claude"), "the plans first");
    assert!(shows(cx, "setup-plan-chatgpt"));
    assert!(shows(cx, "setup-plan-gemini"));
    assert!(!shows(cx, "provider-anthropic"), "the keys folded");
    assert!(backend.calls().contains(&Call::AgentProvider));
    cx.update(|window, cx| window.click("setup-fold-claude", cx));
    cx.run_until_parked();
    assert!(
        shows(cx, "provider-anthropic"),
        "the picker, unfolded under Claude"
    );
    store.update(cx, |store, cx| {
        store.type_provider_key("sk-ant-example", cx);
        store.test_provider(cx);
    });
    cx.run_until_parked();
    store.update(cx, Store::save_provider);
    cx.run_until_parked();
    assert_eq!(
        store.read_with(cx, |store, _| store.setup().open()),
        Some(SetupStep::Reach),
        "the save went through: the step is done"
    );
    assert_eq!(store.read_with(cx, |store, _| store.setup().glow()), 2);
}

#[gpui_kit::test]
fn the_embers_glow_holds_still_under_reduce_motion(cx: &mut TestAppContext) {
    let backend = Arc::new(FakeBackend::new([]).with_session());
    let (store, cx) = open(&backend, false, cx);
    store.update(cx, |store, cx| {
        store.preview_setup(None, cx);
    });
    assert!(shows(cx, ember::BREATHING));
    assert!(!shows(cx, ember::STILL));
    cx.update(|_, cx| motion::reduce_for_tests(true, cx));
    assert!(shows(cx, ember::STILL));
    assert!(!shows(cx, ember::BREATHING));
}

#[gpui_kit::test]
fn say_hello_opens_the_app_and_the_setup_stays_away(cx: &mut TestAppContext) {
    let backend = Arc::new(FakeBackend::new([]).with_session());
    let (store, cx) = open(&backend, false, cx);
    store.update(cx, |store, cx| {
        store.take_state_for_tests(crate::fixtures::state(json!({})), cx);
        store.preview_setup(None, cx);
    });
    assert!(shows(cx, "setup-lit"));
    assert!(shows(cx, "setup-summary"));
    cx.update(|window, cx| window.click("setup-say-hello", cx));
    cx.run_until_parked();
    assert_eq!(store.read_with(cx, |store, _| store.gate()), Gate::Open);
    assert!(shows(cx, "ember"), "the sidebar: the app is open");
    assert!(!shows(cx, "unlit-bar"), "lit: no line over the chat");
}

#[gpui_kit::test]
fn an_ember_that_goes_out_after_the_setup_gets_a_quiet_line(cx: &mut TestAppContext) {
    let backend = Arc::new(FakeBackend::new([]).with_session());
    backend
        .setup
        .push_page(Ok(page(&[(SetupItemId::Provider, SetupState::Missing)])));
    let (store, cx) = open(&backend, false, cx);
    store.update(cx, |store, cx| {
        store.take_state_for_tests(crate::fixtures::state(json!({})), cx);
    });
    cx.run_until_parked();
    cx.update(|window, cx| window.click("setup-later", cx));
    cx.run_until_parked();
    assert_eq!(store.read_with(cx, |store, _| store.gate()), Gate::Open);
    assert!(shows(cx, "unlit-bar"));
}

#[test]
fn the_setups_words_keep_the_machinery_out() {
    let mut lines = vec![
        FOOTER,
        FIND_HINT,
        FIND_TITLE,
        SHARE_LINE,
        WHATSAPP_NEXT,
        REASSURANCE,
        HUB_FOOT,
    ];
    lines.extend(REACH_LINES);
    for line in lines {
        let lower = line.to_lowercase();
        for hidden in ["server", "runner", "route", "token", "terminal"] {
            assert!(!lower.contains(hidden), "{line:?} says {hidden:?}");
        }
    }
}

#[test]
fn find_your_ember_names_only_screens_that_exist() {
    // The screen a code comes from is the one the sign-in hint names, in Settings › Devices.
    let source = "Settings › Devices › Pair another device";
    assert!(FIND_HINT.contains(source));
    assert!(PAIRING_HINT.contains(source));
    for missing in ["Show a pairing code", "Settings › People"] {
        assert!(!FIND_HINT.contains(missing), "{missing:?}");
        assert!(!SHARE_LINE.contains(missing), "{missing:?}");
    }
    assert!(SHARE_LINE.contains("Settings › Sharing"));
}

#[gpui_kit::test]
fn step_ones_change_opens_how_the_ember_stays_lit(cx: &mut TestAppContext) {
    let backend = Arc::new(FakeBackend::new([]).at("http://127.0.0.1:18990"));
    backend
        .setup
        .push_page(Ok(page(&[(SetupItemId::Provider, SetupState::Missing)])));
    let home = FakeHome::at("http://127.0.0.1:18990", Some("WXYZ-2345")).keeping(Ok(()));
    let keeps = std::rc::Rc::clone(&home.keeps);
    let (store, cx) = open_with(&backend, true, home, cx);
    assert!(
        !shows(cx, "setup-keep-change"),
        "nothing to change before it lives here"
    );
    cx.update(|window, cx| window.click("setup-continue", cx));
    cx.run_until_parked();
    assert_eq!(
        store.read_with(cx, |store, _| store.setup().open()),
        Some(SetupStep::Light)
    );
    assert!(!shows(cx, "setup-keep-change"), "on the hut's card");
    cx.update(|window, cx| window.click("setup-back", cx));
    cx.run_until_parked();
    assert_eq!(
        store.read_with(cx, |store, _| store.setup().open()),
        Some(SetupStep::Home),
        "Back opens the hut again"
    );
    assert!(shows(cx, "setup-keep-change"));
    let sheet = |cx: &mut VisualTestContext| {
        store.read_with(cx, |store, _| store.setup().shows_keep_sheet())
    };
    assert!(!sheet(cx));
    cx.update(|window, cx| window.click("setup-keep-change", cx));
    cx.run_until_parked();
    assert!(sheet(cx));
    assert!(shows(cx, "setup-keep-when-closed"));
    cx.update(|window, cx| window.click("setup-keep-at-login", cx));
    cx.run_until_parked();
    assert_eq!(
        keeps.borrow().last(),
        Some(&KeepLit {
            when_closed: true,
            at_login: false,
        })
    );
    cx.update(|window, cx| window.click("sheet-done", cx));
    cx.run_until_parked();
    assert!(!sheet(cx));
    // Continue on the hut it has already: on to the model, nothing started again.
    cx.update(|window, cx| window.click("setup-continue", cx));
    cx.run_until_parked();
    assert_eq!(
        store.read_with(cx, |store, _| store.setup().open()),
        Some(SetupStep::Light)
    );
}

#[gpui_kit::test]
fn a_hut_that_doesnt_start_again_shows_why_with_try_again(cx: &mut TestAppContext) {
    use crate::store::setup::Relit;
    let backend = Arc::new(
        FakeBackend::new([])
            .at("http://127.0.0.1:18990")
            .with_session(),
    );
    let home = FakeHome::at("http://127.0.0.1:18990", None);
    home.relights.borrow_mut().push_back(Relit::Failed(
        "The hut stopped while it was starting.".to_owned(),
    ));
    let relit_at = std::rc::Rc::clone(&home.relit_at);
    let (store, cx) = open_with(&backend, false, home, cx);
    assert!(!shows(cx, "gate-hut-retry"), "connecting, as usual");
    store.update(cx, Store::relight_home);
    cx.run_until_parked();
    assert!(shows(cx, "gate-hut-problem"));
    cx.update(|window, cx| window.click("gate-hut-retry", cx));
    cx.run_until_parked();
    assert_eq!(relit_at.borrow().len(), 2);
    assert!(!shows(cx, "gate-hut-retry"), "started: connecting again");
}

#[gpui_kit::test]
fn make_it_yours_names_the_ember_live_and_keeps_the_name(cx: &mut TestAppContext) {
    let backend = Arc::new(FakeBackend::new([]).with_session());
    let (store, cx) = open(&backend, false, cx);
    store.update(cx, |store, cx| {
        store.take_state_for_tests(crate::fixtures::state(json!({})), cx);
        store.preview_setup(None, cx);
    });
    cx.update(|window, cx| window.click("setup-extra-yours", cx));
    cx.run_until_parked();
    assert!(shows(cx, "setup-yours"));
    assert!(shows(cx, "setup-yours-preview"));
    let preview = |cx: &mut VisualTestContext| label(cx, "setup-yours-preview");
    assert_eq!(preview(cx), "Preview: Ember", "the default name");
    cx.update(|window, cx| window.click("setup-name-Ash", cx));
    cx.run_until_parked();
    assert_eq!(preview(cx), "Preview: Ash", "shown at once");
    cx.update(|window, cx| window.click("setup-yours-continue", cx));
    cx.run_until_parked();
    assert_eq!(
        store.read_with(cx, |store, _| store.setup().open()),
        None,
        "back to the hub of extras"
    );
    assert_eq!(store.read_with(cx, |store, _| store.setup_name()), "Ash");
    assert_eq!(
        store.read_with(cx, |store, _| store.ember_name().to_owned()),
        "Ash",
        "saved as the ember's name, shown at once"
    );
    assert!(
        backend
            .calls()
            .contains(&Call::RenameEmber(Some("Ash".to_owned()))),
        "sent to the server"
    );
}

#[gpui_kit::test]
fn add_another_hut_shows_the_line_to_run_and_says_when_the_hut_joined(cx: &mut TestAppContext) {
    let backend = Arc::new(FakeBackend::new([]).with_session());
    *backend.runners_reachable.lock().unwrap() = false;
    let (store, cx) = open(&backend, false, cx);
    store.update(cx, |store, cx| {
        store.take_state_for_tests(crate::fixtures::state(json!({})), cx);
        store.preview_setup(None, cx);
    });
    assert!(shows(cx, "setup-extra-hut"), "a box on the hub");
    cx.update(|window, cx| window.click("setup-extra-hut", cx));
    cx.run_until_parked();
    assert!(backend.calls().contains(&Call::RunnerPairCode));
    assert!(
        shows(cx, "add-hut-command"),
        "the line to run on the other computer"
    );
    assert!(shows(cx, "add-hut-shell"));
    assert!(
        shows(cx, "add-hut-unreachable"),
        "said plainly when it can't be reached"
    );

    let row = |connected: bool| emberhut_api::runner::pairing::RunnerRow {
        name: "studio".to_owned(),
        place: "Studio".to_owned(),
        url: String::new(),
        source: emberhut_api::runner::pairing::RunnerSource::Paired,
        platform: Some("macos".to_owned()),
        version: Some("0.1.0".to_owned()),
        created: None,
        connected,
        last_seen: None,
    };
    backend.runners.lock().unwrap().push(row(false));
    cx.executor()
        .advance_clock(std::time::Duration::from_secs(4));
    cx.run_until_parked();
    assert_eq!(
        store.read_with(cx, |store, _| store.add_hut().clone()),
        crate::store::huts_add::AddHut::Paired("studio".to_owned()),
        "paired, not joined, until it is heard from"
    );
    assert!(shows(cx, "add-hut-paired"));

    *backend.runners.lock().unwrap() = vec![row(true)];
    cx.executor()
        .advance_clock(std::time::Duration::from_secs(4));
    cx.run_until_parked();
    assert_eq!(
        store.read_with(cx, |store, _| store.add_hut().clone()),
        crate::store::huts_add::AddHut::Joined("studio".to_owned())
    );
    assert!(shows(cx, "add-hut-joined"));
}

#[gpui_kit::test]
fn reach_shows_tailscale_detected_from_the_links_routes(cx: &mut TestAppContext) {
    let backend = Arc::new(FakeBackend::new([]).with_session());
    *backend.pairing_routes.lock().unwrap() = Some(vec![
        "http://192.168.1.10:18990".to_owned(),
        "http://100.64.0.5:18990".to_owned(),
    ]);
    let (store, cx) = open(&backend, false, cx);
    store.update(cx, |store, cx| {
        store.take_state_for_tests(crate::fixtures::state(json!({})), cx);
        store.preview_setup(Some(SetupStep::Reach), cx);
    });
    cx.run_until_parked();
    assert!(shows(cx, "setup-qr"), "the pairing code as a QR code");
    assert!(shows(cx, "setup-tailscale-detected"));
    assert!(!shows(cx, "setup-tailscale-get"));
    assert_eq!(
        label(cx, "setup-way-tailscale"),
        "2, Tailscale, detected at 100.64.0.5"
    );
    assert_eq!(label(cx, "setup-way-wifi"), "1, Home Wi-Fi, available");
    assert!(shows(cx, "setup-way-relay"), "the relay, coming");
    assert!(shows(cx, "setup-reach-safe"));
    // Back: the model again; its pill comes back to Reach.
    cx.update(|window, cx| window.click("setup-back", cx));
    cx.run_until_parked();
    assert_eq!(
        store.read_with(cx, |store, _| store.setup().open()),
        Some(SetupStep::Light)
    );
    cx.update(|window, cx| window.click("setup-plans-continue", cx));
    cx.run_until_parked();
    assert_eq!(
        store.read_with(cx, |store, _| store.setup().open()),
        Some(SetupStep::Reach)
    );
    // Continue before a phone pairs: put off, and on to the hub.
    cx.update(|window, cx| window.click("setup-reach-continue", cx));
    cx.run_until_parked();
    assert_eq!(store.read_with(cx, |store, _| store.setup().open()), None);
    assert!(shows(cx, "setup-lit"));
    cx.update(|window, cx| window.click("setup-pill-reach", cx));
    cx.run_until_parked();
    assert_eq!(
        store.read_with(cx, |store, _| store.setup().open()),
        Some(SetupStep::Reach),
        "a stage behind opens from its pill"
    );
}

#[gpui_kit::test]
fn without_tailscale_reach_says_how_to_set_it_up(cx: &mut TestAppContext) {
    let backend = Arc::new(FakeBackend::new([]).with_session());
    *backend.pairing_routes.lock().unwrap() = Some(vec!["http://192.168.1.10:18990".to_owned()]);
    let (store, cx) = open(&backend, false, cx);
    store.update(cx, |store, cx| {
        store.take_state_for_tests(crate::fixtures::state(json!({})), cx);
        store.preview_setup(Some(SetupStep::Reach), cx);
    });
    cx.run_until_parked();
    assert!(!shows(cx, "setup-tailscale-detected"));
    assert!(shows(cx, "setup-tailscale-get"), "Set up Tailscale");
    assert_eq!(
        label(cx, "setup-way-tailscale"),
        "2, Tailscale, not installed"
    );
}
