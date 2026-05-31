export async function callChatCompletion(prompt, config, options = {}) {
  if (!config.apiKey) throw new Error("OPENAI_API_KEY is required for model-backed runs.");
  throwIfCanceled(options.signal);
  const body = {
    model: config.model,
    temperature: config.temperature,
    messages: [
      {
        role: "system",
        content: "You are a sharp product strategy analyst. You write concise, concrete, evidence-aware Markdown reports.",
      },
      { role: "user", content: prompt },
    ],
  };
  return retry(async (attempt) => {
    throwIfCanceled(options.signal);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`Model request timed out after ${config.timeoutMs}ms.`)), config.timeoutMs);
    const removeListener = linkAbortSignals(options.signal, controller);
    try {
      const response = await fetch(`${config.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.apiKey}`,
          "x-reality-check-agent": "reality-check-agent/0.3.0",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) {
        const text = await response.text();
        const retryable = response.status === 429 || response.status >= 500;
        const error = new Error(`Model request failed ${response.status}: ${text.slice(0, 1000)}`);
        error.retryable = retryable;
        throw error;
      }
      const json = await response.json();
      const content = json?.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) {
        throw new Error("Model response did not include message content.");
      }
      return {
        content: content.trim() + "\n",
        usage: json.usage ?? null,
        model: json.model ?? config.model,
        attempt,
        responseId: json.id ?? null,
      };
    } catch (error) {
      if (isCanceled(options.signal)) throw canceledError();
      if (error?.name === "AbortError" || controller.signal.aborted) {
        const timeout = new Error(`Model request timed out after ${config.timeoutMs}ms.`);
        timeout.retryable = true;
        throw timeout;
      }
      throw error;
    } finally {
      clearTimeout(timer);
      removeListener?.();
    }
  }, config.retries, options.onRetry, options.signal);
}

async function retry(fn, retries, onRetry, signal) {
  let lastError;
  for (let attempt = 1; attempt <= retries + 1; attempt += 1) {
    throwIfCanceled(signal);
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      const retryable = error?.retryable !== false;
      if (!retryable || attempt > retries) break;
      const delay = 500 * 2 ** (attempt - 1);
      onRetry?.({ attempt, delay, error });
      await sleep(delay, signal);
    }
  }
  throw lastError;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (isCanceled(signal)) {
      reject(canceledError());
      return;
    }
    const timer = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(canceledError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function linkAbortSignals(source, controller) {
  if (!source) return null;
  if (source.aborted) {
    controller.abort(source.reason);
    return null;
  }
  const onAbort = () => controller.abort(source.reason);
  source.addEventListener("abort", onAbort, { once: true });
  return () => source.removeEventListener("abort", onAbort);
}

function throwIfCanceled(signal) {
  if (isCanceled(signal)) throw canceledError();
}

function isCanceled(signal) {
  return Boolean(signal?.aborted);
}

function canceledError() {
  const error = new Error("Job canceled.");
  error.code = "JOB_CANCELED";
  error.retryable = false;
  return error;
}
