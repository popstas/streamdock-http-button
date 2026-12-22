# StreamDock HTTP Button Plugin

Плагин для StreamDock, который отображает содержимое Markdown файла в виде кнопок и отправляет HTTP POST запросы при нажатии на кнопки.

Подробные правила и факты - `claude-wt kb search <что>`, карта - `claude-wt kb toc`; команды нет - читай `docs/rules/`.

## Основная функциональность

Плагин позволяет:
- **Отображать содержимое MD файла** - каждая строка MD файла отображается как отдельная кнопка на StreamDock
- **Генерировать SVG изображения** - автоматически создает изображения кнопок из содержимого MD файла с поддержкой многострочного текста
- **Отправлять HTTP запросы** - при нажатии на кнопку отправляется POST запрос на настроенный URL с содержимым соответствующей строки из MD файла

## Архитектура проекта

### Основные компоненты

1. **`src/plugin/index.vue`** - главный компонент плагина
   - Регистрирует обработчики событий StreamDock
   - Загружает action handlers из `src/plugin/actions/`

2. **`src/plugin/actions/httpButton.ts`** - обработчик действия HTTP Button
   - Загружает MD файл и генерирует SVG изображение кнопок
   - Отслеживает изменения MD файла (каждые 2 секунды)
   - Обрабатывает нажатия кнопок и отправляет HTTP запросы
   - Определяет индекс нажатой кнопки по координатам или настройкам

3. **`src/pages/actions/httpButton.vue`** - интерфейс настроек в Property Inspector
   - Настройка пути к MD файлу (относительно `public/`)
   - Настройка URL для HTTP запросов

4. **`src/manifest.cjs`** - манифест плагина
   - UUID плагина: `pro.popstas.httpbutton`
   - UUID действия: `httpButton`
   - Конфигурация локализации (en, zh_CN)

### Команды разработки

- `npm run dev` - запуск dev сервера с автоматической копией в StreamDock
- `npm run build` - сборка плагина для продакшена
- `npm start` - предпросмотр собранного плагина

### OpenDeck-сборка

Рядом с StreamDock-плагином лежат два отдельных маленьких плагина для OpenDeck (`opendeck/`, обычный ESM под node, без
сборщика): `pro.popstas.httpbutton` (только действие `imageButton`) и `pro.popstas.claude-wt` (слоты сессий claude-wt и кнопки ответов на вопросы агента). Почему не та же сборка: webview OpenDeck не прочитает картинку со слотового
сервера (нет CORS), порт приходит числом, id плагина там — имя папки `...sdPlugin`, а к путям картинок OpenDeck сам
дописывает `.png`.

- `opendeck/plugin.mjs` — точка входа, сокет и регистрация; вся логика в `opendeck/lib/controller.mjs` (без побочных
  эффектов, всё внедряется — тестируется без доски).
- `opendeck/pi.html` + `pi.mjs` — свойство-инспектор (imageUrl, actionUrl, updateInterval, title).
- `opendeck/manifest.mjs`, `opendeck/profile.mjs` — manifest.json и ключи профиля OpenDeck (`script/opendeck-profile.mjs`).

- Плагин `pro.popstas.claude-wt` (слоты, клавиши ответов, долгий опрос, «...», long-press) - `docs/rules/opendeck-claude-wt.md`.

- `npm test` — vitest (~13 с; e2e claude-wt ждут в реальном времени и гоняют собранный плагин: файлы `claude-wt-plugin*.e2e.test.mjs`
  идут параллельно, обвязка — `claude-wt-plugin.harness.mjs`; долгий тест клади в свой или короткий файл);
  `npm run build:opendeck` — оба плагина в `dist-opendeck/<uuid>.sdPlugin`. Файл в сборке лежит по тому же пути, что в
  `opendeck/`. Всё из корня `opendeck/lib/` едет в httpbutton; общие файлы для claude-wt перечислены в
  `script/build-opendeck.mjs` поимённо — новый импорт добавлять и туда.

- Выкатка на nb: `data/scripts/deploy-opendeck.sh` (вне git; `--plugin httpbutton|claude-wt`, по умолчанию httpbutton; `--reload` перезапускает плагин, `--restart` — OpenDeck).
  Выкатка берёт захват цели `nb:streamdock-http-button` (`claude-wt deploy`, ccfzf ADR 0002; оба плагина под одним захватом, `--no-build` тоже): держит другая сессия — отказ с её именем до ssh/scp; `--dry-run` захват не берёт. Ветку держат до мержа, потом выкатка master из основной копии и `claude-wt deploy release`. В папку плагина едет `deploy-stamp.json` (commit, ветка, dirty), по нему `claude-wt deploy check --target nb:streamdock-http-button --branch <b>` сверяет nb перед мержем.

## Правила - `docs/rules/`

Здесь ядро. Остальное - по файлу на тему (текст перенесён из этого файла без правок), читать перед правкой своей области:

- `architecture.md` - StreamDock-плагин: стек, настройки и HTTP-запрос, логика работы, файловая структура, формат MD файла.
- `opendeck-claude-wt.md` - плагин `pro.popstas.claude-wt`: слоты, клавиши ответов, долгий опрос, клавиша «...», long-press, ряд детей, `opendeck-profile.mjs`, конвертер профилей.

## Где читать подробности

| Задача касается | Прочитай |
|---|---|
| живой проверки доски OpenDeck: что показывают клавиши, нажать, снимок, лог плагина | [docs/rules/opendock-test.md](docs/rules/opendock-test.md) |
