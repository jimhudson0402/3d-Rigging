#!/usr/bin/env python3
"""Real five-graph inference + original geodesic localisation smoke test.

Default geometry is a generated closed limb with three joints (no user data).
Use --request to validate a larger fixture. Models are mandatory unless the
explicit --allow-missing-models developer option is supplied.
"""
import argparse
import json
import math
from pathlib import Path
import platform
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]


def fixture():
    # Closed UV-style ellipsoid; coordinates and winding generated locally.
    segments, rings = 24, 16
    positions = [0, -1, 0]
    for r in range(1, rings):
        latitude = -math.pi / 2 + r * math.pi / rings
        for s in range(segments):
            angle = 2 * math.pi * s / segments
            positions.extend([.22 * math.cos(latitude) * math.cos(angle),
                              math.sin(latitude),
                              .22 * math.cos(latitude) * math.sin(angle)])
    north = len(positions) // 3
    positions.extend([0, 1, 0])
    indices = []
    for s in range(segments):
        n = (s + 1) % segments
        indices.extend([0, 1 + n, 1 + s])
        for r in range(rings - 2):
            a, b = 1 + r * segments + s, 1 + r * segments + n
            indices.extend([a, b, b + segments, a, b + segments, a + segments])
        start = 1 + (rings - 2) * segments
        indices.extend([north, start + s, start + n])
    # The latitude/longitude traversal above is inward; use outward normals.
    for i in range(0, len(indices), 3):
        indices[i + 1], indices[i + 2] = indices[i + 2], indices[i + 1]
    return {'positions': positions, 'indices': indices,
            'joints': [{'name': 'base', 'pos': [0, -.75, 0], 'parent': -1},
                       {'name': 'middle', 'pos': [0, 0, 0], 'parent': 0},
                       {'name': 'tip', 'pos': [0, .75, 0], 'parent': 1}],
            'options': {'maxInfluencesPerVertex': 4}}


def main():
    exe = '.exe' if platform.system() == 'Windows' else ''
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--models', type=Path, default=ROOT / 'models/skintokens/files')
    parser.add_argument('--helper', type=Path, default=ROOT / f'native/skintokens/build/qtmesh-skintokens{exe}')
    parser.add_argument('--body-helper', type=Path, default=ROOT / f'native/bodyrig/build/qtmesh-bodyrig{exe}')
    parser.add_argument('--request', type=Path)
    parser.add_argument('--report', type=Path, default=ROOT / 'validation/skintokens/native-inference.json')
    parser.add_argument('--timeout', type=int, default=900)
    parser.add_argument('--allow-missing-models', action='store_true')
    # Kept explicit for CI readability; models are required by default too.
    parser.add_argument('--require-models', action='store_true')
    args = parser.parse_args()
    args.report.parent.mkdir(parents=True, exist_ok=True)
    report = {'passed': False, 'skipped': False, 'platform': platform.platform(),
              'request': str(args.request) if args.request else 'generated closed ellipsoid / 3 joints',
              'modelDirectory': str(args.models), 'errors': []}
    if not (args.models / 'decoder.onnx.data').is_file():
        if args.allow_missing_models and not args.require_models:
            report.update(skipped=True, reason='Optional model pack is absent; inference was not tested.')
            args.report.write_text(json.dumps(report, indent=2) + '\n')
            print(json.dumps(report, ensure_ascii=False))
            return 0
        report['errors'].append('Required SkinTokens model pack is absent.')
        args.report.write_text(json.dumps(report, indent=2) + '\n')
        print(json.dumps(report, ensure_ascii=False))
        return 1
    request = json.loads(args.request.read_text()) if args.request else fixture()

    def run(name, command, payload):
        started = time.monotonic()
        log_path = args.report.with_name(args.report.stem + f'-{name}.stderr.txt')
        with log_path.open('w') as log:
            result = subprocess.run([str(x) for x in command], input=json.dumps(payload),
                                    text=True, stdout=subprocess.PIPE, stderr=log,
                                    timeout=args.timeout)
        output = json.loads(result.stdout)
        args.report.with_name(args.report.stem + f'-{name}.json').write_text(json.dumps(output))
        if result.returncode or not output.get('ok'):
            raise RuntimeError(f'{name} failed: {output.get("detail", output.get("error"))}')
        return output, time.monotonic() - started

    try:
        ml, ml_time = run('ml', [args.helper, '--models', args.models, '--threads', '2'], request)
        count = len(request['positions']) // 3
        assert len(ml['weights']) == count
        assert all(1 <= row['count'] <= 4 and len(row['weights']) == row['count'] for row in ml['weights'])
        max_error = 0
        for row in ml['weights']:
            assert all(math.isfinite(w) and w >= 0 for w in row['weights'])
            assert all(0 <= j < len(request['joints']) for j in row['jointIndices'])
            max_error = max(max_error, abs(sum(row['weights']) - 1))
        assert max_error < 1e-6
        joints = request['joints']
        local_request = {**request, 'skinTokensWeights': ml['weights'],
                         'joints': {'positions': [j.get('pos', j.get('position')) for j in joints],
                                    'parents': [j['parent'] for j in joints],
                                    'names': [j.get('name', str(i)) for i, j in enumerate(joints)]}}
        local, local_time = run('localised', [args.body_helper], local_request)
        assert local['algorithmUsed'] == 'skintokens'
        assert local['metrics']['localisationApplied']
        assert not local.get('fallbackReason')
        assert len(local['weights']) == count * 4 and len(local['indices']) == count * 4
        for v in range(count):
            row = local['weights'][v * 4:v * 4 + 4]
            assert all(math.isfinite(w) and w >= 0 for w in row)
            assert abs(sum(row) - 1) < 1e-5
        report.update(passed=True, vertexCount=count, jointCount=len(joints),
                      mlSeconds=ml_time, localisationSeconds=local_time,
                      rawWeightMaxSumError=max_error, engine=ml['engine'],
                      mlMetrics=ml['metrics'], localisationMetrics=local['metrics'])
    except Exception as error:
        report['errors'].append(str(error))
    args.report.write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
    print(json.dumps(report, ensure_ascii=False))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
