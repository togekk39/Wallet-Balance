"""Ordered Android release targets. Never run a signing script from an intermediate revision."""
import json
import os
from pathlib import Path
import re
import subprocess


def revisions(before, head):
    if not re.fullmatch("[0-9a-f]{40}", head):
        raise ValueError("Invalid head")
    # PRs, manual builds and the initial creation of a branch build the tip only.
    if not before or before == "0" * 40:
        return [head]
    if not re.fullmatch("[0-9a-f]{40}", before):
        raise ValueError("Invalid base")
    # A force push can discard the old tip. Do not replay unrelated history.
    if subprocess.run(["git", "merge-base", "--is-ancestor", before, head],
                      stderr=subprocess.DEVNULL).returncode:
        return [head]
    # A merge builds the merge commit once; branch commits were already built on push.
    commits = subprocess.check_output(
        ["git", "rev-list", "--reverse", "--first-parent", f"{before}..{head}"],
        text=True).splitlines()
    if not commits or commits[-1] != head:
        raise ValueError("Missing target commit")
    return commits


def plan(commits, run_number, previous):
    if len(commits) > 256:
        raise ValueError("GitHub Actions matrix limit exceeded. Split pushes into at most 256 commits.")
    first = max(1000 + run_number, previous + 1)
    if first + len(commits) - 1 > 2100000000:
        raise ValueError("Android version code overflow")
    return [{"sha": sha, "code": first + i} for i, sha in enumerate(commits)]


if __name__ == "__main__":
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    before = event.get("before") if os.environ["GITHUB_EVENT_NAME"] == "push" else None
    batch = plan(revisions(before, os.environ["GITHUB_SHA"]),
                 int(os.environ["GITHUB_RUN_NUMBER"]), int(os.environ["PREVIOUS_CODE"]))
    with open(os.environ["GITHUB_OUTPUT"], "a") as out:
        print("targets=" + json.dumps(batch, separators=(",", ":")), file=out)
    for target in batch:
        print(target["sha"], "→", target["code"])
