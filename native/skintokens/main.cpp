// JSON transport and validation around the original QtMeshEditor predictor.
#include "SkinTokensPredictor.h"
#include <nlohmann/json.hpp>
#include <onnxruntime_cxx_api.h>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <filesystem>
#include <iostream>
#include <iterator>
#include <stdexcept>
#include <string>
#include <vector>
#ifdef _WIN32
#include <windows.h>
#include <psapi.h>
#else
#include <sys/resource.h>
#endif
using Json = nlohmann::json;
namespace {
void require(bool ok, const char* message) { if (!ok) throw std::runtime_error(message); }
Json engine() { return {{"name", "QtMeshEditor SkinTokens"}, {"tag", "3.77.0"}, {"commit", "c27032eb4378b50ea73c05b290a6b3ef34dab2ac"}, {"runtime", OrtGetApiBase()->GetVersionString()}, {"provider", "CPUExecutionProvider"}, {"algorithm", "original sampling + skeleton tokens + five ONNX graphs + autoregressive KV cache + 8-NN transfer"}}; }
std::uint64_t peakMemory() {
#ifdef _WIN32
 PROCESS_MEMORY_COUNTERS value{}; value.cb = sizeof(value);
 return GetProcessMemoryInfo(GetCurrentProcess(), &value, sizeof(value)) ? value.PeakWorkingSetSize : 0;
#else
 struct rusage value{}; return getrusage(RUSAGE_SELF, &value) == 0 ? std::uint64_t(value.ru_maxrss) * 1024 : 0;
#endif
}
Json selfTest() {
 require(SkinTokensPredictor::discretize(-1, -1, 1, 256) == 0, "Нарушена дискретизация нижней границы.");
 require(SkinTokensPredictor::discretize(1, -1, 1, 256) == 255, "Нарушена дискретизация верхней границы.");
 require(SkinTokensPredictor::discretize(0, -1, 1, 256) == 128, "Нарушена дискретизация центра.");
 SkinTokensPredictor::TokenizerLayout layout; layout.tokCls = 266;
 std::vector<SkinTokensPredictor::Joint> joints = {{{0, 0, 0}, -1}, {{0, 1, 0}, 0}, {{-1, 0, 0}, 0}};
 const std::vector<std::int64_t> expected = {257, 266, 128, 128, 128, 128, 255, 128, 256, 128, 128, 128, 0, 128, 128, 258};
 require(SkinTokensPredictor::tokenizeSkeleton(joints, layout) == expected, "Нарушен исходный формат ветвления скелета.");
 joints[1].parent = 2;
 require(SkinTokensPredictor::tokenizeSkeleton(joints, layout).empty(), "Не обнаружен неверный порядок иерархии.");
 const float vertices[] = {0, 0, 0, 1, 0, 0, .5f, 0, 0};
 const std::vector<std::array<float, 3>> samples = {{{0, 0, 0}}, {{1, 0, 0}}};
 std::vector<SkinTokensPredictor::Result::VertexWeights> result;
 SkinTokensPredictor::transferWeights(vertices, 3, samples, {1, 0, 0, 1}, 2, 2, result);
 require(result.size() == 3 && result[2].count == 2, "Неверная передача весов.");
 require(std::abs(result[2].weights[0] - .5) < 1e-8 && std::abs(result[2].weights[1] - .5) < 1e-8, "Нарушена интерполяция весов между двумя образцами.");
 return {{"ok", true}, {"passed", true}, {"checks", 7}, {"inferenceTested", false}, {"engine", engine()}};
}
Json predict(const Json& request) {
 const auto positions = request.at("positions").get<std::vector<float>>();
 const auto indices = request.at("indices").get<std::vector<std::uint32_t>>();
 require(positions.size() >= 9 && positions.size() % 3 == 0 && positions.size() / 3 <= 5000000, "Некорректное число вершин модели.");
 require(indices.size() >= 3 && indices.size() % 3 == 0, "Ожидаются треугольники модели.");
 for (float v : positions) require(std::isfinite(v), "Некорректная координата модели.");
 for (auto v : indices) require(v < positions.size() / 3, "Индекс выходит за пределы модели.");
 const auto& sourceJoints = request.at("joints");
 require(sourceJoints.is_array() && !sourceJoints.empty() && sourceJoints.size() <= 1024, "Нужно от одной до 1024 костей.");
 std::vector<SkinTokensPredictor::Joint> joints;
 for (const auto& value : sourceJoints) {
  SkinTokensPredictor::Joint joint;
  joint.pos = value.at(value.contains("pos") ? "pos" : "position").get<std::array<double, 3>>();
  joint.parent = value.value("parent", -1);
  for (double v : joint.pos) require(std::isfinite(v), "Некорректная координата сустава.");
  require(joint.parent >= -1 && joint.parent < int(sourceJoints.size()), "Неверный родитель кости.");
  joints.push_back(joint);
 }
 SkinTokensPredictor::Options options;
 options.maxInfluencesPerVertex = request.value("options", Json::object()).value("maxInfluencesPerVertex", 4);
 require(options.maxInfluencesPerVertex >= 1 && options.maxInfluencesPerVertex <= 8, "Допустимо от одного до восьми влияний на вершину.");
 const auto started = std::chrono::steady_clock::now();
 const auto progress = [](int done, int total) { std::cerr << Json({{"progress", {{"done", done}, {"total", total}, {"phase", "SkinTokens"}}}}).dump() << '\n' << std::flush; return true; };
 const auto result = SkinTokensPredictor::predict(positions.data(), int(positions.size() / 3), indices.data(), indices.size(), joints, options, progress);
 const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - started).count();
 const Json metrics = {{"seconds", seconds}, {"peakWorkingSetBytes", peakMemory()}, {"vertexCount", positions.size() / 3}, {"jointCount", joints.size()}, {"sampleCount", 8192}, {"skinTokenCount", joints.size() * 4}};
 if (!result.ok) return {{"ok", false}, {"code", "prediction_failed"}, {"error", "Исходный алгоритм SkinTokens не смог рассчитать веса."}, {"detail", result.error}, {"engine", engine()}, {"metrics", metrics}};
 require(result.weights.size() == positions.size() / 3, "Количество рассчитанных весов не совпадает с вершинами.");
 Json rows = Json::array();
 for (const auto& row : result.weights) {
  std::vector<int> jointIndices; std::vector<double> weights; double total = 0;
  require(row.count >= 0 && row.count <= options.maxInfluencesPerVertex, "Недопустимое число влияний.");
  for (int i = 0; i < row.count; i++) {
   require(row.jointIndices[i] >= 0 && row.jointIndices[i] < int(joints.size()) && std::isfinite(row.weights[i]) && row.weights[i] >= 0, "SkinTokens вернул некорректный вес.");
   jointIndices.push_back(row.jointIndices[i]); weights.push_back(row.weights[i]); total += row.weights[i];
  }
  require(row.count == 0 || std::abs(total - 1) < 1e-6, "Нарушена нормализация весов.");
  rows.push_back({{"jointIndices", jointIndices}, {"weights", weights}, {"count", row.count}});
 }
 return {{"ok", true}, {"weights", rows}, {"engine", engine()}, {"metrics", metrics}, {"localisationApplied", false}};
}
int run(const std::vector<std::string>& args) {
 try {
  if (std::find(args.begin(), args.end(), "--version") != args.end()) { std::cout << engine().dump() << '\n'; return 0; }
  if (std::find(args.begin(), args.end(), "--self-test") != args.end()) { std::cout << selfTest().dump() << '\n'; return 0; }
  std::string directory; int threads = 2;
  for (std::size_t i = 1; i < args.size(); i++) {
   if ((args[i] == "--models" || args[i] == "--model-dir") && i + 1 < args.size()) directory = args[++i];
   else if (args[i] == "--threads" && i + 1 < args.size()) threads = std::stoi(args[++i]);
   else throw std::runtime_error("Неизвестный параметр запуска SkinTokens.");
  }
  require(!directory.empty(), "Не указан каталог моделей SkinTokens.");
  require(threads >= 1 && threads <= 64, "Недопустимое число потоков вычислений.");
  SkinTokensPredictor::configure(directory, threads);
  require(SkinTokensPredictor::modelsPresent(), "Установите полный дополнительный пакет моделей SkinTokens.");
  const auto request = Json::parse(std::istreambuf_iterator<char>(std::cin), std::istreambuf_iterator<char>());
  const auto response = predict(request); std::cout << response.dump() << '\n';
  return response.at("ok").get<bool>() ? 0 : 1;
 } catch (const std::exception& e) {
  std::cout << Json({{"ok", false}, {"code", "invalid_request"}, {"error", "Не удалось выполнить расчёт SkinTokens."}, {"detail", e.what()}, {"engine", engine()}}).dump() << '\n'; return 1;
 }
}
}
#ifdef _WIN32
int wmain(int argc, wchar_t** argv) { std::ios::sync_with_stdio(false); std::vector<std::string> args; for (int i = 0; i < argc; i++) args.push_back(std::filesystem::path(argv[i]).u8string()); return run(args); }
#else
int main(int argc, char** argv) { std::ios::sync_with_stdio(false); return run(std::vector<std::string>(argv, argv + argc)); }
#endif
