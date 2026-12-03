//! The files built into the app: its face picture in each tint, the one provider logo the
//! repository has, and fonts, then the icons it draws: gpui-kit's default bundle (the
//! components' own icons) and the Lucide icons the app's views name beyond it ([`AppIcons`]).

use std::borrow::Cow;

use gpui_kit::{App, AssetSource, Result, SharedString};

/// The assistant's face, as the sidebar and the sign-in screen show it.
pub(crate) const FACE: &str = "face.png";

/// The face in each tint but the default (`face-<tint>.png`): the brand's mark with the tint's
/// colours (`assets/brand/README.md`), by the tint's id.
const TINTED_FACES: [(&str, &str, &[u8]); 3] = [
    (
        "amber",
        "face-amber.png",
        include_bytes!("../assets/face-amber.png"),
    ),
    (
        "coral",
        "face-coral.png",
        include_bytes!("../assets/face-coral.png"),
    ),
    (
        "blue",
        "face-blue.png",
        include_bytes!("../assets/face-blue.png"),
    ),
];

/// The face in the ember's `tint`: [`FACE`] for the default, and for a tint this build has no
/// picture of (one a newer server lists).
#[must_use]
pub(crate) fn face(tint: &str) -> &'static str {
    TINTED_FACES
        .iter()
        .find(|(id, _, _)| *id == tint)
        .map_or(FACE, |(_, path, _)| path)
}

/// Claude's mark, for its row among the providers the ember can think with: the website's own
/// file (`site/shared/logos/claude.svg`), drawn in its colours.
pub(crate) const CLAUDE_LOGO: &str = "logos/claude.svg";

/// The setup's pictures (`assets/setup/`): each a layer of one colour, drawn tinted by the
/// palette and stacked, so a picture follows the theme in dark and light.
const SETUP_ART: [(&str, &[u8]); 31] = [
    (
        "setup/cloud-ink2.svg",
        include_bytes!("../assets/setup/cloud-ink2.svg"),
    ),
    (
        "setup/gemini.svg",
        include_bytes!("../assets/setup/gemini.svg"),
    ),
    (
        "setup/hut-accent.svg",
        include_bytes!("../assets/setup/hut-accent.svg"),
    ),
    (
        "setup/hut-ink.svg",
        include_bytes!("../assets/setup/hut-ink.svg"),
    ),
    (
        "setup/hut-ink2.svg",
        include_bytes!("../assets/setup/hut-ink2.svg"),
    ),
    (
        "setup/hut-success.svg",
        include_bytes!("../assets/setup/hut-success.svg"),
    ),
    (
        "setup/mac-accent.svg",
        include_bytes!("../assets/setup/mac-accent.svg"),
    ),
    (
        "setup/mac-ink.svg",
        include_bytes!("../assets/setup/mac-ink.svg"),
    ),
    (
        "setup/mac-ink2.svg",
        include_bytes!("../assets/setup/mac-ink2.svg"),
    ),
    (
        "setup/mac-screen.svg",
        include_bytes!("../assets/setup/mac-screen.svg"),
    ),
    (
        "setup/relay-accent.svg",
        include_bytes!("../assets/setup/relay-accent.svg"),
    ),
    (
        "setup/relay-ink.svg",
        include_bytes!("../assets/setup/relay-ink.svg"),
    ),
    (
        "setup/relay-ink2.svg",
        include_bytes!("../assets/setup/relay-ink2.svg"),
    ),
    (
        "setup/server-ink.svg",
        include_bytes!("../assets/setup/server-ink.svg"),
    ),
    (
        "setup/server-ink2.svg",
        include_bytes!("../assets/setup/server-ink2.svg"),
    ),
    (
        "setup/server-success.svg",
        include_bytes!("../assets/setup/server-success.svg"),
    ),
    (
        "setup/share-accent.svg",
        include_bytes!("../assets/setup/share-accent.svg"),
    ),
    (
        "setup/share-ink.svg",
        include_bytes!("../assets/setup/share-ink.svg"),
    ),
    (
        "setup/share-soft.svg",
        include_bytes!("../assets/setup/share-soft.svg"),
    ),
    (
        "setup/tailnet-accent.svg",
        include_bytes!("../assets/setup/tailnet-accent.svg"),
    ),
    (
        "setup/tailnet-cover.svg",
        include_bytes!("../assets/setup/tailnet-cover.svg"),
    ),
    (
        "setup/tailnet-ink.svg",
        include_bytes!("../assets/setup/tailnet-ink.svg"),
    ),
    (
        "setup/tailnet-ink2.svg",
        include_bytes!("../assets/setup/tailnet-ink2.svg"),
    ),
    (
        "setup/tailnet-ring.svg",
        include_bytes!("../assets/setup/tailnet-ring.svg"),
    ),
    (
        "setup/tailnet-shield.svg",
        include_bytes!("../assets/setup/tailnet-shield.svg"),
    ),
    (
        "setup/wifi-accent.svg",
        include_bytes!("../assets/setup/wifi-accent.svg"),
    ),
    (
        "setup/wifi-ink.svg",
        include_bytes!("../assets/setup/wifi-ink.svg"),
    ),
    (
        "setup/wifi-ink2.svg",
        include_bytes!("../assets/setup/wifi-ink2.svg"),
    ),
    (
        "setup/world-accent.svg",
        include_bytes!("../assets/setup/world-accent.svg"),
    ),
    (
        "setup/world-ink.svg",
        include_bytes!("../assets/setup/world-ink.svg"),
    ),
    (
        "setup/world-ink2.svg",
        include_bytes!("../assets/setup/world-ink2.svg"),
    ),
];

/// The interface font: the Mac's own system font, and Inter (built in) elsewhere so the app
/// looks the same.
#[cfg(target_os = "macos")]
pub(crate) const UI_FONT: &str = ".SystemUIFont";
/// The interface font: the Mac's own system font, and Inter (built in) elsewhere so the app
/// looks the same.
#[cfg(not(target_os = "macos"))]
pub(crate) const UI_FONT: &str = "Inter";

// The Lucide icons the views name that gpui-kit's default bundle lacks: without them an icon
// draws blank. Only these are built in, not the whole catalog (about 1 MiB more); the tests
// below fail when a view names an icon missing here, or when one here is no longer used.
gpui_kit::assets::icon_assets!(
    AppIcons,
    [
        Activity,
        AlarmClock,
        Archive,
        ArchiveRestore,
        ArrowLeftRight,
        ArrowUpRight,
        BadgeCheck,
        Banknote,
        Bookmark,
        Brain,
        Briefcase,
        CalendarClock,
        CalendarDays,
        ChartBar,
        ChartColumn,
        Circle,
        CircleArrowDown,
        CircleArrowUp,
        CircleDashed,
        CircleDot,
        CircleMinus,
        CirclePause,
        CirclePlay,
        CirclePlus,
        CircleQuestionMark,
        CircleStop,
        Clipboard,
        Clock,
        Cloud,
        CloudOff,
        Cog,
        Computer,
        Contact,
        CornerDownLeft,
        CornerDownRight,
        Disc,
        Download,
        FileArchive,
        FileChartColumn,
        FileSearch,
        FileSpreadsheet,
        Film,
        Flag,
        FlagTriangleRight,
        FolderSearch,
        Footprints,
        Funnel,
        GitBranch,
        GitPullRequest,
        GraduationCap,
        Hammer,
        Hand,
        Hash,
        House,
        Image,
        Images,
        KeyRound,
        Laptop,
        Layers,
        Link,
        ListChecks,
        Lock,
        Mail,
        MessageCircle,
        MessageSquareText,
        MessagesSquare,
        Monitor,
        MonitorSmartphone,
        MoonStar,
        Music,
        Paperclip,
        Pencil,
        Pin,
        Pipette,
        Plug,
        Power,
        Presentation,
        QrCode,
        Quote,
        Radio,
        Repeat,
        Reply,
        Server,
        Share,
        Share2,
        Sheet,
        Shield,
        SlidersHorizontal,
        Sparkles,
        SquarePen,
        Terminal,
        Ticket,
        Trash,
        UserRound,
        Users,
        Video,
        WandSparkles,
        WifiOff,
        Wrench,
        X,
        ZoomIn,
        ZoomOut,
    ]
);

/// The app's assets.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Assets;

impl AssetSource for Assets {
    fn load(&self, path: &str) -> Result<Option<Cow<'static, [u8]>>> {
        if path == FACE {
            return Ok(Some(Cow::Borrowed(include_bytes!("../assets/face.png"))));
        }
        if let Some((_, _, bytes)) = TINTED_FACES.iter().find(|(_, face, _)| *face == path) {
            return Ok(Some(Cow::Borrowed(bytes)));
        }
        if path == CLAUDE_LOGO {
            return Ok(Some(Cow::Borrowed(include_bytes!(
                "../../../site/shared/logos/claude.svg"
            ))));
        }
        if let Some((_, bytes)) = SETUP_ART.iter().find(|(art, _)| *art == path) {
            return Ok(Some(Cow::Borrowed(bytes)));
        }
        if let Some(icon) = AppIcons.load(path)? {
            return Ok(Some(icon));
        }
        gpui_kit::assets::Assets.load(path)
    }

    fn list(&self, path: &str) -> Result<Vec<SharedString>> {
        let mut paths = gpui_kit::assets::Assets.list(path)?;
        paths.extend(AppIcons.list(path)?);
        paths.sort();
        paths.dedup();
        Ok(paths)
    }
}

/// Registers the built-in fonts (Inter, under the SIL Open Font License: see
/// `assets/fonts/Inter-LICENSE.txt`).
pub(crate) fn register_fonts(cx: &mut App) {
    let fonts = vec![
        Cow::Borrowed(include_bytes!("../assets/fonts/Inter-Regular.ttf").as_slice()),
        Cow::Borrowed(include_bytes!("../assets/fonts/Inter-Medium.ttf").as_slice()),
        Cow::Borrowed(include_bytes!("../assets/fonts/Inter-SemiBold.ttf").as_slice()),
        Cow::Borrowed(include_bytes!("../assets/fonts/Inter-Bold.ttf").as_slice()),
    ];
    if let Err(error) = cx.text_system().add_fonts(fonts) {
        log::warn!("couldn't load the built-in fonts ({error}); using the system's");
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;
    use std::path::Path;

    use gpui_kit::assets::IconName;

    use super::*;

    /// The names a view gives an asset icon: `IconName` is gpui-kit's (its components' own
    /// enum names the same icons), `AssetIcon` the name some views import it as.
    const NAMES: [&str; 2] = ["IconName::", "AssetIcon::"];

    /// Every icon variant the app's source names, as `IconName::X` or `AssetIcon::X`.
    fn named_in(dir: &Path, found: &mut BTreeSet<String>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                named_in(&path, found);
            } else if path.extension().is_some_and(|ext| ext == "rs") {
                let text = std::fs::read_to_string(&path).unwrap();
                for name in NAMES {
                    for (at, _) in text.match_indices(name) {
                        let before = text[..at].chars().next_back();
                        if before.is_some_and(|c| c.is_alphanumeric() || c == '_') {
                            continue;
                        }
                        let variant: String = text[at + name.len()..]
                            .chars()
                            .take_while(char::is_ascii_alphanumeric)
                            .collect();
                        if variant.starts_with(|c: char| c.is_ascii_uppercase()) {
                            found.insert(variant);
                        }
                    }
                }
            }
        }
    }

    /// The icons the app's source names.
    fn used() -> Vec<IconName> {
        let mut found = BTreeSet::new();
        named_in(
            &Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
            &mut found,
        );
        let icons: Vec<IconName> = IconName::ALL
            .iter()
            .copied()
            .filter(|icon| found.contains(&format!("{icon:?}")))
            .collect();
        assert!(
            icons.len() > 100,
            "the scan found only {} icons",
            icons.len()
        );
        icons
    }

    #[test]
    fn every_icon_the_views_name_loads() {
        let blank: Vec<String> = used()
            .into_iter()
            .filter(|icon| !matches!(Assets.load(&icon.path()), Ok(Some(_))))
            .map(|icon| format!("{icon:?}"))
            .collect();
        assert!(
            blank.is_empty(),
            "these icons would draw blank: add them to AppIcons: {blank:?}"
        );
    }

    #[test]
    fn the_extra_icons_are_used_and_not_in_the_default_bundle() {
        let used: BTreeSet<String> = used().into_iter().map(|icon| icon.path().into()).collect();
        for path in AppIcons.list("").unwrap() {
            assert!(used.contains(path.as_ref()), "{path} is no longer used");
            assert!(
                gpui_kit::assets::Assets.load(&path).is_err(),
                "{path} is in the default bundle already"
            );
        }
    }

    #[test]
    fn every_tint_has_its_face_and_an_unknown_one_is_the_default() {
        for tint in emberhut_core::theme::TINTS {
            let path = face(tint.id);
            assert_eq!(
                path == FACE,
                tint.id == emberhut_core::theme::DEFAULT_TINT,
                "{}",
                tint.id
            );
            assert!(matches!(Assets.load(path), Ok(Some(_))), "{path}");
        }
        assert_eq!(face("nowhere"), FACE);
    }

    #[test]
    fn every_setup_picture_is_built_in_and_draws() {
        for (path, bytes) in SETUP_ART {
            assert!(matches!(Assets.load(path), Ok(Some(_))), "{path}");
            let text = std::str::from_utf8(bytes).unwrap();
            assert!(
                text.starts_with("<svg") && text.contains("viewBox"),
                "{path}"
            );
        }
    }

    #[test]
    fn the_list_has_both_sources_once() {
        let listed = Assets.list("icons/").unwrap();
        assert!(
            listed
                .iter()
                .any(|path| path.as_ref() == "icons/paperclip.svg")
        );
        assert!(listed.iter().any(|path| path.as_ref() == "icons/check.svg"));
        assert!(listed.windows(2).all(|pair| pair[0] < pair[1]));
    }
}
