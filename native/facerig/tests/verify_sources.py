"""Verify verbatim upstream computational sources against the pinned manifest."""
from pathlib import Path
import hashlib
import json
import sys
root = Path(__file__).resolve().parents[1]
manifest = json.loads((root / 'UPSTREAM.json').read_text())
failed = []
for name, expected in manifest['files'].items():
    p = root / 'vendor' / 'QtMeshEditor' / name
    if not p.is_file() or hashlib.sha256(p.read_bytes()).hexdigest() != expected:
        failed.append(name)
third_party = json.loads((root / 'vendor/nlohmann/VERSION.json').read_text())
for name, expected in third_party['files'].items():
    p = root / 'vendor/nlohmann' / name
    if not p.is_file() or hashlib.sha256(p.read_bytes()).hexdigest() != expected:
        failed.append('nlohmann/' + name)
print(json.dumps({'passed': not failed, 'commit': manifest['commit'],
                  'verbatimFiles': len(manifest['files']), 'failed': failed}))
sys.exit(1 if failed else 0)
