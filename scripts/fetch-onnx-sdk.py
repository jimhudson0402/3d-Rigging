#!/usr/bin/env python3
"""Fetch pinned official ONNX Runtime C++ headers and standalone CPU runtime.

The standalone SkinTokens helper uses this official CPU runtime. The face
detector uses the separate locked onnxruntime-node N-API distribution.
"""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import tarfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = '1.31.1'
ASSETS = {
    'win32': ('onnxruntime-win-x64-1.31.1.zip', '5869e26bb25314375f2d5ef1877e3ea06b1543d6c710e6e4a1ec2f7177ab4b2c'),
    'linux': ('onnxruntime-linux-x64-1.31.1.tgz', 'c849e36a1ef3e22d4ff217b9d1ce4a3cf5b9467b975610913ae959ad5b16bdc9'),
}


def sha256(file):
    digest = hashlib.sha256()
    with file.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--platform', choices=ASSETS, default=sys.platform)
    parser.add_argument('--cache-dir', type=Path, default=ROOT / '.cache/onnx-sdk')
    args = parser.parse_args()
    filename, expected = ASSETS[args.platform]
    url = f'https://github.com/microsoft/onnxruntime/releases/download/v{VERSION}/{filename}'
    args.cache_dir.mkdir(parents=True, exist_ok=True)
    archive = args.cache_dir / filename
    if not archive.exists():
        partial = archive.with_suffix(archive.suffix + '.part')
        try:
            with urllib.request.urlopen(url, timeout=120) as response, partial.open('wb') as output:
                while chunk := response.read(1024 * 1024):
                    output.write(chunk)
            if sha256(partial) != expected:
                raise RuntimeError('ONNX Runtime SDK archive SHA256 mismatch.')
            partial.replace(archive)
        finally:
            partial.unlink(missing_ok=True)
    if sha256(archive) != expected:
        raise RuntimeError('Cached ONNX Runtime SDK archive SHA256 mismatch.')
    destination = args.cache_dir / f'{args.platform}-x64-{VERSION}'
    records = {}
    runtime_files = ['lib/onnxruntime.lib', 'lib/onnxruntime.dll', f'lib/libonnxruntime.so.{VERSION}', 'lib/libonnxruntime_providers_shared.so', 'LICENSE', 'ThirdPartyNotices.txt']

    def wanted(name):
        relative = name.split('/', 1)[1] if '/' in name else ''
        return relative.startswith('include/') or relative in runtime_files

    def write_entry(name, data):
        relative = name.split('/', 1)[1] if '/' in name else ''
        if not wanted(name):
            return
        file = Path(relative)
        if file.is_absolute() or '..' in file.parts:
            raise RuntimeError('Invalid SDK archive path.')
        target = destination / file
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        records[relative] = hashlib.sha256(data).hexdigest()

    if args.platform == 'win32':
        with zipfile.ZipFile(archive) as source:
            for entry in source.infolist():
                if not entry.is_dir() and wanted(entry.filename):
                    write_entry(entry.filename, source.read(entry))
    else:
        with tarfile.open(archive) as source:
            for entry in source:
                if entry.isfile() and wanted(entry.name):
                    write_entry(entry.name, source.extractfile(entry).read())
    required = ['onnxruntime_cxx_api.h', 'onnxruntime_c_api.h', 'onnxruntime_cxx_inline.h', 'onnxruntime_float16.h']
    for header in required:
        if f'include/{header}' not in records:
            raise RuntimeError(f'Missing original SDK header {header}.')
    if args.platform == 'win32' and 'lib/onnxruntime.lib' not in records:
        raise RuntimeError('Missing Windows import library.')
    if args.platform == 'linux':
        soname = destination / 'lib/libonnxruntime.so.1'
        soname.unlink(missing_ok=True)
        soname.symlink_to(f'libonnxruntime.so.{VERSION}')
    library = destination / ('lib/onnxruntime.lib' if args.platform == 'win32' else f'lib/libonnxruntime.so.{VERSION}')
    manifest = {'version': VERSION, 'platform': args.platform, 'archiveUrl': url, 'archiveSha256': expected,
                'includeDirectory': str((destination / 'include').resolve()), 'library': str(library.resolve()), 'files': records}
    (destination / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    print(json.dumps({key: value for key, value in manifest.items() if key != 'files'}, indent=2))


if __name__ == '__main__':
    main()
