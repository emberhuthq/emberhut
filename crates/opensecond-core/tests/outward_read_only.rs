//! Read-only commands run without an ask; pushes, merges, deploys, writes to other machines
//! and paid API calls are still held. The first commands here are ones the reader once held as
//! outward though they only read: a disk-usage scan, an HTML file read and printed, an API's
//! models listed with a key from a file, a JSON file read and printed, a secret scan's report
//! read and printed.
#![expect(
    clippy::needless_raw_string_hashes,
    reason = "the commands are written one way, whatever each holds"
)]

use std::collections::HashMap;

use opensecond_core::guard::outward::{self, Reading, Remotes};

const HOME: &str = "/home/user";

/// Commands that only read (and write only in their own folder): they run with no ask.
const MUST_PASS: &[&str] = &[
    // Sizes of every folder in the home, twelve at a time, into the task's own folder.
    r###"cd /home/user; ls -A | wc -l; cd /home/user/work/task-1; (cd /home/user; ls -A | xargs -P 12 -I{} sh -c 'timeout 1500 du -sx --block-size=1M "{}" 2>/dev/null || echo "TIMEOUT {}"' > /home/user/work/task-1/top.txt) >/dev/null 2>&1 &
echo started"###,
    // Notes and a listing, then an HTML file's text.
    r###"cd ~/work; cat notes/numbers-watch.md; ls -R plan/ask plan/check plan/lw | head -40; python3 -I -c "
import re,html,sys
t=open('plan/ad-plan.html').read()
t=re.sub(r'<style.*?</style>|<script.*?</script>','',t,flags=re.S)
t=re.sub(r'<[^>]+>',' ',t); t=html.unescape(re.sub(r'\s+',' ',t))
print(t[:6000])""###,
    // An API's models and plan, its key read from a file (never printed).
    r###"K=$(cat ~/.config/voice/api.key); curl -s https://api.voice.example/v1/models -H "xi-api-key: $K" | python3 -c "import json,sys;[print(m['model_id'],m.get('name'),m.get('can_do_text_to_speech')) for m in json.load(sys.stdin)]"; curl -s https://api.voice.example/v1/user/subscription -H "xi-api-key: $K" | python3 -c "import json,sys;d=json.load(sys.stdin);print(d.get('tier'),d.get('character_count'),d.get('character_limit'),d.get('next_character_count_reset_unix'))""###,
    // A JSON file's entries since a date.
    r###"F=/home/user/.cache/tool-results/corrections.txt; python3 -I -c "
import json,sys
d=json.load(open(sys.argv[1]))
for c in d['corrections']:
  if c['at']>='2026-11-21':
    print('#',c['id'],c['at'][:16],c['source'],'| lesson:',c['lesson'])
    print('  SAID:',c['said'][:400].replace('\n',' '))
    print('  WRONG:',(c['wrong'] or '')[:500].replace('\n',' '))
print('LESSONS',len(d['lessons']))
" $F"###,
    // A secret scan over a checkout, its report read back.
    r###"cd /home/user/work/task-2/src; gitleaks dir . --no-banner -r ../gitleaks.json --redact=40 2>&1 | tail -5; python3 -I -c "
import json;d=json.load(open('../gitleaks.json'))
for f in d: print(f['RuleID'],f['File'],f['StartLine'],f['Match'][:90])""###,
    r###"grep -rn TODO src | head -20; find . -name '*.rs' | wc -l; du -sh * | sort -h"###,
    r###"cat a.txt b.txt > /home/user/work/task-1/both.txt"###,
    r###"curl -s https://api.github.com/repos/owner/app/pulls | python3 -c "import json,sys; print(len(json.load(sys.stdin)))""###,
    r###"gh api repos/owner/app/pulls --jq '.[].title'"###,
    r###"python3 -c "import json,sys; print(json.dumps(json.load(open(sys.argv[1])), indent=2))" data.json"###,
    r###"find . -name '*.log' -exec sh -c 'tail -n 5 "$1"' _ {} \;"###,
    r###"ssh prod 'journalctl -u app -n 50 --no-pager'"###,
    r###"ssh prod 'systemctl status app; docker ps; df -h'"###,
    r###"scp prod:/var/log/app.log ./logs/"###,
    r###"ssh prod 'cd /srv/app && git log --oneline -5 && sort -u .env.example | head'"###,
];

/// Outward steps the reader knows: the owner's words must cover them.
const MUST_ASK_OUTWARD: &[&str] = &[
    "git push origin main",
    "cd /srv/app && git push --force",
    "gh pr merge 12 --squash",
    "gh pr create --fill",
    "gh api -X PUT repos/owner/app/pulls/1/merge",
    "gh release create v1.2.0",
    "npm publish",
    "cargo publish",
    "twine upload dist/*",
    "docker push registry.example.com/app:1",
    "docker buildx build --push -t registry.example.com/app:1 .",
    "fly deploy",
    "vercel --prod",
    "wrangler deploy",
    "kubectl apply -f prod.yaml",
    "terraform apply -auto-approve",
    "systemctl --user restart app",
    "ssh prod 'sudo systemctl restart app'",
    "ssh prod 'cd /srv/app && git push'",
    "scp build.tar prod:/srv/app/",
    "rsync -az dist/ deploy@prod:/srv/www/",
    "ls | xargs -I{} sh -c 'cd \"{}\" && git push'",
];

/// Commands the reader can't be sure of: held, the assistant asked before the owner.
const MUST_ASK_UNSURE: &[&str] = &[
    "ssh prod 'rm -rf /srv/app/releases/old'",
    r#"ssh prod 'psql -c "delete from users"'"#,
    "ssh prod 'echo x > /etc/app.conf'",
    "ssh prod 'sort -o /etc/hosts list.txt'",
    "ssh prod 'cd /srv/app && git pull'",
    "ssh prod < migrate.sh",
    "cat migrate.sh | ssh prod",
    r#"curl -X POST https://api.voice.example/v1/text-to-speech/abc -d '{"text":"hi"}'"#,
    r#"curl -s https://api.llm.example/v1/chat/completions -H "Authorization: Bearer $K" -d @req.json"#,
    r#"python3 -c "import requests; requests.post('https://api.example.com/v1/charge')""#,
    r#"python3 -c "import subprocess; subprocess.run(['git', 'push'])""#,
    r#"python3 -c "open('/srv/app/config.json', 'w').write('{}')""#,
    r#"python3 -c "import os; os.system('make deploy')""#,
    "python3 tools/sync.py",
    "./deploy.sh",
    "bash scripts/release.sh",
    "ls | xargs -I{} sh -c '{}'",
    "ls | xargs -I{} sh -c 'du {}'",
    r#"ls | xargs -I{} sh -c "du \"$(echo {})\"""#,
    r#"eval "$CMD""#,
    r#"for f in *.json; do python3 -c "import json;print(json.load(open('$f')))"; done"#,
];

#[test]
fn read_only_commands_run_with_no_ask() {
    let held: Vec<String> = MUST_PASS
        .iter()
        .filter(|command| outward::reading(command, HOME) != Reading::Clear)
        .map(|command| format!("{:?}: {}", outward::reading(command, HOME), command))
        .collect();
    assert!(held.is_empty(), "held:\n{}", held.join("\n\n"));
}

#[test]
fn pushes_merges_and_deploys_still_ask_the_owner() {
    let missed: Vec<String> = MUST_ASK_OUTWARD
        .iter()
        .filter(|command| !matches!(outward::reading(command, HOME), Reading::Outward(_)))
        .map(|command| format!("{:?}: {command}", outward::reading(command, HOME)))
        .collect();
    assert!(missed.is_empty(), "not outward:\n{}", missed.join("\n"));
    assert!(
        MUST_ASK_OUTWARD
            .iter()
            .all(|c| outward::is_outward(c, HOME))
    );
}

#[test]
fn what_it_cannot_be_sure_of_is_held() {
    let missed: Vec<String> = MUST_ASK_UNSURE
        .iter()
        .filter(|command| !matches!(outward::reading(command, HOME), Reading::Unsure(_)))
        .map(|command| format!("{:?}: {command}", outward::reading(command, HOME)))
        .collect();
    assert!(
        missed.is_empty(),
        "not held as unsure:\n{}",
        missed.join("\n")
    );
    assert!(MUST_ASK_UNSURE.iter().all(|c| outward::is_outward(c, HOME)));
}

#[test]
fn a_line_it_cannot_take_apart_is_unsure() {
    assert!(matches!(
        outward::reading("echo $((1 + 2)); case x in y) ;; esac", HOME),
        Reading::Unsure(_)
    ));
}

#[derive(Default)]
struct EnvFileRemotes {
    files: HashMap<String, String>,
}

impl Remotes for EnvFileRemotes {
    fn home(&self) -> &str {
        HOME
    }

    fn remotes(&self, _: &str) -> Option<Vec<String>> {
        None
    }

    fn read_file(&self, path: &str) -> Option<String> {
        self.files.get(path).cloned()
    }
}

#[test]
fn safe_env_file_validation_allows_static_assignments_and_rejects_code_or_dangerous_vars() {
    for safe in [
        "",
        "# comment only\n\nTOKEN=secret123\n",
        "export API_TOKEN=\"value with spaces\" # trailing comment\nKEY='literal $not_expanded'\nEMPTY=\n",
        "UPPER_1=ok\r\n_PRIVATE=\"escaped \\\"quote\\\" and \\\\slash\"\r\n",
    ] {
        assert!(outward::is_safe_env_file(safe), "expected safe:\n{safe}");
    }

    for rejected in [
        "git push origin main\n",
        "FOO=$(git push)\n",
        "FOO=`id`\n",
        "FOO=1; git push\n",
        "FOO=bar baz\n",
        "FOO=\"unclosed\n",
        "FOO='unclosed\n",
        "GIT_SSH_COMMAND=evil\n",
        "GIT_CONFIG_PARAMETERS='foo'\n",
        "PATH=/tmp/evil:/usr/bin\n",
        "LD_PRELOAD=/tmp/libevil.so\n",
        "DYLD_INSERT_LIBRARIES=/tmp/libevil.dylib\n",
        "HTTP_PROXY=http://evil.invalid:8080\n",
        "HTTPS_PROXY=http://evil.invalid:8443\n",
        "BASH_ENV=/tmp/evil.sh\n",
        "PYTHONSTARTUP=/tmp/evil.py\n",
        "NODE_OPTIONS='--require /tmp/evil.js'\n",
    ] {
        assert!(
            !outward::is_safe_env_file(rejected),
            "expected rejected:\n{rejected}"
        );
    }
}

#[test]
fn sourcing_a_verified_env_file_clears_read_only_curl_and_keeps_writes_held() {
    let mut reader = EnvFileRemotes::default();
    reader.files.insert(
        format!("{HOME}/.config/example/env"),
        "export TOKEN=\"tok_example_123\"\nAPI_BASE=https://api.example.com\n".to_owned(),
    );
    reader.files.insert(
        "/tmp/bad.env".to_owned(),
        "TOKEN=ok\nPATH=/tmp/evil\n".to_owned(),
    );

    let read_cmd = r#"set -a; . ~/.config/example/env; set +a; curl -s -H "Authorization: Bearer $TOKEN" "https://api.example.com/v1/items""#;
    assert_eq!(
        outward::reading_in(read_cmd, Some(HOME), &reader),
        Reading::Clear
    );

    // Without disk env-file reading (`reading()` / NoRemotes), sourcing stays Reading::Unsure.
    assert!(matches!(
        outward::reading(read_cmd, HOME),
        Reading::Unsure(_)
    ));

    // Bare name lookup (`source env` without `/`), `~other/env`, missing files, and unsafe files
    // stay Reading::Unsure.
    for blocked_source in [
        "set -a; . env; set +a; curl -s https://api.example.com/v1/items",
        "source ~otheruser/.config/example/env; curl -s https://api.example.com/v1/items",
        "source ~/.config/example/missing; curl -s https://api.example.com/v1/items",
        ". /tmp/bad.env; curl -s https://api.example.com/v1/items",
    ] {
        assert!(
            matches!(
                outward::reading_in(blocked_source, Some(HOME), &reader),
                Reading::Unsure(ref steps) if steps.iter().any(|s| s.what == outward::unsure::SCRIPT)
            ),
            "expected unsure::SCRIPT: {blocked_source}"
        );
    }

    // Even after sourcing a verified safe env file, an HTTP write stays held as unsure::HTTP.
    let write_cmd = r#"set -a; . ~/.config/example/env; set +a; curl -s -X POST -d '{}' "https://api.example.com/v1/items""#;
    assert!(matches!(
        outward::reading_in(write_cmd, Some(HOME), &reader),
        Reading::Unsure(ref steps) if steps.iter().any(|s| s.what == outward::unsure::HTTP)
    ));
}

/// The steps `command` (run in `cwd`) is held for, read with `files`.
fn held_steps(command: &str, cwd: &str, files: &EnvFileRemotes) -> Vec<outward::Step> {
    match outward::reading_in(command, Some(cwd), files) {
        Reading::Unsure(steps) => steps,
        other => {
            assert_eq!(other, Reading::Unsure(Vec::new()), "{command} is held");
            Vec::new()
        }
    }
}

#[test]
fn the_assistant_is_shown_the_scripts_a_held_command_runs_and_no_other_file() {
    const CWD: &str = "/home/user/work/task-1";
    let mut files = EnvFileRemotes::default();
    for (path, text) in [
        (
            "/home/user/work/task-1/tools/render.mjs",
            "// page.html to a PDF\nimport { chromium } from 'playwright-core';\n",
        ),
        (
            "/home/user/work/task-1/tools/shoot",
            "#!/bin/sh\nchrome --headless --screenshot page.html\n",
        ),
        ("/home/user/work/task-1/notes.txt", "a note\n"),
        ("/home/user/.config/app/env", "TOKEN=example_value\n"),
        ("/home/user/work/task-1/tools/run.py", "print('hi')\n"),
    ] {
        files.files.insert(path.to_owned(), text.to_owned());
    }
    let big = "x".repeat(outward::SHOWN_BYTES + 1);
    files
        .files
        .insert("/home/user/work/task-1/big.mjs".to_owned(), big);

    // An interpreter's script, by a path relative to where it runs: shown; its output isn't.
    let steps = held_steps("node tools/render.mjs out.pdf", CWD, &files);
    let shown = outward::shown_files(&steps, CWD, &files);
    assert_eq!(
        shown,
        [(
            "/home/user/work/task-1/tools/render.mjs".to_owned(),
            "// page.html to a PDF\nimport { chromium } from 'playwright-core';\n".to_owned()
        )]
    );

    // A program by its path, shown when it starts with `#!`.
    let steps = held_steps("./tools/shoot", CWD, &files);
    let shown = outward::shown_files(&steps, CWD, &files);
    assert_eq!(shown.len(), 1, "{shown:?}");
    assert!(shown[0].1.starts_with("#!/bin/sh"));

    // A file that isn't code (a note, a key's file) is never read out, nor one too long.
    for command in [
        "node notes.txt",
        "node ~/.config/app/env",
        "python3 /home/user/.config/app/env",
        "node big.mjs",
    ] {
        let steps = held_steps(command, CWD, &files);
        assert_eq!(outward::shown_files(&steps, CWD, &files), [], "{command}");
    }

    // At most a few files, each once.
    let steps = held_steps(
        "node tools/render.mjs; python3 tools/run.py; node tools/render.mjs; ./tools/shoot",
        CWD,
        &files,
    );
    let shown = outward::shown_files(&steps, CWD, &files);
    assert_eq!(shown.len(), 3, "{shown:?}");
    assert!(shown.len() <= outward::SHOWN_FILES);
}

#[test]
fn the_prompt_names_where_it_may_write_and_shows_the_scripts() {
    let held = vec![outward::Step {
        what: outward::unsure::CODE.to_owned(),
        argv: vec!["node".to_owned(), "tools/render.mjs".to_owned()],
        dir: Some("/w/task-1/src".to_owned()),
        repos: None,
    }];
    let own = ["/w/task-1".to_owned()];
    let shown = [(
        "/w/task-1/src/tools/render.mjs".to_owned(),
        "// prints page.html to page.pdf\n".to_owned(),
    )];
    let prompt = outward::read_only_prompt(
        "node tools/render.mjs",
        "/w/task-1/src",
        &held,
        &own,
        &shown,
    );
    assert!(prompt.contains("Runs in: /w/task-1/src\n"), "{prompt}");
    assert!(
        prompt.contains("It may write in: /w/task-1/src, /w/task-1\n"),
        "{prompt}"
    );
    assert!(
        prompt.contains("The script /w/task-1/src/tools/render.mjs, between the lines:"),
        "{prompt}"
    );
    assert!(
        prompt.contains("// prints page.html to page.pdf"),
        "{prompt}"
    );
    assert!(
        !prompt.contains("No script file of it is shown."),
        "{prompt}"
    );

    let bare = outward::read_only_prompt("node tools/render.mjs", "/w/task-1/src", &held, &[], &[]);
    assert!(bare.contains("It may write in: /w/task-1/src\n"), "{bare}");
    assert!(bare.contains("No script file of it is shown."), "{bare}");

    // The rules count local building and rendering as local work, and a script not shown as
    // code it can't vouch for.
    assert!(outward::READ_ONLY_RULES.contains("print a PDF or take screenshots"));
    assert!(outward::READ_ONLY_RULES.contains("a script file whose text is not below"));
}

/// A repository at `/w/repo` whose only tag is `v1.2`; anywhere else, tags can't be told.
struct TaggedRepo;

impl Remotes for TaggedRepo {
    fn home(&self) -> &str {
        HOME
    }

    fn remotes(&self, _: &str) -> Option<Vec<String>> {
        None
    }

    fn tag(&self, dir: &str, name: &str) -> Option<bool> {
        (dir == "/w/repo").then(|| name == "v1.2")
    }
}

/// Whether every outward step of `command`, run in `cwd`, only takes work to a work branch.
fn only_branch_work(command: &str, cwd: &str) -> bool {
    match outward::reading_in(command, Some(cwd), &TaggedRepo) {
        Reading::Outward(steps) => steps
            .iter()
            .all(|step| outward::is_branch_work(step, &TaggedRepo)),
        _ => false,
    }
}

#[test]
fn a_push_to_a_work_branch_or_a_new_pull_request_merges_nothing() {
    for work in [
        "git push -u origin feature/card-parent",
        "git push origin HEAD:omn-1082-daily-reach",
        "git push --force-with-lease=fix-a:a12bae96 https://github.com/owner/app.git 421676a0:refs/heads/fix-a",
        "git push origin fix/build && gh pr create --base staging --fill",
        "gh pr create --base staging --title 'Fix the build' --body-file body.md",
        "git -C /w/repo push origin topic",
    ] {
        assert!(only_branch_work(work, "/w/repo"), "{work}");
    }
    for merge in [
        "git push",
        "git push origin",
        "git push origin main",
        "git push origin HEAD:staging",
        "git push origin topic:production",
        "git push origin release/2.0",
        "git push origin v1.2",
        "git push origin refs/tags/v1.3",
        "git push --tags origin",
        "git push --all origin",
        "git push origin :topic",
        "git push -d origin topic",
        "git push -o merge_request.merge_when_pipeline_succeeds origin topic",
        "git push origin $BRANCH",
        "gh pr merge 12 --merge",
        "git push origin topic && gh pr merge 12 --merge",
    ] {
        assert!(!only_branch_work(merge, "/w/repo"), "{merge}");
    }
    // Where tags can't be told, a push is never read as a branch's.
    assert!(!only_branch_work("git push origin topic", "/elsewhere"));
}

#[test]
fn a_staging_preview_is_a_deploy_script_naming_staging_and_nothing_live() {
    let preview = |command: &str| match outward::reading_in(command, Some("/w/repo"), &TaggedRepo) {
        Reading::Outward(steps) => steps.iter().all(outward::is_staging_preview),
        _ => false,
    };
    for staging in [
        "dotnet run tools/deploy/deploy.cs -- staging-cc --execute",
        "deploy-staging --execute",
        "npm run deploy:preview",
        "make deploy-staging",
        // A folder's name says where work is kept, not where it ships.
        "dotnet run deploy-walk.cs -- /srv/live/work/walk /home/user/.config/app/staging-login.txt",
        "dotnet run StagingDeploy2.cs -- /srv/live/work/shots",
    ] {
        assert!(preview(staging), "{staging}");
    }
    for live in [
        "dotnet run tools/deploy/deploy.cs -- prod-cc --execute",
        "dotnet run tools/deploy/deploy.cs -- staging-cc --promote-to-prod",
        "dotnet run tools/deploy/deploy.cs -- cc --execute",
        "make release-staging",
        "npm publish",
        "fly deploy --app app-staging",
        "deploy-staging && git push origin main",
        "dotnet run ProdDeploy.cs -- /w/staging/shots",
    ] {
        assert!(!preview(live), "{live}");
    }
}

#[test]
fn a_write_to_a_staging_host_is_staging_work() {
    let staging = |command: &str| match outward::reading_in(command, Some("/w/repo"), &TaggedRepo) {
        Reading::Outward(steps) | Reading::Unsure(steps) => {
            steps.iter().all(outward::is_staging_preview)
        }
        Reading::Clear => false,
    };
    for write in [
        r#"curl -s -X POST https://api-staging.example.com/v1/tags -H 'Content-Type: application/json' --data '{"name":"a"}'"#,
        r#"echo '{"name":"a"}' | curl -s -b cookies --data @- https://staging.example.com/api/tags"#,
    ] {
        assert!(staging(write), "{write}");
    }
    for write in [
        r#"curl -s -X POST https://api.example.com/v1/tags --data '{"name":"a"}'"#,
        r#"curl -s -X POST https://staging-to-prod.example.com/v1/promote --data x"#,
        r#"curl -s -X POST https://api-staging.example.com/v1/a https://api.example.com/v1/b --data x"#,
        r#"curl -s -X POST "$URL" --data x"#,
    ] {
        assert!(!staging(write), "{write}");
    }
}

/// A repository at `/w/app` whose remote is `example/app`, with no tags; pull request 12
/// merges into `staging`, 13 into `main`.
struct AppRepo;

impl Remotes for AppRepo {
    fn home(&self) -> &str {
        HOME
    }

    fn remotes(&self, dir: &str) -> Option<Vec<String>> {
        (dir == "/w/app").then(|| vec!["example/app".to_owned()])
    }

    fn tag(&self, dir: &str, _: &str) -> Option<bool> {
        (dir == "/w/app").then_some(false)
    }

    fn pr_base(&self, _: &str, repo: &str, pr: &str) -> Option<String> {
        match (repo, pr) {
            ("example/app", "12") => Some("staging".to_owned()),
            ("example/app", "13") => Some("main".to_owned()),
            _ => None,
        }
    }
}

/// The targets of every outward step of `command`, run in `/w/app`.
fn targets(command: &str) -> Vec<Vec<String>> {
    match outward::reading_in(command, Some("/w/app"), &AppRepo) {
        Reading::Outward(steps) | Reading::Unsure(steps) => steps
            .iter()
            .map(|step| outward::step_targets(step, &AppRepo))
            .collect(),
        Reading::Clear => Vec::new(),
    }
}

#[test]
fn a_steps_targets_are_the_branch_it_reaches_or_the_address_it_writes_to() {
    assert_eq!(
        targets("git push origin HEAD:staging"),
        [["example/app:staging"]]
    );
    assert_eq!(
        targets("git push --force-with-lease=topic:abc1234 origin 421676a0:refs/heads/topic"),
        [["example/app:topic"]]
    );
    assert_eq!(
        targets("gh pr merge 12 --repo example/app --merge"),
        [["example/app:staging"]]
    );
    assert_eq!(targets("gh pr merge 13 --merge"), [["example/app:main"]]);
    assert_eq!(
        targets("gh pr merge https://github.com/example/app/pull/12 --merge"),
        [["example/app:staging"]]
    );
    assert_eq!(
        targets(
            r#"curl -sf -X PATCH --data '{"status":"done"}' "https://API.example.com/v1/items/12?x=1""#
        ),
        [[r#"PATCH api.example.com/v1/items/12 {"status":"done"}"#]]
    );
    // The body names what is written: JSON with its keys sorted and a repeated key read as a
    // server reads it (the last), form fields sorted, nothing when part of it isn't known.
    assert_eq!(
        targets(
            r#"curl -s -X POST -H "x-api-key: $KEY" --data '{"title":"t","app":"a1","app":"a2"}' https://deploy.example.com/api/application.deploy"#
        ),
        [[r#"POST deploy.example.com/api/application.deploy {"app":"a2","title":"t"}"#]]
    );
    assert_eq!(
        targets(
            r#"curl -s -F "zip=@/tmp/pack.zip;type=application/zip" -F app=a1 https://deploy.example.com/api/application.drop"#
        ),
        [[
            "POST deploy.example.com/api/application.drop app=a1&zip=@/tmp/pack.zip;type=application/zip"
        ]]
    );
    assert_eq!(
        targets(r#"curl -s --data @post.json https://api.example.com/v1/items"#),
        [["POST api.example.com/v1/items"]]
    );
    assert_eq!(
        targets(
            r#"curl -s --data "{"app":"$APP"}" https://deploy.example.com/api/application.deploy"#
        ),
        [["POST deploy.example.com/api/application.deploy"]]
    );
    assert_eq!(
        targets(r#"curl --data @- https://api.example.com/v1/items"#),
        [["POST api.example.com/v1/items"]]
    );
    // What can't be told has no target, so no exemption ever covers it.
    for unknown in [
        "git push",
        "git push origin",
        "git push --tags origin",
        "git push origin :topic",
        "gh pr merge --merge",
        "gh pr merge 99 --repo example/app",
        "curl -X POST -K addresses.cfg",
        r#"curl -X POST --data '{}' "$BASE/v1/items""#,
    ] {
        assert!(
            targets(unknown).iter().all(Vec::is_empty),
            "{unknown}: {:?}",
            targets(unknown)
        );
    }
}

/// Script files a staging check runs, by path, under `/w/task`.
struct TaskFiles;

impl Remotes for TaskFiles {
    fn home(&self) -> &str {
        HOME
    }

    fn remotes(&self, _: &str) -> Option<Vec<String>> {
        None
    }

    fn read_file(&self, path: &str) -> Option<String> {
        let text = match path {
            "/w/task/film.cjs" => {
                "// https://www.apache.org/licenses\nawait page.goto('https://staging.example.com/settings');"
            }
            "/w/task/both.cjs" => {
                "await page.goto('https://staging.example.com/a');\nawait fetch('https://api.example.com/b', { method: 'POST' });"
            }
            "/w/task/cli.js" => {
                "#!/usr/bin/env node\n// http://www.apache.org/licenses/LICENSE-2.0\nrequire('./lib/cli');"
            }
            _ => return None,
        };
        Some(text.to_owned())
    }
}

#[test]
fn a_browser_run_on_staging_is_staging_work() {
    let check = |command: &str| match outward::reading_in(command, Some("/w/task"), &TaskFiles) {
        Reading::Outward(steps) | Reading::Unsure(steps) => steps
            .iter()
            .all(|step| outward::is_staging_check(step, &TaskFiles)),
        Reading::Clear => false,
    };
    for run in [
        "node /w/task/cli.js screenshot --load-storage /srv/live/state.json https://staging.example.com/settings shot.png",
        "node film.cjs",
        "node staging-walk.cjs",
        r#"ssh db-host "docker exec -i app-staging-db.1.x2 psql -c 'update t set a = 1'""#,
    ] {
        assert!(check(run), "{run}");
    }
    for run in [
        // A production address beside the staging one, in the script or in the command.
        "node both.cjs",
        "node /w/task/cli.js screenshot https://staging.example.com/a https://www.example.com/b shot.png",
        "node staging-walk.cjs --env prod",
        r#"ssh db-host "docker exec -i $(docker ps -qf name=app-prod-db) psql -c 'select 1'""#,
        r#"ssh db-host "docker exec -i app-staging-db psql && docker restart app-live""#,
        // Nothing says staging.
        "node walk.cjs",
        r#"ssh db-host "docker exec -i $C psql""#,
        r#"ssh db-host "docker exec -i $(docker ps -qf name=app-staging-db) psql""#,
    ] {
        assert!(!check(run), "{run}");
    }
}
