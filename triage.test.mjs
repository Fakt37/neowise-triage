import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createApp } from "./app.mjs";

const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };

async function start(options) {
  const server = createApp(options);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    post: async (body) => {
      const reply = await fetch(`http://127.0.0.1:${server.address().port}/api/triage`, { method: "POST", body });
      return { code: reply.status, body: await reply.json() };
    },
    stop: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

let app;
before(async () => { app = await start(); });
after(() => app.stop());

for (const [name, body] of [
  ["пустая строка", '{"text":""}'],
  ["только пробелы", '{"text":" \\n "}'],
  ["нет поля text", "{}"],
  ["text не строка", '{"text":42}'],
  ["тело null", "null"],
  ["битый JSON", '{"text":'],
  ["пустое тело", ""],
]) {
  test(`неверный ввод: ${name}`, async () => {
    assert.deepEqual(await app.post(body), { code: 400, body: { status: "invalid_input" } });
  });
}

for (const [text, topic] of [
  ["Когда доставка?", "delivery"],
  ["Какая цена?", "pricing"],
  ["Здравствуйте", "other"],
]) {
  test(`успешный разбор: ${topic}`, async () => {
    const reply = await app.post(JSON.stringify({ text }));
    assert.deepEqual(reply, {
      code: 200,
      body: { status: "ready", topic, draft: "Спасибо за обращение. Уточним детали заявки." },
    });
  });
}

for (const label of ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
  test(`сбой модели: ${label}`, async () => {
    const reply = await app.post(JSON.stringify({ text: `Когда доставка? ${label}` }));
    assert.deepEqual(reply, { code: 200, body: MANUAL_REVIEW });
  });
}

test("модель не отвечает и не реагирует на отмену: ждём около 300 мс", async () => {
  const stuck = await start({ classify: () => new Promise(() => {}) });
  try {
    const startedAt = performance.now();
    const reply = await stuck.post('{"text":"Когда доставка?"}');
    const elapsed = performance.now() - startedAt;
    assert.deepEqual(reply, { code: 200, body: MANUAL_REVIEW });
    assert.ok(elapsed >= 290 && elapsed < 1_000, `ответ через ${Math.round(elapsed)} мс`);
  } finally {
    await stuck.stop();
  }
});

test("слишком большой запрос отклоняется", async () => {
  const reply = await app.post(JSON.stringify({ text: "а".repeat(100_000) }));
  assert.deepEqual(reply, { code: 413, body: { status: "invalid_input" } });
});

test("текст ошибки модели не попадает в журнал", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const leaky = await start({ classify: async () => { throw new Error("Bad request: Иван, +7 900 000-00-00"); } });
  try {
    assert.deepEqual(await leaky.post('{"text":"Заявка"}'), { code: 200, body: MANUAL_REVIEW });
    assert.deepEqual(warn.mock.calls[0].arguments, ["triage: manual_review,", "Provider error"]);
  } finally {
    await leaky.stop();
  }
});

for (const output of ["null", "[]", '{"topic":"other"}', '{"topic":"other","draft":7}']) {
  test(`неподходящий ответ модели: ${output}`, async () => {
    const broken = await start({ classify: async () => output });
    try {
      assert.deepEqual(await broken.post('{"text":"Заявка"}'), { code: 200, body: MANUAL_REVIEW });
    } finally {
      await broken.stop();
    }
  });
}
