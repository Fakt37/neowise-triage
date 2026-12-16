export const MODEL_TIMEOUT_MS = 300;

const TOPICS = new Set(["delivery", "pricing", "other"]);

// Возвращает текст заявки или null, если тело запроса не подходит.
export function parseInput(body) {
  try {
    const text = JSON.parse(body)?.text;
    return typeof text === "string" && text.trim() !== "" ? text : null;
  } catch {
    return null;
  }
}

// Единственное место, где решается, можно ли показать ответ модели менеджеру.
export function parseModelOutput(raw) {
  const output = JSON.parse(raw);
  if (!TOPICS.has(output?.topic)) throw new Error("Unknown topic");
  if (typeof output.draft !== "string" || output.draft.trim() === "") throw new Error("Empty draft");
  return { topic: output.topic, draft: output.draft };
}

// Гонка нужна на случай, если модель не реагирует на signal.
async function askModel(classify, text) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("Model timeout"));
      controller.abort();
    }, MODEL_TIMEOUT_MS);
  });
  try {
    return await Promise.race([classify(text, { signal: controller.signal }), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function triage(text, classify) {
  try {
    return { status: "ready", ...parseModelOutput(await askModel(classify, text)) };
  } catch (error) {
    // Текст заявки и ответ модели в журнал не пишем: там могут быть личные данные.
    console.warn("triage: manual_review,", error instanceof SyntaxError ? "Invalid JSON" : error?.message);
    return { status: "manual_review", topic: null, draft: null };
  }
}
