# Кнопки ответов на вопросы агента — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** когда активно окно, в последнем ответе которого есть нумерованные вопросы, клавиши доски по очереди показывают варианты (`1a 1b 1c 1d`), печатают выбранный в терминал, а после последнего вопроса нажимают Enter.

**Architecture:** хук ccfzf на `stop` разбирает ответ и кладёт `choices` в `<id>.state.json`. Служба windows11-manager находит сессию активного окна, помнит шаг и по нажатию печатает через локальный `wezterm cli`, но сначала проверяет экран. Плагин `pro.popstas.claude-wt` получает вторым действием клавиши ответов: опрашивает службу, показывает её картинки и отправляет нажатия.

**Tech Stack:** bash + jq + Python 3 (stdlib) в ccfzf; node ESM + vitest в windows11-manager и плагине.

**Spec:** `docs/superpowers/specs/2026-11-30-claude-wt-answers-design.md` (этот репозиторий). Исполнители читают и план, и спеку. При расхождении права спека, о нём написать coord.

## Global Constraints

- Репозитории: **CC** — `~/projects/shell/ccfzf`, **WM** — `~/projects/js/windows11-manager`, **SD** — `~/projects/js/streamdock-http-button`. В каждом своя ветка `feat/dock-answers` от основной и свой PR.
- Работать только в отдельных `git worktree`. У SD он уже есть: `~/projects/js/streamdock-http-button.dock-answers`, там же закоммичены спека и план. Чекбоксы отмечает только coord или исполнитель SD, по поручению coord. CC — живой каталог: `git checkout` в нём сразу меняет хуки на pc-virt. В основных каталогах не трогать чужое: WM `docs/TODO.md`; CC `docs/TODO.md` и `docs/superpowers/plans/2026-08-06-live-from-hooks.md`.
- **Мержа, выкатки и любых запусков на nb до ока Стаса нет** (задача 10). До этого исполнители пишут код и тесты, пушат свою ветку и открывают PR.
- Поле в `state.json`: `choices: { id: string, questions: [{ n: 1–99, options: ["a","b",…] }], marks: string[] } | null`. `options` — латинские буквы подряд с `a`, не меньше двух. `marks` — 1–60 строк по 20–40 букв и цифр.
- Печатается ровно `<n><буква> ` (с пробелом) вставкой, Enter — `\r` с `--no-paste`. Текст никогда не приходит в запросе.
- Опрос плагина — раз в 2000 мс. После смены шага нажатия 500 мс не принимаются. Клавиш ответов четыре (1–4).
- Новые маршруты отвечают `403`, если запрос не с loopback или в `Host` не `127.0.0.1` и не `localhost`. Id сессий в http-ответах нет.
- В тестах нет отрывков из реальных ответов, живых окон и настоящего `wezterm`. Имён машин и секретов в коммитах нет.
- Новых зависимостей нет. Языки: WM — комментарии, тесты и коммиты по-русски (conventional commits); SD — код, тесты и коммиты по-английски, `AGENTS.md` по-русски; CC — как в соседних файлах и `git log`.
- Подпись коммитов: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. В конце описания PR: `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- Тесты до изменений: SD `npx vitest run` — 237 зелёных; WM `npx vitest run` — 2297 зелёных, 15 пропущено (`npm run lint` снять до правок); CC, в `tests/cli`, `node --test *.test.mjs` — 302 зелёных, 7 пропущено; CC, отдельно каждый `python3 tests/test_<имя>.py`, — 46 файлов зелёные (`test_closed_session.py` так тесты не запускает).

## Review Focus

1. Нумерованный список без вариантов перед вопросами с теми же номерами: показываются только вопросы (задача 1).
2. Вопросы в прошлом ответе, а новый `stop` пришёл без `last_assistant_message`: старые вопросы не возвращаются (задача 2).
3. Второе нажатие до ответа на первое или дребезг сразу после него: ответ печатается один раз, Enter сам не нажимается (задачи 5 и 7).
4. Пока читается экран, активным стало другое окно: ничего не печатается (задача 5).
5. Во время нажатия завершился более старый опрос: он не возвращает прошлый вопрос на клавиши (задача 7).

## Файлы

| Репо | Файл | За что отвечает |
|---|---|---|
| CC | `hooks/choices.py` (новый), `tests/test_choices.py` (новый) | разбор вопросов и метки |
| CC | `hooks/wt-progress.sh`, `tests/test_hooks.py`, `docs/hooks.md` | поле `choices` в `state.json` |
| WM | `src/claude-wt/progress-helpers.js`, `progress.js`, `view.js` и их тесты | проверка `choices`, чтение одной сессии со своим кешем |
| WM | `src/claude-wt/wezterm-screen.js`, `wezterm-cli.js` (новые) и их тесты | чистый разбор экрана; запуск `wezterm cli` |
| WM | `src/claude-wt/dock/answers.js`, `render-answers.js` (новые) и их тесты | шаги, версии и нажатие; картинки клавиш |
| WM | `src/http-server.js`, `src/mqtt/service.js`, `AGENTS.md` | маршруты и доступ, запуск в службе |
| SD | `opendeck/lib/claude-wt/answers.mjs` (новый), `ids.mjs`, `settings.mjs`, `controller.mjs`, `opendeck/claude-wt-plugin.mjs` | опрос и нажатия клавиш ответов |
| SD | `opendeck/claude-answer-pi.{html,mjs}` (новые), `claude-wt-manifest.mjs`, `script/build-opendeck.mjs`, e2e | действие «Claude answer» в сборке |
| SD | `opendeck/profile.mjs`, `script/opendeck-profile.mjs`, `README.md`, `AGENTS.md` | клавиши в профиле |

Порядок: 1 → 2 (CC), 3 → 4 → 5 → 6 (WM), 7 → 8 → 9 (SD). Эти три цепочки можно вести параллельно, форматы данных заданы ниже. Задача 10 — последняя.

---

### Task 1: CC — разбор вопросов

**Files:** Create `hooks/choices.py`, `tests/test_choices.py`.

**Interfaces:**
- Produces: `parse_questions(text: str) -> list[dict]` — `[{"n": int, "options": [str]}]`; `marks(text: str) -> list[str]`; `choices(text: str, id: str) -> dict | None` (нет вопросов или меток → `None`). Запуск `python3 choices.py`: текст из stdin, в stdout одна строка JSON или `null`, `id` — `uuid.uuid4().hex`.

- [ ] **Step 1: Проверить живой вход хука `Stop`** (спека: «первая задача плана в ccfzf»). В пустом каталоге scratchpad, без пользовательских настроек и хуков: запустить `claude -p` (`--model haiku --setting-sources project --no-session-persistence`, окружение без переменных `CLAUDE*`) с временным `--settings`, где хук `Stop` сохраняет stdin в файл. Промпт: вывести дословно `1. Да?`, `- a) да`, `- b) нет`, каждое на своей строке. Проверить, что `last_assistant_message` содержит эти три строки с переводами строк. Файл удалить, в отчёт — только имена полей и «совпало» или «нет». Живой `settings.json` не менять. **Поля нет или строки склеены → остановиться и написать coord.**
- [ ] **Step 2: Написать падающие тесты** (свой запуск через `__main__`, как в `test_quiet_hook.py`):

```python
def q(n, letters): return {"n": n, "options": list(letters)}

CASES = [  # (имя, текст, ожидаемые вопросы)
    ("варианты с отступом", "1. Берём?\n   a) да\n   b) нет", [q(1, "ab")]),
    ("списком, с точкой", "2) Как?\n- a. так\n- b. иначе\n- c. никак", [q(2, "abc")]),
    ("жирные", "**1. Как?**\n- **a) так (рекомендую)**\n- **b)** иначе", [q(1, "ab")]),
    ("номер с буквой", "Релиз:\n- **1a** — все три\n- **1b** — один\n- **1c** — нет", [q(1, "abc")]),
    ("в строке вопроса", "1. Можно? a) нет, отказ; b) да.\n2. Нужен ок? a) да; b) нет; c) потом.", [q(1, "ab"), q(2, "abc")]),
    ("заголовок", "### 3. Где?\na) тут\nb) там", [q(3, "ab")]),
    ("пять вариантов", "1. Что?\na) 1\nb) 2\nc) 3\nd) 4\ne) 5", [q(1, "abcde")]),
    ("обычный список, потом вопросы", "1. Сделал.\n2. Проверил.\n\n1. Мержим?\n- a) да\n- b) нет", [q(1, "ab")]),
    ("номер дважды — последний", "1. Раз?\na) x\nb) y\n\n1. Два?\na) x\nb) y\nc) z", [q(1, "abc")]),
    ("пропущена буква", "1. Как?\na) так\nc) иначе", []),
    ("один вариант", "1. Как?\na) так", []),
    ("без номера", "Как?\na) так\nb) иначе", []),
    ("кириллица", "1. Как?\nа) так\nб) иначе", []),
    ("блок кода", "```\n1. Как?\na) x\nb) y\n```", []),
    ("цитата", "> 1. Как?\n> a) x\n> b) y", []),
    ("номер вне 1–99", "100. Как?\na) x\nb) y", []),
    ("пусто", "", []),
]
```

  Отдельные тесты: `marks` берёт первые 40 букв и цифр строки (`"Это **длинная** строка ответа, её видно на экране целиком"` → `"Этодлиннаястрокаответаеёвиднонаэкранецел"`), от `[текст](https://x.test)` оставляет `текст`, пропускает строки короче 20 букв и цифр, таблицы и код, убирает повторы, хранит последние 60 из 70. `choices("1. A?\na) x\nb) y", "i") is None` (меток нет). Запуск с текстом печатает JSON с 32-значным `id`, два запуска дают разные `id`; пустой stdin → `null`.
- [ ] **Step 3:** `python3 tests/test_choices.py` → падает (модуля нет).
- [ ] **Step 4: Реализовать** `hooks/choices.py`. Повтор номера: вопрос встаёт на место последнего вхождения. Вариант внутри строки — буква с `)`, `.` или `:`, перед ней начало строки, пробел или знак; `1a` в тексте вопроса вариантом не считается.
- [ ] **Step 5:** `python3 tests/test_choices.py` → `ok`.
- [ ] **Step 6: Прогнать на локальных транскриптах** скриптом вне репозитория: последние ответы с `end_turn`, сразу после которых Стас написал `1a` или похожее. Просмотреть пропуски и лишние срабатывания, найденные ошибки разбора исправить с придуманным примером в `CASES`. В отчёт только числа и причины, без текста ответов.
- [ ] **Step 7: Commit** `feat(hooks): parse numbered questions with lettered options`.

### Task 2: CC — поле `choices` в `state.json`

**Files:** Modify `hooks/wt-progress.sh` (`save_state`: рядом с `question` и итоговый `jq -nc`), `tests/test_hooks.py`, `docs/hooks.md` (строка `wt-progress.sh`).

**Interfaces:** Consumes: запуск `choices.py` из задачи 1. Produces: `choices` (формат в Global Constraints) в каждой записи `state.json`.

- [ ] **Step 1: Падающие тесты** (`Home`, `h.run`, `h.state()`); `ASK = "1. Выкатываем сегодня или ждём завтра?\n- a) да\n- b) нет"`:
  - `test_stop_writes_choices`: `stop` с `last_assistant_message=ASK` → `st["choices"]["questions"] == [{"n": 1, "options": ["a", "b"]}]`, непустые `id` и `marks`. Второй такой же `stop` → другой `id`.
  - `test_choices_survive_idle_and_compact`: после него `attention` с «Claude is waiting for your input», затем `compact` с `PreCompact` и `PostCompact` → тот же `choices`.
  - `test_start_and_fail_clear_choices`: `start` → `null`; новый `stop` с ASK, затем `fail` → `null`.
  - `test_stop_without_message_drops_old_choices`: `stop` с ASK, затем `stop` без поля, а в транскрипте ответ с вопросами → `null`.
  - `test_broken_choices_keep_state`: `CHOICES_PY=/nonexistent` → `choices is None`, `state == "review"`, сводка на месте. Отдельно — разбор вывел не JSON.
  - `test_choices_through_symlink`: хук запущен через симлинк из временного каталога → `choices` записан.
- [ ] **Step 2:** `python3 tests/test_hooks.py` → новые тесты падают.
- [ ] **Step 3: Реализовать.** Путь: `CHOICES_PY` из окружения или `choices.py` рядом с настоящим хуком (`readlink -f "${BASH_SOURCE[0]}"`). Текст передавать через stdin под `timeout 2`. `stop` → разбор; `start`, `fail` → `null`; остальные события → прежнее значение. Перед `--argjson` проверить через `jq`, что это объект или `null`, иначе `null`. На других событиях Python не запускать.
- [ ] **Step 4:** `python3 tests/test_hooks.py`, затем все Python-файлы по одному и `node --test *.test.mjs` в `tests/cli` → ничего не упало относительно тестов до изменений.
- [ ] **Step 5: Commit** `feat(hooks): keep the questions of the last answer in state.json`; push, PR.

### Task 3: WM — проверка `choices` и чтение одной сессии

**Files:** Modify `src/claude-wt/progress-helpers.js`, `progress.js`, `view.js`; tests `progress-helpers.test.js`, `progress.test.js`, `view-agents.test.js`.

**Interfaces:**
- Produces:
  - `normalizeChoices(raw): { id, questions, marks } | null` в `progress-helpers.js`; `normalizeProgress` добавляет `choices`.
  - `createProgressReader(): { read(dir, sessionId, { fresh = false } = {}): progress | null }` в `progress.js` — свой кеш на один файл.
  - `claudeWtWindowChoices({ id, title }, { fresh = false } = {}): { sessionId, title, state, choices } | null` в `view.js`, экспортирован рядом с `claudeWtWindowAgents`; `title` уже без приставок.

- [ ] **Step 1: Падающие тесты:**
  - `normalizeChoices`: верный объект проходит, лишние поля отбрасываются. Любое нарушение → весь `choices` — `null`: `n` равен 0, 100, 1.5 или `"1"`; `options` — `["a"]`, `["a","c"]`, `["b","c"]`, `["a","b\r"]`, `["а","б"]` (кириллица); повтор `n`; пустые `questions`; пустой `id`; `marks` пустые, 61 штука, длиной 19 или 41, с пробелом. Без `choices` остальные поля `normalizeProgress` не меняются.
  - `createProgressReader`: чтение одной сессии не вытесняет кеш `loadProgress` (прогрели две сессии, прочитали третью через reader, повторный `loadProgress` в пределах 3 с не вызвал `readFileSync`). Правила срока и старого содержимого — как у `loadProgress`. `fresh: true` всегда читает через `r+` мимо кеша; не открылось → `null`, без обычного чтения: печатать по старым данным нельзя.
  - `claudeWtWindowChoices`: сессия ищется так же, как в `claudeWtWindowSessions`; нет сессии или записи → `null`; `fresh` передаётся в reader.
- [ ] **Step 2:** `npx vitest run src/claude-wt/progress src/claude-wt/view` → новые тесты падают.
- [ ] **Step 3: Реализовать.** Общее чтение файла вынести из `loadProgress` в одну функцию для обоих, поведение `loadProgress` не менять.
- [ ] **Step 4:** та же команда → зелёные.
- [ ] **Step 5: Commit** `feat(claude-wt): вопросы последнего ответа из state.json`.

### Task 4: WM — экран и `wezterm cli`

**Files:** Create `src/claude-wt/wezterm-screen.js`, `src/claude-wt/wezterm-cli.js`, тесты рядом с ними.

**Interfaces:**
- Produces, `wezterm-screen.js` (чистые): `plainScreen(raw)`, `inputBox(screen): string | null`, `normTitle(t)`, `pickPane(listJson, names): { pane, title } | { error }` — копии из `ccfzf/cli/lib/type.mjs` (источник указать в комментарии); `hasMark(rawScreen, marks): boolean`.
- Produces, `wezterm-cli.js`: `createWezterm({ execFile, env, exists, timeoutMs = 2000 } = {}): { list(pid), getText(pid, pane), send(pid, pane, text, { paste }) }`. Все методы асинхронные и не бросают исключений. `list` и `getText` → `{ ok: true, out } | { ok: false, reason }`; `send` → `{ ok: true } | { ok: false, unknown: boolean, reason }`.

- [ ] **Step 1: Падающие тесты.** Из `ccfzf/tests/cli/session-type.test.mjs` перенести тесты скопированных функций. Новые:
  - `hasMark`: метка находится, даже если строка перенесена, раскрашена или размечена; экран с другим ответом, пустой экран и пустые `marks` → `false`.
  - Запуск (`execFile` подменён): `%ProgramFiles%\WezTerm\wezterm.exe`, если его нет — `wezterm.exe`; аргументы начинаются с `cli --no-auto-start`; `WEZTERM_UNIX_SOCKET` = `%USERPROFILE%\.local\share\wezterm\gui-sock-<pid>`; **`windowsHide: true`** (иначе может мелькнуть окно консоли и забрать фокус), `timeout: 2000`.
  - `getText` передаёт `--escapes --pane-id 3`. `send(1, 3, '1a ', { paste: true })` передаёт в stdin ровно `1a `, без `--no-paste`. `send(1, 3, '\r', { paste: false })` добавляет `--no-paste`.
  - Нет сокета или программы (`ENOENT`) → `unknown: false`. Таймаут, сигнал или ненулевой код `send-text` → `unknown: true`. Неверный `pid` или `pane` → отказ без запуска.
- [ ] **Step 2:** `npx vitest run src/claude-wt/wezterm` → падают.
- [ ] **Step 3: Реализовать** через `child_process.execFile`, текст писать в `child.stdin` и закрывать его. Обработать `error` у stdin: упавший процесс не должен уронить службу.
- [ ] **Step 4:** та же команда → зелёные.
- [ ] **Step 5: Commit** `feat(claude-wt): чтение экрана и печать через wezterm cli`.

### Task 5: WM — шаги, версии и нажатие

**Files:** Create `src/claude-wt/dock/answers.js`, `render-answers.js`, тесты рядом с ними.

**Interfaces:**
- Consumes: `winMan.getActiveWindowId()`, `winMan.getWindowById(hwnd)` (`path`, `processId`, `getTitle()`), `winMan.claudeWtWindowChoices` (задача 3), `createWezterm` и `wezterm-screen.js` (задача 4), `isWeztermPath` из `taskbar-helpers.js`.
- Produces: `answerSvg(label: string, kind: 'option' | 'enter' | 'blank'): string`; `createAnswers({ winMan, wezterm, log, now = Date.now, randomId }): { count: 4, frame(): Frame, press(key, version): Promise<{ status, body }> }`, где `Frame = { version: string, keys: [{ key: 1..4, svg }] }`. `body` — `Frame`, при отказе после проверки и неясной отправке ещё `reason: string`.

- [ ] **Step 1: Падающие тесты `frame()`** (всё внешнее подменено):
  - вопросы с 2 и 3 вариантами: сначала `1a 1b` и две пустые, затем `2a 2b 2c` и пустая, затем `Enter` и три пустые, затем все пустые. Из пяти вариантов видны четыре;
  - активно не WezTerm, сессии нет, `choices` — `null`, `state` — `active`, `question` или `null` → все пустые. При `review` и `idle` клавиши видны;
  - A на втором вопросе → B → снова A: A всё ещё на втором. Новый `choices.id` с теми же вопросами → первый вопрос. В памяти не больше 100 сессий, первой удаляется та, что дольше не была активной;
  - версия не меняется между одинаковыми `frame()`. Меняется вместе с окном, сессией, `choices.id`, шагом или `state` и никогда не повторяется, даже после возврата в прежнее окно;
  - чтение бросило исключение → клавиши пустые, в логе одна строка на новый текст ошибки. `frame()` не вызывает `wezterm`.
- [ ] **Step 2: Падающие тесты `press()`:**
  - верное нажатие: `list` → `getText` → `send(pid, pane, '1b ', { paste: true })`, `200`, в `body` второй вопрос. Последний вопрос → Enter; Enter → `send(…, '\r', { paste: false })` и все пустые;
  - `409` без `reason` и без вызова `wezterm`: чужая, старая, пустая или отсутствующая версия; пустая клавиша; другое нажатие в работе; 499 мс после смены шага. Через 500 мс нажатие работает. Два одновременных нажатия с одной версией → один `send`;
  - версия меняется до `list`: `frame()` во время нажатия уже возвращает новую, а нажатие с ней получает `409`;
  - `409` с `reason`, `send` не вызван, шаг прежний, версия новая: перед проверкой сменились окно, сессия, `choices.id` или `state`; свежее чтение вернуло `null`; две панели; чужой заголовок; нет поля ввода; нет ни одной метки; перед Enter поле пустое; `list` или `getText` не ответил; активное окно сменилось, пока читался экран; `send` вернул `unknown: false`. Свежее чтение запрошено с `{ fresh: true }`;
  - `unknown: true` → один `getText` и ни одного повторного `send`. Поле заканчивается отправленным текстом (пробелы не считаются), а для Enter пустое → `200` и следующий шаг. Иначе или экран не прочитан → `500` с `reason`, шаг прежний;
  - новый `choices.id` пришёл во время `send`: нового ответа это нажатие не сдвигает, он начинается с первого вопроса;
  - после любого исхода, даже исключения, следующее нажатие не заблокировано;
  - в логе до отправки и после неё — сессия, клавиша, `1b ` или `Enter`, результат, а также время `list`, `getText` и `send`. В `body` нет id сессии.
- [ ] **Step 3: Падающие тесты `answerSvg`:** размер 128×128, текст экранирован; у `option` и `enter` разный фон, и оба не совпадают с фонами слотов; у `blank` нет `<text>`.
- [ ] **Step 4:** `npx vitest run src/claude-wt/dock` → новые тесты падают, тесты слотов зелёные.
- [ ] **Step 5: Реализовать.** Порядок проверок — раздел «нажатие» в спеке. Блокировку и смену версии делать синхронно, до первого `await`. Прямо перед `send`, без `await` между ними, ещё раз сравнить `getActiveWindowId()`. Во время нажатия помнить сессию и `choices.id`, на следующий шаг переходить только для них.
- [ ] **Step 6:** та же команда → зелёные.
- [ ] **Step 7: Commit** `feat(streamdock): вопросы по шагам и печать ответа`.

### Task 6: WM — маршруты и запуск

**Files:** Modify `src/http-server.js`, `src/http-server.test.js`, `src/mqtt/service.js` (рядом с `createDock`) и его тест, если он есть; `AGENTS.md` (абзац «Доска StreamDock»).

**Interfaces:**
- Consumes: `createAnswers` (задача 5).
- Produces: `startHttpServer({ …, answers = null })`; `isLocalRequest({ remoteAddress, host }): boolean`. `GET /claude-wt/answers` → `200` с `Frame` и `ETag: "<version>"`, `Cache-Control: no-store`, или `304`. `POST /claude-wt/answers/<1–4>/press?v=<version>` → `status` и JSON `body` из `press()`.

- [ ] **Step 1: Падающие тесты:**
  - `isLocalRequest`: адреса `127.0.0.1`, `::1` и `::ffff:127.0.0.1` с `Host` `127.0.0.1:9722`, `localhost:9722` или `localhost` → `true`. Адрес `192.168.1.5` или пустой, `Host` `evil.test`, `127.0.0.1.evil.test:9722` или пустой → `false`;
  - `GET`: `200`, затем `304` с тем же ETag. Чужой `Host` → `403` у `GET` и у `POST`, `frame()` и `press()` не вызваны;
  - `POST`: `200`, `409` и `500` из `press()` доходят с телом. Клавиша 0 или 5 → `404`; без `v` в `press()` приходит `undefined`. Если `frame()` или `press()` бросит исключение, ответ `500`, а служба работает дальше. Тело запроса не читается, `router` не вызывается;
  - `answers: null` → `GET` получает `405`, а `POST` — `404`, как неизвестные пути сейчас. Тесты слотов зелёные.
- [ ] **Step 2:** `npx vitest run src/http-server.test.js` → новые тесты падают.
- [ ] **Step 3: Реализовать.** В службе: `const answers = dock ? createAnswers({ winMan, wezterm: createWezterm(), log }) : null`. Доступ проверять до всего остального. В `AGENTS.md` описать маршруты, доступ, версию на одно нажатие, проверку `marks` и отдельный кеш чтения.
- [ ] **Step 4:** `npx vitest run` и `npm run lint` → всё зелёное, новых замечаний линтера нет.
- [ ] **Step 5: Commit** `feat(streamdock): маршруты кнопок ответов, только с этой машины`; push, PR.

### Task 7: SD — клавиши ответов в плагине

**Files:** Create `opendeck/lib/claude-wt/answers.mjs`, `answers.test.mjs`. Modify `ids.mjs`, `settings.mjs` и его тест, `controller.mjs` (только экспортировать нужные константы), `opendeck/claude-wt-plugin.mjs`.

**Interfaces:**
- Consumes: формат `GET` и `POST` из задачи 6; `BLANK_SVG`, `POLL_INTERVAL_MS`, `toImageDataUrl`.
- Produces: `ANSWER_ACTION_UUID = 'pro.popstas.claude-wt.answer'`; `normalizeAnswerSettings(raw): { key: 1–4, managerUrl }` (неверный `key` → 1); `createAnswersController(deps): { handle, size, stopAll }` с теми же `deps`, что у `createSlotController`.

- [x] **Step 1: Падающие тесты** (подменённые время и `fetch`, как в `controller.test.mjs`):
  - четыре клавиши → один `GET /claude-wt/answers` раз в 2 с, с `If-None-Match`; `setImage` только изменившимся; клавиш не видно → опроса нет; у разных `managerUrl` разные опросы. Чужое действие не обрабатывается;
  - `keyUp` → `POST …/answers/2/press?v=<текущая>`. Нажатие на пустую клавишу, а также до первого ответа менеджера не отправляется. Пустая — клавиша, чья картинка не содержит `<text`;
  - до ответа на нажатие второе нажатие на **любую** клавишу этого менеджера не отправляется. Потом нажатия снова работают, даже после таймаута;
  - `200`, `409` и `500` с `keys`: картинки и версия сразу из ответа. Опрос, начатый до нажатия или во время него, ничего не перезаписывает, даже если завершился позже;
  - `showAlert` — при `reason`, `500` или без ответа менеджера. `409` без `reason` → только картинки. Непонятный ответ → `showAlert`, картинки прежние;
  - менеджер не отвечает столько же, сколько нужно слоту для метки «устарело» → клавиши пустые, нажатия не отправляются. Ответил снова, даже `304`, → прежние картинки вернулись;
  - клавиша появилась снова → картинка сразу из памяти.
- [x] **Step 2:** `npx vitest run opendeck/lib/claude-wt` → новые тесты падают.
- [x] **Step 3: Реализовать.** Таймаут опроса 1500 мс, нажатия 10000 мс. В `claude-wt-plugin.mjs` каждое сообщение отдать обоим контроллерам, ошибки ловить отдельно, при закрытии сокета остановить оба. На каждое нажатие писать в лог время от нажатия до `setImage`.
- [x] **Step 4:** та же команда → зелёные, прежние тесты слотов не изменены.
- [x] **Step 5: Commit** `feat(opendeck): answer keys with their own poll`.

### Task 8: SD — действие в сборке

**Files:** Create `opendeck/claude-answer-pi.html`, `claude-answer-pi.mjs`. Modify `opendeck/claude-wt-manifest.mjs`, `script/build-opendeck.mjs`, `ids.mjs` (`VERSION = '1.1.0'`), тесты `claude-wt-manifest`, `claude-wt-pi`, `build` и `claude-wt-plugin.e2e`.

**Interfaces:** Consumes: задача 7. Produces: `ANSWER_ACTION` («Claude answer», инспектор `claude-answer-pi.html`) — второе действие манифеста; `SLOT_ACTION` и UUID слота прежние.

- [ ] **Step 1: Падающие тесты:** в манифесте оба UUID; в сборке есть оба инспектора и `lib/claude-wt/answers.mjs`; инспектор сохраняет `{ key, managerUrl }` и чужие поля настроек. e2e на собранном плагине: слоты и ответы работают вместе; нажатие уходит с версией, и следующий вопрос появляется раньше очередного опроса; если один из двух `GET` отвечает `500`, второй работает.
- [ ] **Step 2:** `npx vitest run opendeck` → новые тесты падают.
- [ ] **Step 3: Реализовать.** Инспектор — по образцу `claude-wt-pi.*`: поля `key` (1–4) и `managerUrl`, текст по-английски.
- [ ] **Step 4:** `npx vitest run` и `npm run build:opendeck` → всё зелёное, собраны оба плагина.
- [ ] **Step 5: Commit** `feat(opendeck): "Claude answer" action`.

### Task 9: SD — клавиши в профиле и документация

**Files:** Modify `opendeck/profile.mjs`, `script/opendeck-profile.mjs`, `opendeck/profile-slots.test.mjs`, `README.md`, `AGENTS.md`.

**Interfaces:** Consumes: `ANSWER_ACTION`, `normalizeAnswerSettings`. Produces: `addAnswerKeys(profile, positions = [0, 1, 2, 3]): { profile, added: { position, key }[] }`; `--add-answers --base <файл> --out <файл>`. Позиции можно задать через `--answer-positions 0,1,2,3`.

- [ ] **Step 1: Падающие тесты:** на позициях 0–3 появляются клавиши 1–4 с `pro.popstas.claude-wt.answer`, `context` `Keypad.<позиция>.0` и адресом по умолчанию, все остальные клавиши те же. Позиция занята → ошибка с её номером и ни одного изменения. Повторный запуск на уже добавленных клавишах ничего не меняет, `added` пуст. Не четыре позиции, повтор или позиция вне 0–17 → ошибка. CLI не меняет `--base`, вместе с `--migrate-slots` — ошибка.
- [ ] **Step 2:** `npx vitest run opendeck/profile` → новые тесты падают.
- [ ] **Step 3: Реализовать** через `buildActionInstance`. В README и `AGENTS.md` описать клавиши, команду и порядок: остановить OpenDeck → бэкап → правка → запуск. В описании плагина в `AGENTS.md` заменить фразу о будущем режиме ответов.
- [ ] **Step 4:** `npx vitest run` и `npm run build:opendeck` → зелёные.
- [ ] **Step 5: Commit** `feat(opendeck): put answer keys into a profile`. Push, PR.

### Task 10: Деплой на Windows и живая проверка

**Не начинать без ока Стаса**, его передаёт head. До этого coord проверяет три PR: тесты, дифф против спеки, нет чужих файлов и приватных данных — и присылает head один отчёт. Во всех живых проверках печатать только в отдельную тестовую сессию, в активном окне. Фокус у Стаса не забирать, время согласовать через head.

- [ ] **Step 1: CC на pc-virt.** В `~/projects/shell/ccfzf` проверить `git status` и сессии с этим cwd, потом `git checkout feat/dock-answers`. Тестовая сессия отвечает вопросами → в её `state.json` верный `choices`; новый запрос → `null`.
- [ ] **Step 2: WM на nb.** `BRANCH=feat/dock-answers ./data/scripts/deploy-pc.sh --no-build`. Проверить, что службы запущены заново и работают на коде ветки. Слоты отвечают `200`. `GET` и `POST` ответов с pc-virt → `403`, с nb `GET` → `200`, а `POST` с чужой версией → `409`, и в поле ничего не появилось.
- [ ] **Step 3: Печать из службы, до плагина и профиля.** Запросом с nb взять версию и нажать клавишу ответа без Enter. Ответ появился в поле, `list` + `getText` + `send` по логу службы заняли не больше 400 мс, окно консоли не мелькнуло. **Не получилось → вернуть WM на nb на master (`BRANCH=master ./data/scripts/deploy-pc.sh --no-build`), CC на main, дальше не идти и написать head.**
- [ ] **Step 4: Плагин.** Прочитать `data/scripts/deploy-opendeck.sh`, затем запустить его с `--plugin claude-wt`. Новое действие видно, слоты работают, в логе плагина есть `registered`.
- [ ] **Step 5: Профиль.** Остановить OpenDeck, сделать бэкап рядом, проверить, что позиции 0–3 пустые, применить `--add-answers`, сверить разницу и запустить OpenDeck. Стас подтверждает, что клавиши в ряду над слотами. Если нет, спросить, куда их поставить.
- [ ] **Step 6: Все живые проверки из спеки**, включая две сессии с одним именем, прокрутку, `AskUserQuestion`, возврат в окно и задержки. Затем Стас отвечает с доски и подтверждает, что всё работает.
- [ ] **Step 7: Мерж трёх PR** (тоже по оку Стаса). Вернуть CC на main, WM на nb на master; рабочую копию SD, откуда выкатывали, — на master. Если основная ветка успела измениться, выкатить её заново. Проверить службы и кнопки, убрать worktree, прислать отчёт head.
