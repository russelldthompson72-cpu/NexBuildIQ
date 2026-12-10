import type { Message } from "@workspace/api-client-react";

export type AgentStreamEvent =
  | { type: "progress"; message: string }
  | { type: "token"; content: string }
  | { type: "complete"; message: Message }
  | { type: "error"; message: string };

export async function consumeAgentStream(
  url: string,
  body: unknown,
  onEvent: (event: AgentStreamEvent) => void,
  inactivityMs = 90_000,
): Promise<Message> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const resetTimeout = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), inactivityMs);
  };
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let result: Message | undefined;
  resetTimeout();
  try {
    const response = await fetch(url, {
      method: "POST", credentials: "same-origin", signal: controller.signal,
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null) as { error?: string; message?: string } | null;
      throw new Error(error?.error ?? error?.message ?? `Request failed (HTTP ${response.status}).`);
    }
    if (!response.body) throw new Error("The server did not start a response stream. Your request is saved for retry.");
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const dispatch = (frame: string) => {
      const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart()).join("\n");
      if (!data) return;
      const event = JSON.parse(data) as AgentStreamEvent;
      onEvent(event);
      if (event.type === "complete") result = event.message;
      if (event.type === "error") throw new Error(event.message);
    };
    while (!result) {
      // Race each read so even a transport that ignores AbortSignal is bounded.
      let abortRead: () => void = () => undefined;
      const timeout = new Promise<never>((_, reject) => {
        abortRead = () => reject(new Error(
          "The AI response stopped updating. The connection was closed; refresh the conversation and retry the saved request.",
        ));
        controller.signal.addEventListener("abort", abortRead, { once: true });
      });
      const { value, done } = await Promise.race([reader.read(), timeout])
        .finally(() => controller.signal.removeEventListener("abort", abortRead));
      if (done) break;
      resetTimeout();
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > 2_500_000) throw new Error("The AI stream exceeded the supported response size.");
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const frame of frames) dispatch(frame);
    }
    buffer += decoder.decode();
    if (!result && buffer.trim()) dispatch(buffer);
    if (!result) throw new Error("The response stream ended before the local model finished. Your request is saved for retry.");
    return result;
  } catch (error) {
    if (controller.signal.aborted) throw new Error("The AI response stopped updating. Refresh the conversation and retry the saved request.");
    throw error;
  } finally {
    clearTimeout(timer!);
    // Cancelling early tells the backend to abort its local-model request.
    if (reader) { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
    controller.abort();
  }
}
