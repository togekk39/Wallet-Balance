"""Exercise real local Git pushes and stub only the Pages network calls."""
from contextlib import chdir
from importlib.util import module_from_spec, spec_from_file_location
import json
import os
from pathlib import Path
from subprocess import CompletedProcess
import tempfile
import unittest
from unittest.mock import patch

spec = spec_from_file_location("pages", Path(__file__).parents[1] / ".github/publish-pages.py")
pages = module_from_spec(spec)
spec.loader.exec_module(pages)
git = pages.git


def bundle(directory, sha):
    directory.mkdir()
    for name in pages.FILES:
        data = f'<meta name="luma-revision" content="{sha}">' if name == "index.html" else name
        (directory / name).write_text(data)


class Pages(unittest.TestCase):
    def test_flat_artifact_and_reject_extra_or_mismatched_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            flat = root / ("Luma-OneKey-" + "f" * 40)
            sha = "a" * 40
            bundle(flat, sha)
            self.assertEqual(list(pages.artifacts(flat)), [sha])
            with self.assertRaises(ValueError):
                pages.artifacts(root)
            (flat / "other").write_text("never published")
            with self.assertRaises(ValueError):
                pages.artifacts(flat)

    def test_publish_in_plan_order_and_do_not_rewind(self):
        with tempfile.TemporaryDirectory() as tmp, chdir(tmp), patch.dict(
                os.environ, GITHUB_STEP_SUMMARY=f"{tmp}/summary"), patch.object(pages, "deploy") as deploy:
            git("init", "-q", "-b", "main")
            git("config", "user.name", "Test")
            git("config", "user.email", "test@example.invalid")
            git("init", "-q", "--bare", "remote.git")
            git("remote", "add", "origin", "remote.git")
            git("commit", "--allow-empty", "-qm", "init")
            git("push", "-q", "origin", "HEAD:refs/heads/gh-pages")
            targets = []
            for label in ["a", "b"]:
                git("commit", "--allow-empty", "-qm", label)
                targets.append(git("rev-parse", "HEAD"))
            root = Path("pages-input")
            root.mkdir()
            for sha in reversed(targets):
                bundle(root / ("Luma-OneKey-" + sha), sha)
            assets = pages.artifacts(root)
            pages.publish(targets, assets)
            self.assertEqual(deploy.call_count, 2)
            for sha, call in zip(targets, deploy.call_args_list):
                commit, files = call.args
                self.assertEqual(git("show", commit + ":index.html").encode(), assets[sha]["index.html"])
                self.assertEqual(set(git("ls-tree", "--name-only", commit).splitlines()),
                                 {*pages.FILES, ".nojekyll"})
            head = git("rev-parse", "origin/gh-pages")
            pages.publish(targets, assets)
            self.assertEqual(git("rev-parse", "origin/gh-pages"), head)
            self.assertEqual(deploy.call_count, 3)

    def test_branch_build_verifies_every_file_and_retries_stale_content(self):
        files = {name: name.encode() for name in pages.FILES}
        responses = [b"old", *files.values()]
        def request(args, **kwargs):
            if args[0] == "gh":
                return CompletedProcess(args, 0, json.dumps({"commit": "site", "status": "built"}))
            self.assertTrue(args[-1].startswith(pages.URL))
            return CompletedProcess(args, 0, responses.pop(0))
        with patch.object(pages.time, "sleep"), patch.object(pages.subprocess, "run", side_effect=request) as run:
            pages.deploy("site", files)
            self.assertFalse(any("POST" in call.args[0] for call in run.call_args_list))
            self.assertEqual(responses, [])
            with patch.object(pages, "matches", return_value=False), self.assertRaises(RuntimeError):
                pages.deploy("site", files)

    def test_missing_build_requested_once_after_grace_period(self):
        for commit, status in [("older", "built"), ("site", "errored")]:
            posted = []
            def request(args, **kwargs):
                if "POST" in args:
                    posted.append(args)
                    return CompletedProcess(args, 0)
                build = {"commit": "site", "status": "built"} if posted else {"commit": commit, "status": status}
                return CompletedProcess(args, 0, json.dumps(build))
            with patch.object(pages.time, "sleep") as wait, patch.object(pages.subprocess, "run", side_effect=request):
                pages.deploy("site", {})
                self.assertEqual(posted, [["gh", "api", "-X", "POST", pages.API, "--silent"]])
                self.assertEqual(wait.call_count, 4)


if __name__ == "__main__":
    unittest.main()
