"""Actual subprocess contract tests, including no-deformation-outside-ROI.

Usage: python native/facerig/tests/test_helper.py [path/to/qtmesh-facerig.exe]
No installed libraries, downloaded model, or user assets are required.
"""
import json
import math
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest
ROOT = Path(__file__).resolve().parents[1]
EXE = Path(sys.argv.pop(1)).resolve() if len(sys.argv) > 1 else ROOT / 'build' / ('qtmesh-facerig.exe' if sys.platform == 'win32' else 'qtmesh-facerig')


def grid(n):
    points, faces = [], []
    for y in range(n):
        for x in range(n):
            points.extend((2*x/(n-1)-1, 2*y/(n-1)-1, .12*math.sin(1.5*x)*math.cos(1.5*y)))
    for y in range(n-1):
        for x in range(n-1):
            a = y*n+x
            faces.extend((a, a+1, a+n, a+1, a+n+1, a+n))
    return points, faces


def pack_template(path):
    p, f = grid(12)
    smile, jaw = [0.0]*len(p), [0.0]*len(p)
    for i in range(0, len(p), 3):
        smile[i+2] = .15*math.exp(-5*(p[i]**2+p[i+1]**2))
        if p[i+1] < 0:
            jaw[i+2] = .2*p[i+1]
    with open(path, 'wb') as out:
        out.write(b'QMFRT1\0\0' + struct.pack('<iii', len(p)//3, len(f)//3, 2))
        out.write(struct.pack('<'+'f'*len(p), *p))
        out.write(struct.pack('<'+'i'*len(f), *f))
        for name, d in [('mouthSmileLeft', smile), ('jawOpen', jaw)]:
            out.write(name.encode('ascii').ljust(32, b'\0'))
            out.write(struct.pack('<'+'f'*len(d), *d))
    return p, f


class Protocol(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.directory = tempfile.TemporaryDirectory(prefix='qtmesh-core-')
        cls.template = Path(cls.directory.name) / 'шаблон.bin'
        cls.source, cls.source_faces = pack_template(cls.template)
        cls.positions, cls.indices = grid(16)
        n = len(cls.positions)//3
        cls.positions.extend((0, 3, 1, .2, 3, 1, 0, 3.2, 1))
        cls.indices.extend((n, n+1, n+2))
        cls.mask = [1]*n + [0]*3

    @classmethod
    def tearDownClass(cls):
        cls.directory.cleanup()

    def invoke(self, request=None, *flags, template=None):
        process = subprocess.run([str(EXE), '--template', str(template or self.template), *flags],
                                 input=json.dumps(request or {}).encode(), stdout=subprocess.PIPE,
                                 stderr=subprocess.PIPE, timeout=30)
        return process, json.loads(process.stdout)

    def request(self):
        return dict(positions=self.positions, indices=self.indices, mask=self.mask, landmarks=[], options={})

    def test_template_info_shape_names_and_unicode_path(self):
        proc, info = self.invoke(None, '--template-info')
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(info['shapeNames'], ['mouthSmileLeft', 'jawOpen'])
        self.assertEqual(info['vertexCount'], 144)
        self.assertEqual(len(info['positions']), 432)
        self.assertEqual(info['templateAnchors'], [])  # no invented ICT indices on a synthetic topology
        self.assertEqual(info['engine']['commit'], 'c27032eb4378b50ea73c05b290a6b3ef34dab2ac')

    def test_actual_pipeline_progress_finite_output_and_hood_isolation(self):
        proc, result = self.invoke(self.request())
        self.assertEqual(proc.returncode, 0, result)
        self.assertTrue(result['ok'])
        self.assertEqual(len(result['shapes']), 2)
        self.assertLess(result['metrics']['fitMeanResidualPct'], 5)
        for shape in result['shapes']:
            self.assertEqual(len(shape['deltas']), len(self.positions))
            self.assertGreater(shape['nonZeroVerts'], 0)
            self.assertTrue(all(math.isfinite(x) for x in shape['deltas']))
            self.assertEqual(shape['deltas'][-9:], [0]*9)
        progress = [json.loads(line)['progress'] for line in proc.stderr.splitlines() if line.startswith(b'{"progress"')]
        self.assertGreater(len(progress), 1)
        self.assertTrue(all(p['total'] > 0 and 0 <= p['done'] <= p['total'] for p in progress))

    def test_quality_gate_reports_measured_maximum_and_threshold(self):
        request = self.request()
        request['options'] = {'maxFitResidualPct': 1e-7}
        proc, response = self.invoke(request)
        self.assertNotEqual(proc.returncode, 0)
        self.assertFalse(response['ok'])
        self.assertTrue(response['fitMetricsAvailable'])
        self.assertNotIn('shapes', response)
        metrics = response['metrics']
        self.assertEqual(metrics['stage'], 'fit-quality-gate')
        self.assertEqual(metrics['maxFitResidualPct'], 1e-7)
        self.assertEqual(metrics['maxMeanResidualPct'], 2.5e-8)
        self.assertGreater(metrics['fitMaxResidualPct'], metrics['maxFitResidualPct'])
        self.assertGreaterEqual(metrics['fitMaxResidualPct'], metrics['fitMeanResidualPct'])

    def test_selected_expression_preserves_canonical_name(self):
        request = self.request()
        request['options'] = {'names': ['jawOpen']}
        _, response = self.invoke(request)
        self.assertTrue(response['ok'])
        self.assertEqual([s['name'] for s in response['shapes']], ['jawOpen'])

    def test_amplitude_multiplies_actual_transferred_deltas(self):
        request = self.request()
        _, first = self.invoke(request)
        request['options'] = {'amplitude': 2}
        _, second = self.invoke(request)
        for a, b in zip(first['shapes'], second['shapes']):
            # Noise floor may retain extra tiny deltas at the higher amplitude.
            for x, y in zip(a['deltas'], b['deltas']):
                if abs(x) > 1e-4:
                    self.assertAlmostEqual(2*x, y, delta=2e-6)

    def test_explicit_empty_mask_never_falls_back_to_whole_mesh(self):
        request = self.request()
        request['mask'] = [0]*len(self.mask)
        proc, response = self.invoke(request)
        self.assertNotEqual(proc.returncode, 0)
        self.assertFalse(response['ok'])
        self.assertNotIn('shapes', response)

    def test_explicit_mask_without_a_triangle_rejected(self):
        request = self.request()
        request['mask'] = [int(i in (0, 5, 10)) for i in range(len(self.mask))]
        _, response = self.invoke(request)
        self.assertFalse(response['ok'])
        self.assertNotIn('shapes', response)

    def test_invalid_face_index_rejected(self):
        request = self.request()
        request['indices'] = self.indices + [0, 1, len(self.mask)+1]
        _, response = self.invoke(request)
        self.assertFalse(response['ok'])

    def test_unknown_expression_rejected_without_fake_shape(self):
        request = self.request()
        request['options'] = {'names': ['tongueOut']}
        _, response = self.invoke(request)
        self.assertFalse(response['ok'])

    def test_missing_model_has_no_analytic_fallback(self):
        _, response = self.invoke(self.request(), template=Path(self.directory.name)/'missing.bin')
        self.assertFalse(response['ok'])
        self.assertEqual(response['code'], 'template_load_failed')
        self.assertNotIn('shapes', response)

    def test_automatic_rotated_points_and_invalid_detection(self):
        tp = [self.source[i:i+3] for i in range(0, len(self.source), 12)]
        up = [[-x+1, y+2, -z+3] for x, y, z in tp]
        request = dict(operation='anchors', templatePoints=tp, userPoints=up,
                       templateValid=[1]*len(tp), userValid=[1]*len(up))
        _, response = self.invoke(request)
        self.assertTrue(response['accepted'])
        self.assertEqual(len(response['landmarks']), len(tp))
        self.assertLess(response['residual'], 1e-4)
        request['userValid'] = [0]*len(up)
        _, response = self.invoke(request)
        self.assertFalse(response['accepted'])
        self.assertEqual(response['landmarks'], [])

    def test_manual_markers_preserve_valid_original_pairing(self):
        ids = [1,152,33,263,133,362,61,291,13,14,105,334,10]
        markers = [dict(mediapipeIndex=mp, templateVertex=i*7,
                        userPos=self.source[i*21:i*21+3], placed=True) for i,mp in enumerate(ids)]
        _, response = self.invoke(dict(operation='markers', markers=markers))
        self.assertTrue(response['ok'])
        self.assertEqual(len(response['landmarks']), len(markers))
        for actual, expected in zip(response['landmarks'], markers):
            self.assertEqual(actual['templateVertex'], expected['templateVertex'])
            for x, y in zip(actual['userPos'], expected['userPos']):
                self.assertAlmostEqual(x, y, delta=1e-6)


if __name__ == '__main__':
    unittest.main(verbosity=2)
