//! The menu bar and the app-wide shortcuts a Mac app is expected to have: the app menu (About,
//! Settings, Services, Hide, Quit), File (New Window, Close), Edit for the text fields, View
//! (the sidebar, the pages, Back, full screen), Window (which `AppKit` fills with the open
//! windows and its tiling) and Help. A bare GPUI window has none of these. On Linux and
//! Windows the same actions take Ctrl, and there is no menu bar.
//!
//! Each menu is one function listing its items in order, and each item's action is handled
//! where it is declared (here for the app's own, in the views for theirs): a feature's menu
//! item is one line appended to its menu's list. The menus are set again when what they say
//! changes ([`refresh`]: Show or Hide Sidebar, as the front window has it).

use gpui_kit::component::input::{Copy, Cut, Delete, Paste, Redo, SelectAll, Undo};
use gpui_kit::{
    App, Global, KeyBinding, Menu, MenuItem, OsAction, PromptLevel, SystemMenuType, Window, actions,
};

use crate::brand::APP_NAME;
use crate::shell::{unseen, windows};
use crate::ui::calendar::OpenCalendar;
use crate::ui::column::GoBack;
use crate::ui::diary::{OpenDiary, OpenQuickNote};
use crate::ui::party::OpenParty;
use crate::ui::window::{
    OpenMachines, OpenNeeds, OpenSettings, OpenTasks, Room0, TaskArchive, TaskNotNow, TaskPrimary,
    ToggleSidebar,
};

/// Where the app's help lives.
const HELP_URL: &str = "https://emberhut.com";

/// The `emberhut` command line's guide: installing it, and every command.
const CLI_URL: &str = "https://github.com/emberhuthq/emberhut/blob/main/docs/cli.md";

/// What the Help menu and the About box call the command line.
const CLI_LINE: &str = "Use your ember from the terminal";

actions!(
    app,
    [
        /// Shows the app's name, version and website.
        About,
        /// Quits the app.
        Quit,
        /// Hides the app.
        Hide,
        /// Hides the other apps.
        HideOthers,
        /// Shows every app again.
        ShowAll,
        /// Closes the front window (on macOS the app keeps running).
        CloseWindow,
        /// Minimizes the window.
        Minimize,
        /// Zooms the window.
        Zoom,
        /// Opens another main window on the same chat.
        NewWindow,
        /// Brings every window of the app to the front.
        BringAllToFront,
        /// Takes the front window to full screen, or back.
        ToggleFullScreen,
        /// Opens the app's help on its website.
        ShowHelp,
        /// Opens the command line's guide: `emberhut`, your ember from the terminal.
        ShowCli,
        /// Checks for a newer build now, and says what it found.
        CheckForUpdates,
    ]
);

/// What the menus say that changes.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Shown {
    /// Whether the front window's sidebar is shown (View › Hide Sidebar, else Show Sidebar).
    sidebar: bool,
    /// What the ember is called (View's item that opens its room).
    ember: String,
}

impl Default for Shown {
    fn default() -> Self {
        Self {
            sidebar: true,
            ember: emberhut_api::ember_name::DEFAULT_NAME.to_owned(),
        }
    }
}

impl Global for Shown {}

/// Installs the app's actions, shortcuts and menus.
pub(crate) fn install(cx: &mut App) {
    cx.on_action(|_: &About, cx| {
        // On macOS the app outlives its last window: one opens to hold the About box.
        if cx.windows().is_empty()
            && let Err(error) = windows::open_main(windows::Opening::default(), cx)
        {
            log::error!("{error:#}");
            return;
        }
        with_window(cx, about);
    });
    cx.on_action(|_: &Quit, cx| cx.quit());
    cx.on_action(|_: &Hide, cx| cx.hide());
    cx.on_action(|_: &HideOthers, cx| cx.hide_other_apps());
    cx.on_action(|_: &ShowAll, cx| cx.unhide_other_apps());
    cx.on_action(|_: &CloseWindow, cx| with_window(cx, |window, _| window.remove_window()));
    cx.on_action(|_: &Minimize, cx| with_window(cx, |window, _| window.minimize_window()));
    cx.on_action(|_: &Zoom, cx| with_window(cx, |window, _| window.zoom_window()));
    cx.on_action(|_: &ToggleFullScreen, cx| {
        with_window(cx, |window, cx| unseen::toggle_fullscreen(window, cx));
    });
    cx.on_action(|_: &NewWindow, cx| {
        if let Err(error) = windows::open_main(windows::Opening::default(), cx) {
            log::error!("{error:#}");
        }
    });
    // Deferred, as `with_window` is: the front window may be the one being updated.
    cx.on_action(|_: &BringAllToFront, cx| cx.defer(bring_all_to_front));
    cx.on_action(|_: &ShowHelp, cx| cx.open_url(HELP_URL));
    cx.on_action(|_: &ShowCli, cx| cx.open_url(CLI_URL));
    cx.on_action(|_: &CheckForUpdates, cx| {
        with_window(cx, crate::ui::update_dialog::check_for_updates);
    });
    // On macOS the app outlives its last window, as Mac apps do: the Dock icon opens one
    // again. Elsewhere GPUI quits when the last window closes, as there is no Dock to come
    // back from.

    #[cfg(target_os = "macos")]
    cx.bind_keys([
        KeyBinding::new("cmd-q", Quit, None),
        KeyBinding::new("cmd-h", Hide, None),
        KeyBinding::new("alt-cmd-h", HideOthers, None),
        KeyBinding::new("cmd-n", NewWindow, None),
        KeyBinding::new("cmd-w", CloseWindow, None),
        KeyBinding::new("cmd-m", Minimize, None),
    ]);
    #[cfg(not(target_os = "macos"))]
    cx.bind_keys([
        KeyBinding::new("ctrl-q", Quit, None),
        KeyBinding::new("ctrl-n", NewWindow, None),
        KeyBinding::new("ctrl-w", CloseWindow, None),
        KeyBinding::new("f11", ToggleFullScreen, None),
    ]);

    cx.set_menus(menus(&Shown::default()));
    cx.set_global(Shown::default());
}

/// Sets the menus again if what they say changed: `sidebar`, whether the front window's
/// sidebar is shown, and `ember`, what the ember is called.
pub(crate) fn refresh(sidebar: bool, ember: &str, cx: &mut App) {
    if cx
        .try_global::<Shown>()
        .is_some_and(|shown| shown.sidebar == sidebar && shown.ember == ember)
    {
        return;
    }
    let shown = Shown {
        sidebar,
        ember: ember.to_owned(),
    };
    cx.set_menus(menus(&shown));
    cx.set_global(shown);
}

/// The menu bar, in order.
fn menus(shown: &Shown) -> Vec<Menu> {
    vec![
        app_menu(),
        file_menu(),
        edit_menu(),
        view_menu(shown),
        task_menu(),
        window_menu(),
        help_menu(),
    ]
}

/// Task: the open task page's actions (they act only while its page shows).
fn task_menu() -> Menu {
    Menu::new("Task").items([
        MenuItem::action("Main Action", TaskPrimary),
        MenuItem::action("Not Now", TaskNotNow),
        MenuItem::action("Archive", TaskArchive),
        MenuItem::separator(),
        MenuItem::action("Back", GoBack),
    ])
}

/// The app's own menu.
fn app_menu() -> Menu {
    Menu::new(APP_NAME).items([
        MenuItem::action(format!("About {APP_NAME}"), About),
        MenuItem::action("Check for Updates…", CheckForUpdates),
        MenuItem::separator(),
        MenuItem::action("Settings…", OpenSettings),
        MenuItem::separator(),
        MenuItem::os_submenu("Services", SystemMenuType::Services),
        MenuItem::separator(),
        MenuItem::action(format!("Hide {APP_NAME}"), Hide),
        MenuItem::action("Hide Others", HideOthers),
        MenuItem::action("Show All", ShowAll),
        MenuItem::separator(),
        MenuItem::action(format!("Quit {APP_NAME}"), Quit),
    ])
}

/// File.
fn file_menu() -> Menu {
    Menu::new("File").items([
        MenuItem::action("New Window", NewWindow),
        MenuItem::action("Quick Note", OpenQuickNote),
        MenuItem::action("Diary", OpenDiary),
        MenuItem::action("Calendar", OpenCalendar),
        MenuItem::action("Party", OpenParty),
        MenuItem::separator(),
        MenuItem::action("Close", CloseWindow),
    ])
}

/// Edit, for the text fields. `AppKit` adds its own Start Dictation and Emoji & Symbols to a
/// menu titled Edit.
fn edit_menu() -> Menu {
    Menu::new("Edit").items([
        MenuItem::os_action("Undo", Undo, OsAction::Undo),
        MenuItem::os_action("Redo", Redo, OsAction::Redo),
        MenuItem::separator(),
        MenuItem::os_action("Cut", Cut, OsAction::Cut),
        MenuItem::os_action("Copy", Copy, OsAction::Copy),
        MenuItem::os_action("Paste", Paste, OsAction::Paste),
        MenuItem::action("Delete", Delete),
        MenuItem::os_action("Select All", SelectAll, OsAction::SelectAll),
    ])
}

/// View: the sidebar, the places, the column, and full screen off macOS (`AppKit` adds its own
/// Enter Full Screen, on ⌃⌘F, to a menu titled View).
fn view_menu(shown: &Shown) -> Menu {
    let sidebar = if shown.sidebar {
        "Hide Sidebar"
    } else {
        "Show Sidebar"
    };
    let mut items = vec![
        MenuItem::action(sidebar, ToggleSidebar),
        MenuItem::separator(),
        MenuItem::action(shown.ember.clone(), Room0),
        MenuItem::action("Needs you", OpenNeeds),
        MenuItem::action("Tasks", OpenTasks),
        MenuItem::action("Huts", OpenMachines),
        MenuItem::separator(),
        MenuItem::action("Back", GoBack),
        MenuItem::action("Search…", crate::ui::spotlight::OpenSpotlight),
    ];
    if !cfg!(target_os = "macos") {
        items.extend([
            MenuItem::separator(),
            MenuItem::action("Toggle Full Screen", ToggleFullScreen),
        ]);
    }
    Menu::new("View").items(items)
}

/// Window: GPUI hands a menu titled Window to `AppKit` as the windows menu, which lists the open
/// windows and adds its tiling items.
fn window_menu() -> Menu {
    Menu::new("Window").items([
        MenuItem::action("Minimize", Minimize),
        MenuItem::action("Zoom", Zoom),
        MenuItem::separator(),
        MenuItem::action("Bring All to Front", BringAllToFront),
        MenuItem::separator(),
        MenuItem::action("Your Sessions", crate::ui::sessions::OpenSessionsWindow),
    ])
}

/// Help: on macOS, the menu titled Help gets the system's search over every menu item.
fn help_menu() -> Menu {
    Menu::new("Help").items([
        MenuItem::action(format!("{APP_NAME} Help"), ShowHelp),
        MenuItem::action(CLI_LINE, ShowCli),
    ])
}

/// The About box: the name, the version with its stage (`0.1.0-alpha.1 · Alpha`), the website
/// and the command line.
fn about(window: &mut Window, cx: &mut App) {
    let detail = format!(
        "{APP_NAME} {}\n{}\n\n{CLI_LINE}: `emberhut` (Help menu)",
        crate::updates::version::Running::this().about_line(),
        env!("CARGO_PKG_HOMEPAGE")
    );
    // Its one button only closes it: nothing to wait for.
    drop(window.prompt(PromptLevel::Info, APP_NAME, Some(&detail), &["OK"], cx));
}

/// Brings every window of the app forward, the front one last so it stays in front.
fn bring_all_to_front(cx: &mut App) {
    let front = cx.active_window();
    let mut all = cx.windows();
    all.sort_by_key(|handle| Some(*handle) == front);
    for handle in all {
        if let Err(error) = handle.update(cx, |_, window, cx| unseen::bring_forward(window, cx)) {
            log::debug!("a window closed before it came forward: {error}");
        }
    }
    unseen::activate_app(cx);
}

/// Runs `f` on the active window (or the only one).
///
/// The menu bar and the shortcuts dispatch through the front window, so these handlers run
/// while GPUI is updating that very window, and updating it again from inside fails ("window
/// not found"). Deferred, `f` runs once that update is over.
fn with_window(cx: &mut App, f: impl FnOnce(&mut Window, &mut App) + 'static) {
    let Some(handle) = cx.active_window().or_else(|| cx.windows().first().copied()) else {
        return;
    };
    cx.defer(move |cx| {
        if let Err(error) = handle.update(cx, |_, window, cx| f(window, cx)) {
            log::debug!("the window closed before the action reached it: {error}");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn titles(menu: &Menu) -> Vec<String> {
        menu.items
            .iter()
            .filter_map(|item| match item {
                MenuItem::Action { name, .. } => Some(name.to_string()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn the_menu_bar_has_the_mac_menus_in_their_order() {
        let names: Vec<String> = menus(&Shown::default())
            .iter()
            .map(|menu| menu.name.to_string())
            .collect();
        assert_eq!(
            names,
            [APP_NAME, "File", "Edit", "View", "Task", "Window", "Help"].map(str::to_owned)
        );
    }

    #[test]
    fn help_has_the_apps_help_and_the_command_line() {
        assert_eq!(
            titles(&help_menu()),
            [
                format!("{APP_NAME} Help"),
                "Use your ember from the terminal".to_owned()
            ]
        );
    }

    #[test]
    fn view_says_what_the_sidebar_item_will_do() {
        let shown = |sidebar| Shown {
            sidebar,
            ..Shown::default()
        };
        assert!(titles(&view_menu(&shown(true))).contains(&"Hide Sidebar".to_owned()));
        assert!(titles(&view_menu(&shown(false))).contains(&"Show Sidebar".to_owned()));
    }

    #[test]
    fn view_opens_the_ember_by_its_name() {
        assert!(titles(&view_menu(&Shown::default())).contains(&"Your ember".to_owned()));
        let named = Shown {
            ember: "Juniper".to_owned(),
            ..Shown::default()
        };
        let items = titles(&view_menu(&named));
        assert!(items.contains(&"Juniper".to_owned()), "{items:?}");
        assert!(!items.contains(&"Your ember".to_owned()));
    }

    #[test]
    fn full_screen_is_in_view_once() {
        let full_screen = titles(&view_menu(&Shown::default()))
            .iter()
            .filter(|title| title.contains("Full Screen"))
            .count();
        // On the Mac it is AppKit's own item.
        assert_eq!(full_screen, usize::from(!cfg!(target_os = "macos")));
    }

    #[test]
    fn file_and_edit_have_their_standard_items() {
        assert_eq!(
            titles(&file_menu()),
            [
                "New Window",
                "Quick Note",
                "Diary",
                "Calendar",
                "Party",
                "Close"
            ]
        );
        let edit = titles(&edit_menu());
        for item in [
            "Undo",
            "Redo",
            "Cut",
            "Copy",
            "Paste",
            "Delete",
            "Select All",
        ] {
            assert!(edit.contains(&item.to_owned()), "{item}");
        }
        assert!(titles(&app_menu()).contains(&format!("About {APP_NAME}")));
    }

    /// The menu bar dispatches through the front window (`App::dispatch_action`), and the
    /// app's handlers then run inside that window's update: the About box must still open.
    #[gpui_kit::test]
    fn about_from_the_menu_bar_opens_the_about_box(cx: &mut gpui_kit::TestAppContext) {
        cx.update(install);
        let window = gpui_kit::VisualContext::window_handle(cx.add_empty_window());
        cx.update(|cx| {
            window
                .update(cx, |_, window, cx| unseen::bring_forward(window, cx))
                .unwrap();
        });
        cx.run_until_parked();
        assert_eq!(cx.update(|cx| cx.active_window()), Some(window));
        for _ in 0..2 {
            cx.update(|cx| cx.dispatch_action(&About));
            cx.run_until_parked();
            let (message, detail) = cx.pending_prompt().expect("the About box is open");
            assert_eq!(message, APP_NAME);
            assert!(detail.contains(env!("CARGO_PKG_HOMEPAGE")), "{detail}");
            assert!(detail.contains(CLI_LINE), "{detail}");
            cx.simulate_prompt_answer("OK");
            cx.run_until_parked();
            assert!(!cx.has_pending_prompt(), "OK closes it");
        }
    }

    /// The other front-window actions take the same road: Close from the menu bar closes it.
    #[gpui_kit::test]
    fn close_from_the_menu_bar_closes_the_front_window(cx: &mut gpui_kit::TestAppContext) {
        cx.update(install);
        let window = gpui_kit::VisualContext::window_handle(cx.add_empty_window());
        cx.update(|cx| {
            window
                .update(cx, |_, window, cx| unseen::bring_forward(window, cx))
                .unwrap();
        });
        cx.run_until_parked();
        cx.update(|cx| cx.dispatch_action(&CloseWindow));
        cx.run_until_parked();
        assert!(cx.update(|cx| cx.windows().is_empty()));
    }

    #[test]
    fn check_for_updates_comes_right_after_about() {
        let app = titles(&app_menu());
        assert_eq!(
            app[..2],
            [format!("About {APP_NAME}"), "Check for Updates…".to_owned()]
        );
    }
}
