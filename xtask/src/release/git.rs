//! Shared git tag checkout checks for release builds.

use std::path::Path;
use std::process::Command;

use anyhow::{Context as _, ensure};

use crate::cmd;
use crate::release::tag::Tag;

/// The commit `git ls-remote origin refs/tags/<tag>*` says `tag` is on: the peeled `^{}` line
/// of an annotated tag, else the tag's own.
#[must_use]
pub(crate) fn remote_tag_commit(ls_remote: &str, tag: &str) -> Option<String> {
    let reference = format!("refs/tags/{tag}");
    let peeled = format!("{reference}^{{}}");
    let lines: Vec<(&str, &str)> = ls_remote
        .lines()
        .filter_map(|line| line.split_once('\t'))
        .collect();
    lines
        .iter()
        .find(|(_, name)| *name == peeled)
        .or_else(|| lines.iter().find(|(_, name)| *name == reference))
        .map(|(sha, _)| (*sha).to_owned())
}

/// Checks that `root` is a clean checkout at `tag` and that `tag` on `origin` points to the same
/// commit; returns the commit hash.
///
/// # Errors
///
/// Fails when the working tree has changes, `HEAD` is not `tag`, or `origin`'s tag disagrees.
pub(crate) fn check_tag_checkout(tag: &Tag, root: &Path) -> anyhow::Result<String> {
    let name = tag.name();
    let status = cmd::stdout(&mut git(root, &["status", "--porcelain"]))?;
    ensure!(
        status.trim().is_empty(),
        "the checkout has changes; release from a clean checkout of {name}:\n{status}"
    );
    let head = cmd::stdout(&mut git(root, &["rev-parse", "HEAD"]))?;
    let tagged = cmd::stdout(&mut git(
        root,
        &["rev-parse", &format!("{name}^{{commit}}")],
    ))
    .with_context(|| format!("there's no tag {name} here; `git fetch --tags` first"))?;
    ensure!(
        head.trim() == tagged.trim(),
        "HEAD isn't {name}; `git switch --detach {name}` first"
    );
    let remote = cmd::stdout(&mut git(
        root,
        &[
            "ls-remote",
            "origin",
            &format!("refs/tags/{name}"),
            &format!("refs/tags/{name}^{{}}"),
        ],
    ))?;
    let commit = tagged.trim();
    ensure!(
        remote_tag_commit(&remote, &name).as_deref() == Some(commit),
        "{name} on origin isn't this commit"
    );
    Ok(commit.to_owned())
}

/// A git command in `root`.
fn git(root: &Path, args: &[&str]) -> Command {
    let mut command = Command::new("git");
    command.arg("-C").arg(root).args(args);
    command
}

#[cfg(test)]
mod tests {
    use super::remote_tag_commit;

    #[test]
    fn the_remote_tag_is_its_peeled_commit() {
        let annotated = "1111111111111111111111111111111111111111\trefs/tags/v0.1.0\n\
                         2222222222222222222222222222222222222222\trefs/tags/v0.1.0^{}\n";
        assert_eq!(
            remote_tag_commit(annotated, "v0.1.0").as_deref(),
            Some("2222222222222222222222222222222222222222")
        );
        let light = "3333333333333333333333333333333333333333\trefs/tags/v0.1.0\n";
        assert_eq!(
            remote_tag_commit(light, "v0.1.0").as_deref(),
            Some("3333333333333333333333333333333333333333")
        );
        assert_eq!(remote_tag_commit(light, "v0.1.0-alpha.1"), None);
        assert_eq!(remote_tag_commit("", "v0.1.0"), None);
    }
}
