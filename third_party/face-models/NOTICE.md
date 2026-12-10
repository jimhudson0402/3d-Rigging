# Original QtMeshEditor 3.77 face assets

This directory records the licenses and provenance of the **original model data**, not a procedural replacement.

## ICT-FaceKit template

The MIT-licensed ICT Face Model Light is supplied by USC Institute for Creative Technologies. Copyright (c) 2020 USC Institute for Creative Technologies. The complete license is retained as `ICT-FaceKit-LICENSE.txt`.

Official source repository is https://github.com/USC-ICT/ICT-FaceKit, pinned to commit `da5f95a607f5e6b37755b38d3385d7f2853732e5`. Only the public MIT Light model is used. No separately licensed full/commercial model is included.

`models/arkit_template.bin` is reconstructed from the official neutral OBJ and all 53 required expression OBJs with the **unchanged** QtMeshEditor 3.77.0 `scripts/export-arkit-template.py`. A copy of that exporter is retained here. Its original software copyright and MIT license are in `../QtMeshEditor-LICENSE.txt`. Its source commit is `c27032eb4378b50ea73c05b290a6b3ef34dab2ac`.

The exporter preserves 26,719 vertices, fan-triangulates the original polygons to 52,220 triangles, and constructs 51 real ARKit-named deltas. Some bilateral ICT expressions are summed as specified by the original exporter. `tongueOut` is intentionally absent because ICT provides no such expression. No synthetic shape is inserted. The original 13 canonical template landmark indices are validated against the resulting topology in `models/template-validation.json`.

Each original source file's official HTTPS URL and SHA256 are recorded in `models/source-manifest.json`. Resulting template SHA256 is `f84b22e895dd1edafaf4b93165597b7e51c644fb8a27bbc121df9b84b8e74f4d`. Independent repetition of the original exporter produced the same checksum. The independently downloaded publisher's packed file is byte-identical to that reconstruction. Both file digests and sizes were also verified against the publisher's Git LFS pointers at repository revision `7cd04bae7aa3121f44f98b0fc710f483e3457aa9`, recorded in `models/publisher-validation.json`.

## MediaPipe Face Mesh V2

QtMeshEditor uses Google's MediaPipe Face Mesh V2 detector converted to ONNX by its `scripts/export-facecap-onnx.py`. Input is NHWC RGB float32 in [0,1] at 256×256. Output includes 478 xyz landmarks (1,434 values) in crop pixels and a face-presence logit. This is the original detector contract used by QtMeshEditor, not a 13-point synthetic detector.

MediaPipe code and released models are Apache-2.0 according to QtMeshEditor's `THIRD_PARTY_AI_MODELS.md` and the official Google repository. The complete official license, including its included notices, is retained as `MediaPipe-LICENSE.txt`, obtained from https://github.com/google-ai-edge/mediapipe at commit `bc2d6a3f6cb46c429247e7643ffa7dc334957dad`.

Publisher's exact converted artifact is `https://huggingface.co/fernandotonon/QtMeshEditor-models/resolve/main/facerig/face_landmarks.onnx`. Its acquisition status and checksum are tracked in `models/manifest.json`. A downloaded model is not silently replaced by analytic landmarks or a different neural network.


The original converted `face_landmarks.onnx` has been acquired and verified. It is 4,920,979 bytes, SHA256 `d16e5a55e6a480284d468ee32469692464049518c311662ab3956681de31e3e9`. Its provenance, immutable source URL and runtime checks are recorded in `models/face_landmarks.manifest.json`. ONNX Runtime 1.31.1 successfully produced 478 finite landmarks from the provided head's rendered face crop, with a positive presence logit 20.1719. Models are bundled for local inference; downloading is a development/setup operation.
