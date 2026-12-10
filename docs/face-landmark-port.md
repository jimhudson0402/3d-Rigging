# Ориентиры оригинального FaceRig 3.77.0

`app/rig/face-landmarks.ts` переносит каталог **13 ручных ориентиров** из `FaceRigLandmarks.cpp` с исходными MediaPipe-индексами и canonical ICT vertex indices. Левое/правое относится к персонажу, а не к экрану. Cached anchors действительны только для оригинальной топологии ICT из 26 719 вершин.

`app/rig/face-detection.ts` принимает настоящий ONNX runner через callback. Он не создаёт синтетические 478 точек и не подменяет ими ручной каталог. Модель выдаёт исходные 478 xyz, после выбора кадра каждый xy лучом проецируется на реальную поверхность. Точки без пересечения имеют `valid=0`, индексы остальных не сдвигаются.

Подготовка совпадает с контрактом `FaceLandmarkDetector.cpp`: RGB, NHWC float32 `[1,256,256,3]`, диапазон 0…1. Кандидаты crop находятся по силуэту, присутствует центральный fallback и уточнение bbox×1.6. Smooth resize использует area при уменьшении и bilinear при увеличении с промежуточным округлением RGB8. Пограничные численные результаты JS-ресэмплера могут отличаться от fixed-point QImage на единицу RGB8. Обратное отображение координат — `pixel256 * side/256 + offset`. Выбор производится по raw presence logit, а не насыщенному sigmoid.

Рендер callback получает четыре исходных направления front/back/left/right. Проход shaded выполняет все четыре вида. Depth fallback запускается только при максимальном shaded logit меньше 6. Каждый кадр проверяется по количеству нечёрных пикселей и дисперсии (`foreground>=64`, `variance>=36`). Фон должен быть чёрным, размер 512×512, фокус — голова, а не весь персонаж. Рендер возвращает снимок камеры, чтобы проецирование использовало точные view/projection matrices этого кадра. Буфер изображения ожидается сверху вниз, как QImage/getImageData, а не порядок строк `readRenderTargetPixels`.

Лестница направления лица сохранена: сильный shaded detector → активная камера → supplied feet cue → depth detail → общий победитель. Depth detector никогда напрямую не задаёт направление сильным presence logit.

Для переноса исходных данных в NRICP рекомендуем native helper operation `anchors`, который выполняет оригинальный nearest-template-vertex и rotation-aware residual `<0.15`. Ручная operation `markers` применяет консервативный mirror swap только при `swappedResidual < 0.5 * normalResidual`. TS порт Horn/Jacobi доступен для воспроизводимых проверок и подготовки ручных seeds, но не требуется вместо native solver.

Ручные defaults — отдельная операция `seedProportionalMarkers`. Она переносит canonical template anchors по пропорциям головы, учитывает направление лица и пересекает поверхность лучом. Эти defaults явно остаются ручными начальными позициями, не результатом детектора. `seedDetectedMarkers` переносит upstream bias compensation, strict residual `<0.12`, минимум floor(13×3/4) разрешённых anchors и consensus outlier correction.

Проверки `tests/face-landmarks.test.ts` проверяют каталог, вращательно-инвариантный Horn fit, RGB/NHWC контракт, crop/flatness, ранжирование четырёх видов, проекцию и сохранение индексов 478 выходов, отбрасывание несовместимых constellation. В tests inference callback заменён контролируемыми tensor outputs для проверки протокола. Эти тесты сами по себе не подтверждают работу загруженной ONNX-модели на реальной голове.
