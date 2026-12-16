"""Run after committing updated packs. Ship only digests and revision in the APK."""
import hashlib
import json
import pathlib
import subprocess

root = pathlib.Path(__file__).resolve().parent.parent
revision = subprocess.check_output(['git', 'log', '-1', '--format=%H', '--', 'packs'], cwd=root, text=True).strip()
files = {}
for path in sorted((root / 'packs').glob('*.json')):
    if path.stem.startswith(('lang-', 'marks-')):
        files[path.stem] = hashlib.sha256(path.read_bytes()).hexdigest()
manifest = {'revision': revision, 'files': files}
(root / 'app/src/main/assets/packs.json').write_text(json.dumps(manifest, indent=2) + '\n')
