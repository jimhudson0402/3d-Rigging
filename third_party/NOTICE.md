# Уведомления о стороннем коде

QtMeshEditor 3.77.0, коммит `c27032eb4378b50ea73c05b290a6b3ef34dab2ac`, исследован как основа алгоритмов и рабочего процесса. Уведомление `Copyright (c) 2012-2023 QtMeshEditor` и полный текст MIT сохранены в `QtMeshEditor-LICENSE.txt`. Подробности переноса и отличий находятся в `docs/body-source-audit.md` и `docs/face-source-audit.md`.

В собранный JavaScript включены Three.js 0.187.0 (MIT), fflate 0.8.3 (MIT, используется загрузчиком FBX) и Earcut (ISC, геометрические функции Three.js). Полные тексты находятся рядом в `three-MIT.txt`, `fflate-MIT.txt`, `earcut-ISC.txt`.

Упаковка содержит Electron 45.7.0 и его runtime-зависимости. В каталоге рядом с исполняемым файлом сохранены `LICENSE` и `LICENSES.chromium.html`, предоставленные официальным runtime Electron. Инструменты сборки Vite, TypeScript, @electron/packager и инструменты тестирования в конечное приложение не включаются.
