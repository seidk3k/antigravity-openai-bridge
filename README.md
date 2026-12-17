# Antigravity OpenAI Bridge · seidk3k 0.2.0

**Неофициальный community-форк** проекта
[xroneyaa/antigravity-openai-bridge](https://github.com/xroneyaa/antigravity-openai-bridge).
Этот репозиторий: [seidk3k/antigravity-openai-bridge](https://github.com/seidk3k/antigravity-openai-bridge).
Исходная работа и MIT copyright xroneyaa сохранены. Это не продукт Google и не
официальная BYOK-интеграция Antigravity.

Мост добавляет OpenAI-совместимые API и локальные модели в **родной список моделей
Antigravity**, рядом с моделями вашего Google-аккаунта. Беседы, доступ к проектам и
выполнение инструментов остаются в Antigravity; Electron-менеджер хранит настройки
провайдеров и управляет установкой интеграции.

**Статус:** экспериментальная локальная версия **0.2.0**, Windows x64,
**Antigravity App 2.39.0 и 2.41.1**. Другие версии и старый VS Code-based
Antigravity IDE не поддерживаются. Публичный релиз 0.2.0 не опубликован; сборка
portable EXE из исходников описана ниже. Локальные Windows-сборки не подписаны.
Тесты на фикстурах не заменяют ручную проверку перезапуска, UI и доступа к API.

> [!WARNING]
> **Важная несовместимость с 0.1.8:** версия 0.2.0 не отправляет старый заголовок,
> выдающий мост за OpenCode, и не использует сохранённый `User-Agent` другого
> клиента. Защищённый шлюз, работавший с 0.1.8, может отказать в 0.2.0. Это не
> исправляется встроенным релеем. Используйте только разрешённый провайдером
> клиент/API; при отказе обратитесь к провайдеру. Не меняйте маршрут или
> идентичность для обхода ограничения.

## Что изменилось в этом форке

- Исправления DeepSeek/совместимых потоков из локальной базы 0.1.8: сохранение
  текста, согласование завершённых tool calls, обработка смешанного текста и
  инструментов, явная ошибка для пустого или reasoning-only ответа.
- Тёмный **Material 3-inspired** интерфейс, **Русский / English**, поиск
  провайдеров и моделей, фильтр включённых моделей и редактор с вкладками.
- Пресеты подключения, пользовательские пресеты без секретов, режимы модели
  **Provider default / Fast / Balanced / Deep** и необязательные параметры.
- **Smart setup preview / Умная настройка:** локальное предложение только для
  недостающих настроек, с просмотром и подтверждением; не сетевое обнаружение
  возможностей и не автоматическое «исправление» рабочего профиля.
- Безопасный импорт/экспорт настроек без API-ключей и custom headers.
- Встроенный **per-profile loopback relay**, работающий внутри runtime
  Antigravity: отдельный Python-процесс, открытый менеджер или задача входа в
  Windows для него не нужны.
- Явные оплачиваемые проверки API и отдельные локальные проверки совместимости
  и признаков сбоя входа, работающие только на чтение.

История и ограничения миграции: [CHANGELOG.md](CHANGELOG.md).

## Два независимых аккаунта и бюджета

| Выбранная модель | Куда идёт запрос | Авторизация и оплата |
| --- | --- | --- |
| Встроенная Google/partner-модель | Исходный сервис Google | Штатный вход и доступный план Antigravity |
| Модель из профиля моста | Настроенный API провайдера | API-ключ и баланс этого провайдера |

Подписка Google не оплачивает сторонние API. Подписка ChatGPT также не равна
OpenAI API billing. Мост не переключает Google-аккаунты и не объединяет квоты.
Он не импортирует и не заменяет Google credentials, OAuth state или cookie,
не меняет регион, права доступа, тариф, доступность моделей или лимиты аккаунта.

## Быстрый старт

1. Запустите менеджер и выберите **Добавить провайдера / Add provider**.
2. Выберите подходящий пресет или задайте **Upstream Base URL**, режим
   **Chat Completions** либо **Responses** и свой API-ключ. У локального сервера
   ключ может не требоваться. Base URL должен содержать API-префикс; пути
   завершения запросов мост добавляет сам. HTTPS обязателен, кроме HTTP на localhost.
3. Добавьте **точный model ID** и отображаемое имя. Сверьте контекст, лимит вывода,
   поддержку изображений и reasoning с документацией вашего провайдера.
4. Сохраните профиль. При желании откройте **Диагностика / Diagnostics** и
   подтвердите тест. Это реальные API-запросы, они могут оплачиваться.
5. Откройте **Интеграция / Integration → Установка / Installation**. Проверьте
   выбранную установку Antigravity и нажмите **Подготовить интеграцию / Prepare**.
   Создаются отдельный архив и план; запущенное приложение не заменяется.
6. Дождитесь завершения текущих задач и **самостоятельно полностью закройте
   Antigravity**, включая трей. Менеджер не завершает процессы за вас.
7. Нажмите **Проверить / Check**, затем **Установить подготовленную интеграцию /
   Install prepared integration**. Проверьте каталог в диалоге подтверждения.
8. Откройте Antigravity обычным способом и выберите свою модель в списке беседы.
   Для использования плана Google выбирайте встроенную модель.

После изменения состава моделей или настроек релея перезапустите Antigravity.
Новая беседа помогает загрузить обновлённые лимиты модели без старого состояния.
Не устанавливайте подготовленный архив после обновления Antigravity: проверьте
версию и подготовьте интеграцию заново.

## Модели, пресеты и параметры

Встроенные шаблоны подключения: OpenAI Responses, OpenAI Chat, общий
OpenAI-compatible Chat, DeepSeek Chat, OpenRouter, Ollama и LM Studio. Это
отправные настройки, а не гарантия наличия модели, её цены или возможностей.
Для шлюза используйте model ID именно из его документации.

- **Fetch saved provider models** — отдельный явный запрос списка моделей
  сохранённого провайдера. Наличие ID в списке не доказывает контекст, image input
  или tool/reasoning support. Несохранённые изменения редактора не тестируются.
- **Smart setup preview** не делает сетевых запросов и ничего не сохраняет.
  Существующие явные параметры модели сохраняются; дополняются пустые поля,
  предлагаются допустимый режим/таймаут, если они не заданы или некорректны.
  URL и маршрут не меняются. Применение предложения и сохранение профиля —
  отдельные действия.
- **Autofill suggestions** и режим модели применяются только по вашему явному
  действию и могут изменить параметры редактируемой модели. Смена ID, языка или
  API mode сама по себе не переписывает значения.
- Консервативное предложение по умолчанию — **32 768 токенов контекста** и
  **4 096 токенов вывода**. Это рабочие бюджеты, **не обнаруженные лимиты**.
  Для неизвестных моделей не предполагаются reasoning и image capabilities.
- Режимы Fast / Balanced / Deep задают бюджеты вывода и, только для распознанных
  подходящих reasoning-семейств, уровень effort. Названия не гарантируют скорость,
  качество или поддержку параметров вашим API.

| Настройка | Значение |
| --- | --- |
| Context window | Полный рабочий бюджет контекста; влияет на родной планировщик/индикатор |
| Maximum output tokens | Резерв вывода; не более половины заданного контекста |
| Temperature / Top P | Необязательны: пустое поле означает не отправлять настройку профиля, а не ноль |
| Reasoning effort | Пусто — default провайдера; остальные значения требуют его поддержки |
| Chat token limit parameter | Auto, `max_tokens`, `max_completion_tokens` либо не отправлять |
| Auto / Manual | Auto может опустить sampling при reasoning; Manual явно отправляет выбранные значения |
| Image input | Включайте только при подтверждённой поддержке API и модели |

Auto меняет состав отправляемых необязательных параметров, а не сохранённые
видимые значения. Manual не делает неподдерживаемые сочетания допустимыми.
Произвольный request JSON не добавляется. Пользовательский пресет сохраняет
настройки подключения, моделей и релея, **но не ключи, заголовки или локальные ID**.

Родной индикатор контекста включается в Integration. Он показывает бюджет после
резерва максимального вывода, а не обязательно полный context window. Это не
проверка фактических ограничений upstream API.

### DeepSeek: текст, reasoning и инструменты

Для совместимого Chat API мост сохраняет `reasoning_content` в истории
assistant/tool turns, не смешивая его с обычным текстом. Потоковый переводчик
сохраняет текстовые дельты, собирает аргументы и ID инструментов и передаёт
завершённые вызовы в родные инструменты Antigravity. Неполный поток, пустой ответ
или только reasoning не выдаются за успешный итоговый ответ.

Это исправление протокола, а не доступ к новой модели. Мост не делает
автоматический Continue, не повторяет генерацию и не переключает Chat/Responses
после ошибки. Не переводите рабочий Responses-профиль на Chat без отдельного
подтверждения совместимости разрешённым API. Реальное выполнение команд/файловых
инструментов по-прежнему контролирует Antigravity, а не релей.

## Встроенный релей и сеть

Релей **выключен по умолчанию**. Включите его явно во вкладке профиля **Relay**,
сохраните профиль и перезапустите Antigravity. Сохранённый Base URL остаётся
настоящим адресом API провайдера. Приватный tokenized loopback URL создаётся
только в runtime; его не нужно копировать в профиль, пресет или отчёт.

Runtime поднимает отдельный релей профиля по необходимости внутри Antigravity.
Менеджер после настройки можно закрыть. Кнопки start/stop/status в
**Integration → Runtime & relay** управляют только диагностическими релеями
текущего окна менеджера, а не релеями внутри Antigravity; сами эти кнопки не
отправляют запросы провайдеру.

| Исходящий маршрут | Поведение |
| --- | --- |
| Direct | Прямое соединение без прокси |
| System | Использует существующие system/environment proxy settings |
| Custom loopback proxy | HTTP(S)-прокси на localhost без credentials, пути, query или fragment |

**Мост не предоставляет VPN или внешний прокси-сервис.** Если выбран System или
Custom, соответствующий разрешённый сетевой клиент должен уже работать.
Глобальные настройки Windows и OAuth callback браузера релей не меняет.

Доступны две отдельные опции совместимости, обе выключены по умолчанию:

- **Force upstream streaming**: для Responses запрашивает upstream stream даже
  при буферизованном запросе клиента; при необходимости собирает итоговый JSON
  из событий, сохраняя полученные текст и вызовы.
- **Filter recognized placeholder text**: удаляет только Responses items/events
  с известными маркерами `sub2api_placeholder` или `msg_subfirst_`. Это не общий
  фильтр текста. Включайте лишь при известной проблеме: содержимое может удаляться.

Релей привязан к одному upstream профиля, не является открытым forward proxy,
не принимает произвольные назначения и не следует redirect. Запросы генерации
не переигрываются. **401/403/429 останавливают запрос/диагностику:** нет failover
на другой протокол, endpoint, ключ, провайдера, маршрут или идентичность.
Используйте только разрешённые вам подключения; при отказе доступа или квоты
проверьте права/баланс у провайдера, не обходите отказ сменой маршрута.

Штатная маршрутизация метаданных Google отделена от релеев провайдеров.
Существующий fallback транспорта метаданных при сетевом/5xx-сбое не применяется
к отказам 401/403/429 и не переигрывает генерацию.

## Обновление с 0.1.8 и восстановление

Запуск менеджера 0.2.0 **не обновляет автоматически** установленный runtime
0.1.8 и не переводит существующие профили на встроенный релей. Не удаляются
профили, беседы или внешние Python-релеи и задачи автозапуска.

1. Сначала прочитайте предупреждение о несовместимости client identity в начале
   README. Установка 0.2.0 не гарантирует доступ к старому защищённому шлюзу.
2. Выполните Check → Prepare. Для распознанной 0.1.8 возможен прямой update:
   подготовка использует соответствующую **SHA-256-проверенную оригинальную
   резервную копию** и фиксирует hash установленного и нового архивов.
3. Полностью закройте Antigravity, снова проверьте установку и подтвердите Install.
   Для проверенного прямого обновления предварительный Restore не требуется.
   Изменившийся архив, неподходящая версия или неверная копия блокируют установку.
4. При необходимости **Restore original** возвращает только совпадающий
   проверенный оригинальный архив при закрытом Antigravity. Профили сохраняются.
   Если проверка не проходит, остановитесь; не подменяйте hash и не удаляйте копии.

### Миграция отдельного старого релея

Если профиль указывает на старый localhost-релей (в том числе порт `17890`),
он остаётся таким. Мост **не усыновляет, не останавливает и не изменяет** старый
Python-релей, его файлы или scheduled tasks.

Для намеренной миграции рабочего разрешённого подключения вручную укажите
**настоящий upstream Base URL**, явно включите встроенный релей, сохраните и
перезапустите Antigravity. Проверьте совместимость; старый процесс/задачу
выключайте самостоятельно только когда они больше не нужны. Не используйте
миграцию для обхода отказа провайдера. Старые detached Responses adapters также
не запускаются и не заменяются автоматически.

## Диагностика и приватность

**API diagnostics** требуют подтверждения и используют сохранённую модель.
Text и Tools делают по одному запросу; Sequence проверяет текст и двухходовый
обмен tool call/result/final answer — **до 3 оплачиваемых запросов**, до 90 секунд
на запуск. Единственный тестовый инструмент — проверенное числовое echo; он не
читает файлы, не выполняет shell-команды и не обращается в сеть. Проверки
останавливаются при первой ошибке, без retry и protocol/route fallback.

**Sign-in diagnostics / doctor** — отдельная локальная проверка только на чтение:
классифицирует признаки в свежем хвосте журнала и наличие сетевых настроек,
показывая фиксированные категории, а не исходные строки. Она не выполняет вход,
не контактирует с OAuth/API, не читает и не удаляет Google-токены/cookie и не
доказывает, что любой сбой входа исправлен. Невоспроизведённую ошибку нельзя
объявлять устранённой. Завершайте обычный вход самостоятельно; явные отказы
доступности/прав адресуйте [официальной поддержке](https://antigravity.google/support)
или администратору.

**Local compatibility audit** проверяет известную структуру/версию и признаки
внешней конфигурации. Не меняет сторонние патчи и не заменяет все функции
сторонних приложений. Нет функций обхода региона, entitlement, identity, OAuth,
сертификатов, permission checks или ограничений подписки.

API-ключи и custom headers шифруются **Windows CurrentUser DPAPI**; для чтения
нужен тот же пользователь Windows. Обычная копия локальной конфигурации всё равно
считается приватной. Нельзя публиковать её, ключи, key hints, tokenized URLs,
журналы с приватным содержимым или скриншоты реальных профилей.

Для обмена используйте **Export**, а не копирование конфигурации. Экспорт
содержит только разрешённые настройки, без keys, headers, credentials и локальных
ID; неизвестные/потенциально секретные URL-paths отклоняются. Импорт повторно
проверяет данные, создаёт **новые** профили с пустыми ключами и не заменяет
существующие. Публичное имя/URL/model ID всё ещё могут раскрывать вашу
инфраструктуру — проверьте файл сами перед отправкой. Перед вводом ключа в
импортированный профиль проверьте его адрес и владельца.

## English essentials

This is the **unofficial seidk3k 0.2.0 fork**, based on xroneyaa's MIT project,
not a Google product. It targets Antigravity **App 2.39.0 / 2.41.1 on Windows x64**,
not the older IDE. The UI supports Russian and English with a dark
Material 3-inspired layout. No public 0.2.0 release is published here yet.

- Add an authorized OpenAI-compatible provider, exact model ID and your API key.
  Google models keep their original sign-in/plan; custom API usage is billed
  separately. Verify all provider limits and capabilities yourself.
- Smart setup is a **local, missing-settings proposal** with explicit preview,
  apply and save steps. Its conservative budgets are not discovered limits.
  Presets and Auto/Manual optional parameters are not capability guarantees.
- Prepare separately, then **close Antigravity yourself**, Check and Install.
  Recognized 0.1.8 installations can upgrade directly only after archive and
  original-backup hash validation. Restore original remains available.
- Existing profiles, 0.1.8 installations and external Python relays/tasks are
  not automatically migrated or modified. To migrate a permitted connection,
  explicitly enter the real upstream URL and enable the built-in relay.
- The optional per-profile relay starts inside the Antigravity runtime, not a
  separate login task. The manager need not remain open. Direct, System and
  custom loopback HTTP(S) proxy routes are available; **no VPN/proxy service is
  provided**. Manager relay controls affect only that window's diagnostic relays.
- **Breaking compatibility:** 0.2.0 does not send the old OpenCode impersonation
  header or another client's saved User-Agent. A protected gateway that worked
  in 0.1.8 may deny it. Use the provider's supported authorized client/API; do
  not change identity or routes to evade a denial. No region, entitlement,
  OAuth, permission or quota bypass is included.
- API diagnostics require consent, may cost money, make at most three calls and
  only use a numeric echo tool—never shell commands. They stop on the first
  failure. No generation replay or failover after **401/403/429** is attempted.
  Sign-in doctor is read-only local evidence, not universal login repair.
- Safe exports and reusable presets omit API keys/custom headers. Review public
  settings before sharing; never share raw configuration or runtime tokens.

## Development / Сборка из исходников

Требования: **Node.js 24**, npm; Windows для portable-сборки, source ZIP и
нативной установки. Протокольные и архивные fixture-тесты также запускаются на
Linux. CI использует синтетические данные и не требует ключей провайдеров или
репозиторных secrets. Запуск проверки не означает публикацию релиза.

```powershell
npm ci
npm run check
npm test
npm start
```

Изолированный desktop smoke test использует синтетический профиль:

```powershell
npx electron scripts/ui-smoke.cjs
```

Локальная упаковка Windows, исходного архива и SHA-256:

```powershell
npm run build:win
npm run source:zip
npm run checksums
```

Результат помещается в локальный каталог сборки. Portable EXE не требует Node.js
на машине пользователя; он **не подписан**. Сверяйте SHA-256 с доверенной копией
контрольных сумм; checksum подтверждает совпадение байтов, а не доверие к автору.
Не обходите проверки подписи, прав или целостности. Эти команды ничего не
публикуют в GitHub Releases. Source ZIP собирается по allowlist и не включает
пользовательские профили, runtime secrets, установленные архивы Google,
исполняемые сборки или скачанные toolchains.

### Architecture / Структура

- Desktop: Electron manager, RU/EN strings, local IPC and profile editor.
- Core: profiles/DPAPI, presets, transfer, diagnostics, protocol translation,
  loopback relay, transport and checksum-checked installation/recovery.
- Runtime: entry loaded inside the user's locally installed Antigravity.
- Tests: local HTTP/SSE and archive fixtures with synthetic credentials.

Для отчёта об ошибке укажите версию моста/Antigravity, API mode, категорию ошибки
и минимальный синтетический пример. Удалите ключи, private URLs, заголовки,
тексты запросов и личные пути. Перед PR запустите check/test; реальную ручную
сессию отмечайте отдельно, не выводите её успех из fixture-тестов.

## License and acknowledgements

[MIT license](LICENSE), original copyright **2026 xroneyaa**.
Fork changes: **seidk3k**. See [NOTICE.md](NOTICE.md) for provenance and independent
interoperability references. No Google Antigravity binaries, Google account
credentials or provider keys are distributed in the source archive. Google,
Antigravity and OpenAI are trademarks of their respective owners; this fork is
not endorsed by them or by the upstream author.
