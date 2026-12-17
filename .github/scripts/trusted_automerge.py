#!/usr/bin/env python3
"""Squash-merge a trusted PR, ready or draft, once its CI is green.

Targets only the PR(s) whose CI run triggered this workflow, or the one PR
number given to a manual run. Gates (all required): author exactly droxey,
head repo exactly the base repo, open, not gardening/weed/
Garden work, at least one check run other than this workflow's own job,
every other check run completed/success, every commit status present
success, and mergeable_state clean (a draft may also report draft, but
must read clean once marked ready). Everything is re-read right
before the merge, and the merge is pinned to the head sha that passed.
A passing draft is marked ready, then re-read and gated again before the
merge. After a merge it dispatches CI (and Large export, if it ran on the
PR) on the base branch, since a GITHUB_TOKEN merge starts no push run.
Drafts merge too; red or missing checks hold them. This script never
checks out or executes PR code and never approves a PR.
"""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

OWN_JOB = "Merge on green"
CI_WORKFLOW = "ci.yml"
LARGE_EXPORT_WORKFLOW = "large-export.yml"
LARGE_EXPORT_JOB = "Import and package a 1.2 GB export"
GARDEN = re.compile(r"\b(gardening|weeds?|garden)\b", re.IGNORECASE)
API = "https://api.github.com"


def evaluate(pr, check_runs, statuses, repo):  # pylint: disable=too-many-return-statements
    """Return (eligible, reason). Pure function, fixture-tested."""
    if (pr.get("user") or {}).get("login") != "droxey":
        return False, "author is not droxey"
    head = pr.get("head") or {}
    if ((head.get("repo") or {}).get("full_name")) != repo:
        return False, "head repo is not the base repo"
    if ((pr.get("base") or {}).get("repo") or {}).get("full_name") not in (None, repo):
        return False, "base repo mismatch"
    if pr.get("state") != "open":
        return False, "not open"
    if pr.get("draft") not in (True, False):
        return False, "draft state unreadable"
    text = " ".join([
        pr.get("title") or "", pr.get("body") or "", head.get("ref") or "",
        " ".join(x.get("name", "") for x in pr.get("labels") or []),
    ])
    if GARDEN.search(text):
        return False, "gardening PR, Garden controls it"
    others = [c for c in check_runs if c.get("name") != OWN_JOB]
    if not others:
        return False, "no check runs other than this workflow"
    for c in others:
        if c.get("status") != "completed" or c.get("conclusion") != "success":
            return False, f"check {c.get('name')!r} is {c.get('status')}/{c.get('conclusion')}"
    for s in statuses:
        if s.get("state") != "success":
            return False, f"status {s.get('context')!r} is {s.get('state')}"
    state = pr.get("mergeable_state")
    # GitHub can report "draft" instead of "clean" while a PR is a draft.
    # The post-undraft re-read is not a draft, so it must read clean.
    if state != "clean" and not (pr.get("draft") is True and state == "draft"):
        return False, f"mergeable_state is {state}"
    return True, "every gate passed"


def pick_targets(event, event_name, open_pulls):
    """Return sorted PR numbers this run may consider. Pure function, fixture-tested."""
    if event_name == "workflow_dispatch":
        raw = str((event.get("inputs") or {}).get("pr_number") or "").strip()
        return [int(raw)] if raw.isdigit() else []
    if event_name != "workflow_run":
        return []
    run = event.get("workflow_run") or {}
    if run.get("event") != "pull_request":
        return []
    numbers = {p.get("number") for p in run.get("pull_requests") or [] if p.get("number")}
    if not numbers and run.get("head_sha"):
        numbers = {p["number"] for p in open_pulls
                   if (p.get("head") or {}).get("sha") == run["head_sha"]}
    return sorted(numbers)


def call(method, path, token, body=None):
    """Call the GitHub REST API; return (status, json)."""
    req = urllib.request.Request(
        API + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Bearer {token}",
                 "Accept": "application/vnd.github+json",
                 "X-GitHub-Api-Version": "2022-11-28",
                 "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def read_candidate(repo, number, token):
    """Read a PR (waiting out mergeable_state unknown), its check runs and statuses."""
    pr = None
    for _ in range(6):
        code, pr = call("GET", f"/repos/{repo}/pulls/{number}", token)
        if code != 200:
            raise RuntimeError(f"read PR #{number} failed: {code} {pr}")
        if pr.get("mergeable_state") != "unknown":
            break
        time.sleep(10)
    sha = pr["head"]["sha"]
    code, checks = call("GET", f"/repos/{repo}/commits/{sha}/check-runs?per_page=100", token)
    if code != 200:
        return pr, None, None, f"check runs unreadable: {code}"
    code, status = call("GET", f"/repos/{repo}/commits/{sha}/status?per_page=100", token)
    if code != 200:
        return pr, None, None, f"commit statuses unreadable: {code}"
    return pr, checks.get("check_runs", []), status.get("statuses", []), None


def mark_ready(number, node_id, token):
    """Mark a draft ready for review via GraphQL. Return True on success."""
    if not node_id:
        print(f"UNDRAFT FAILED for #{number}: no node_id")
        return False
    code, out = call("POST", "/graphql", token, {
        "query": "mutation($id: ID!) { markPullRequestReadyForReview("
                 "input: {pullRequestId: $id}) { pullRequest { number isDraft } } }",
        "variables": {"id": node_id},
    })
    result = (((out.get("data") or {}).get("markPullRequestReadyForReview") or {})
              .get("pullRequest") or {})
    if code != 200 or out.get("errors") or result.get("isDraft") is not False:
        print(f"UNDRAFT FAILED for #{number}: {code} {out}")
        return False
    print(f"#{number} marked ready for review")
    return True


def merge_one(repo, number, token):
    """Gate, re-read, then squash-merge one PR. Return True unless a merge failed."""
    pr, checks, statuses, err = read_candidate(repo, number, token)
    if err:
        print(f"#{number} held: {err}"); return True
    ok, reason = evaluate(pr, checks, statuses, repo)
    print(f"#{number} {'eligible' if ok else 'held'}: {reason}")
    if not ok:
        return True
    sha = pr["head"]["sha"]
    pr, checks, statuses, err = read_candidate(repo, number, token)
    if err:
        print(f"#{number} held on re-read: {err}"); return True
    ok, reason = evaluate(pr, checks, statuses, repo)
    if not ok or pr["head"]["sha"] != sha:
        print(f"#{number} held on re-read: {reason}, sha unchanged={pr['head']['sha'] == sha}")
        return True
    if pr.get("draft") is True:
        if not mark_ready(number, pr.get("node_id"), token):
            return False
        # Undrafted: gate again from a fresh read, no blind retry on failure.
        pr, checks, statuses, err = read_candidate(repo, number, token)
        if err:
            print(f"UNDRAFTED BUT HELD for #{number}: {err}")
            return False
        ok, reason = evaluate(pr, checks, statuses, repo)
        if pr.get("draft") is not False or not ok or pr["head"]["sha"] != sha:
            print(f"UNDRAFTED BUT HELD for #{number}: {reason}, "
                  f"draft={pr.get('draft')}, sha unchanged={pr['head']['sha'] == sha}")
            return False
    code, out = call("PUT", f"/repos/{repo}/pulls/{number}/merge", token,
                     {"merge_method": "squash", "sha": sha})
    if code != 200 or not out.get("merged"):
        print(f"MERGE FAILED for #{number}: {code} {out}")
        return False
    print(f"#{number} squash merged: {out.get('sha')} {out.get('message')}")
    # A merge made with GITHUB_TOKEN starts no push run, so start the base's
    # runs here: CI always, Large export when its path filter matched the PR.
    workflows = [CI_WORKFLOW]
    if any(c.get("name") == LARGE_EXPORT_JOB for c in checks):
        workflows.append(LARGE_EXPORT_WORKFLOW)
    started = [dispatch(repo, w, pr["base"]["ref"], token) for w in workflows]
    return all(started)


def dispatch(repo, workflow, ref, token):
    """Start a workflow_dispatch run of workflow on ref."""
    code, out = call("POST", f"/repos/{repo}/actions/workflows/{workflow}/dispatches",
                     token, {"ref": ref})
    if code != 204:
        print(f"DISPATCH FAILED for {workflow} on {ref}: {code} {out}")
        return False
    print(f"started {workflow} on {ref}")
    return True


def main():
    """Entry point for the Merge on green workflow."""
    repo = os.environ["GITHUB_REPOSITORY"]
    token = os.environ["GH_TOKEN"]
    with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as f:
        event = json.load(f)
    code, pulls = call("GET", f"/repos/{repo}/pulls?state=open&per_page=100", token)
    if code != 200:
        print(f"list pulls failed: {code} {pulls}"); return 1
    targets = pick_targets(event, os.environ.get("GITHUB_EVENT_NAME", ""), pulls)
    if not targets:
        print("no PR to consider"); return 0
    results = [merge_one(repo, n, token) for n in targets]
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
