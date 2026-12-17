# Antigravity OpenAI Bridge · seidk3k 0.2.2

**Неофициальный community-форк** проекта
[xroneyaa/antigravity-openai-bridge](https://github.com/xroneyaa/antigravity-openai-bridge).
Этот репозиторий: [seidk3k/antigravity-openai-bridge](https://github.com/seidk3k/antigravity-openai-bridge).
Исходная работа и MIT copyright xroneyaa сохранены. Это не продукт Google и не
официальная BYOK-интеграция Antigravity.

Мост добавляет OpenAI-совместимые API и локальные модели в **родной список моделей
Antigravity**, рядом с моделями вашего Google-аккаунта. Беседы, доступ к проектам и
выполнение инструментов остаются в Antigravity; Electron-менеджер хранит настройки
провайдеров, диагностирует подключения и управляет установкой интеграции.

**Статус:** экспериментальная локальная версия **0.2.2**, Windows x64,
**Antigravity App 2.39.0 и 2.41.1**. Другие версии и старый VS Code-based
Antigravity IDE не поддерживаются. Сборка portable EXE из исходников описана ниже.
Локальные Windows-сборки не подписаны. Тесты на фикстурах не заменяют ручную
проверку перезапуска, UI и доступа к API.

> [!WARNING]
> **Ограничения доступа и совместимости:** мост не содержит обхода региональных
> ограничений, прав доступа, квот, OAuth-проверок или подмены сертификатов. При
> ответах **401/403/429** запросы и диагностика останавливаются без автоматического
> повтора, смены маршрута, протокола, ключа или провайдера. Используйте только
> разрешённые вам подключения и API.

## Что изменилось в этом форке

- Исправления DeepSeek/совместимых потоков из локальной базы 0.1.8: сохранение
  текста, согласование завершённых tool calls, обработка смешанного текста и
  инструментов, явная ошибка для пустого или reasoning-only ответа.
- Тёмный **Material 3-inspired** интерфейс, **Русский / English**, поиск
  провайдеров и моделей, фильтр включённых моделей и редактор с вкладками.
- Пресеты подключения, пользовательские пресеты без секретов, режимы модели
  **Provider default / Fast / Balanced / Deep** и необязательные параметры.
- **Smart setup preview / Умная настройка:** локальное предложение только для
  недостающих настроек, с просмотром и подтверждением; без сетевых запросов и без
  автоматического изменения рабочего профиля.
- Безопасный импорт/экспорт настроек и пользовательские пресеты без API-ключей,
  custom headers, подсказок ключей и локальных ID.
- Встроенный **per-profile loopback relay**, работающий внутри runtime
  Antigravity: отдельный внешний процесс, открытый менеджер или задача входа в
  Windows для него не нужны.
- Опциональный **профиль совместимости OpenCode** (`User-Agent: opencode/2.5.1`),
  выключенный по умолчанию, и опциональная нормализация состояния совместимости
  клиента.
- Извлечение **OAuth verification URL** из локального журнала входа и нормализация
  ответов HTTP 400/403 о региональном ограничении в фиксированные локальные ошибки.
- Локальный **HTTP/HTTPS CONNECT прокси** (`127.0.0.1:53129` с резервными портами
  и файлом `proxy_port`), настройка upstream-прокси с маскировкой пароля и
  **DNS-роутер** с проверкой TCP-доступности и ранжированием адресов.
- Расширенный **патчер интеграции** с управляемой цепочкой резервных копий,
  проверкой SHA-256, повторами при блокировках Windows и опциональным фоновым
  **watchdog** для повторного применения интеграции после обновления Antigravity.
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
4. При необходимости на вкладке **Connection** включите опциональный профиль
   совместимости OpenCode, локальный прокси, upstream-прокси, свой DNS или
   `connectTarget`, а на вкладке **Relay** — встроенный релей профиля.
5. Сохраните профиль. При желании откройте **Диагностика / Diagnostics** и
   подтвердите тест. Это реальные API-запросы, они могут оплачиваться.
6. Откройте **Интеграция / Integration → Установка / Installation**. Проверьте
   выбранную установку Antigravity и нажмите **Подготовить интеграцию / Prepare**.
   Создаются отдельный архив и план; запущенное приложение не заменяется.
7. Дождитесь завершения текущих задач и **самостоятельно полностью закройте
   Antigravity**, включая трей. Менеджер не завершает процессы за вас.
8. Нажмите **Проверить / Check**, затем **Установить подготовленную интеграцию /
   Install prepared integration**. Проверьте каталог в диалоге подтверждения.
9. Откройте Antigravity обычным способом и выберите свою модель в списке беседы.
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

Пользовательские пресеты (**Reusable custom presets**) сохраняют только видимые
настройки подключения, флаги совместимости, моделей и релея; API-ключи, custom
headers, локальные ID и подсказки ключей в пресет не попадают.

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
Произвольный request JSON не добавляется.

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
после ошибки. Реальное выполнение команд/файловых инструментов по-прежнему
контролирует Antigravity, а не релей.

## Встроенный релей и сеть

### Как пользоваться встроенным релеем

Релей **выключен по умолчанию** и работает в двух сценариях: внутри runtime
Antigravity (для бесед и инструментов в приложении) и как локальный
диагностический релей в окне менеджера.

**Пошагово:**

1. Откройте менеджер и выберите **Добавить провайдера / Add provider** (или
   откройте существующий профиль). Задайте **Upstream Base URL** (например,
   `https://api.openai.com/v1` или `http://127.0.0.1:11434/v1`), **API mode**
   (**Chat Completions** или **Responses**), API-ключ и хотя бы одну модель.
   Сохранённый Base URL всегда остаётся настоящим адресом провайдера.
2. Перейдите на вкладку **Relay** в редакторе профиля и включите **Use the
   bridge runtime relay**. При необходимости настройте исходящий маршрут:
   - **Direct** — прямое соединение без прокси (рекомендуется по умолчанию);
   - **System** — использовать существующие системные/переменные окружения
     `HTTP_PROXY` / `HTTPS_PROXY` (если они заданы) или системный прокси Windows;
   - **Custom loopback proxy** — только `http://` или `https://` на `localhost`
     / `127.0.0.1` / `[::1]`, без credentials, пути, query и fragment
     (например, `http://127.0.0.1:7890`).
3. При необходимости включите опции совместимости (по умолчанию выключены):
   **Force upstream streaming** (для Responses запрашивает поток у upstream и
   собирает итоговый JSON из событий, если клиент ждёт буфер) и **Filter
   recognized placeholder text** (удаляет только известные заглушки
   `sub2api_placeholder` / `msg_subfirst_`).
4. Нажмите **Сохранить профиль / Save provider**, затем **перезапустите
   Antigravity**. Runtime сам поднимет per-profile loopback-релей при первом
   запросе к модели этого профиля — отдельный процесс, задача входа Windows
   или открытый менеджер не нужны. Сохранённый Base URL при этом не меняется, а
   приватный tokenized URL (`http://127.0.0.1:<port>/<token>/v1`) создаётся
   только в памяти runtime и не должен копироваться в профиль, пресет или отчёт.
5. Для проверки и управления диагностическим релеем в самом менеджере откройте
   **Интеграция / Integration → Runtime & relay**. Кнопки **Start / Stop /
   Refresh** работают только с диагностическими релеями текущего окна менеджера
   (они не управляют релеем внутри Antigravity и не отправляют запросы
   провайдеру). Статус показывает состояние (`running` / `stopped` / `disabled` /
   `error`), режим прокси и счётчики (`requests`, `streamed`, `buffered`,
   `failures`, `denied`, `filtered`).
6. Если включён релей и профиль отредактирован (сменился URL, ключ или
   настройки релея), сохранение останавливает диагностический слушатель
   менеджера, а runtime пересоздаёт релей с новой подписью при следующем
   запросе; для гарантированного применения изменений перезапустите Antigravity.

**Что делает релей:** принимает только `GET /v1/models` и `POST
/v1/chat/completions` либо `POST /v1/responses` по адресу
`http://127.0.0.1:<port>/<token>/v1`, проверяет `Host`, наличие `Origin` /
`Sec-Fetch-*` (браузерные запросы отклоняются с 403), токен в пути и
сохранённый API-ключ / auth-заголовки, затем пересылает запрос на один
upstream профиля. Заголовки клиента не пробрасываются: используются только
сохранённые API-ключ, custom headers и опциональный `User-Agent: opencode/2.5.1`
из профиля совместимости OpenCode. Редиректы upstream не выполняются.

**Ограничения и ошибки:** релей привязан к одному upstream профиля, слушает
только `127.0.0.1`, не является открытым forward proxy и не предоставляет
VPN/внешний прокси. **401/403/429** и прочие не-2xx ответы провайдера
останавливают запрос с категоризированной ошибкой без повтора, без failover на
другой протокол, endpoint, ключ или провайдера и без переигровки генерации.
Таймаут релея (`Relay timeout`, по умолчанию 180 с) ограничивает время ожидания
ответа и неактивность сокета, а активный SSE-поток может длиться дольше общего
таймаута.

**Проверка из терминала (опционально):** без копирования tokenized URL удобнее
использовать менеджер (**Runtime & relay → Start**) либо кнопки **Start / Stop**
на карточке профиля. Для ручного запроса к уже запущенному диагностическому
релею используется его URL из памяти процесса; из соображений безопасности
tokenized URL не выводится в UI, статусах и отчётах.

| Исходящий маршрут релея | Поведение |
| --- | --- |
| Direct | Прямое соединение без прокси |
| System | Использует существующие system/environment proxy settings |
| Custom loopback proxy | HTTP(S)-прокси на localhost без credentials, пути, query или fragment |

**Мост не предоставляет VPN или внешний прокси-сервис.** Если выбран System или
Custom, соответствующий разрешённый сетевой клиент должен уже работать.
Глобальные настройки Windows и OAuth callback браузера релей не меняет.

Доступны две отдельные опции совместимости релея, обе выключены по умолчанию:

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

Штатная маршрутизация метаданных Google отделена от релеев провайдеров.
Существующий fallback транспорта метаданных при сетевом/5xx-сбое не применяется
к отказам 401/403/429 и не переигрывает генерацию.

## Совместимость, OAuth verification URL и ошибки 400/403

### Опциональный профиль совместимости OpenCode

В каждом профиле провайдера доступен переключатель **OpenCode compatibility
profile** (`spoofOpenCode`), **выключенный по умолчанию**. При включении мост
подставляет клиентский заголовок `User-Agent: opencode/2.5.1` вместо обычного
User-Agent для запросов этого профиля; при выключении этот заголовок удаляется.
Произвольные клиентские заголовки по-прежнему ограничены: зарезервированные
заголовки (`Host`, `Cookie`, `Proxy-*` и транспортные) не принимаются. Включайте
профиль только в том случае, если ваш провайдер явно разрешает такой клиент.

Дополнительный флаг **Normalize client state compatibility**
(`normalizeCompatState`, также выключен по умолчанию) нормализует сохранённые
флаги совместимости и включает локальную нормализацию ошибок HTTP 400/403.

### Нормализация ответов 400/403

Модуль `compat-errors.cjs` распознаёт ответы HTTP 400/403 о региональном
ограничении (`user_location_not_supported`, `unsupported_location`,
`location_not_eligible`) и преобразует их в фиксированные локализованные
локальные ошибки (`location_restricted` и `provider_http`) без передачи
произвольного текста провайдера в UI. Автоматический повтор, смена маршрута или
обход региональных проверок не выполняются (`retryable: false`).

### Извлечение OAuth verification URL

При признаке `VALIDATION_REQUIRED` в локальном журнале входа Antigravity модуль
`oauth-url.cjs` извлекает полный URL подтверждения (`validation_url` /
`validationUrl`, включая JSON-экранированные варианты и структуры Go
`url.URL{...}`). URL строго проверяется перед показом, сохранением или открытием:
только `https://`, домен `*.google.com`, без userinfo, порта, управляющих
символов и с ограничением длины.

Валидный URL отображается в разделе **Sign-in diagnostics** с кнопками
копирования и открытия в браузере (после повторной валидации) и сохраняется
локально в `oauth-validation-url.json` в каталоге конфигурации. Открытие ссылки
позволяет завершить штатный вход самостоятельно; токены и cookie аккаунта не
читаются и не изменяются.

## Локальный HTTP/HTTPS CONNECT прокси и DNS-роутер

### Локальный CONNECT прокси (`local-proxy.cjs`)

Опциональный локальный прокси-мост (включается флагом профиля
`localProxyEnabled`, выключен по умолчанию) слушает только loopback-интерфейс
`127.0.0.1`:

- Основной порт — `53129`, автоматический перебор резервных портов
  `43129`, `44129`, `45129`, `46129`, `47129`, `48129` при занятости.
- Активный порт атомарно записывается в файл `proxy_port` в каталоге
  конфигурации (`~/.antigravity-openai-bridge/proxy_port`).
- Прокси обрабатывает только туннелирование HTTP/HTTPS `CONNECT`; обычные
  HTTP-запросы к прокси отклоняются с `405 Method Not Allowed`.
- Поддерживает два режима исходящего соединения: прямое подключение или туннель
  через заданный upstream HTTP/HTTPS-прокси с заголовком `Proxy-Authorization`
  (Basic), если в URL указаны credentials.
- Поддерживает опциональную карту переназначения целей `connectTarget` в JSON
  (например, `{"api.example.com":"127.0.0.1:8443"}`), а также таймаут
  подключения.

### Upstream-прокси (`upstream-proxy.cjs`)

Для исходящих соединений можно указать HTTP/HTTPS upstream-прокси (в профиле или
в файле `upstream-proxy.json`). URL валидируется: допускаются только схемы
`http://` и `https://`, без пути, query и fragment; Basic credentials
преобразуются в заголовок `Proxy-Authorization`. При отображении и в статусах
пароль маскируется (`***@`). Доступна локальная проверка CONNECT-трассировки
(`probeUpstreamProxy`) с различением кодов ответа, ошибок авторизации, таймаута и
недоступности порта.

### DNS-роутер (`dns-router.cjs`)

В профиле можно указать список пользовательских DNS-серверов (`upstreamDns`,
IPv4/IPv6 с опциональным портом; пустое поле использует системный резолвер).
DNS-роутер:

- проверяет TCP-доступность разрешённых адресов (`probeTcp` / `probeHost`),
  фиксируя состояние `reachable`, `refused` или `failed` и задержку;
- ранжирует адреса по подтверждённой доступности и минимальной задержке;
- кеширует результаты с окнами свежести/повторной проверки и экспоненциальным
  backoff при сбоях;
- принимает явную обратную связь (`feedback(host, ip, answered)`).

## Интеграция, цепочка бэкапов и watchdog

Патчер (`patcher.cjs`) поддерживает Antigravity App **2.39.0** и **2.41.1**, а
также распознаёт установленные runtime моста версий **0.1.0–0.1.8** для прямого
обновления после закрытия Antigravity. Различаются состояния: `current`,
`upgradable`, `replaced`, `notInstalled`, `unsupported` и `unreadable`.

- **Подготовка и установка:** `prepare` создаёт отдельный проверенный архив и
  план, не изменяя запущенное приложение; `apply` проверяет закрытость
  Antigravity и контрольные суммы, после чего атомарно заменяет `app.asar`.
- **Управляемая цепочка резервных копий:** оригинальный `app.asar` сохраняется в
  каталог `openai-bridge-backup-<id>` вместе с `receipt.json` и SHA-256. Валидация
  отклоняет повреждённые или несовпадающие копии; `pruneBackups` безопасно
  удаляет только старые управляемые копии (по умолчанию сохраняются 3).
- **Восстановление и проверка:** `restore` (в том числе с выбором конкретного
  `backupId` из цепочки) возвращает только совпадающий проверенный оригинал при
  закрытом Antigravity; `verify` проверяет целостность установленного архива и
  цепочки бэкапов.
- **Устойчивость к блокировкам Windows:** `retryLock` выполняет повторы с
  экспоненциальным backoff при `EBUSY`, `EPERM`, `EACCES` и формирует понятную
  ошибку с инструкцией полностью закрыть Antigravity, включая трей;
  `cleanupStaleTemps` удаляет устаревшие временные файлы в ресурсах, бэкапах и
  staging.
- **Watchdog автообновления (`integration-watchdog.cjs`):** необязательный
  фоновый наблюдатель (по умолчанию выключен, включается переключателем
  **Integration auto-update (watchdog)** в разделе Installation). Периодически
  (по умолчанию каждые 15 с) проверяет состояние интеграции; при обнаружении
  `replaced` или `upgradable` откладывает действие, пока Antigravity запущен, и
  безопасно переприменяет проверенную интеграцию через `patcher.reapply`, как
  только приложение закрыто. Watchdog никогда не завершает Antigravity сам,
  соблюдает backoff после ошибок блокировки и отправляет в UI дедуплицированные
  события без передачи чувствительных деталей.

## Диагностика и безопасность

**API diagnostics** требуют подтверждения и используют сохранённую модель.
Text и Tools делают по одному запросу; Sequence проверяет текст и двухходовый
обмен tool call/result/final answer — **до 3 оплачиваемых запросов**, до 90 секунд
на запуск. Единственный тестовый инструмент — проверенное числовое echo; он не
читает файлы, не выполняет shell-команды и не обращается в сеть. Проверки
останавливаются при первой ошибке, без retry и protocol/route fallback.

**Sign-in diagnostics / doctor** — отдельная локальная проверка только на чтение:
классифицирует признаки в свежем хвосте журнала, наличие сетевых настроек и
извлекает проверенный OAuth verification URL (если он присутствовал). Она не
выполняет вход, не контактирует с OAuth/API, не читает и не удаляет
Google-токены/cookie и не доказывает, что любой сбой входа исправлен.

**Local compatibility audit** проверяет известную структуру/версию и признаки
внешней конфигурации. Не меняет сторонние патчи и не заменяет все функции
сторонних приложений.

### Примечания по безопасности

- **Хранение секретов:** API-ключи и custom headers шифруются **Windows
  CurrentUser DPAPI**; для чтения нужен тот же пользователь Windows. Обычная
  копия локальной конфигурации всё равно считается приватной. Нельзя
  публиковать её, ключи, key hints, tokenized URLs, журналы с приватным
  содержимым или скриншоты реальных профилей.
- **Маскировка секретов при экспорте и пресетах:** для обмена используйте
  **Export**, а не копирование конфигурации. Экспорт, импорт и пользовательские
  пресеты содержат только разрешённые настройки, без API keys, custom headers,
  credentials, key hints и локальных ID; пароли upstream-прокси маскируются
  (`***@`); неизвестные/потенциально секретные URL-paths отклоняются. Импорт
  повторно проверяет данные, создаёт **новые** профили с пустыми ключами и не
  заменяет существующие. Публичное имя/URL/model ID всё ещё могут раскрывать
  вашу инфраструктуру — проверьте файл сами перед отправкой.
- **Локальный биндинг и изоляция:** локальный CONNECT прокси и встроенные релеи
  слушают только loopback (`127.0.0.1`), не являются открытыми forward proxy и не
  принимают произвольные внешние подключения. Окно Electron работает с
  `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, строгим CSP
  и проверкой отправителя/фрейма IPC-вызовов. Релей не следует redirect и не
  показывает tokenized loopback URL и учётные данные в отчётах.
- **Границы возможностей:** не отключайте проверки подписи, прав, TLS или
  целостности; не используйте мост для обхода отказов провайдера, региональных
  ограничений или квот.

## English essentials

This is the **unofficial seidk3k 0.2.2 fork**, based on xroneyaa's MIT project,
not a Google product. It targets Antigravity **App 2.39.0 / 2.41.1 on Windows x64**,
not the older IDE. The UI supports Russian and English with a dark
Material 3-inspired layout.

- Add an authorized OpenAI-compatible provider, exact model ID and your API key.
  Google models keep their original sign-in/plan; custom API usage is billed
  separately. Verify all provider limits and capabilities yourself.
- Presets, reusable settings-only custom presets, Smart setup preview and
  Provider default / Fast / Balanced / Deep modes are local proposals and working
  budgets, not discovered limits or capability guarantees.
- Optional per-profile **OpenCode compatibility profile** (`spoofOpenCode`, off by
  default) sends `User-Agent: opencode/2.5.1`; enable only when permitted by the
  provider. Optional `normalizeCompatState` normalizes client compatibility state
  and maps HTTP 400/403 location-restriction responses to fixed localized errors
  without bypassing access checks.
- Sign-in diagnostics extract and validate a Google HTTPS OAuth verification URL
  from the local log, save it to `oauth-validation-url.json`, and let you copy or
  open it in the browser yourself.
- Local loopback **HTTP/HTTPS CONNECT proxy** (`127.0.0.1:53129` with fallback
  ports and `proxy_port` slot file), configurable upstream HTTP/HTTPS proxy
  (credentials redacted as `***@`), optional `connectTarget` mapping and a TCP
  probing/ranking **DNS router** with custom upstream DNS servers.
- The integration patcher maintains a SHA-256-verified backup chain with pruning,
  stale-temp cleanup and Windows lock retries (`EBUSY`/`EPERM`/`EACCES`).
  Recognized 0.1.0–0.1.8 runtimes can be upgraded directly after validation; Restore
  selects only matching verified backups. The optional background **watchdog**
  (off by default) watches for Antigravity updates and safely reapplies the
  integration once Antigravity is closed; it never closes Antigravity itself.
- API diagnostics require consent, make at most three potentially billable calls
  and only use a numeric echo tool—never shell commands. They stop on the first
  failure with no retry, generation replay or failover after **401/403/429**.
- Security: credentials/custom headers use Windows CurrentUser DPAPI; exports,
  imports and custom presets omit keys, headers, hints and local IDs; local
  proxies/relays bind to loopback only; the Electron renderer runs isolated with
  strict CSP and IPC sender/frame validation.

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

Результат помещается в локальный каталог `release/` (`dist/`, `release/`, `out/`,
`node_modules/` и `.exe` исключены из git в `.gitignore`). Portable EXE
`Antigravity-OpenAI-Bridge-0.2.2-local-windows-x64.exe` не требует Node.js на
машине пользователя; он **не подписан**. Сверяйте SHA-256 с доверенной копией
контрольных сумм; checksum подтверждает совпадение байтов, а не доверие к автору.
Эти команды ничего не публикуют в GitHub Releases. Source ZIP собирается по
allowlist и не включает пользовательские профили, runtime secrets, установленные
архивы Google, исполняемые сборки или скачанные toolchains.

### Architecture / Структура

- **Desktop (`src/desktop/`):** Electron manager, RU/EN strings, локальный IPC,
  редактор профилей, диагностика, управление интеграцией и watchdog.
- **Core (`src/core/`):** профили/DPAPI (`config.cjs`, `credentials.cjs`),
  пресеты (`presets.cjs`), smart setup (`smart-setup.cjs`), экспорт/импорт
  (`transfer.cjs`), протокол и релей (`protocol.cjs`, `relay.cjs`,
  `relay-manager.cjs`, `responses-adapter.cjs`), транспорт и маршрутизация
  (`transport.cjs`, `router.cjs`, `system-proxy.cjs`), совместимость и OAuth URL
  (`compat-errors.cjs`, `oauth-url.cjs`, `login-doctor.cjs`,
  `compatibility.cjs`), локальный прокси и DNS (`local-proxy.cjs`,
  `upstream-proxy.cjs`, `dns-router.cjs`), патчер и watchdog (`patcher.cjs`,
  `asar.cjs`, `archive-fs.cjs`, `integration-watchdog.cjs`).
- **Runtime (`src/runtime/`):** точка входа, загружаемая внутри локально
  установленного Antigravity.
- **Tests (`test/`):** локальные HTTP/SSE, архивные, DNS/прокси и UI fixture-тесты
  с синтетическими учётными данными.

Для отчёта об ошибке укажите версию моста/Antigravity, API mode, категорию ошибки
и минимальный синтетический пример. Удалите ключи, private URLs, заголовки,
тексты запросов и личные пути. Перед PR запустите `npm run check` и `npm test`;
реальную ручную сессию отмечайте отдельно, не выводите её успех из fixture-тестов.

## License and acknowledgements

[MIT license](LICENSE), original copyright **2026 xroneyaa**.
Fork changes: **seidk3k**. See [NOTICE.md](NOTICE.md) for provenance and independent
interoperability references. No Google Antigravity binaries, Google account
credentials or provider keys are distributed in the source archive. Google,
Antigravity and OpenAI are trademarks of their respective owners; this fork is
not endorsed by them or by the upstream author.
