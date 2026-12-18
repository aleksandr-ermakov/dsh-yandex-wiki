/**
 * Client half of dsh-plugin-yandex-wiki.
 *
 * Registers one Settings page under Settings → Plugins. The page walks the user
 * through the Yandex OAuth flow, stores the token in the profile credential
 * store, and keeps the non-secret ClientID and organization id in the plugin
 * configuration. It uses only the client React surface (createElement/useState/
 * useEffect) and receives the credential and settings remote namespaces through
 * `ctx.inject`.
 */

window.__ModuleLoader__.load({
  id: 'dsh-plugin-yandex-wiki',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const useState = React.useState;
    const useEffect = React.useEffect;

    /** Credential reference the Host plugin resolves on every call. */
    const REFERENCE = 'YANDEX_WIKI_TOKEN';
    /** Locale namespace owned by this plugin. */
    const NAMESPACE = 'dsh-plugin-yandex-wiki';
    /** Profile entry id used by the settings service when discovery fails. */
    const FALLBACK_SETTINGS_NAMESPACE = 'yandex-wiki';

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
        articleHeading: 'Article prompt',
        articleHint:
          'Rules the agent follows when writing or editing Yandex Wiki articles. The text never sits in the system prompt: the agent reads it through wiki_article_guidelines only when it starts writing. Changes apply immediately, no restart.',
        articlePlaceholder: 'For example: write in plain language; start with a one-paragraph summary; tag code blocks with a language…',
        articleSave: 'Save prompt',
        articleSaving: 'Saving…',
        articleSaved: 'Prompt saved. The agent will read it on the next wiki_article_guidelines call.',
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
        articleHeading: 'Промпт для статей',
        articleHint:
          'Правила, которым агент следует при написании и правке статей Яндекс Вики. В системный промпт текст не попадает: агент читает его через wiki_article_guidelines, только когда садится писать. Изменения применяются сразу, без перезапуска.',
        articlePlaceholder: 'Например: пиши простым языком; начинай с абзаца-резюме; у блоков кода указывай язык…',
        articleSave: 'Сохранить промпт',
        articleSaving: 'Сохраняем…',
        articleSaved: 'Промпт сохранён. Агент прочитает его при следующем вызове wiki_article_guidelines.',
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
      .dsh-wiki-steps { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 8px; line-height: 1.5; }
      .dsh-wiki-field { display: flex; flex-direction: column; gap: 6px; }
      .dsh-wiki-label { font-weight: 500; }
      .dsh-wiki-input { box-sizing: border-box; width: 100%; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; }
      .dsh-wiki-input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
      .dsh-wiki-textarea { min-height: 130px; resize: vertical; line-height: 1.5; font: inherit; }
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

      return h(
        'div',
        { className: 'dsh-wiki-section' },
        h('style', null, STYLES),
        h('p', { className: 'dsh-wiki-muted' }, t('intro')),
        h(
          'div',
          { className: 'dsh-wiki-card' },
          h('h3', { className: 'dsh-wiki-heading' }, t('setupHeading')),
          statusBody,
        ),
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
            console.error('[dsh-plugin-yandex-wiki] slots service is unavailable; the settings page cannot register');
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
                id: 'dsh-plugin-yandex-wiki',
                order: 62,
                label,
                inject: () => ({ credentials, settings, t }),
              },
              WikiSettings,
            ),
          );
          const dispose = () => {
            disposeSection();
            disposeLocale();
          };
          if (typeof scoped.effect === 'function') scoped.effect(() => dispose, 'dsh-plugin-yandex-wiki settings page');
          if (typeof console?.info === 'function') console.info('[dsh-plugin-yandex-wiki] settings page registered:', label);
        };

        if (typeof ctx.inject !== 'function') {
          console.error('[dsh-plugin-yandex-wiki] context.inject is unavailable; the settings page cannot register');
          return;
        }
        ctx.inject(['slots', 'locale', 'remote', 'remote.credentials', 'remote.settings'], register);
      },
    };
  },
});
