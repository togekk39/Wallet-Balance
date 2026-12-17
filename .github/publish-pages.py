"""Publish only tested OneKey assets to the repository's existing Pages branch."""
import json
import os
from pathlib import Path
import re
import subprocess
import time

URL = "https://togekk39.github.io/Wallet-Balance/"
API = "repos/togekk39/Wallet-Balance/pages/builds"
FILES = ("index.html", "desk.js", "desk.css", "LICENSES.txt")
SUBJECT = "Publish Luma OneKey trading page built from "


def git(*args, data=None):
    return subprocess.check_output(["git", *args], input=data).decode().strip()


def artifacts(root):
    # download-artifact may flatten a single match, even in a partial batch.
    dirs = [root] if (root / "index.html").exists() else root.glob("Luma-OneKey-*")
    result = {}
    for folder in dirs:
        if folder.is_symlink() or set(p.name for p in folder.iterdir()) != set(FILES):
            raise ValueError("Unexpected files in OneKey artifact")
        files = {}
        for name in FILES:
            path = folder / name
            if path.is_symlink() or not path.is_file() or not path.stat().st_size:
                raise ValueError(f"Bad file: {name}")
            files[name] = path.read_bytes()
        sha, = re.findall(r'<meta name="luma-revision" content="([a-f0-9]{40})">',
                          files["index.html"].decode())
        if sha in result or (folder != root and folder.name != f"Luma-OneKey-{sha}"):
            raise ValueError("Mismatched OneKey revision")
        result[sha] = files
    return result


def site_tree(files):
    # Build a new Git tree from the allowlist. Never stage the checkout or run the bundle.
    rows = []
    for name in (*FILES, ".nojekyll"):
        blob = git("hash-object", "-w", "--stdin", data=b"" if name == ".nojekyll" else files[name])
        rows.append(f"100644 blob {blob}\t{name}\n")
    return git("mktree", data="".join(rows).encode())


def matches(files, query):
    for name, expected in files.items():
        url = URL + ("" if name == "index.html" else name) + "?" + query
        got = subprocess.run(["curl", "-fsS", "--max-time", "15", "--max-filesize",
                              str(len(expected)), url], stdout=subprocess.PIPE)
        if got.returncode or got.stdout != expected:
            return False
    return True


def deploy(commit, files):
    # GitHub can queue a branch build on push. A second request cancels it.
    # Allow the queue to catch up before requesting a missing build on token pushes.
    requested = False
    for attempt in range(36):
        time.sleep(5)
        status = subprocess.run(["gh", "api", API + "/latest"], stdout=subprocess.PIPE)
        if status.returncode:
            continue
        build = json.loads(status.stdout)
        if build["commit"] != commit or build["status"] == "errored":
            if attempt >= 2 and not requested:
                print(f"Requesting missing or failed Pages build for {commit}")
                subprocess.run(["gh", "api", "-X", "POST", API, "--silent"], check=True)
                requested = True
            continue
        if build["status"] == "built" and matches(files, f"build={commit}&try={attempt}"):
            print(f"Verified {URL} and all three assets against {commit}")
            return
    raise RuntimeError(f"Could not confirm published files at {URL} for {commit}")


def publish(targets, bundles):
    if not targets or not all(re.fullmatch("[a-f0-9]{40}", sha) for sha in targets):
        raise ValueError("Invalid commit plan")
    if bundles.keys() - set(targets):
        raise ValueError("Unplanned revision")
    git("config", "user.name", "github-actions[bot]")
    git("config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com")
    git("fetch", "--no-tags", "origin", "refs/heads/gh-pages")
    parent = git("rev-parse", "FETCH_HEAD")
    previous = git("log", "-1", "--format=%s", parent).removeprefix(SUBJECT)
    for sha in targets:
        if sha not in bundles:
            print(f"::warning::No tested OneKey artifact for {sha}")
            continue
        # A retry of an old run must not roll back a newer site.
        if previous != sha and re.fullmatch("[a-f0-9]{40}", previous) and not subprocess.run(
                ["git", "merge-base", "--is-ancestor", sha, previous]).returncode:
            print(f"Skipping superseded revision {sha}")
            continue
        files = bundles[sha]
        tree = site_tree(files)
        if previous != sha or tree != git("rev-parse", f"{parent}^{{tree}}"):
            parent = git("commit-tree", tree, "-p", parent, "-m", SUBJECT + sha)
            git("push", "origin", f"{parent}:refs/heads/gh-pages")
        print(f"Publishing {sha} from gh-pages {parent}")
        deploy(parent, files)
        previous = sha
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
            print(f"- [OneKey]({URL}) · {sha} → gh-pages {parent} · 4 files verified", file=summary)
    if not bundles:
        raise RuntimeError("No tested OneKey builds")


if __name__ == "__main__":
    publish([t["sha"] for t in json.loads(os.environ["TARGETS"])], artifacts(Path("pages-input")))
