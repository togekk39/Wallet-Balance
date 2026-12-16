"""Check CI's per-push release selection and version allocation in a local Git repo."""
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest

planner = runpy.run_path(str(Path(__file__).parents[1] / ".github/beta-plan.py"))
plan, revisions = planner["plan"], planner["revisions"]


def git(*args):
    return subprocess.check_output(["git", *args], text=True, stderr=subprocess.PIPE).strip()


class ReleasePlan(unittest.TestCase):
    def test_next_codes_always_advance(self):
        self.assertEqual(plan(["a", "b"], 65, 1063),
                         [{"sha": "a", "code": 1065}, {"sha": "b", "code": 1066}])
        self.assertEqual(plan(["c", "d"], 66, 1066)[0]["code"], 1067)
        self.assertEqual(plan(["again"], 65, 1068)[0]["code"], 1069)
        with self.assertRaises(ValueError):
            plan(["a"] * 257, 1, 0)
        with self.assertRaises(ValueError):
            plan(["a"], 1, 2100000000)

    def test_batch_in_order_and_no_duplicate_merge_parents(self):
        with tempfile.TemporaryDirectory() as path:
            here = os.getcwd()
            try:
                os.chdir(path)
                git("init", "-q", "-b", "main")
                git("config", "user.name", "Test")
                git("config", "user.email", "test@example.invalid")
                def commit(label):
                    git("commit", "--allow-empty", "-q", "-m", label)
                    return git("rev-parse", "HEAD")
                base = commit("base")
                git("checkout", "-q", "-b", "topic")
                topic = commit("feature")
                git("checkout", "-q", "main")
                one, two = commit("one"), commit("two")
                git("merge", "--no-ff", "-m", "merge", "topic")
                head = git("rev-parse", "HEAD")
                self.assertEqual(revisions(base, head), [one, two, head])
                self.assertEqual(revisions(two, head), [head])
                self.assertEqual(revisions("0" * 40, head), [head])
                self.assertEqual(revisions(None, head), [head])
                self.assertEqual(revisions(two, topic), [topic])
                with self.assertRaises(ValueError):
                    revisions(base, "--all")
            finally:
                os.chdir(here)


if __name__ == "__main__":
    unittest.main()
