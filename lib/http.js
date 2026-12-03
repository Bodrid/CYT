// fetch that turns "no connection" into a retryable error and parses JSON bodies.
async function request(url, opts = {}) {
  let res;
  try {
    res = await fetch(url, opts);
  } catch (e) {
    const err = new Error(`no connection to ${new URL(url).host} (${e.cause?.code || e.message}); will retry`);
    err.kind = 'offline';
    throw err;
  }
  const text = await res.text();
  let body;
  try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text.slice(0, 300) }; }
  return { res, body };
}

function error(message, kind) {
  const e = new Error(message);
  if (kind) e.kind = kind;
  return e;
}

module.exports = { request, error };
