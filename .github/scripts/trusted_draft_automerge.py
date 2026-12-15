#!/usr/bin/env python3
"""Squash-merge at most one trusted draft PR, only when every gate passes.

Gates (all required): author exactly droxey, head repo exactly the base
repo, open draft, not an excluded number, not gardening/weed/Garden work,
at least one check run other than this workflow's own job, every other
check run completed/success, every commit status present success, and
mergeable_state exactly clean. Everything is re-read right before writes.
This script never checks out or executes PR code and never approves a PR.
"""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

OWN_JOB = "Trusted draft auto-merge gate"
EXCLUDED = {8, 9}
GARDEN = re.compile(r"\b(gardening|weeds?|garden)\b", re.IGNORECASE)
API = "https://api.github.com"


def evaluate(pr, check_runs, statuses, repo):
    """Return (eligible, reason). Pure function, fixture-tested."""
    if pr.get("number") in EXCLUDED:
        return False, "excluded existing draft"
    if (pr.get("user") or {}).get("login") != "droxey":
        return False, "author is not droxey"
    head = pr.get("head") or {}
    if ((head.get("repo") or {}).get("full_name")) != repo:
        return False, "head repo is not the base repo"
    if ((pr.get("base") or {}).get("repo") or {}).get("full_name") not in (None, repo):
        return False, "base repo mismatch"
    if pr.get("state") != "open" or pr.get("draft") is not True:
        return False, "not an open draft"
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
    if pr.get("mergeable_state") != "clean":
        return False, f"mergeable_state is {pr.get('mergeable_state')}"
    return True, "every gate passed"


def call(method, path, token, body=None):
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
    pr = None
    for attempt in range(6):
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


def main():
    repo = os.environ["GITHUB_REPOSITORY"]
    token = os.environ["GH_TOKEN"]
    code, pulls = call("GET", f"/repos/{repo}/pulls?state=open&per_page=100", token)
    if code != 200:
        print(f"list pulls failed: {code} {pulls}"); return 1
    chosen = None
    for item in sorted(pulls, key=lambda p: p["number"]):
        if not item.get("draft"):
            continue
        pr, checks, statuses, err = read_candidate(repo, item["number"], token)
        if err:
            print(f"#{item['number']} held: {err}"); continue
        ok, reason = evaluate(pr, checks, statuses, repo)
        print(f"#{pr['number']} {'eligible' if ok else 'held'}: {reason}")
        if ok:
            chosen = pr; break
    if chosen is None:
        print("nothing eligible"); return 0

    number, sha = chosen["number"], chosen["head"]["sha"]
    pr, checks, statuses, err = read_candidate(repo, number, token)
    if err:
        print(f"#{number} held on re-read: {err}"); return 0
    ok, reason = evaluate(pr, checks, statuses, repo)
    if not ok or pr["head"]["sha"] != sha:
        print(f"#{number} held on re-read: {reason}, sha unchanged={pr['head']['sha'] == sha}")
        return 0

    mutation = ("mutation($id: ID!) { markPullRequestReadyForReview"
                "(input: {pullRequestId: $id}) { pullRequest { number isDraft } } }")
    code, out = call("POST", "/graphql", token,
                     {"query": mutation, "variables": {"id": pr["node_id"]}})
    if code != 200 or out.get("errors"):
        print(f"mark ready failed for #{number}: {code} {out}"); return 1
    print(f"#{number} marked ready: {out}")

    code, out = call("PUT", f"/repos/{repo}/pulls/{number}/merge", token,
                     {"merge_method": "squash", "sha": sha})
    if code != 200 or not out.get("merged"):
        code2, after = call("GET", f"/repos/{repo}/pulls/{number}", token)
        print(f"MERGE FAILED for #{number} after undraft: {code} {out}; "
              f"state now {after.get('state')} draft={after.get('draft')} "
              f"merged={after.get('merged')} (read {code2})")
        return 1
    print(f"#{number} squash merged: {out.get('sha')} {out.get('message')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
