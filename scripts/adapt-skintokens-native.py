#!/usr/bin/env python3
"""Reproducibly remove Qt plumbing from the original SkinTokens predictor.

Numerical sampling/tokenization/normalization/AR decoding/transfer remain the
original C++ bodies. The adapter replaces path, JSON, error and session settings.
"""
from pathlib import Path
import hashlib
import json
import re

ROOT = Path(__file__).resolve().parents[1] / 'native/skintokens'
UPSTREAM = ROOT / 'vendor/QtMeshEditor'
source = (UPSTREAM / 'SkinTokensPredictor.cpp').read_text()
header = (UPSTREAM / 'SkinTokensPredictor.h').read_text()
header = header.replace('#include <QString>', '#include <string>')
header = header.replace('QString', 'std::string')
header = header.replace('    static bool isAvailable();', '    static bool isAvailable();\n    static void configure(const std::string& modelDirectory, int threads);')
(ROOT / 'adapter/SkinTokensPredictor.h').write_text(header)

def swap(text, old, new):
    assert old in text, old
    return text.replace(old, new)

# Keep the pure helpers and the entire ONNX prediction body from the tagged file.
pure = source[source.index('SkinTokensPredictor::Options::Options()'):source.index('// ─── Paths + download plumbing')]
sample_start = source.index('namespace {', source.index('// ─── predict'))
prediction = source[sample_start:source.index('#endif // ENABLE_ONNX')]
prediction = swap(prediction, '''    QFile mf(manifestPath());
    if (!mf.open(QIODevice::ReadOnly))
        return failResult(QStringLiteral("SkinTokens: cannot read manifest."));
    const QJsonObject man = QJsonDocument::fromJson(mf.readAll()).object();
    if (man.value("schema").toString() != QLatin1String("qtmesh-skintokens-onnx-v1"))''', '''    std::ifstream mf(std::filesystem::u8path(manifestPath()));
    if (!mf) return failResult("SkinTokens: cannot read manifest.");
    const Json man = Json::parse(mf);
    if (man.value("schema", std::string()) != "qtmesh-skintokens-onnx-v1")''')
begin = prediction.index('    const int N              = man.value')
end = prediction.index('    if (tokensPerSkin <= 0', begin)
prediction = prediction[:begin] + '''    const int N = man.value("num_points", 8192);
    const int tokensPerSkin = man.value("tokens_per_skin", 0);
    const Json tokCfg = man.value("tokenizer", Json::object());
    const Json llmCfg = man.value("llm", Json::object());
    TokenizerLayout layout;
    layout.numDiscrete = tokCfg.value("num_discrete", 256);
    const auto cr = tokCfg.value("continuous_range", std::vector<double>{-1, 1});
    if (cr.size() == 2) { layout.rangeLo = cr[0]; layout.rangeHi = cr[1]; }
    layout.tokBranch = tokCfg.value("token_id_branch", 256);
    layout.tokBos = tokCfg.value("token_id_bos", 257);
    layout.tokEos = tokCfg.value("token_id_eos", 258);
    layout.tokPad = tokCfg.value("token_id_pad", 259);
    layout.tokClsNone = tokCfg.value("token_id_cls_none", -1);
    layout.tokCls = tokCfg.value("cls_token_id", Json::object()).value("articulation", -1);
    const int tokVocab = tokCfg.value("vocab_size", 0);
    const int fsqVocab = man.value("fsq_codebook_size", 0);
    const int fullVocab = llmCfg.value("full_vocab_size", 0);
''' + prediction[end:]
prediction = swap(prediction, 'OnnxRuntimeSettings::configureSessionOptions(so);', 'configureSession(so);')
prediction = swap(prediction, 'Ort::Env env(ORT_LOGGING_LEVEL_WARNING, "qtmesh_skintokens");', 'Ort::Env env(ORT_LOGGING_LEVEL_WARNING, "qtmesh_skintokens");\n        env.DisableTelemetryEvents(); // Local computation; no telemetry.')
prediction = swap(prediction, '''        OnnxRuntimeSettings::SessionConfig cpuCfg;
        cpuCfg.appendGpu = false;
        OnnxRuntimeSettings::configureSessionOptions(cpuSo, cpuCfg);''', '        configureSession(cpuSo); // CPU provider, as in the original decoder.')
begin = prediction.index('            const QString p = modelDir()')
end = prediction.index('        };', begin)
prediction = prediction[:begin] + '''            const auto path = std::filesystem::u8path(modelDir()) / file;
            return Ort::Session(env, path.c_str(), sessionOpts);
''' + prediction[end:]
prediction = swap(prediction, '!qEnvironmentVariableIsEmpty("QTMESH_SKINTOKENS_DEBUG")', 'std::getenv("QTMESH_SKINTOKENS_DEBUG") != nullptr')
prediction = re.sub(r'QStringLiteral\(\s*("[^"\n]*")\s*\)', r'std::string(\1)', prediction)
prediction = swap(prediction, 'std::string("SkinTokens: skin decode failed for joint %1.").arg(j)', 'std::string("SkinTokens: skin decode failed for joint ") + std::to_string(j)')
prediction = swap(prediction, '''std::string("SkinTokens ONNX error: %1")
                              .arg(QString::fromUtf8(e.what()))''', 'std::string("SkinTokens ONNX error: ") + e.what()')
prediction = swap(prediction, '''std::string("SkinTokens error: %1")
                              .arg(QString::fromUtf8(e.what()))''', 'std::string("SkinTokens error: ") + e.what()')
lcg = source[source.index('struct Lcg {'):source.index('\n} // namespace', source.index('struct Lcg {'))]
prefix = '''// Generated by scripts/adapt-skintokens-native.py; do not hand-edit.
// Numerical bodies: QtMeshEditor 3.77.0, MIT, see ../vendor/QtMeshEditor/License.
#include "SkinTokensPredictor.h"
#include <nlohmann/json.hpp>
#include <onnxruntime_cxx_api.h>
#include <algorithm>
#include <cmath>
#include <cstring>
#include <limits>
#include <string>
#include <set>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <cstdlib>
using Json = nlohmann::json;
namespace {
std::string modelDirectory;
int sessionThreads = 2;
constexpr const char* files[] = {"skintokens.json", "mesh_cond.onnx", "vae_cond.onnx", "embed.onnx", "decoder.onnx", "decoder.onnx.data", "skin_decode.onnx"};
SkinTokensPredictor::Result failResult(const std::string& why) { SkinTokensPredictor::Result r; r.error = why; return r; }
void dbg(const char* msg) { std::cerr << Json({{"stage", msg}}).dump() << '\\n' << std::flush; }
void configureSession(Ort::SessionOptions& so) {
    so.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);
    so.SetIntraOpNumThreads(sessionThreads);
    so.AddConfigEntry("session.intra_op.allow_spinning", "0");
    so.AddConfigEntry("session.inter_op.allow_spinning", "0");
}
'''
paths = '''
void SkinTokensPredictor::configure(const std::string& directory, int threads) { modelDirectory = directory; sessionThreads = threads; }
bool SkinTokensPredictor::isAvailable() { return true; }
std::string SkinTokensPredictor::modelDir() { return modelDirectory; }
std::string SkinTokensPredictor::manifestPath() { return (std::filesystem::u8path(modelDirectory) / "skintokens.json").u8string(); }
bool SkinTokensPredictor::modelsPresent() { for (const char* file : files) if (!std::filesystem::is_regular_file(std::filesystem::u8path(modelDirectory) / file)) return false; return true; }
std::string SkinTokensPredictor::ensureModelBlocking() { return modelsPresent() ? manifestPath() : std::string(); }
'''
adapted = prefix + lcg + '\n} // namespace\n\n' + pure + paths + prediction
assert not re.search(r'QString|QJson|QFile|QDir|OnnxRuntimeSettings', adapted)
(ROOT / 'adapter/SkinTokensPredictor.cpp').write_text(adapted)
manifest = {'repository': 'https://github.com/fernandotonon/QtMeshEditor', 'tag': '3.77.0', 'commit': 'c27032eb4378b50ea73c05b290a6b3ef34dab2ac', 'license': 'MIT', 'adapter': 'scripts/adapt-skintokens-native.py', 'changes': ['Qt paths/downloader replaced with explicit local directory, no helper network', 'Qt JSON and error strings replaced with nlohmann::json/std::string', 'CPU ONNX session thread count is explicit; original all-graph optimization and no spinning; telemetry disabled', 'Numerical helper and inference bodies retained from original C++ source'], 'files': []}
for path in [*UPSTREAM.iterdir(), ROOT/'adapter/SkinTokensPredictor.h', ROOT/'adapter/SkinTokensPredictor.cpp']:
    manifest['files'].append({'file': str(path.relative_to(ROOT)), 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()})
(ROOT / 'UPSTREAM.json').write_text(json.dumps(manifest, indent=2)+'\n')
