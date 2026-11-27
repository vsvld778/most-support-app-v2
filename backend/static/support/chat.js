(() => {
  'use strict';
  const chat = document.querySelector('[data-chat-thread], [data-chat-inbox]');
  if (!chat || chat.hasAttribute('data-history')) return;
  const inbox = chat.hasAttribute('data-chat-inbox');
  const stream = chat.querySelector('.support-stream');
  const form = chat.querySelector('[data-chat-form]');
  const status = chat.querySelector('[data-chat-status]');
  const translate = (value) => window.MOST_I18N?.t(value) || value;
  let timer, pending = false, stopped = false;

  function showStatus(value) {
    status.textContent = translate(value);
    status.hidden = !value;
  }
  function endSession() {
    stopped = true;
    for (const child of chat.children) child.hidden = child !== status;
    if (stream) stream.replaceChildren();
    if (form) form.reset();
    chat.querySelector('[data-chat-list]')?.replaceChildren();
    const signIn = chat.querySelector('[data-chat-expired]');
    if (signIn) signIn.hidden = false;
    showStatus('Доступ к чату изменился. Обновите страницу.');
  }
  function appendMessage(entry) {
    const article = document.createElement('article');
    article.className = 'support-message ' + (entry.from_staff ? 'support-from-staff' : 'support-from-user');
    article.dataset.messageId = entry.id;
    const byline = document.createElement('div');
    byline.className = 'support-byline';
    const author = document.createElement('strong');
    author.textContent = entry.from_staff ? 'Сотрудник фонда' : chat.dataset.side === 'staff' ? 'Заявитель' : 'Вы';
    const stamp = document.createElement('time');
    stamp.dateTime = entry.created_at;
    const date = new Date(entry.created_at);
    stamp.textContent = date.toLocaleString(document.documentElement.lang, {dateStyle: 'short', timeStyle: 'short'});
    const body = document.createElement('p');
    body.dir = 'auto';
    body.setAttribute('data-no-translate', '');
    body.textContent = entry.body;
    byline.append(author, stamp);
    article.append(byline, body);
    stream.append(article);
    window.MOST_I18N?.apply(article);
  }
  function updateThread(data) {
    if (String(data.actor_id) !== chat.dataset.actor) return endSession();
    const followBottom = stream.scrollHeight - stream.scrollTop - stream.clientHeight <= 36;
    if (data.chat_messages.length) {
      chat.querySelector('[data-chat-empty]')?.remove();
      for (const entry of data.chat_messages) appendMessage(entry);
      if (followBottom) stream.scrollTop = stream.scrollHeight;
    }
    form.hidden = !data.can_send;
    const closed = chat.querySelector('[data-chat-closed]');
    closed.hidden = data.can_send;
    closed.textContent = translate(data.closed_reason || '');
    const consent = chat.querySelector('[data-chat-consent]');
    if (consent) {
      consent.hidden = !data.needs_consent;
      const input = consent.querySelector('input');
      input.disabled = !data.needs_consent;
      input.required = data.needs_consent;
    }
  }
  async function refresh() {
    clearTimeout(timer);
    if (stopped || pending || document.hidden) return;
    pending = true;
    let wait = 5000;
    try {
      const url = new URL(inbox ? location.href : chat.dataset.url, location.href);
      if (inbox) url.searchParams.set('fragment', 'list');
      else url.searchParams.set('after', stream.querySelector('[data-message-id]:last-child')?.dataset.messageId || '0');
      const response = await fetch(url, {credentials:'same-origin', cache:'no-store',
        headers:{Accept:inbox ? 'text/html' : 'application/json'}});
      if ([401,403,404].includes(response.status) || response.redirected) return endSession();
      if (!response.ok) throw new Error('fetch');
      if (inbox) {
        const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
        const list = doc.querySelector('[data-chat-list]');
        if (!list || list.dataset.actor !== chat.dataset.actor) return endSession();
        const current = chat.querySelector('[data-chat-list]');
        if (list.innerHTML !== current.innerHTML && !current.contains(document.activeElement)) {
          current.replaceWith(document.importNode(list, true));
        }
      } else {
        const data = await response.json();
        updateThread(data);
        if (data.has_more) wait = 100;
      }
      if (!stopped) showStatus('');
    } catch {
      showStatus('Связь прервалась. Повторяем подключение…');
      wait = 8000;
    } finally {
      pending = false;
      if (!stopped && !document.hidden) timer = setTimeout(refresh, wait);
    }
  }
  if (stream) stream.scrollTop = stream.scrollHeight;
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('pageshow', refresh);
  window.addEventListener('pagehide', () => clearTimeout(timer));
  refresh();
})();
