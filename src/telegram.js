export async function sendTelegramMessage({ token, chatId, text, fetchImpl, timeoutMs }) {
  const signal = AbortSignal.timeout(timeoutMs);
  const encodedToken = encodeURIComponent(token).replace('%3A', ':');

  try {
    const response = await fetchImpl(`https://api.telegram.org/bot${encodedToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
      redirect: 'error',
      signal,
    });
    const result = await response.json();

    if (response.ok && result?.ok === true && Number.isInteger(result.result?.message_id)) {
      return { status: 201 };
    }
    if (result?.ok === false) return { status: 502, code: 'telegram_rejected' };
  } catch {
    if (signal.aborted) return { status: 504, code: 'delivery_unconfirmed' };
  }

  return { status: 502, code: 'delivery_unconfirmed' };
}
