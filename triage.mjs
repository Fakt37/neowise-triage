export const MODEL_TIMEOUT_MS = 300;

// Наши собственные причины отказа: их текст безопасно писать в журнал.
class ModelError extends Error {}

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
  if (!TOPICS.has(output?.topic)) throw new ModelError("Unknown topic");
  if (typeof output.draft !== "string" || output.draft.trim() === "") throw new ModelError("Empty draft");
  return { topic: output.topic, draft: output.draft };
}

// Гонка нужна на случай, если модель не реагирует на signal.
async function askModel(classify, text) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new ModelError("Model timeout"));
      controller.abort();
    }, MODEL_TIMEOUT_MS);
  });
  try {
    return await Promise.race([classify(text, { signal: controller.signal }), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function failureReason(error) {
  if (error instanceof ModelError) return error.message;
  return error instanceof SyntaxError ? "Invalid JSON" : "Provider error";
}

export async function triage(text, classify) {
  try {
    return { status: "ready", ...parseModelOutput(await askModel(classify, text)) };
  } catch (error) {
    // Чужой текст ошибки в журнал не пишем: в нём могут быть личные данные из заявки.
    console.warn("triage: manual_review,", failureReason(error));
    return { status: "manual_review", topic: null, draft: null };
  }
}
