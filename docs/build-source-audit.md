# Аудит сборки QtMeshEditor 3.77.0

Проверен тег `3.77.0`, коммит `c27032eb4378b50ea73c05b290a6b3ef34dab2ac`, в отдельном каталоге `/workspace/QtMeshEditor-3.77.0`. Исходник не изменён.

## Сборочные зависимости и границы

Корневой `CMakeLists.txt` требует CMake ≥ 3.25, C++17, Qt 6 (`Core`, `Widgets`, `Gui`, `QuickWidgets`, `Quick`, `Qml`, `QmlModels`, `QmlMeta`, `Test`, `Network`, `QuickControls2`), OGRE и Assimp. `src/CMakeLists.txt` содержит один крупный целевой executable. Готовой независимой цели «rig editor» нет. Опция `BUILD_QT_MESH_EDITOR` включает всё приложение, а не только редактор ригов.

CI `.github/workflows/deploy.yml` фиксирует Qt 6.12.1, MinGW 15.1, OGRE 14.6.4, Assimp 6.0.6 с локальными патчами из `scripts/patches/assimp-*.patch`. Windows собирается на `windows-latest` последовательно через задания `build-n-cache-assimp-windows`, `build-n-cache-ogre-windows`, `build-windows`. Для повторяемости важны и патчи Assimp, и подмодуль `src/dependencies/ogre-procedural`.

Полная сборка по умолчанию включает `ENABLE_LOCAL_LLM`, `ENABLE_SENTRY`, `ENABLE_AUTO_UPDATER`, `ENABLE_OPENEXR`, `ENABLE_AREA_LIGHTS`. Для облегчения можно выключить первые четыре (по необходимости также area lights), а AI/дополнительные форматы оставить выключенными — `ENABLE_STABLE_DIFFUSION`, `ENABLE_ONNX`, `ENABLE_TRELLIS_CPP`, `ENABLE_SD_CLI_HELPER`, `ENABLE_ALEMBIC`, `ENABLE_USD`, `ENABLE_OPENRIGLOGIC`, `ENABLE_DRACO`, `ENABLE_MOCAP`, `ENABLE_PS1_RIP`. Это уменьшает зависимости, но не удаляет весь неиспользуемый UI. Полноценная лёгкая версия требует отдельной цели и контролируемого набора исходников.

## Реальная доступность в текущей машине

На 10 декабря 2026 года машина — Debian 13 x86_64, 5 доступных процессоров, 33 ГиБ RAM, около 60 ГиБ свободного диска. Доступны `gcc`, `g++`, Blender 4.3.2 и библиотеки времени выполнения Qt 6.8.2/Assimp 5.4.3. Отсутствуют CMake, Ninja, Qt headers/moc, OGRE headers, Assimp headers, MinGW cross compiler и Wine. Команда `qmake` является неработающей оболочкой для отсутствующего Qt5 qmake. Системный помощник `/usr/local/bin/cloud-agent-packages` отсутствует.

Это не Windows и не ноутбук Iris Xe. Локальный Linux benchmark не подтверждает показатели Windows/Iris Xe. Наличие исходников и CI-конфига не означает наличие готового Windows executable.

## Доступность эталонной сборки

Через GitHub проверен список ресурсов релиза 3.77.0. Доступны `QtMeshEditor-3.77.0-bin-Windows.zip`, `QtMeshEditor-3.77.0-setup-Windows.exe`, `qtmesheditor_amd64.deb`, `qtmesheditor_arm64.deb`, RPM и macOS DMG. Опубликованы `SHA256SUMS`, `SHA256SUMS.minisig`, `minisign.pub`, отдельные подписи пакетов. Проверка ссылок не является проверкой запуска. Для Linux-сравнения следует загрузить Debian-пакет, проверить SHA256/подпись, извлечь в отдельный каталог и проверить runtime-зависимости до запуска.

## Рекомендация

Для компактной программы создать отдельную сборочную цель с минимальным UI и переиспользуемыми алгоритмами. Избегать переноса всего `mainwindow` и UI-системы OGRE только ради алгоритма скелета или морфов. Собирать и проверять Linux-цель локально. Windows x64 собирать в нативном Windows runner с зафиксированными зависимостями, затем запускать packaged executable и проверять наличие всех DLL/Qt plugins. При использовании Qt в поставке сохранить применимые уведомления и лицензии Qt наряду с MIT QtMeshEditor.

Кросс-компиляция полного upstream в этой машине технически возможна лишь после подготовки всего Windows toolchain и Windows-версий Qt/OGRE/Assimp. Готового такого пути в upstream не обнаружено. Нельзя выдавать скрипт будущей Windows-сборки за проверенную поставку.

## Принятое решение для текущей реализации

Для этой отдельной копии выбрана оболочка Electron, Three.js и TypeScript. В версии 0.2.0 лицевой расчёт выполняет отдельный C++17 helper с неизменёнными исходными численными модулями QtMeshEditor 3.77.0: FaceRigger, NRICP, SparseSolve, DeformationTransfer, FaceRigAlign и FaceCapPose. Его адаптер протокола и совместимый строковый слой не требуют Qt/OGRE. Происхождение 22 исходных файлов проверяется по SHA256; границы адаптации описаны в `native/facerig/README.md`.

Поставка обязательно содержит исходные `arkit_template.bin` и `face_landmarks.onnx`, их проверенные контрольные суммы и ONNX Runtime CPU. Нативный модуль компилируется отдельно для нужной платформы; Windows x64 собирается и запускается на Windows CI. Прежняя возможность упаковать одну TypeScript-оболочку на Linux не заменяет сборку текущего Windows helper. Результат не является бинарно совместимым урезанным QtMeshEditor и сохраняет накладные расходы Chromium. Размер, память, скорость исходного полного лицевого расчёта и предпросмотра нужно измерять для фактической поставки, не выводить из требований или кратких численных self-test.
