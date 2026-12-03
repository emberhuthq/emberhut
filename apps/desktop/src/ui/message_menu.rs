//! A message's menu (right-click on its bubble): Reply, Copy (the whole message, ready to paste
//! into a chat app), Copy Link for each web link in it (up to three, named by their host when
//! there are several), and on an answer, Explain simply. The items are worked out from the
//! message's text when the menu opens, not as the chat is drawn. Beside the message under the
//! pointer a Reply button shows.

use std::rc::Rc;

use gpui_kit::TestSupportExt as _;
use gpui_kit::assets::IconName as AssetIcon;
use gpui_kit::component::Icon;
use gpui_kit::component::menu::{PopupMenu, PopupMenuItem};
use gpui_kit::prelude::*;
use gpui_kit::{App, ClipboardItem, Div, ElementId, Entity, SharedString, Window, div, px};

use super::palette::Pal;
use crate::prose::copy;
use crate::store::Store;
use crate::ui::a11y::Accessible as _;
use emberhut_api::ids::MessageId;

/// What Reply does for one message.
pub(crate) type OnReply = Rc<dyn Fn(&mut Window, &mut App)>;

/// Reads the currently highlighted excerpt for one message when its context menu opens.
pub(crate) type SelectedExcerpt = Rc<dyn Fn(&mut Window, &mut App) -> Option<String>>;

/// What Quote selection does for one message.
pub(crate) type OnQuoteSelection = Rc<dyn Fn(String, &mut Window, &mut App)>;

/// What Pin / Unpin does for one message.
pub(crate) type OnPin = Rc<dyn Fn(&mut Window, &mut App)>;

/// What Branch as task does for one message.
pub(crate) type OnBranch = Rc<dyn Fn(&mut Window, &mut App)>;

/// Handlers and pin state for one message's menu and hover strip.
#[derive(Clone)]
pub(crate) struct MessageActions {
    /// Whether this message can be pinned/unpinned (false for server events).
    pub(crate) can_pin: bool,
    /// Whether this message is currently pinned in its room.
    pub(crate) pinned: bool,
    /// Reads the currently highlighted excerpt belonging to this message.
    pub(crate) selected_excerpt: SelectedExcerpt,
    /// Quotes the highlighted excerpt inside this message.
    pub(crate) on_quote_selection: OnQuoteSelection,
    /// Reply action.
    pub(crate) on_reply: OnReply,
    /// Pin / unpin action.
    pub(crate) on_pin: OnPin,
    /// Branch as task action.
    pub(crate) on_branch: OnBranch,
}

/// One item of the menu, as data (the view turns it into a menu item).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Item {
    /// Quote an exact highlighted excerpt above the composer.
    QuoteSelection(String),
    /// Quote it above the composer.
    Reply,
    /// Copy the whole message, ready to paste.
    Copy(String),
    /// Copy one of its links: the item's name and what it copies.
    CopyLink(String, String),
    /// Ask the assistant to say it again in simpler words: what is sent.
    ExplainSimply(String),
}

/// The menu's items for a message saying `text` (trimmed), prepending `Quote selection` when
/// `selected` carries a non-empty excerpt highlighted inside this message.
#[must_use]
pub(crate) fn items_with_selection(text: &str, mine: bool, selected: Option<&str>) -> Vec<Item> {
    let mut built = Vec::new();
    if let Some(excerpt) = selected.map(str::trim).filter(|s| !s.is_empty()) {
        built.push(Item::QuoteSelection(excerpt.to_owned()));
    }
    built.extend(items(text, mine));
    built
}

/// The menu's items for a message saying `text` (trimmed); `mine` when it is the user's.
#[must_use]
pub(crate) fn items(text: &str, mine: bool) -> Vec<Item> {
    let mut items = vec![Item::Reply];
    if !text.is_empty() {
        items.push(Item::Copy(copy::for_pasting(text)));
        let links = copy::web_links(text);
        let shown = links.len().min(copy::MENU_LINKS);
        items.extend(
            links
                .iter()
                .take(copy::MENU_LINKS)
                .map(|link| Item::CopyLink(copy::link_item(link, shown), link.copied.clone())),
        );
        if !mine {
            items.push(Item::ExplainSimply(copy::explain_simply(text)));
        }
    }
    items
}

/// The menu for a message saying `text`, as the context menu builds it when it opens.
pub(crate) fn menu(
    text: Rc<str>,
    mine: bool,
    store: &Entity<Store>,
    actions: MessageActions,
) -> impl Fn(PopupMenu, &mut Window, &mut Context<'_, PopupMenu>) -> PopupMenu + 'static {
    let store = store.clone();
    move |menu, window, cx| {
        let selected = (actions.selected_excerpt)(window, cx);
        let mut built = items_with_selection(&text, mine, selected.as_deref())
            .into_iter()
            .fold(menu, |menu, item| {
                let entry = match item {
                    Item::QuoteSelection(excerpt) => {
                        let on_quote_selection = Rc::clone(&actions.on_quote_selection);
                        PopupMenuItem::new("Quote selection")
                            .icon(Icon::new(AssetIcon::Quote))
                            .on_click(move |_, window, cx| {
                                on_quote_selection(excerpt.clone(), window, cx);
                            })
                    }
                    Item::Reply => {
                        let on_reply = Rc::clone(&actions.on_reply);
                        PopupMenuItem::new("Reply")
                            .icon(Icon::new(AssetIcon::Reply))
                            .on_click(move |_, window, cx| on_reply(window, cx))
                    }
                    Item::Copy(text) => PopupMenuItem::new("Copy")
                        .icon(Icon::new(AssetIcon::Copy))
                        .on_click(move |_, _, cx| {
                            cx.write_to_clipboard(ClipboardItem::new_string(text.clone()));
                        }),
                    Item::CopyLink(name, link) => PopupMenuItem::new(name)
                        .icon(Icon::new(AssetIcon::Link))
                        .on_click(move |_, _, cx| {
                            cx.write_to_clipboard(ClipboardItem::new_string(link.clone()));
                        }),
                    Item::ExplainSimply(asked) => {
                        let store = store.clone();
                        PopupMenuItem::new("Explain simply")
                            .icon(Icon::new(AssetIcon::MessageSquareText))
                            .on_click(move |_, _, cx| {
                                store.update(cx, |store, cx| store.say(&asked, cx));
                            })
                    }
                };
                menu.item(entry)
            });
        if actions.can_pin {
            let on_pin = Rc::clone(&actions.on_pin);
            built = built.item(
                PopupMenuItem::new(if actions.pinned { "Unpin" } else { "Pin" })
                    .icon(Icon::new(AssetIcon::Pin))
                    .on_click(move |_, window, cx| on_pin(window, cx)),
            );
        }
        let on_branch = Rc::clone(&actions.on_branch);
        built.separator().item(
            PopupMenuItem::new("Branch as task\u{2026}")
                .on_click(move |_, window, cx| on_branch(window, cx)),
        )
    }
}

/// The Reply button beside a message: shown while the pointer is over the message's row (its
/// hover `group`), which takes a hover style, not a redraw of the chat.
pub(crate) fn reply_button(
    id: ElementId,
    group: SharedString,
    p: &Pal,
    on_reply: OnReply,
) -> impl IntoElement {
    hover_icon_button(id, group, AssetIcon::Reply, "Reply", p.muted, p, on_reply)
}

/// The Pin / Unpin button beside a message: shown while the pointer is over the message's row.
pub(crate) fn pin_button(
    id: ElementId,
    group: SharedString,
    pinned: bool,
    p: &Pal,
    on_pin: OnPin,
) -> impl IntoElement {
    let label = if pinned { "Unpin" } else { "Pin" };
    let color = if pinned { p.accent } else { p.muted };
    hover_icon_button(id, group, AssetIcon::Pin, label, color, p, on_pin)
}

/// The Branch as task button beside a message: shown while the pointer is over the message's row.
pub(crate) fn branch_button(
    id: ElementId,
    group: SharedString,
    p: &Pal,
    on_branch: OnBranch,
) -> impl IntoElement {
    hover_icon_button(
        id,
        group,
        AssetIcon::GitBranch,
        "Branch as task",
        p.muted,
        p,
        on_branch,
    )
}

/// Hover action strip beside a message bubble: Reply, optional Pin / Unpin, and Branch as task.
pub(crate) fn action_strip(
    message_id: MessageId,
    group: SharedString,
    mine: bool,
    p: &Pal,
    actions: &MessageActions,
) -> Div {
    let reply = reply_button(
        ElementId::Name(format!("reply-{message_id}").into()),
        group.clone(),
        p,
        Rc::clone(&actions.on_reply),
    );
    let pin = actions.can_pin.then(|| {
        pin_button(
            ElementId::Name(format!("pin-{message_id}").into()),
            group.clone(),
            actions.pinned,
            p,
            Rc::clone(&actions.on_pin),
        )
    });
    let branch = branch_button(
        ElementId::Name(format!("branch-{message_id}").into()),
        group,
        p,
        Rc::clone(&actions.on_branch),
    );
    let row = div().flex().items_center().gap(px(2.));
    if mine {
        row.child(branch).children(pin).child(reply)
    } else {
        row.child(reply).children(pin).child(branch)
    }
}

fn hover_icon_button(
    id: ElementId,
    group: SharedString,
    asset: AssetIcon,
    label: &str,
    icon_color: gpui_kit::Hsla,
    p: &Pal,
    on_click: OnReply,
) -> impl IntoElement {
    div()
        .id(id)
        .flex_none()
        .size(px(26.))
        .flex()
        .items_center()
        .justify_center()
        .rounded(px(6.))
        .opacity(0.)
        .group_hover(group, |style| style.opacity(1.))
        .button_named(label.to_owned())
        .cursor_pointer()
        .hover(|d| d.bg(p.hover))
        .child(Icon::new(asset).size(px(15.)).text_color(icon_color))
        .on_click(move |_, window, cx| on_click(window, cx))
        .test_support()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_answers_menu_copies_it_its_links_and_explains_it() {
        let items = items(
            "The **plan** is in [the doc](https://example.com/doc) and on www.example.org.",
            false,
        );
        assert_eq!(items[0], Item::Reply);
        assert_eq!(
            items[1],
            Item::Copy(
                "The *plan* is in the doc (https://example.com/doc) and on www.example.org.".into()
            )
        );
        assert_eq!(
            items[2],
            Item::CopyLink("Copy example.com".into(), "https://example.com/doc".into())
        );
        assert_eq!(
            items[3],
            Item::CopyLink(
                "Copy www.example.org".into(),
                "https://www.example.org".into()
            )
        );
        assert!(
            matches!(&items[4], Item::ExplainSimply(asked) if asked.contains("The **plan** is in the doc and on"))
        );
    }

    #[test]
    fn the_users_own_message_has_no_explain_and_one_link_is_copy_link() {
        assert_eq!(
            items("see https://example.com/a", true),
            [
                Item::Reply,
                Item::Copy("see https://example.com/a".into()),
                Item::CopyLink("Copy Link".into(), "https://example.com/a".into()),
            ]
        );
        assert_eq!(items("", false), [Item::Reply], "a photo alone");
    }

    #[test]
    fn at_most_three_links_are_offered() {
        let many = "https://a.example.com https://b.example.com https://c.example.com https://d.example.com";
        let links = items(many, true)
            .into_iter()
            .filter(|item| matches!(item, Item::CopyLink(..)))
            .count();
        assert_eq!(links, 3);
    }

    #[test]
    fn quote_selection_appears_before_reply_only_when_non_empty() {
        assert_eq!(
            items_with_selection("hello world", false, None).first(),
            Some(&Item::Reply)
        );
        assert_eq!(
            items_with_selection("hello world", false, Some("   \n")).first(),
            Some(&Item::Reply)
        );
        let with_selection = items_with_selection("hello world", false, Some("  world  "));
        assert_eq!(
            with_selection.first(),
            Some(&Item::QuoteSelection("world".into()))
        );
        assert_eq!(with_selection.get(1), Some(&Item::Reply));
    }
}
