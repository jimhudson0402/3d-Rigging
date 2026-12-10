# Разбор тела, весов и анимации QtMeshEditor 3.77.0

Проверен исходный тег `3.77.0`, коммит `c27032eb4378b50ea73c05b290a6b3ef34dab2ac`. Ниже описано поведение кода, не проверка установленного бинарного приложения. Оригинальная копия `/workspace/QtMeshEditor-3.77.0` не изменена.

## Путь данных

1. `src/Assimp/Importer.cpp` вызывает `Assimp::Importer::ReadFile`. `MeshProcessor`, `BoneProcessor` и `AnimationProcessor` преобразуют геометрию, скелет и клипы в ресурсы Ogre. При выделении сущности контроллеры получают её через глобальный `SelectionSet`.
2. `src/AutoRigController.cpp`, `autoRigSelected()` выбирает алгоритм и запускает undo-команду `src/commands/AutoRigCommand.cpp`. `AutoRig::rigEntityWithMarkers()` в `src/AutoRig.cpp` создаёт кости и родительские связи, устанавливает binding pose и прикрепляет скелет к mesh.
3. `AutoRig::templateJoints()` → `fitTemplate()` → опциональный `fitTemplateWithMarkers()` работают над массивом xyz. Шаблон гуманоида построен по пропорциям AABB. Центрирование в полосах и ориентиры улучшают посадку. Модель должна быть примерно вертикальной, Y-up, в A/T-позе. Нативный backend, названный `Pinocchio`, — собственная эвристика, а не библиотека Pinocchio и не топологическое распознавание конечностей.
4. Уже существующий скелет в `rigEntityWithMarkers()` приводит к отказу `mesh already has a skeleton`. Для команды «Использовать существующий» нужно пропустить авториг и перейти к редактированию/весам, сохранив импортированные имена и inverse bind matrices.
5. `src/SkinWeights.cpp` разделяет `prepareJob()` (копия Ogre buffers и binding pose на главном потоке), `runJob()` (вычисление на CPU), `commitJob()` (запись результатов на главном потоке). Это подходящая граница фоновой задачи.
6. `src/SkinWeightsController.cpp`, `computeWeightsForSelectedAsync()` запускает worker, передаёт прогресс через queued Qt вызовы и отмену через atomic flag. Коммит производится через `ComputeSkinWeightsCommand`, только если вычисление завершилось и не отменено.
7. Отображение костей — `BoneDisplay.*`, `BoneDisplayController.*`, `SkeletonDebug.*`. Цветовое влияние выбранной кости — `BoneWeightOverlay::buildWeightMap()`, `refreshColours()`, `updateOverlayPositions()`. Кисть весов — `SkinWeightController::{beginStroke,updateStroke,endStroke}` и независимое ядро `WeightPaintOps.*`.
8. `OgreWidget::mouseMoveEvent()` маршрутизирует ввод. Большая часть выбора кости и gizmo живёт в `TransformOperator.cpp`, а не в самом виджете. `AnimationControlController::selectBone()` связывает выбор с панелью кости и треком.
9. `AnimationControlController::addKeyframe()` записывает локальные TRS относительно initial pose. `setAnimationFrame()` управляет перемоткой, `setPlaybackSpeed()`/loop-параметры — проигрыванием. `MorphAnimationManager::writeWeightKeyOn()` записывает веса морфов для всех одноимённых pose slices по submesh, не только для первого.

## Пригодные к переносу части

| Часть | Перенос в компактное приложение |
| --- | --- |
| Шаблон гуманоида, `fitTemplate`, `fitTemplateWithMarkers`, `facingFromFeet` | Алгоритмы над массивами. В исходном файле смешаны с Ogre/UniRig, поэтому переносить выделенное ядро с MIT notice, а не тащить контроллер целиком. |
| `GeodesicVoxelBind.*` | Воксельная геодезическая привязка без ONNX. Зависит от типов `SkinWeights`, QString и STL. Подходит для локальной фоновой задачи. |
| `SkinWeightsPost.*` | Сглаживание по смежности, обрезка до 4 влияний и нормализация. Переносимо отдельно. |
| `WeightPaintOps.*`, `EnvelopeWeights.*` | Расчёт кисти/капсул над plain data. UI и сохранение undo нужно подключить отдельно. |
| `AnimConstraints::solveTwoBone()` | Аналитический IK двух сегментов. Требует Ogre math типов, легко адаптируется с сохранением атрибуции. |
| `SkeletonEditor.*` | Полезные алгоритмы snapshot/rest/undo, но прямое включение тянет Manager, SelectionSet, UndoManager, PropertiesPanelController, Sentry и другие глобальные сервисы. |
| `OgreWidget`, `TransformOperator`, `AnimationControlController` | Это интеграционный слой большого редактора. Прямое включение существенно расширяет сборку. Для лёгкого UI целесообразно переиспользовать математику/контракты, переписав адаптеры. |

Локальные обязательные backends — шаблонный AutoRig + geodesic voxel + inverse-distance fallback. UniRig/SkinTokens требуют модели/ONNX и не нужны для базовой автономной сборки. В исходном проекте ML skinning выбран по умолчанию, поэтому лёгкая сборка должна выбирать native backend явно, а не создавать видимость работы ML.

## Несовпадения с ТЗ, требующие реализации

- **Временная поза не отделена безопасно от rest pose.** `src/BoneDragRelease.cpp`, `BoneDragRelease::apply()` возвращает `CommitBind`, если autokey выключен или нет клипа. Такой drag изменяет binding pose через `SkeletonEditor::commitBoneRestPose()`. Для ТЗ нужен отдельный режим проверки, хранящий pose TRS отдельно от rest TRS. «Сброс позы» должен сбрасывать только pose и морф-веса, не initial pose и не геометрию.
- `SkeletonEditor::applyRestPoseMap()` и `bakeSkinnedPoseIntoBindMesh()` могут запекать позу в исходную геометрию. Это полезно для отдельной операции «Принять позу исходной», но не должно выполняться при обычном переносе сустава для подгонки скелета.
- `AnimConstraints::solveTwoBone()` ограничивает достижимое расстояние суммой длин сегментов. Это IK без растяжения. Если «растянуть» означает удлинение конечности сверх rest length, требуется явная stretch-модель, сохранение scale/translation в клипе и экспорт этой деформации.
- IK authoring уже есть в `ConstraintManager::createIkChain()` с target/pole handles и `ConstraintManager::evaluate()`. Для компактной команды «тянуть кисть» можно автоматически выбирать двухкостную цепочку, не открывая общий редактор constraints.
- Скелетные и морф-треки существуют в разных ресурсах Ogre. Одинаковое время в двух редакторах не гарантирует единый glTF animation. Экспорт должен объединить bone TRS и weights channels под одним именем клипа и проверить их в Blender.
- Морфы на нескольких submesh должны записываться во все одноимённые slices. В 3.77.0 это уже учтено в `MorphAnimationManager::writeWeightKeyOn()`. При упрощении нельзя возвращать старый дефект «челюсть движется, зубы стоят».
- QtMeshEditor требует Qt6 Core/Widgets/Quick/QML/Network и Ogre. `ENABLE_LOCAL_LLM` и `ENABLE_SENTRY` по умолчанию ON. Отключение AI флагов само по себе не исключает весь интерфейс/контроллеры большого редактора. Нужен самостоятельный target с явным списком исходников.

## Проверки для реализации

Сравнить позиции вершин до/после временной позы и после reset. Убедиться, что после переноса rest-сустава и повторной привязки reset сохраняет новую подгонку. Проверить нормализацию весов и максимум 4 влияния. Проверить отмену до commit и неизменность сцены после отмены. Отдельно проверить обычный IK и stretch. Экспортировать один клип с arm/head/morph и проверить численные изменения в Blender на нескольких кадрах. Наличие этих исходных функций само по себе не подтверждает прохождение проверок или 30 FPS.
