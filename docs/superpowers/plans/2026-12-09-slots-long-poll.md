# Долгий опрос слотов в плагине OpenDeck — план

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** контроллер слотов (`opendeck/lib/claude-wt/controller.mjs`) переходит на `GET /claude-wt/slots?wait=8000`, если менеджер отдал `X-Slots-Wait`; иначе прежний опрос раз в 2 с.

**Architecture:** копия цикла клавиш ответов (#12, `answers.mjs`): `timer` (2 с) или `loop` (долгий опрос), `abort`, `pause`, `interruptLoop`. Константы `LONG_POLL_WAIT_MS` и `QUICK_ANSWER_MS` переезжают в общий `poll.mjs`; `answers.mjs` их импортирует и `LONG_POLL_WAIT_MS` реэкспортирует.

**Spec:** нота «Хвосты claude-wt - head», «Дизайн» 4; задание coord `co-wt-backlog` 09.12, B2. Образец — streamdock-http-button #12. Пара — windows11-manager `feat/slots-wait`.

## Global Constraints

- `wait` шлётся только менеджеру с признаком `x-slots-wait`, ровно 8000 мс (под `STALE_AFTER_MS`, 9 с). Первый запрос и запрос после ошибки — без `wait`. Ошибка или быстрый (<1 с) 304 на `wait` — пауза 2 с. Таймаут запроса с `wait` — `wait + POLL_TIMEOUT_MS`.
- Признак читается на каждом ответе: пропал — назад на 2 с, появился — в цикл.
- Внеочередные перечитывания (`refresh` от меню ответов, 409 нажатия и long-press, 200 long-press) работают и в цикле: прерывают висящий запрос. После 409 следующий запрос безусловный — `etag` сбрасывается.
- `willDisappear` последней клавиши и `stopAll` обрывают висящий запрос, таймеров не остаётся.
- Прежние тесты `controller.test.mjs` (старый менеджер) проходят без правок. Версия плагина 1.5.0 → 1.6.0.
- Живую доску на nb не перезагружать.

## Review Focus

- Нажатие слота, пока запрос висит: версия для нажатия — из последнего принятого снимка (`manager.snapshot`), цикл продолжается.
- 409 в цикле: висящий запрос с устаревшим ETag не должен принести старый снимок после безусловного — `seq` его отбрасывает.
- Клавиша ушла и вернулась: один цикл, не два (`maxActive === 1`).
- Менеджер откатили на старый (без признака) — опрос раз в 2 с снова.

---

### Task 1: цикл долгого опроса слотов

**Files:** `opendeck/lib/claude-wt/poll.mjs`, `answers.mjs` (импорт констант), `controller.mjs`, `controller.test.mjs`.

**Interfaces:** `poll.mjs` экспортирует `LONG_POLL_WAIT_MS = 8000`, `QUICK_ANSWER_MS = 1000`. `createSlotController` получает `setTimeout`/`clearTimeout` (уже есть) — для паузы. Внешний интерфейс контроллера (`handle`, `refresh`, `size`, `stopAll`) не меняется.

- [ ] Тесты в `controller.test.mjs`, блок `long poll (a manager with X-Slots-Wait)`, фейк менеджера — как в `answers.test.mjs` (`long`, `held`, `change`, `expire`, `active/maxActive`), setTimeout инжектится в `timeouts`:
  - один запрос без `wait`, затем один висящий `?wait=8000` с `If-None-Match`, интервала нет;
  - новый снимок рисуется сразу и сразу новый запрос с новым ETag; лог `version vN, setImage for slots: …`;
  - 304 по сроку — повтор с той же версией, ничего не рисуется; быстрый 304 — пауза 2 с;
  - таймауты `[POLL_TIMEOUT_MS, LONG_POLL_WAIT_MS + POLL_TIMEOUT_MS]`;
  - ошибка — пауза 2 с, следующий без `wait`, «устарело» через 9 с как раньше;
  - `refresh(url)` прерывает висящий и спрашивает сразу, запросов разом не больше одного;
  - 409 нажатия — следующий запрос без `If-None-Match`, старый висящий ответ отброшен;
  - клавиша ушла — запрос оборван, таймеров нет; вернулась — один цикл;
  - менеджер без признака в ответе — назад на 2 с; старый менеджер, обновлённый на месте, — в цикл;
  - `stopAll` обрывает висящий.
- [ ] `npx vitest run opendeck/lib/claude-wt/controller.test.mjs` → FAIL.
- [ ] Код: `fetchSnapshot(manager, { unconditional, wait })` возвращает `{ fresh, long }`; `poll` → `'long' | 'short' | 'unchanged' | 'error' | 'dropped'`; `runLoop`, `startTimer`, `pollEvery`, `isPolled`, `stopPolling`, `interruptLoop`, `pauseLoop`, `abortable` — как в `answers.mjs`. `pollIfPolled(manager, { unconditional })`: в цикле — `unconditional` сбрасывает `etag`, затем `interruptLoop`; при таймере — `poll` как раньше.
- [ ] Прогнать файл и `answers.test.mjs` → PASS.

### Task 2: e2e, версия, документация

**Files:** `opendeck/claude-wt-plugin.e2e.test.mjs`, `opendeck/lib/claude-wt/ids.mjs` (`VERSION = '1.6.0'`), `opendeck/claude-wt-manifest.test.mjs` если версия там закреплена, `README.md` (контракт `/claude-wt/slots`), `AGENTS.md` (абзац о слотах: «долгого опроса слотов нет» → как теперь).

- [ ] e2e: менеджер с `X-Slots-Wait` держит запрос; новый снимок доходит до `setImage` быстрее 500 мс; лишних запросов нет.
- [ ] `npm test` → PASS, числа в PR. Коммит.

### Task 3: деплой на Windows (делает coord после ока)

- После менеджера (`feat/slots-wait` windows11-manager): `data/scripts/deploy-opendeck.sh` с `--reload` — только по слову coord, живая доска.
- Проверка вживую: в логе плагина запросы `/claude-wt/slots?wait=8000` по одному; long-press слота — средний ряд меняется сразу; новый вопрос сессии — за ~2–4 с, как раньше.
