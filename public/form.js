const form = document.querySelector('.request-form');
const button = form.querySelector('button');
const feedback = form.querySelector('.feedback');
const fieldNames = ['product', 'details', 'contact'];
let submitting = false;

const unconfirmed = 'Не удалось подтвердить доставку заявки';
const messages = {
  invalid_request: 'Проверьте данные заявки.',
  payload_too_large: 'Заявка слишком большая. Сократите пожелания.',
  rate_limited: 'Слишком много попыток. Попробуйте чуть позже.',
  telegram_not_configured: 'Приём заявок пока недоступен.',
  telegram_rejected: 'Не удалось отправить заявку',
  delivery_unconfirmed: unconfirmed,
};

function showFeedback(text, state) {
  feedback.textContent = text;
  feedback.dataset.state = state;
}

form.addEventListener('input', ({ target }) => {
  target.removeAttribute('aria-invalid');
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submitting) return;

  submitting = true;
  button.disabled = true;
  showFeedback('Отправляем заявку…', 'pending');
  for (const name of fieldNames) form.elements.namedItem(name).removeAttribute('aria-invalid');

  try {
    const response = await fetch(form.action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
      signal: AbortSignal.timeout(12_000),
    });
    const result = await response.json();

    if (response.status === 201 && typeof result?.id === 'string' && result.id) {
      form.reset();
      showFeedback('Заявка отправлена. Мастер свяжется с вами', 'success');
      return;
    }

    if (result?.code === 'invalid_request') {
      const invalidFields = fieldNames.filter((name) => typeof result.fields?.[name] === 'string');
      for (const name of invalidFields) form.elements.namedItem(name).setAttribute('aria-invalid', 'true');
      if (invalidFields.length) {
        showFeedback(invalidFields.map((name) => result.fields[name]).join(' '), 'error');
        return;
      }
    }

    const message = Object.hasOwn(messages, result?.code) ? messages[result.code] : unconfirmed;
    showFeedback(message, 'error');
  } catch {
    showFeedback(unconfirmed, 'error');
  } finally {
    submitting = false;
    button.disabled = false;
  }
});

button.disabled = false;
