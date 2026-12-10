#!/usr/bin/env python3
"""Fetch and verify the original QtMeshEditor 3.77 face assets.

Uses inherited HTTPS proxy/CA configuration. No alternate proxy or mirrors.
To rebuild the real ICT template from its pinned official source instead of
fetching the publisher's packed file, pass --rebuild-template. NumPy is needed
only for that mode, because it executes the unchanged upstream exporter.
"""
from __future__ import annotations
import argparse
import concurrent.futures
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]

def sha256(path):
    h=hashlib.sha256()
    with open(path,'rb') as f:
        for chunk in iter(lambda:f.read(1024*1024),b''): h.update(chunk)
    return h.hexdigest()

def verify(path, expected):
    if not expected:
        raise RuntimeError(f'Нет подтверждённой SHA256 для {path.name}. Загрузка неподтверждённой модели запрещена этим скриптом.')
    actual=sha256(path)
    if actual!=expected:
        raise RuntimeError(f'Контрольная сумма {path.name} не совпадает. Ожидалась {expected}, получена {actual}.')

def fetch(url, dest, expected):
    if dest.exists():
        verify(dest,expected)
        return
    if not expected:
        raise RuntimeError(f'Контрольная сумма {dest.name} ещё не зафиксирована. Требуется получить и проверить исходный официальный артефакт.')
    dest.parent.mkdir(parents=True,exist_ok=True)
    partial=dest.with_name(dest.name+'.part')
    try:
        with urllib.request.urlopen(url,timeout=120) as response, open(partial,'wb') as output:
            while chunk:=response.read(1024*1024): output.write(chunk)
        verify(partial,expected)
        partial.replace(dest)
    except (urllib.error.URLError,urllib.error.HTTPError) as error:
        partial.unlink(missing_ok=True)
        raise RuntimeError(f'Не удалось получить {dest.name} с официального источника. Проверьте разрешённые домены и HTTPS-доступ. {error}') from error
    except Exception:
        partial.unlink(missing_ok=True)
        raise

def rebuild_template(output):
    sources=json.loads((ROOT/'models/source-manifest.json').read_text())
    exporter=ROOT/'third_party/face-models/export-arkit-template.py'
    verify(exporter,sources['exporter_sha256'])
    def one(record):
        fetch(record['url'],ROOT/'models'/record['path'],record['sha256'])
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(one,sources['source_files']))
    partial=output.with_name(output.name+'.part')
    output.parent.mkdir(parents=True,exist_ok=True)
    try:
        subprocess.run([sys.executable,str(exporter),'--ict-dir',str(ROOT/'models/source/ict-facekit'),'--out',str(partial)],check=True)
        model=next(m for m in MANIFEST['models'] if m['filename']=='arkit_template.bin')
        verify(partial,model['sha256'])
        partial.replace(output)
    finally:
        partial.unlink(missing_ok=True)

MANIFEST=json.loads((ROOT/'models/manifest.json').read_text())
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--verify-only',action='store_true')
parser.add_argument('--rebuild-template',action='store_true')
parser.add_argument('--only',choices=['template','detector'])
parser.add_argument('--output-dir',type=Path,default=ROOT/'models')
args=parser.parse_args()
try:
    for model in MANIFEST['models']:
        if args.only and model['role']!=args.only: continue
        path=args.output_dir/model['filename']
        if args.verify_only: verify(path,model['sha256'])
        elif args.rebuild_template and model['role']=='template': rebuild_template(path)
        else: fetch(model['url'],path,model['sha256'])
        print(f'Проверено {model["filename"]}: {sha256(path)}')
except (OSError,RuntimeError,subprocess.CalledProcessError) as error:
    print(str(error),file=sys.stderr)
    sys.exit(1)
