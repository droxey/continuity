"""Unit tests for the merge-on-green gate. Run: python3 -m unittest discover -s .github/scripts"""
import unittest

import trusted_automerge as gate

REPO = "droxey/continuity"


def pr(**over):
    base = {
        "number": 12, "state": "open", "draft": False, "node_id": "PR_12",
        "user": {"login": "droxey"},
        "head": {"ref": "feat/x", "sha": "abc", "repo": {"full_name": REPO}},
        "base": {"ref": "main", "repo": {"full_name": REPO}},
        "title": "feat: x", "body": "", "labels": [],
        "mergeable_state": "clean",
    }
    base.update(over)
    return base


GREEN = [{"name": "Typecheck, unit tests, build, audit", "status": "completed", "conclusion": "success"}]


class Evaluate(unittest.TestCase):
    def test_green_ready_pr_is_eligible(self):
        self.assertEqual(gate.evaluate(pr(), GREEN, [], REPO), (True, "every gate passed"))

    def test_green_draft_is_eligible(self):
        self.assertEqual(gate.evaluate(pr(draft=True), GREEN, [], REPO),
                         (True, "every gate passed"))

    def test_green_draft_reporting_draft_state_is_eligible(self):
        self.assertTrue(gate.evaluate(pr(draft=True, mergeable_state="draft"), GREEN, [], REPO)[0])
        self.assertFalse(gate.evaluate(pr(mergeable_state="draft"), GREEN, [], REPO)[0])

    def test_red_draft_held(self):
        checks = [{"name": "CI", "status": "completed", "conclusion": "failure"}]
        self.assertFalse(gate.evaluate(pr(draft=True), checks, [], REPO)[0])

    def test_draft_fork_wrong_author_and_garden_held(self):
        head = {"ref": "x", "sha": "abc", "repo": {"full_name": "evil/continuity"}}
        self.assertFalse(gate.evaluate(pr(draft=True, head=head), GREEN, [], REPO)[0])
        self.assertFalse(gate.evaluate(pr(draft=True, user={"login": "someone"}), GREEN, [], REPO)[0])
        self.assertFalse(gate.evaluate(pr(draft=True, title="chore: gardening"), GREEN, [], REPO)[0])

    def test_other_author_held(self):
        self.assertFalse(gate.evaluate(pr(user={"login": "someone"}), GREEN, [], REPO)[0])

    def test_fork_held(self):
        head = {"ref": "x", "sha": "abc", "repo": {"full_name": "evil/continuity"}}
        self.assertFalse(gate.evaluate(pr(head=head), GREEN, [], REPO)[0])

    def test_closed_held(self):
        self.assertFalse(gate.evaluate(pr(state="closed"), GREEN, [], REPO)[0])

    def test_garden_held(self):
        self.assertFalse(gate.evaluate(pr(title="chore: gardening"), GREEN, [], REPO)[0])

    def test_no_checks_held(self):
        own = [{"name": gate.OWN_JOB, "status": "completed", "conclusion": "success"}]
        self.assertFalse(gate.evaluate(pr(), own, [], REPO)[0])

    def test_pending_check_held(self):
        checks = GREEN + [{"name": "Playwright e2e", "status": "in_progress", "conclusion": None}]
        self.assertFalse(gate.evaluate(pr(), checks, [], REPO)[0])

    def test_failed_check_held(self):
        checks = GREEN + [{"name": "Docker build", "status": "completed", "conclusion": "failure"}]
        self.assertFalse(gate.evaluate(pr(), checks, [], REPO)[0])

    def test_failed_status_held(self):
        self.assertFalse(gate.evaluate(pr(), GREEN, [{"context": "ci/x", "state": "pending"}], REPO)[0])

    def test_unclean_merge_state_held(self):
        self.assertFalse(gate.evaluate(pr(mergeable_state="dirty"), GREEN, [], REPO)[0])


class PickTargets(unittest.TestCase):
    def test_workflow_run_uses_its_prs(self):
        event = {"workflow_run": {"event": "pull_request", "head_sha": "abc",
                                  "pull_requests": [{"number": 7}, {"number": 3}, {"number": 7}]}}
        self.assertEqual(gate.pick_targets(event, "workflow_run", []), [3, 7])

    def test_workflow_run_falls_back_to_head_sha(self):
        event = {"workflow_run": {"event": "pull_request", "head_sha": "abc", "pull_requests": []}}
        pulls = [{"number": 4, "head": {"sha": "zzz"}}, {"number": 5, "head": {"sha": "abc"}}]
        self.assertEqual(gate.pick_targets(event, "workflow_run", pulls), [5])

    def test_push_run_targets_nothing(self):
        event = {"workflow_run": {"event": "push", "head_sha": "abc", "pull_requests": []}}
        pulls = [{"number": 5, "head": {"sha": "abc"}}]
        self.assertEqual(gate.pick_targets(event, "workflow_run", pulls), [])

    def test_dispatch_uses_input(self):
        self.assertEqual(gate.pick_targets({"inputs": {"pr_number": "11"}}, "workflow_dispatch", []), [11])

    def test_dispatch_rejects_junk(self):
        self.assertEqual(gate.pick_targets({"inputs": {"pr_number": "11; rm"}}, "workflow_dispatch", []), [])

    def test_other_events_target_nothing(self):
        self.assertEqual(gate.pick_targets({}, "push", [{"number": 1, "head": {"sha": "a"}}]), [])


class MergeOne(unittest.TestCase):
    """merge_one against a fake GitHub API."""

    def run_with(self, pr_state, merge_reply=(200, {"merged": True, "sha": "m"}), dispatch_code=204,
                 checks=None):
        calls = []

        def fake(method, path, token, body=None):
            calls.append((method, path, body))
            if path == f"/repos/{REPO}/pulls/12":
                return 200, pr_state
            if "check-runs" in path:
                return 200, {"check_runs": checks or GREEN}
            if path.endswith("/status?per_page=100"):
                return 200, {"statuses": []}
            if path == "/graphql":
                pr_state["draft"] = False
                pr_state["mergeable_state"] = "clean"
                return 200, {"data": {"markPullRequestReadyForReview":
                                       {"pullRequest": {"number": 12, "isDraft": False}}}}
            if path.endswith("/merge"):
                return merge_reply
            if path.endswith("/dispatches"):
                return dispatch_code, {}
            return 404, {}

        real, gate.call = gate.call, fake
        try:
            ok = gate.merge_one(REPO, 12, "t")
        finally:
            gate.call = real
        writes = [(m, p, b) for m, p, b in calls if m != "GET"]
        return ok, writes

    def test_merge_then_dispatches_ci_on_main(self):
        ok, writes = self.run_with(pr())
        self.assertTrue(ok)
        self.assertEqual(writes, [
            ("PUT", f"/repos/{REPO}/pulls/12/merge", {"merge_method": "squash", "sha": "abc"}),
            ("POST", f"/repos/{REPO}/actions/workflows/ci.yml/dispatches", {"ref": "main"}),
        ])

    def test_large_export_reruns_on_main_when_it_ran_on_the_pr(self):
        large = [{"name": gate.LARGE_EXPORT_JOB, "status": "completed", "conclusion": "success"}]
        ok, writes = self.run_with(pr(), checks=GREEN + large)
        self.assertTrue(ok)
        self.assertEqual([p for _, p, _ in writes[1:]], [
            f"/repos/{REPO}/actions/workflows/ci.yml/dispatches",
            f"/repos/{REPO}/actions/workflows/large-export.yml/dispatches",
        ])

    def test_held_pr_writes_nothing(self):
        red = [{"name": "CI", "status": "completed", "conclusion": "failure"}]
        ok, writes = self.run_with(pr(draft=True), checks=red)
        self.assertTrue(ok)
        self.assertEqual(writes, [])

    def test_green_draft_marked_ready_then_merged(self):
        ok, writes = self.run_with(pr(draft=True, mergeable_state="draft"))
        self.assertTrue(ok)
        self.assertEqual([(m, p) for m, p, _ in writes], [
            ("POST", "/graphql"),
            ("PUT", f"/repos/{REPO}/pulls/12/merge"),
            ("POST", f"/repos/{REPO}/actions/workflows/ci.yml/dispatches"),
        ])
        self.assertEqual(writes[0][2]["variables"], {"id": "PR_12"})
        self.assertIn("markPullRequestReadyForReview", writes[0][2]["query"])
        self.assertEqual(writes[1][2], {"merge_method": "squash", "sha": "abc"})

    def test_undrafted_merge_failure_fails_without_dispatch(self):
        ok, writes = self.run_with(pr(draft=True), merge_reply=(405, {"message": "no"}))
        self.assertFalse(ok)
        self.assertEqual([w[0] for w in writes], ["POST", "PUT"])

    def test_failed_merge_does_not_dispatch(self):
        ok, writes = self.run_with(pr(), merge_reply=(405, {"message": "no"}))
        self.assertFalse(ok)
        self.assertEqual([w[0] for w in writes], ["PUT"])

    def test_failed_dispatch_fails_the_run(self):
        ok, _ = self.run_with(pr(), dispatch_code=403)
        self.assertFalse(ok)


if __name__ == "__main__":
    unittest.main()
