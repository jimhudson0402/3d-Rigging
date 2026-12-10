#!/usr/bin/env python3
"""Fetch the optional, pinned QtMeshEditor SkinTokens model pack. No auth required."""
import argparse
import concurrent.futures
import hashlib
import json
from pathlib import Path
import shutil
import urllib.request

ROOT = Path(__file__).resolve().parents[1]


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output-dir', type=Path, default=ROOT / 'models/skintokens/files')
    parser.add_argument('--verify-only', action='store_true')
    args = parser.parse_args()
    manifest_path = ROOT / 'models/skintokens/manifest-pinned.json'
    manifest = json.loads(manifest_path.read_text())
    args.output_dir.mkdir(parents=True, exist_ok=True)
    print(f"Необязательный пакет SkinTokens: {manifest['totalBytes']:,} байт.", flush=True)

    def fetch(item):
        path = args.output_dir / item['file']
        if path.is_file() and path.stat().st_size == item['bytes'] and digest(path) == item['sha256']:
            print(f"Проверено: {item['file']}", flush=True)
            return
        if args.verify_only:
            raise RuntimeError(f"Нет корректного файла: {path}")
        temporary = path.with_name(path.name + '.part')
        h = hashlib.sha256()
        size = 0
        try:
            # urllib uses the inherited HTTPS proxy and normal certificate checks.
            with urllib.request.urlopen(item['url'], timeout=180) as response, temporary.open('wb') as stream:
                while True:
                    chunk = response.read(1024 * 1024)
                    if not chunk:
                        break
                    size += len(chunk)
                    if size > item['bytes']:
                        raise RuntimeError(f"Неверный размер: {item['file']}")
                    h.update(chunk)
                    stream.write(chunk)
            if size != item['bytes'] or h.hexdigest() != item['sha256']:
                raise RuntimeError(f"Неверная контрольная сумма: {item['file']}")
            temporary.replace(path)
            print(f"Загружено и проверено: {item['file']} ({size:,} байт)", flush=True)
        finally:
            temporary.unlink(missing_ok=True)

    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(fetch, manifest['files']))
    if args.output_dir.resolve() != manifest_path.parent.resolve():
        shutil.copyfile(manifest_path, args.output_dir / 'manifest-pinned.json')
    licenses = args.output_dir / 'licenses'
    licenses.mkdir(exist_ok=True)
    for path in (ROOT / 'third_party/skintokens').iterdir():
        if path.is_file():
            shutil.copyfile(path, licenses / path.name)
    print('Пакет моделей проверен. Это проверка файлов, а не проверка вывода модели.', flush=True)


if __name__ == '__main__':
    main()
