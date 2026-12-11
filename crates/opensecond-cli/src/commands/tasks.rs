//! `opensecond tasks` and `opensecond task N`: the task list with filters, and one task with its
//! plan as ticks, what it needs from you and its last activity.

use std::time::SystemTime;

use opensecond_api::ids::{ProjectId, TaskId};
use opensecond_api::task_page::{Moment, TaskPage};
use opensecond_api::task_plan::{Plan, PlanStep, StepState};
use opensecond_api::task_search::{ProjectScope, TaskQuery};
use opensecond_api::tasks::{Issue, TaskStatus};
use serde_json::json;

use super::said;
use crate::args::{TaskArgs, TasksArgs};
use crate::exit::{CliError, Exit};
use crate::hut::Hut;
use crate::output::{Out, Tone, columns};
use crate::when;

/// `opensecond tasks`.
pub(crate) fn list(hut: &dyn Hut, args: &TasksArgs, out: &mut Out) -> Result<Exit, CliError> {
    let query = query(args)?;
    let mut tasks = hut.find_tasks(&query).map_err(said(hut))?.tasks;
    if args.needs_me {
        tasks.retain(needs_me);
    }
    if out.json() {
        out.value(&tasks)?;
        return Ok(Exit::Ok);
    }
    if tasks.is_empty() {
        out.line("No tasks.")?;
        return Ok(Exit::Ok);
    }
    let now = SystemTime::now();
    let mut rows = vec![
        ["TASK", "STATUS", "PLAN", "UPDATED", "TITLE"]
            .map(|head| out.paint(Tone::Dim, head))
            .to_vec(),
    ];
    rows.extend(tasks.iter().map(|task| {
        let plan = task
            .plan
            .as_ref()
            .filter(|plan| !plan.is_empty())
            .map_or_else(
                || "–".to_owned(),
                |plan| format!("{}/{}", plan.done, plan.total),
            );
        let title = if needs_me(task) {
            format!("{} {}", task.title, out.paint(Tone::Warn, "(needs you)"))
        } else {
            task.title.clone()
        };
        vec![
            task.key.clone(),
            status_word(out, &task.status),
            plan,
            when::since(&task.updated, now),
            title,
        ]
    }));
    for line in columns(&rows) {
        out.line(&line)?;
    }
    Ok(Exit::Ok)
}

/// The server's query for `args`.
fn query(args: &TasksArgs) -> Result<TaskQuery, CliError> {
    let project = match args.project.as_deref() {
        None => None,
        Some("none") => Some(ProjectScope::NoProject),
        Some(id) => Some(ProjectScope::Project(ProjectId::new(id.parse().map_err(
            |_| {
                CliError::usage(format!(
                    "--project takes a project's number or `none`, not {id}"
                ))
            },
        )?))),
    };
    let mut statuses: Vec<TaskStatus> = args.status.iter().map(|status| status.status()).collect();
    // The server finds every task unless told otherwise: with no filter on the state, open ones.
    if statuses.is_empty() && !args.closed && !args.archived && !args.all {
        statuses = vec![TaskStatus::Todo, TaskStatus::Working, TaskStatus::Waiting];
    }
    let (closed, archived) = (args.closed, args.archived);
    Ok(TaskQuery {
        text: args.search.clone().unwrap_or_default(),
        limit: Some(args.limit),
        project,
        closed,
        archived,
        statuses,
        owner: args.owner.clone(),
        area: None,
    })
}

/// Whether a task waits on the person: a question to answer or something to do.
fn needs_me(task: &Issue) -> bool {
    task.status == TaskStatus::Waiting || task.decision.is_some() || task.action.is_some()
}

/// A task's status, coloured.
fn status_word(out: &Out, status: &TaskStatus) -> String {
    let tone = match status {
        TaskStatus::Working => Tone::Good,
        TaskStatus::Waiting => Tone::Warn,
        TaskStatus::Done | TaskStatus::Canceled => Tone::Dim,
        _ => Tone::Bold,
    };
    let word = if *status == TaskStatus::Canceled {
        "archived"
    } else {
        status.as_str()
    };
    out.paint(tone, word)
}

/// `opensecond task N`.
pub(crate) fn show(hut: &dyn Hut, args: &TaskArgs, out: &mut Out) -> Result<Exit, CliError> {
    let id = task_id(&args.task)?;
    let page = hut.task(id).map_err(|error| match error {
        opensecond_client::Error::Status { status: 404, .. } => {
            CliError::new(Exit::NotFound, format!("There is no task {}.", args.task))
        }
        other => CliError::from_client(&other, &hut.address()),
    })?;
    if out.json() {
        out.value(&json!({
            "task": page.task,
            "plan": page.plan,
            "needsYou": needs(&page.task),
            "last": last(&page),
        }))?;
        return Ok(Exit::Ok);
    }
    render(&page, out, SystemTime::now())?;
    Ok(Exit::Ok)
}

/// A task's number, from `212` or `T-212` (any prefix before the dash).
fn task_id(text: &str) -> Result<TaskId, CliError> {
    let number = text.rsplit_once('-').map_or(text, |(_, number)| number);
    number
        .trim()
        .parse::<i64>()
        .ok()
        .filter(|number| *number > 0)
        .map(TaskId::new)
        .ok_or_else(|| {
            CliError::usage(format!(
                "{text} isn't a task: give its number or key (T-212)."
            ))
        })
}

/// What a task needs from the person, in words.
fn needs(task: &Issue) -> Option<String> {
    if let Some(decision) = &task.decision {
        let options = if decision.options.is_empty() {
            String::new()
        } else {
            format!(" ({})", decision.options.join(" / "))
        };
        return Some(format!("{}{options}", decision.question));
    }
    task.action.clone()
}

/// Its last activity.
fn last(page: &TaskPage) -> Option<&Moment> {
    page.history
        .iter()
        .max_by(|a, b| a.at.as_str().cmp(b.at.as_str()))
}

/// One task, as text.
fn render(page: &TaskPage, out: &mut Out, now: SystemTime) -> Result<(), CliError> {
    let task = &page.task;
    out.line(&format!(
        "{}  {}",
        out.paint(Tone::Bold, &task.key),
        out.paint(Tone::Bold, &task.title)
    ))?;
    let mut facts = vec![status_word(out, &task.status)];
    if let Some(project) = &task.project {
        facts.push(project.clone());
    }
    facts.push(format!("updated {}", when::since(&task.updated, now)));
    out.line(&facts.join(" · "))?;
    if let Some(needs) = needs(task) {
        out.line(&format!("{} {needs}", out.paint(Tone::Warn, "Needs you:")))?;
    }
    match &page.plan {
        Some(plan) if !plan.steps.is_empty() => plan_lines(plan, out)?,
        _ => match task.plan.as_ref().filter(|plan| !plan.is_empty()) {
            Some(summary) => out.line(&format!("Plan {}/{}", summary.done, summary.total))?,
            None => out.line(&out.paint(Tone::Dim, "No plan yet."))?,
        },
    }
    if let Some(moment) = last(page) {
        out.line(&format!(
            "Last: {} {} {}",
            when::since(&moment.at, now),
            out.paint(Tone::Dim, &format!("({})", moment.who)),
            moment.text
        ))?;
    }
    Ok(())
}

/// A plan as ticks: `[x]` done, `[>]` doing, `[ ]` to do, `[!]` blocked, `[-]` skipped, with
/// sub-steps under their step.
fn plan_lines(plan: &Plan, out: &mut Out) -> Result<(), CliError> {
    let summary = &plan.summary;
    let mut head = vec![format!("Plan {}/{}", summary.done, summary.total)];
    if let Some(current) = &summary.current {
        head.push(format!("now: {}", current.title));
    }
    if let Some(eta) = &summary.eta {
        head.push(format!("{eta} left"));
    }
    let head = head.join(" · ");
    out.line(&head)?;
    if let Some(blocker) = &summary.blocker {
        out.line(&format!("{} {blocker}", out.paint(Tone::Bad, "Blocked:")))?;
    }
    for step in &plan.steps {
        out.line(&step_line(step, out))?;
    }
    Ok(())
}

/// One step's line.
fn step_line(step: &PlanStep, out: &Out) -> String {
    let (tick, tone) = match step.state {
        StepState::Done => ("[x]", Tone::Good),
        StepState::Doing => ("[>]", Tone::Warn),
        StepState::Blocked => ("[!]", Tone::Bad),
        StepState::Skipped => ("[-]", Tone::Dim),
        _ => ("[ ]", Tone::Dim),
    };
    let indent = if step.parent.is_some() {
        "      "
    } else {
        "  "
    };
    let note = step.note.as_deref().map_or_else(String::new, |note| {
        out.paint(Tone::Dim, &format!(" — {note}"))
    });
    let link = step.link.as_deref().map_or_else(String::new, |link| {
        out.paint(Tone::Dim, &format!(" {link}"))
    });
    format!(
        "{indent}{} {}{note}{link}",
        out.paint(tone, tick),
        step.title
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::args::StatusArg;
    use crate::commands::fake::FakeHut;
    use crate::output::tests::captured;

    fn args() -> TasksArgs {
        TasksArgs {
            search: None,
            status: Vec::new(),
            needs_me: false,
            project: None,
            owner: None,
            closed: false,
            archived: false,
            all: false,
            limit: 30,
        }
    }

    #[test]
    fn a_task_is_its_number_or_its_key() {
        assert_eq!(task_id("212").unwrap(), TaskId::new(212));
        assert_eq!(task_id("T-212").unwrap(), TaskId::new(212));
        assert_eq!(task_id("nope").unwrap_err().exit(), Exit::Usage);
    }

    #[test]
    fn filters_become_the_servers_query() {
        let query = query(&TasksArgs {
            status: vec![StatusArg::Done, StatusArg::Working],
            project: Some("none".to_owned()),
            search: Some("report".to_owned()),
            ..args()
        })
        .unwrap();
        assert!(!query.closed && !query.archived);
        assert_eq!(query.project, Some(ProjectScope::NoProject));
        assert_eq!(
            query.to_query(),
            "q=report&limit=30&project=none&status=done%2Cworking"
        );
    }

    #[test]
    fn with_no_filter_on_the_state_only_open_tasks_are_asked_for() {
        let open = query(&args()).unwrap();
        assert_eq!(
            open.to_query(),
            "q=&limit=30&status=todo%2Cworking%2Cwaiting"
        );
        let every = query(&TasksArgs {
            all: true,
            ..args()
        })
        .unwrap();
        assert_eq!(every.to_query(), "q=&limit=30");
        let finished = query(&TasksArgs {
            closed: true,
            ..args()
        })
        .unwrap();
        assert_eq!(finished.to_query(), "q=&limit=30&closed=1");
    }

    #[test]
    fn the_list_has_every_task_found() {
        let fake = FakeHut::signed_in();
        let (mut out, stdout, _) = captured(false);
        list(&fake, &args(), &mut out).unwrap();
        for task in &fake.inner().found.tasks {
            assert!(stdout.text().contains(&task.key), "{}", stdout.text());
        }
    }

    #[test]
    fn a_task_shows_its_plan_as_ticks_and_what_it_needs() {
        let fake = FakeHut::signed_in();
        let plan: Plan = serde_json::from_value(json!({
            "steps": [
                {"id": 1, "title": "Read the code", "state": "done", "updated": "2026-11-20T10:00:00Z"},
                {"id": 2, "title": "Write it", "state": "doing", "updated": "2026-11-20T10:00:00Z"},
                {"id": 3, "parent": 2, "title": "The parser", "state": "blocked", "note": "on a review", "updated": "2026-11-20T10:00:00Z"},
                {"id": 4, "title": "Ship it", "state": "todo", "updated": "2026-11-20T10:00:00Z"}
            ],
            "summary": {"done": 1, "total": 3, "current": {"id": 2, "title": "Write it", "state": "doing"}, "eta": "about an hour"}
        }))
        .unwrap();
        fake.inner().page.plan = Some(plan);
        let key = fake.inner().page.task.key.clone();
        let (mut out, stdout, _) = captured(false);
        show(&fake, &TaskArgs { task: key }, &mut out).unwrap();
        let text = stdout.text();
        assert!(
            text.contains("Plan 1/3 · now: Write it · about an hour left"),
            "{text}"
        );
        assert!(text.contains("  [x] Read the code"), "{text}");
        assert!(text.contains("  [>] Write it"), "{text}");
        assert!(
            text.contains("      [!] The parser — on a review"),
            "{text}"
        );
        assert!(text.contains("  [ ] Ship it"), "{text}");
        assert!(text.contains("Needs you: Which name"), "{text}");
        assert!(text.contains("Last: "), "{text}");
    }

    #[test]
    fn a_task_the_server_doesnt_have_is_not_found() {
        let fake = FakeHut::signed_in();
        let (mut out, _, _) = captured(false);
        let error = show(
            &fake,
            &TaskArgs {
                task: "T-999".to_owned(),
            },
            &mut out,
        )
        .unwrap_err();
        assert_eq!(error.exit(), Exit::NotFound);
    }
}
