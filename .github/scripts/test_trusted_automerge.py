"""Unit tests for the merge-on-green gate. Run: python3 -m unittest discover -s .github/scripts"""
import unittest

import trusted_automerge as gate

REPO = "droxey/continuity"


def pr(**over):
    base = {
        "number": 12, "state": "open", "draft": False,
        "user": {"login": "droxey"},
        "head": {"ref": "feat/x", "sha": "abc", "repo": {"full_name": REPO}},
        "base": {"repo": {"full_name": REPO}},
        "title": "feat: x", "body": "", "labels": [],
        "mergeable_state": "clean",
    }
    base.update(over)
    return base


GREEN = [{"name": "Typecheck, unit tests, build, audit", "status": "completed", "conclusion": "success"}]


class Evaluate(unittest.TestCase):
    def test_green_ready_pr_is_eligible(self):
        self.assertEqual(gate.evaluate(pr(), GREEN, [], REPO), (True, "every gate passed"))

    def test_draft_waits(self):
        ok, reason = gate.evaluate(pr(draft=True), GREEN, [], REPO)
        self.assertFalse(ok)
        self.assertIn("draft", reason)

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


if __name__ == "__main__":
    unittest.main()
