/**
 * Client half of dsh-yandex-wiki.
 *
 * Registers one Settings page under Settings → Plugins. The page has two tabs —
 * Connection (the Yandex OAuth wizard) and Article prompt — and a navigation
 * icon in the settings sidebar. The token goes to the profile credential store;
 * the non-secret ClientID, organization id, and article prompt stay in the
 * plugin configuration. It uses only the client React surface and receives the
 * credential and settings remote namespaces through `ctx.inject`.
 */

window.__ModuleLoader__.load({
  id: 'dsh-yandex-wiki',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const useState = React.useState;
    const useEffect = React.useEffect;
    const useRef = React.useRef;

    /** Credential reference the Host plugin resolves on every call. */
    const REFERENCE = 'YANDEX_WIKI_TOKEN';
    /** Package name of the plugin: shown first on its settings page and used as the section id. */
    const PLUGIN_ID = 'dsh-yandex-wiki';
    /** Locale namespace owned by this plugin. */
    const NAMESPACE = PLUGIN_ID;
    /** Profile entry id used by the settings service when discovery fails. */
    const FALLBACK_SETTINGS_NAMESPACE = 'dsh-yandex-wiki';

    const LINKS = {
      applications: 'https://oauth.yandex.ru',
      authorize: 'https://oauth.yandex.ru/authorize',
      access: 'https://yandex.ru/support/wiki/ru/api-ref/access',
      orgs: 'https://tracker.yandex.ru/admin/orgs',
    };

    const DICTIONARIES = {
      en: {
        title: 'Yandex Wiki',
        intro:
          'Tools for Yandex Wiki pages. The OAuth token is stored in the profile credential store and never written to configuration files.',
        setupHeading: 'Authorization',
        setupHint: 'Three steps: create an OAuth application, get a token, and save it here.',
        step1: 'At oauth.yandex.ru create an application of the kind "For API access or debugging" and add the permissions wiki:read and wiki:write.',
        step2: 'Copy the application ClientID into the field below, then open the authorize link and copy the token Yandex prints on the page.',
        step3: 'Paste the token and the organization id, then save. The organization id is the "identifier" field at Tracker → Administration → Organizations.',
        openApplications: 'Open oauth.yandex.ru',
        openAuthorize: 'Open the authorize link',
        openAccess: 'API access documentation',
        openOrgs: 'Find the organization id',
        clientIdLabel: 'OAuth application ClientID',
        clientIdPlaceholder: 'Application ClientID from oauth.yandex.ru',
        orgIdLabel: 'Organization id (X-Org-Id)',
        orgIdPlaceholder: 'Organization identifier, for example 1234567890',
        tokenLabel: 'OAuth token',
        tokenPlaceholder: 'Token printed by oauth.yandex.ru',
        show: 'Show',
        hide: 'Hide',
        save: 'Save and connect',
        saving: 'Saving…',
        saved: 'Saved. Now check the connection: send wiki_status in the chat or ask the agent to verify it.',
        configured: 'Token stored',
        sourceProfile: 'stored in the profile',
        sourceEnvironment: 'read from the environment',
        masked: 'Stored value',
        replace: 'Replace token',
        cancelReplace: 'Cancel',
        clear: 'Disconnect',
        confirmClear: 'Confirm disconnect',
        cleared: 'Token removed',
        clearHint: 'Disconnecting removes the stored token; the Wiki tools stop working until a new token is saved.',
        security: 'The value is sent once to the Host process, stored by the credential service, and never shown again.',
        checkHeading: 'Verify the connection',
        checkHint:
          'Send wiki_status in the chat, or ask the agent to check the Yandex Wiki connection. The answer shows the signed-in user and organization.',
        unavailable:
          'The credential service is not available in this profile, so the token cannot be stored here. Set the YANDEX_WIKI_TOKEN environment variable instead.',
        settingsUnavailable:
          'Plugin settings cannot be edited here. Put clientId and orgId into the plugin configuration in cordis.patch.yml.',
        settingsWarning: 'Plugin settings were not saved:',
        loadError: 'Could not read the credential state',
        retry: 'Retry',
        tokenTooShort: 'The token looks too short; Yandex tokens are longer than 20 characters.',
        clientIdInvalid: 'The ClientID may contain only letters, digits, dots, dashes, and underscores.',
        orgIdInvalid: 'The organization id may contain only letters, digits, dots, dashes, and underscores.',
        linkUnavailable: 'Enter the ClientID to build the authorize link.',
        clientIdMissing: 'No ClientID saved yet: the authorize link and the agent setup hint need it.',
        credentialReference: 'Credential reference',
        configuredSince: 'Source',
        tabsLabel: 'Yandex Wiki settings sections',
        tabConnection: 'Connection',
        tabArticle: 'Article prompt',
        articleHeading: 'Article prompt',
        articleHint:
          'Rules the agent follows when writing or editing Yandex Wiki articles. The text never sits in the system prompt: the agent reads it only when it starts writing. Changes apply immediately, no restart.',
        articlePlaceholder: 'For example: write in plain language; start with a one-paragraph summary; tag code blocks with a language…',
        articleSave: 'Save prompt',
        articleSaving: 'Saving…',
        articleSaved: 'Prompt saved. The agent will read it when it starts writing.',
        articleCleared: 'Prompt cleared — the agent falls back to the general guidance.',
        articleClearDraft: 'Clear field',
        articleTooLong: 'The prompt is longer than 8000 characters.',
        articleUnavailable: 'Plugin settings are unavailable here; the prompt cannot be saved.',
        readOnly: 'This profile is read-only; the token cannot be saved here.',
      },
      ru: {
        title: 'Яндекс Вики',
        intro:
          'Инструменты для страниц Яндекс Вики. OAuth-токен хранится в хранилище профиля и не попадает в файлы конфигурации.',
        setupHeading: 'Авторизация',
        setupHint: 'Три шага: создать OAuth-приложение, получить токен и сохранить его здесь.',
        step1: 'На oauth.yandex.ru создайте приложение «Для доступа к API или отладки» и добавьте разрешения wiki:read и wiki:write.',
        step2: 'Скопируйте ClientID приложения в поле ниже, откройте ссылку авторизации и скопируйте токен, который Яндекс покажет на странице.',
        step3: 'Вставьте токен и идентификатор организации, затем сохраните. Идентификатор организации — поле «идентификатор» в Трекере: Администрирование → Организации.',
        openApplications: 'Открыть oauth.yandex.ru',
        openAuthorize: 'Открыть ссылку авторизации',
        openAccess: 'Документация по доступу к API',
        openOrgs: 'Где взять идентификатор организации',
        clientIdLabel: 'ClientID OAuth-приложения',
        clientIdPlaceholder: 'ClientID приложения с oauth.yandex.ru',
        orgIdLabel: 'Идентификатор организации (X-Org-Id)',
        orgIdPlaceholder: 'Идентификатор организации, например 1234567890',
        tokenLabel: 'OAuth-токен',
        tokenPlaceholder: 'Токен, который показал oauth.yandex.ru',
        show: 'Показать',
        hide: 'Скрыть',
        save: 'Сохранить и подключить',
        saving: 'Сохраняем…',
        saved: 'Сохранено. Теперь проверьте подключение: отправьте в чат wiki_status или попросите агента это сделать.',
        configured: 'Токен сохранён',
        sourceProfile: 'хранится в профиле',
        sourceEnvironment: 'взят из переменной окружения',
        masked: 'Сохранённое значение',
        replace: 'Заменить токен',
        cancelReplace: 'Отмена',
        clear: 'Отключить',
        confirmClear: 'Подтвердить отключение',
        cleared: 'Токен удалён',
        clearHint: 'При отключении сохранённый токен удаляется, и инструменты Вики перестают работать до сохранения нового.',
        security: 'Значение один раз передаётся процессу Host, сохраняется службой учётных данных и больше не показывается.',
        checkHeading: 'Проверка подключения',
        checkHint:
          'Отправьте в чат wiki_status или попросите агента проверить подключение к Яндекс Вики. В ответе будет видно пользователя и организацию.',
        unavailable:
          'В этом профиле недоступна служба учётных данных, поэтому токен здесь не сохранить. Задайте переменную окружения YANDEX_WIKI_TOKEN.',
        settingsUnavailable:
          'Настройки плагина здесь недоступны. Укажите clientId и orgId в конфигурации плагина в cordis.patch.yml.',
        settingsWarning: 'Настройки плагина не сохранились:',
        loadError: 'Не удалось прочитать состояние учётных данных',
        retry: 'Повторить',
        tokenTooShort: 'Токен слишком короткий: токены Яндекса длиннее 20 символов.',
        clientIdInvalid: 'В ClientID допустимы только буквы, цифры, точка, дефис и подчёркивание.',
        orgIdInvalid: 'В идентификаторе организации допустимы только буквы, цифры, точка, дефис и подчёркивание.',
        linkUnavailable: 'Укажите ClientID, чтобы собрать ссылку авторизации.',
        clientIdMissing: 'ClientID пока не сохранён: без него не собрать ссылку авторизации и подсказку для агента.',
        credentialReference: 'Ссылка на учётные данные',
        configuredSince: 'Источник',
        tabsLabel: 'Разделы настроек Яндекс Вики',
        tabConnection: 'Подключение',
        tabArticle: 'Промпт для статей',
        articleHeading: 'Промпт для статей',
        articleHint:
          'Правила, которым агент следует при написании и правке статей Яндекс Вики. В системный промпт текст не попадает: агент читает его только когда садится писать. Изменения применяются сразу, без перезапуска.',
        articlePlaceholder: 'Например: пиши простым языком; начинай с абзаца-резюме; у блоков кода указывай язык…',
        articleSave: 'Сохранить промпт',
        articleSaving: 'Сохраняем…',
        articleSaved: 'Промпт сохранён. Агент прочитает его, когда начнёт писать.',
        articleCleared: 'Промпт очищен — агент снова пишет по общим правилам.',
        articleClearDraft: 'Очистить поле',
        articleTooLong: 'Промпт длиннее 8000 символов.',
        articleUnavailable: 'Настройки плагина здесь недоступны: сохранить промпт нельзя.',
        readOnly: 'Профиль доступен только для чтения: сохранить токен здесь нельзя.',
      },
    };

    const STYLES = `
      .dsh-wiki-section { display: flex; flex-direction: column; gap: 16px; color: var(--dsw-alias-label-primary); font-size: 13px; }
      .dsh-wiki-card { display: flex; flex-direction: column; gap: 12px; padding: 16px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
      .dsh-wiki-stack { display: flex; flex-direction: column; gap: 12px; }
      .dsh-wiki-details { display: flex; flex-direction: column; gap: 4px; }
      .dsh-wiki-heading { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 14px; font-weight: 600; }
      .dsh-wiki-muted { margin: 0; color: var(--dsw-alias-label-secondary); line-height: 1.5; }
      .dsh-wiki-plugin-id { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.4; }
      .dsh-wiki-section[data-stretched="true"] { min-height: 100%; }
      .dsh-wiki-section[data-stretched="true"] .dsh-wiki-plugin-id { order: 99; margin-top: auto; align-self: flex-end; text-align: right; }
      .dsh-wiki-steps { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 8px; line-height: 1.5; }
      .dsh-wiki-field { display: flex; flex-direction: column; gap: 6px; }
      .dsh-wiki-label { font-weight: 500; }
      .dsh-wiki-input { box-sizing: border-box; width: 100%; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; }
      .dsh-wiki-input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
      .dsh-wiki-textarea { min-height: 130px; resize: vertical; line-height: 1.5; font: inherit; }
      .dsh-wiki-tabs { display: flex; align-items: flex-end; gap: 24px; margin-top: 2px; border-bottom: 1px solid var(--dsw-alias-border-l2); }
      .dsh-wiki-tab { position: relative; padding: 7px 1px 9px; border: 0; background: 0 0; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 13px; line-height: 20px; cursor: pointer; }
      .dsh-wiki-tab:hover, .dsh-wiki-tab[data-active="true"] { color: var(--dsw-alias-label-primary); }
      .dsh-wiki-tab[data-active="true"]:after, .dsh-wiki-tab:focus-visible:after { content: ""; position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; border-radius: 2px 2px 0 0; background: var(--dsw-alias-label-primary); }
      .dsh-wiki-tab:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; border-radius: 2px; color: var(--dsw-alias-label-primary); }
      .dsh-wiki-panel { min-width: 0; padding-top: 4px; }
      .dsh-wiki-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .dsh-wiki-button { display: inline-flex; align-items: center; justify-content: center; min-height: 34px; padding: 0 14px; border-radius: 8px; font: inherit; line-height: 1.2; white-space: nowrap; cursor: pointer; text-decoration: none; }
      .dsh-wiki-button:disabled { opacity: 0.55; cursor: default; }
      .dsh-wiki-primary { border: 1px solid var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); font-weight: 600; }
      .dsh-wiki-secondary { border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-primary); }
      .dsh-wiki-danger { border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-state-error-primary); }
      .dsh-wiki-link { color: var(--dsw-alias-brand-primary); text-decoration: none; }
      .dsh-wiki-link:hover { text-decoration: underline; }
      .dsh-wiki-status { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .dsh-wiki-badge { padding: 2px 8px; border-radius: 999px; background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 16%, transparent); color: var(--dsw-alias-state-success-primary); font-size: 12px; }
      .dsh-wiki-error { margin: 0; color: var(--dsw-alias-state-error-primary); line-height: 1.5; }
      .dsh-wiki-notice { margin: 0; color: var(--dsw-alias-state-success-primary); }
      .dsh-wiki-code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--dsw-alias-label-secondary); }
    `;

    const CLIENT_ID_PATTERN = /^[A-Za-z0-9._-]{4,128}$/;
    const ORG_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
    /** Longest article prompt the settings page accepts, in characters. */
    const ARTICLE_PROMPT_LIMIT = 8000;

    /** Tabs of the settings page, in display order. */
    const TABS = [
      { id: 'connection', label: 'tabConnection' },
      { id: 'article', label: 'tabArticle' },
    ];

    /**
     * The plugin logo for the settings sidebar. A data URL keeps it in the
     * client half with no request — the same shape the routerai settings icon
     * uses. The data URL is produced from icon.svg verbatim; a test compares
     * the decoded bytes with the file so the two cannot drift.
     */
    const SETTINGS_ICON = "data:image/svg+xml,%3C%3Fxml%20version%3D%221.0%22%20encoding%3D%22UTF-8%22%3F%3E%0A%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22434.29%22%20height%3D%22383.07%22%20viewBox%3D%220%200%20434.29%20383.07%22%20role%3D%22img%22%20aria-label%3D%22Yandex%20Wiki%22%3E%0A%20%20%3Cg%20transform%3D%22translate(43.429%2038.307)%20scale(0.8)%22%3E%0A%20%20%20%20%3Cg%20fill%3D%22%235686fe%22%20stroke%3D%22%235686fe%22%20stroke-width%3D%228%22%20stroke-miterlimit%3D%2210%22%3E%0A%20%20%20%20%20%20%3Cpath%20d%3D%22m193.78%2C374.83l-153.81-84.8C7.82%2C273.58%2C4%2C235.72%2C4%2C235.72V28.16s2.67-13.33%2C12-19.55c9.34-6.22%2C24.89%2C0%2C24.89%2C0l102.67%2C63.11V30.39c0-4.22%2C0-12.38%2C8.45-20.63%2C6.27-6.12%2C18.77-6.25%2C25.25-2.17l95.63%2C55.24s7.56%2C5.33%2C12%2C12.45c4.45%2C7.11%2C3.11%2C10.22%2C3.11%2C10.22l.19%2C233.33s-2.58%2C31.51-28.63%2C48.89c-25.67%2C17.12-59.54%2C10.78-65.78%2C7.11Z%22%2F%3E%0A%20%20%20%20%20%20%3Cpath%20d%3D%22m335.88%2C374.83l-153.81-84.8c-32.15-16.45-35.97-54.31-35.97-54.31V28.16s2.67-13.33%2C12-19.55c9.34-6.22%2C24.89%2C0%2C24.89%2C0l102.67%2C63.11V30.39c0-4.22%2C0-12.38%2C8.45-20.63%2C6.27-6.12%2C18.77-6.25%2C25.25-2.17l95.63%2C55.24s7.56%2C5.33%2C12%2C12.45c4.45%2C7.11%2C3.11%2C10.22%2C3.11%2C10.22l.19%2C233.33s-2.58%2C31.51-28.63%2C48.89c-25.67%2C17.12-59.54%2C10.78-65.78%2C7.11Z%22%2F%3E%0A%20%20%20%20%3C%2Fg%3E%0A%20%20%20%20%3Cg%20fill%3D%22%23fff%22%20stroke%3D%22%235686fe%22%20stroke-width%3D%228%22%20stroke-miterlimit%3D%2210%22%3E%0A%20%20%20%20%20%20%3Cpath%20d%3D%22m143.56%2C70.65L40.89%2C7.53c-6.61-3.96-20.03-5.71-28.28.8-6.33%2C5-8.61%2C13.33-8.61%2C18.75v207.56s6.22%2C61.78%2C69.78%2C61.78%2C69.78-61.78%2C69.78-61.78V70.65Z%22%2F%3E%0A%20%20%20%20%20%20%3Cpath%20d%3D%22m285.65%2C70.65L182.98%2C7.53c-6.61-3.96-20.03-5.71-28.28.8-6.33%2C5-8.61%2C13.33-8.61%2C18.75v207.56s6.22%2C61.78%2C69.78%2C61.78%2C69.78-61.78%2C69.78-61.78V70.65Z%22%2F%3E%0A%20%20%20%20%3C%2Fg%3E%0A%20%20%3C%2Fg%3E%0A%3C%2Fsvg%3E%0A";

    /**
     * Unwrap a client-side RemoteResult (`{ ok, value }` or `{ ok: false, error }`).
     * A namespace remote answers in this envelope; reading it as a plain value
     * silently loses every field, so every remote call goes through here.
     * @param {any} result remote call result
     * @returns {any} the payload
     */
    const unwrap = (result) => {
      if (result !== null && typeof result === 'object' && typeof result.ok === 'boolean') {
        if (result.ok !== true) {
          const failure = result.error;
          throw new Error(typeof failure?.message === 'string' ? failure.message : 'Remote call failed');
        }
        return result.value;
      }
      return result;
    };

    /**
     * Normalize one settings namespace view: tolerate a JSON-string value or an
     * extra `{ value }` envelope on the wire.
     * @param {any} entry namespace view
     * @returns {Record<string, any> | undefined} plain value
     */
    const entryValue = (entry) => {
      let value = entry?.value;
      if (typeof value === 'string') {
        try {
          value = JSON.parse(value);
        } catch {
          return undefined;
        }
      }
      if (value !== null && typeof value === 'object' && value.value !== null && typeof value.value === 'object') {
        value = value.value;
      }
      return value !== null && typeof value === 'object' ? value : undefined;
    };

    /**
     * List namespace views from a describe() payload, whether it arrives as an
     * array or wrapped in a `namespaces` object.
     * @param {any} described describe() payload
     * @returns {any[]} namespace views
     */
    const namespaceList = (described) =>
      Array.isArray(described)
        ? described
        : Array.isArray(described?.namespaces)
          ? described.namespaces
          : described?.namespaces !== null && typeof described?.namespaces === 'object'
            ? Object.values(described.namespaces)
            : [];

    /**
     * Settings page: authorization wizard and connection state.
     * @param {{credentials?: any, settings?: any, t: (key: string) => string}} props injected slot props
     * @returns {any} React element
     */
    function WikiSettings(props) {
      const t = typeof props?.t === 'function' ? props.t : (key) => key;
      const credentials = props?.credentials;
      const settings = props?.settings;

      const [state, setState] = useState({ status: 'loading' });
      const [clientId, setClientId] = useState('');
      const [storedClientId, setStoredClientId] = useState('');
      const [orgId, setOrgId] = useState('');
      const [storedOrgId, setStoredOrgId] = useState('');
      const [namespace, setNamespace] = useState({ ns: FALLBACK_SETTINGS_NAMESPACE, revision: undefined });
      const [token, setToken] = useState('');
      const [tokenVisible, setTokenVisible] = useState(false);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const [notice, setNotice] = useState('');
      const [replaceOpen, setReplaceOpen] = useState(false);
      const [clearConfirm, setClearConfirm] = useState(false);
      const [articlePrompt, setArticlePrompt] = useState('');
      const [activeTab, setActiveTab] = useState('connection');
      const tabRefs = useRef([]);
      const [stretched, setStretched] = useState(false);
      const rootRef = useRef(null);
      const [promptBusy, setPromptBusy] = useState(false);
      const [promptError, setPromptError] = useState('');
      const [promptNotice, setPromptNotice] = useState('');

      const loadToken = async () => {
        if (credentials === undefined) {
          setState({ status: 'unavailable' });
          return;
        }
        try {
          const described = unwrap(await credentials.describe([REFERENCE]));
          const info = described?.[REFERENCE] ?? {};
          setState({
            status: 'ready',
            configured: info.configured === true,
            source: typeof info.source === 'string' ? info.source : undefined,
            masked: typeof info.masked === 'string' ? info.masked : undefined,
            writable: info.writable !== false,
          });
          if (info.configured !== true) setReplaceOpen(true);
        } catch (cause) {
          setState({ status: 'error', message: cause instanceof Error ? cause.message : String(cause) });
        }
      };

      /**
       * Read the plugin settings form: the OAuth ClientID and the organization
       * id, both non-secret values the wizard writes back. A settings write
       * reloads the entry, so describe() can miss it for a moment; retry and
       * never clear the fields the user just saved.
       */
      const loadSettings = async () => {
        if (settings === undefined || typeof settings.describe !== 'function') return;
        for (let attempt = 0; attempt < 4; attempt += 1) {
          try {
            const list = namespaceList(unwrap(await settings.describe()));
            const candidates = list.filter((entry) => entry !== null && typeof entry === 'object' && entryValue(entry) !== undefined);
            const found =
              candidates.find((entry) => {
                const value = entryValue(entry);
                return (
                  Object.prototype.hasOwnProperty.call(value ?? {}, 'orgId') ||
                  Object.prototype.hasOwnProperty.call(value ?? {}, 'tokenEnv')
                );
              }) ?? candidates.find((entry) => String(entry.ns ?? '').toLowerCase().includes('wiki'));
            if (found === undefined) {
              if (attempt < 3) {
                await new Promise((resolve) => setTimeout(resolve, 120 * (attempt + 1)));
                continue;
              }
              return;
            }
            const value = entryValue(found) ?? {};
            setNamespace({ ns: String(found.ns), revision: found.revision });
            const nextClientId = typeof value.clientId === 'string' ? value.clientId : '';
            const nextOrgId = typeof value.orgId === 'string' ? value.orgId : '';
            setClientId(nextClientId);
            setStoredClientId(nextClientId);
            setOrgId(nextOrgId);
            setStoredOrgId(nextOrgId);
            setArticlePrompt(typeof value.articlePrompt === 'string' ? value.articlePrompt : '');
            return;
          } catch (cause) {
            if (attempt < 3) {
              await new Promise((resolve) => setTimeout(resolve, 120 * (attempt + 1)));
              continue;
            }
            setError(cause instanceof Error ? cause.message : String(cause));
            return;
          }
        }
      };

      useEffect(() => {
        void loadToken();
      }, [credentials]);

      useEffect(() => {
        void loadSettings();
      }, [settings]);

      useEffect(() => {
        const node = rootRef.current;
        if (node === null || typeof node.getBoundingClientRect !== 'function') return undefined;
        const measure = () => {
          const rect = node.getBoundingClientRect();
          const viewportWidth = typeof window === 'undefined' ? 0 : window.innerWidth || 0;
          if (viewportWidth <= 0 || rect.width <= 0) return;
          // Find the scroll area that hosts the page: the Settings dialog column or a page body.
          let area = node.parentElement;
          let areaWidth = 0;
          while (area !== null && area !== undefined) {
            const style = typeof getComputedStyle === 'function' ? getComputedStyle(area) : undefined;
            if (style !== undefined && (style.overflowY === 'auto' || style.overflowY === 'scroll') && area.clientWidth > 0) {
              areaWidth = area.clientWidth;
              break;
            }
            area = area.parentElement;
          }
          if (areaWidth <= 0) areaWidth = viewportWidth;
          // A bounded Settings dialog (824px shell with a 212px nav) keeps its scroll column well
          // under 70% of a wide window. A page — the narrow full-width Settings layout or the
          // Plugins page, whose column stretches up to its 960px cap — owns most of the window.
          // Under 75% of that area the column is compact again, so the identifier returns on top.
          const pageLevel = areaWidth >= viewportWidth * 0.7;
          setStretched(pageLevel && rect.width >= areaWidth * 0.75);
        };
        measure();
        window.addEventListener('resize', measure);
        if (typeof ResizeObserver !== 'function') {
          return () => window.removeEventListener('resize', measure);
        }
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        return () => {
          observer.disconnect();
          window.removeEventListener('resize', measure);
        };
      }, []);

      useEffect(() => {
        if (!clearConfirm) return undefined;
        const timer = setTimeout(() => setClearConfirm(false), 4000);
        return () => clearTimeout(timer);
      }, [clearConfirm]);

      const save = async (event) => {
        event.preventDefault();
        const tokenValue = token.trim();
        const clientValue = clientId.trim();
        const orgValue = orgId.trim();
        if (tokenValue.length < 20) {
          setError(t('tokenTooShort'));
          return;
        }
        if (clientValue.length > 0 && !CLIENT_ID_PATTERN.test(clientValue)) {
          setError(t('clientIdInvalid'));
          return;
        }
        if (orgValue.length > 0 && !ORG_ID_PATTERN.test(orgValue)) {
          setError(t('orgIdInvalid'));
          return;
        }
        setBusy(true);
        setError('');
        setNotice('');
        let settingsWarning = '';
        try {
          if (settings !== undefined && typeof settings.update === 'function') {
            const patch = {};
            if (clientValue !== storedClientId) patch.clientId = clientValue;
            if (orgValue !== storedOrgId) patch.orgId = orgValue;
            if (Object.keys(patch).length > 0) {
              // The settings namespace is the profile entry id, which a bundle
              // install prefixes with `include:`; try the discovered id first
              // and fall back to the plain patch id.
              const candidates = [namespace.ns, `include:${FALLBACK_SETTINGS_NAMESPACE}`, FALLBACK_SETTINGS_NAMESPACE].filter(
                (value, index, all) => typeof value === 'string' && value.length > 0 && all.indexOf(value) === index,
              );
              let written = false;
              let lastError = '';
              for (const candidate of candidates) {
                try {
                  unwrap(
                    await settings.update(
                      candidate,
                      patch,
                      candidate === namespace.ns ? namespace.revision : undefined,
                    ),
                  );
                  setNamespace({ ns: candidate, revision: undefined });
                  written = true;
                  break;
                } catch (cause) {
                  lastError = cause instanceof Error ? cause.message : String(cause);
                }
              }
              if (written) {
                setStoredClientId(clientValue);
                setStoredOrgId(orgValue);
                await loadSettings();
              } else {
                // A rejected settings write must not cost the token: save the
                // secret anyway and report what still needs to be set by hand.
                settingsWarning = lastError;
              }
            }
          } else if (clientValue.length > 0 || orgValue.length > 0) {
            settingsWarning = t('settingsUnavailable');
          }
          if (credentials === undefined || typeof credentials.set !== 'function') throw new Error(t('unavailable'));
          unwrap(await credentials.set(REFERENCE, tokenValue));
          setToken('');
          setNotice(
            settingsWarning.length === 0 ? t('saved') : `${t('saved')} ${t('settingsWarning')} ${settingsWarning}`,
          );
          setReplaceOpen(false);
          await loadToken();
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
        } finally {
          setBusy(false);
        }
      };

      const clear = async () => {
        if (!clearConfirm) {
          setClearConfirm(true);
          return;
        }
        setClearConfirm(false);
        setBusy(true);
        setError('');
        setNotice('');
        try {
          unwrap(await credentials.unset(REFERENCE));
          setNotice(t('cleared'));
          setReplaceOpen(false);
          await loadToken();
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
        } finally {
          setBusy(false);
        }
      };

      /**
       * Persist the article prompt. The field is volatile: a write applies on
       * the next wiki_article_guidelines call, with no restart and no token
       * entry needed, so it has its own button.
       */
      const saveArticlePrompt = async () => {
        const value = articlePrompt.replace(/\s+$/, '');
        if (value.length > ARTICLE_PROMPT_LIMIT) {
          setPromptError(t('articleTooLong'));
          return;
        }
        if (settings === undefined || typeof settings.update !== 'function') {
          setPromptError(t('articleUnavailable'));
          return;
        }
        setPromptBusy(true);
        setPromptError('');
        setPromptNotice('');
        try {
          const candidates = [namespace.ns, `include:${FALLBACK_SETTINGS_NAMESPACE}`, FALLBACK_SETTINGS_NAMESPACE].filter(
            (candidate, index, all) => typeof candidate === 'string' && candidate.length > 0 && all.indexOf(candidate) === index,
          );
          let written = false;
          let lastError = '';
          for (const candidate of candidates) {
            try {
              unwrap(await settings.update(candidate, { articlePrompt: value }, candidate === namespace.ns ? namespace.revision : undefined));
              written = true;
              break;
            } catch (cause) {
              lastError = cause instanceof Error ? cause.message : String(cause);
            }
          }
          if (!written) throw new Error(lastError === '' ? 'settings update failed' : lastError);
          setArticlePrompt(value);
          setPromptNotice(value.length === 0 ? t('articleCleared') : t('articleSaved'));
          await loadSettings();
        } catch (cause) {
          setPromptError(cause instanceof Error ? cause.message : String(cause));
        } finally {
          setPromptBusy(false);
        }
      };

      const authorizeHref =
        clientId.trim().length > 0 && CLIENT_ID_PATTERN.test(clientId.trim())
          ? `${LINKS.authorize}?response_type=token&client_id=${encodeURIComponent(clientId.trim())}`
          : '';

      const configured = state.status === 'ready' && state.configured === true;
      const readOnly = state.status === 'ready' && state.writable === false;

      const statusBody =
        state.status === 'loading'
          ? h('p', { className: 'dsh-wiki-muted' }, '…')
          : state.status === 'unavailable'
            ? h('p', { className: 'dsh-wiki-error' }, t('unavailable'))
            : state.status === 'error'
              ? h(
                  'div',
                  { className: 'dsh-wiki-stack' },
                  h('p', { className: 'dsh-wiki-error' }, `${t('loadError')}: ${state.message ?? ''}`),
                  h(
                    'div',
                    { className: 'dsh-wiki-row' },
                    h('button', { type: 'button', className: 'dsh-wiki-button dsh-wiki-secondary', onClick: () => void loadToken() }, t('retry')),
                  ),
                )
              : h(
                  'div',
                  { className: 'dsh-wiki-stack' },
                  h(
                    'div',
                    { className: 'dsh-wiki-status' },
                    configured
                      ? h('span', { className: 'dsh-wiki-badge' }, t('configured'))
                      : h('span', { className: 'dsh-wiki-muted' }, t('setupHint')),
                    configured && state.source === 'environment' ? h('span', { className: 'dsh-wiki-muted' }, t('sourceEnvironment')) : null,
                    configured && state.source !== 'environment' ? h('span', { className: 'dsh-wiki-muted' }, t('sourceProfile')) : null,
                  ),
                  configured && typeof state.masked === 'string'
                    ? h('p', { className: 'dsh-wiki-muted' }, `${t('masked')}: ${state.masked}`)
                    : null,
                  configured && !replaceOpen
                    ? h(
                        'div',
                        { className: 'dsh-wiki-details' },
                        h(
                          'p',
                          { className: 'dsh-wiki-muted' },
                          `${t('clientIdLabel')}: ${storedClientId.length > 0 ? storedClientId : '—'}`,
                        ),
                        h(
                          'p',
                          { className: 'dsh-wiki-muted' },
                          `${t('orgIdLabel')}: ${storedOrgId.length > 0 ? storedOrgId : '—'}`,
                        ),
                      )
                    : null,
                  configured && !replaceOpen
                    ? h(
                        'div',
                        { className: 'dsh-wiki-row' },
                        h(
                          'button',
                          { type: 'button', className: 'dsh-wiki-button dsh-wiki-secondary', disabled: busy, onClick: () => setReplaceOpen(true) },
                          t('replace'),
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-wiki-button dsh-wiki-danger',
                            disabled: busy || readOnly,
                            onClick: () => void clear(),
                          },
                          clearConfirm ? t('confirmClear') : t('clear'),
                        ),
                      )
                    : null,
                  configured && !replaceOpen ? h('p', { className: 'dsh-wiki-muted' }, t('clearHint')) : null,
                  configured && !replaceOpen ? null : h(
                    'form',
                    { className: 'dsh-wiki-stack', onSubmit: (event) => void save(event) },
                    h(
                      'ol',
                      { className: 'dsh-wiki-steps' },
                      h('li', null, t('step1')),
                      h('li', null, t('step2')),
                      h('li', null, t('step3')),
                    ),
                    h(
                      'div',
                      { className: 'dsh-wiki-row' },
                      h('a', { className: 'dsh-wiki-button dsh-wiki-secondary', href: LINKS.applications, target: '_blank', rel: 'noreferrer noopener' }, t('openApplications')),
                      h('a', { className: 'dsh-wiki-button dsh-wiki-secondary', href: LINKS.access, target: '_blank', rel: 'noreferrer noopener' }, t('openAccess')),
                    ),
                    h(
                      'div',
                      { className: 'dsh-wiki-field' },
                      h('label', { className: 'dsh-wiki-label', htmlFor: 'dsh-wiki-client-id' }, t('clientIdLabel')),
                      h('input', {
                        id: 'dsh-wiki-client-id',
                        className: 'dsh-wiki-input',
                        type: 'text',
                        value: clientId,
                        placeholder: t('clientIdPlaceholder'),
                        autoComplete: 'off',
                        spellCheck: false,
                        onChange: (event) => setClientId(event.target.value),
                      }),
                    ),
                    h(
                      'div',
                      { className: 'dsh-wiki-row' },
                      authorizeHref.length > 0
                        ? h(
                            'a',
                            { className: 'dsh-wiki-button dsh-wiki-primary', href: authorizeHref, target: '_blank', rel: 'noreferrer noopener' },
                            t('openAuthorize'),
                          )
                        : h('button', { type: 'button', className: 'dsh-wiki-button dsh-wiki-secondary', disabled: true }, t('linkUnavailable')),
                    ),
                    h(
                      'div',
                      { className: 'dsh-wiki-field' },
                      h('label', { className: 'dsh-wiki-label', htmlFor: 'dsh-wiki-token' }, t('tokenLabel')),
                      h(
                        'div',
                        { className: 'dsh-wiki-row' },
                        h('input', {
                          id: 'dsh-wiki-token',
                          className: 'dsh-wiki-input',
                          style: { flex: '1 1 240px' },
                          type: tokenVisible ? 'text' : 'password',
                          value: token,
                          placeholder: t('tokenPlaceholder'),
                          autoComplete: 'off',
                          spellCheck: false,
                          onChange: (event) => setToken(event.target.value),
                        }),
                        h(
                          'button',
                          { type: 'button', className: 'dsh-wiki-button dsh-wiki-secondary', onClick: () => setTokenVisible((value) => !value) },
                          tokenVisible ? t('hide') : t('show'),
                        ),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'dsh-wiki-field' },
                      h('label', { className: 'dsh-wiki-label', htmlFor: 'dsh-wiki-org-id' }, t('orgIdLabel')),
                      h('input', {
                        id: 'dsh-wiki-org-id',
                        className: 'dsh-wiki-input',
                        type: 'text',
                        value: orgId,
                        placeholder: t('orgIdPlaceholder'),
                        autoComplete: 'off',
                        spellCheck: false,
                        onChange: (event) => setOrgId(event.target.value),
                      }),
                      h(
                        'p',
                        { className: 'dsh-wiki-muted' },
                        h('a', { className: 'dsh-wiki-link', href: LINKS.orgs, target: '_blank', rel: 'noreferrer noopener' }, t('openOrgs')),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'dsh-wiki-row' },
                      h(
                        'button',
                        { type: 'submit', className: 'dsh-wiki-button dsh-wiki-primary', disabled: busy || readOnly },
                        busy ? t('saving') : t('save'),
                      ),
                      configured
                        ? h(
                            'button',
                            { type: 'button', className: 'dsh-wiki-button dsh-wiki-secondary', disabled: busy, onClick: () => setReplaceOpen(false) },
                            t('cancelReplace'),
                          )
                        : null,
                    ),
                    h('p', { className: 'dsh-wiki-muted' }, t('security')),
                    readOnly ? h('p', { className: 'dsh-wiki-muted' }, t('readOnly')) : null,
                  ),
                  error.length > 0 ? h('p', { className: 'dsh-wiki-error' }, error) : null,
                  notice.length > 0 ? h('p', { className: 'dsh-wiki-notice' }, notice) : null,
                );

      const connectionPanel = h(
        'div',
        {
          id: 'dsh-wiki-panel-connection',
          role: 'tabpanel',
          'aria-labelledby': 'dsh-wiki-tab-connection',
          className: 'dsh-wiki-panel dsh-wiki-stack',
        },
        h(
          'div',
          { className: 'dsh-wiki-card' },
          h('h3', { className: 'dsh-wiki-heading' }, t('setupHeading')),
          statusBody,
        ),
        h(
          'div',
          { className: 'dsh-wiki-card' },
          h('h3', { className: 'dsh-wiki-heading' }, t('checkHeading')),
          h('p', { className: 'dsh-wiki-muted' }, t('checkHint')),
          h(
            'p',
            { className: 'dsh-wiki-muted' },
            `${t('credentialReference')}: `,
            h('span', { className: 'dsh-wiki-code' }, REFERENCE),
          ),
        ),
      );

      const articlePanel = h(
        'div',
        {
          id: 'dsh-wiki-panel-article',
          role: 'tabpanel',
          'aria-labelledby': 'dsh-wiki-tab-article',
          className: 'dsh-wiki-panel',
        },
        h(
          'div',
          { className: 'dsh-wiki-card' },
          h('h3', { className: 'dsh-wiki-heading' }, t('articleHeading')),
          h('p', { className: 'dsh-wiki-muted' }, t('articleHint')),
          h('textarea', {
            className: 'dsh-wiki-input dsh-wiki-textarea',
            rows: 8,
            value: articlePrompt,
            placeholder: t('articlePlaceholder'),
            spellCheck: true,
            'aria-label': t('articleHeading'),
            onChange: (event) => setArticlePrompt(event.target.value),
          }),
          h('p', { className: 'dsh-wiki-muted' }, `${articlePrompt.length} / ${ARTICLE_PROMPT_LIMIT}`),
          h(
            'div',
            { className: 'dsh-wiki-row' },
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-wiki-button dsh-wiki-primary',
                disabled: promptBusy,
                onClick: () => void saveArticlePrompt(),
              },
              promptBusy ? t('articleSaving') : t('articleSave'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-wiki-button dsh-wiki-secondary',
                disabled: promptBusy || articlePrompt.length === 0,
                onClick: () => setArticlePrompt(''),
              },
              t('articleClearDraft'),
            ),
          ),
          promptError.length > 0 ? h('p', { className: 'dsh-wiki-error' }, promptError) : null,
          promptNotice.length > 0 ? h('p', { className: 'dsh-wiki-notice' }, promptNotice) : null,
        ),
      );

      return h(
        'div',
        {
          className: 'dsh-wiki-section',
          ref: rootRef,
          'data-stretched': stretched ? 'true' : 'false',
          'data-plugin-settings-root': PLUGIN_ID,
        },
        h('style', null, STYLES),
        // The identifier stays first in DOM order; the CSS moves it to the bottom right when the
        // page stretches to the window (rule UI-9).
        h('p', { className: 'dsh-wiki-plugin-id' }, PLUGIN_ID),
        h('p', { className: 'dsh-wiki-muted' }, t('intro')),
        h(
          'div',
          { className: 'dsh-wiki-tabs', role: 'tablist', 'aria-label': t('tabsLabel') },
          TABS.map((tab, index) => {
            const selected = tab.id === activeTab;
            return h(
              'button',
              {
                key: tab.id,
                ref: (element) => {
                  tabRefs.current[index] = element;
                },
                id: `dsh-wiki-tab-${tab.id}`,
                type: 'button',
                role: 'tab',
                className: 'dsh-wiki-tab',
                'aria-selected': selected,
                'aria-controls': `dsh-wiki-panel-${tab.id}`,
                'data-active': selected ? 'true' : undefined,
                tabIndex: selected ? 0 : -1,
                onClick: () => setActiveTab(tab.id),
                onKeyDown: (event) => {
                  let nextIndex;
                  switch (event.key) {
                    case 'ArrowRight':
                      nextIndex = (index + 1) % TABS.length;
                      break;
                    case 'ArrowLeft':
                      nextIndex = (index - 1 + TABS.length) % TABS.length;
                      break;
                    case 'Home':
                      nextIndex = 0;
                      break;
                    case 'End':
                      nextIndex = TABS.length - 1;
                      break;
                    default:
                      return;
                  }
                  event.preventDefault();
                  setActiveTab(TABS[nextIndex].id);
                  tabRefs.current[nextIndex]?.focus();
                },
              },
              t(tab.label),
            );
          }),
        ),
        activeTab === 'connection' ? connectionPanel : articlePanel,
      );
    }

    /**
     * Settings navigation icon, registered into `settings.section.icon` under
     * the section id. The settings shell draws the button, label, and a
     * decorative wrapper and passes the pixel size — as the routerai plugin
     * does with its logo image.
     * @param {{size?: number, active?: boolean}} props slot props
     * @returns {any} React element
     */
    function SectionIcon(props) {
      const size = typeof props?.size === 'number' && props.size > 0 ? props.size : 20;
      return h('img', {
        src: SETTINGS_ICON,
        width: size,
        height: size,
        alt: '',
        style: { display: 'block', flexShrink: 0 },
      });
    }

    return {
      inject: ['slots', 'remote', 'locale'],
      apply(ctx) {
        /**
         * Register the page once the credential and settings remote namespaces
         * are mounted. Cordis guards property access on `ctx.remote`, so these
         * names must be requested explicitly instead of read from `remote`.
         * @param {any} scoped context that owns the injected namespaces
         */
        const register = (scoped) => {
          const slots = scoped.slots ?? ctx.slots;
          const locale = scoped.locale ?? ctx.locale;
          if (slots === undefined) {
            console.error('[dsh-yandex-wiki] slots service is unavailable; the settings page cannot register');
            return;
          }
          const disposeLocale = locale?.register === undefined ? () => {} : locale.register(NAMESPACE, DICTIONARIES);
          const bound = locale?.bind === undefined ? (key) => key : locale.bind(NAMESPACE);
          const t = (key) => {
            try {
              const value = bound(key);
              return typeof value === 'string' && value.length > 0 ? value : key;
            } catch {
              return key;
            }
          };
          const activeLocale = typeof locale?.getSnapshot === 'function' ? locale.getSnapshot().active : 'ru';
          const label = (DICTIONARIES[activeLocale] ?? DICTIONARIES.en).title ?? 'Yandex Wiki';
          const credentials = scoped.remote.credentials;
          const settings = scoped.remote.settings;
          const disposeSection = slots.inject('settings.section', () =>
            slots.register(
              {
                name: 'settings.section',
                id: PLUGIN_ID,
                order: 62,
                label,
                inject: () => ({ credentials, settings, t }),
              },
              WikiSettings,
            ),
          );
          const disposeIcon = slots.inject('settings.section.icon', () =>
            slots.register(
              { name: 'settings.section.icon', id: PLUGIN_ID },
              SectionIcon,
            ),
          );
          const dispose = () => {
            disposeSection();
            disposeIcon();
            disposeLocale();
          };
          if (typeof scoped.effect === 'function') scoped.effect(() => dispose, 'dsh-yandex-wiki settings page');
          if (typeof console?.info === 'function') console.info('[dsh-yandex-wiki] settings page registered:', label);
        };

        if (typeof ctx.inject !== 'function') {
          console.error('[dsh-yandex-wiki] context.inject is unavailable; the settings page cannot register');
          return;
        }
        ctx.inject(['slots', 'locale', 'remote', 'remote.credentials', 'remote.settings'], register);
      },
    };
  },
});
