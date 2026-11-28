//! `emberhut huts`: the computers your ember works on, and each one in full.

use std::time::SystemTime;

use emberhut_api::machines::{Machine, MachineState};

use super::said;
use super::status::online;
use crate::args::HutsCommand;
use crate::exit::{CliError, Exit};
use crate::hut::Hut;
use crate::output::{Out, Tone, columns};
use crate::when;

/// `emberhut huts …`.
pub(crate) fn run(hut: &dyn Hut, command: &HutsCommand, out: &mut Out) -> Result<Exit, CliError> {
    let page = hut.machines().map_err(said(hut))?;
    match command {
        HutsCommand::List => {
            if out.json() {
                out.value(&page.machines)?;
                return Ok(Exit::Ok);
            }
            if page.machines.is_empty() {
                out.line("No huts yet.")?;
                return Ok(Exit::Ok);
            }
            let now = SystemTime::now();
            let mut rows = vec![
                ["HUT", "STATE", "SESSIONS", "SEEN", "STATUS"]
                    .map(|head| out.paint(Tone::Dim, head))
                    .to_vec(),
            ];
            rows.extend(page.machines.iter().map(|machine| {
                vec![
                    machine.name.clone(),
                    state_word(out, &machine.state),
                    machine.sessions.len().to_string(),
                    machine
                        .seen
                        .as_ref()
                        .map_or_else(|| "–".to_owned(), |seen| when::since(seen, now)),
                    machine.status.clone(),
                ]
            }));
            for line in columns(&rows) {
                out.line(&line)?;
            }
            Ok(Exit::Ok)
        }
        HutsCommand::Show(args) => {
            let Some(machine) = page
                .machines
                .iter()
                .find(|machine| machine.name.eq_ignore_ascii_case(&args.name))
            else {
                let names: Vec<&str> = page.machines.iter().map(|m| m.name.as_str()).collect();
                return Err(CliError::new(
                    Exit::NotFound,
                    format!("No hut is called {}.", args.name),
                )
                .with_fix(format!("The huts: {}.", names.join(", "))));
            };
            if out.json() {
                out.value(machine)?;
            } else {
                show(machine, out)?;
            }
            Ok(Exit::Ok)
        }
    }
}

/// A hut's state, coloured.
fn state_word(out: &Out, state: &MachineState) -> String {
    let tone = match state {
        MachineState::Ok => Tone::Good,
        MachineState::Warn | MachineState::Low | MachineState::Stale => Tone::Warn,
        MachineState::Offline => Tone::Bad,
        _ => Tone::Dim,
    };
    out.paint(tone, state.as_str())
}

/// A size in bytes, as a person reads it: `8.0 GB`, `512 MB` (powers of 1024, as the
/// system's own tools count memory).
fn bytes(size: f64) -> String {
    const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let mut size = size.max(0.0);
    let mut unit = 0;
    while size >= 1024.0 && unit + 1 < UNITS.len() {
        size /= 1024.0;
        unit += 1;
    }
    if unit == 0 {
        format!("{size:.0} B")
    } else {
        format!("{size:.1} {}", UNITS[unit])
    }
}

/// One hut in full.
fn show(machine: &Machine, out: &mut Out) -> Result<(), CliError> {
    let now = SystemTime::now();
    out.line(&out.paint(Tone::Bold, &machine.name))?;
    let mut facts: Vec<Vec<String>> = Vec::new();
    let mut fact = |name: &str, value: String| facts.push(vec![format!("  {name}"), value]);
    fact(
        "state",
        format!(
            "{} {}",
            state_word(out, &machine.state),
            if online(&machine.state) {
                "(online)"
            } else {
                ""
            }
        ),
    );
    fact("status", machine.status.clone());
    if let Some(platform) = &machine.platform {
        fact("platform", platform.clone());
    }
    if let Some(seen) = &machine.seen {
        fact("seen", when::since(seen, now));
    }
    if let Some(cpu) = &machine.cpu {
        let cores = cpu
            .cores
            .map_or_else(String::new, |cores| format!("{cores:.0} cores"));
        let usage = cpu
            .usage
            .map_or_else(String::new, |usage| format!(", {usage:.0}% busy"));
        fact("cpu", format!("{cores}{usage}"));
    }
    if let Some(memory) = &machine.memory
        && let (Some(total), Some(available)) = (memory.total, memory.available)
    {
        fact(
            "memory",
            format!("{} of {} free", bytes(available), bytes(total)),
        );
    }
    for disk in &machine.disks {
        if let (Some(free), Some(total)) = (disk.free, disk.total) {
            let path = disk.path.as_deref().unwrap_or("disk");
            fact(
                "disk",
                format!("{path}: {} of {} free", bytes(free), bytes(total)),
            );
        }
    }
    if let Some(runner) = &machine.runner {
        let count = |n: Option<u32>| n.unwrap_or_default();
        fact(
            "runner",
            format!(
                "{} running, {} queued, {} open",
                count(runner.sessions),
                count(runner.queued),
                count(runner.open)
            ),
        );
    }
    if let Some(why) = &machine.skip_why {
        fact("no new work", why.clone());
    }
    for line in columns(&facts) {
        out.line(&line)?;
    }
    for warning in &machine.warnings {
        out.line(&format!(
            "  {} {}",
            out.paint(Tone::Warn, "!"),
            warning.text
        ))?;
    }
    if !machine.sessions.is_empty() {
        out.line("  sessions")?;
        let rows: Vec<Vec<String>> = machine
            .sessions
            .iter()
            .map(|session| {
                vec![
                    format!("    {}", if session.running { "▶" } else { "·" }),
                    session
                        .title
                        .clone()
                        .unwrap_or_else(|| session.id.to_string()),
                    session.doing.clone().unwrap_or_default(),
                ]
            })
            .collect();
        for line in columns(&rows) {
            out.line(&line)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::args::HutArgs;
    use crate::commands::fake::FakeHut;
    use crate::output::tests::captured;

    #[test]
    fn sizes_read_in_their_unit() {
        assert_eq!(bytes(512.0), "512 B");
        assert_eq!(bytes(8_589_934_592.0), "8.0 GB");
        assert_eq!(bytes(1_572_864.0), "1.5 MB");
    }

    #[test]
    fn one_hut_shows_its_memory_in_gigabytes() {
        let fake = FakeHut::signed_in();
        let name = fake.inner().machines.machines[0].name.clone();
        let (mut out, stdout, _) = captured(false);
        run(&fake, &HutsCommand::Show(HutArgs { name }), &mut out).unwrap();
        assert!(
            stdout.text().contains("8.0 GB of 16.0 GB free"),
            "{}",
            stdout.text()
        );
    }

    #[test]
    fn huts_list_each_hut_with_its_state() {
        let fake = FakeHut::signed_in();
        let (mut out, stdout, _) = captured(false);
        run(&fake, &HutsCommand::List, &mut out).unwrap();
        let text = stdout.text();
        for machine in &fake.inner().machines.machines {
            assert!(text.contains(&machine.name), "{text}");
            assert!(text.contains(machine.state.as_str()), "{text}");
        }
    }

    #[test]
    fn one_hut_shows_in_full_and_a_missing_one_is_not_found() {
        let fake = FakeHut::signed_in();
        let name = fake.inner().machines.machines[0].name.clone();
        let (mut out, stdout, _) = captured(false);
        let show = HutsCommand::Show(HutArgs {
            name: name.to_uppercase(),
        });
        run(&fake, &show, &mut out).unwrap();
        assert!(stdout.text().starts_with(&name), "{}", stdout.text());
        let missing = HutsCommand::Show(HutArgs {
            name: "nowhere".to_owned(),
        });
        let error = run(&fake, &missing, &mut out).unwrap_err();
        assert_eq!(error.exit(), Exit::NotFound);
    }
}
