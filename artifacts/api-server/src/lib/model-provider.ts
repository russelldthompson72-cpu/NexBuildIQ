import { localModelEndpoint } from "./local-options";

export type ProviderMessage = {
  role: string;
  content: string;
  images?: string[];
  toolCalls?: ProviderToolCall[];
  toolName?: string;
};
export type ProviderToolCall = { id?: string; type?: string; index?: number; function?: { name?: string; arguments?: unknown } };
export type ProviderTool = { name: string; description: string; parameters: Record<string, unknown> };
export type ProviderChatRequest = {
  model: string;
  messages: ProviderMessage[];
  tools?: ProviderTool[];
  jsonMode?: boolean;
  stream?: boolean;
  keepAlive?: string;
  options: { contextWindow: number; temperature: number };
};
export type ProviderCompletion = { content: string; toolCalls: ProviderToolCall[]; promptTokens?: number; generatedTokens?: number };
export type ProviderStreamChunk = { content?: string; toolCalls?: ProviderToolCall[]; done?: boolean; promptTokens?: number; generatedTokens?: number };
export type ProviderModel = { name: string; size: number; parameterSize: string; family?: string; quantization?: string };

export class ModelProviderError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
    this.name = "ModelProviderError";
  }
}

export interface ModelProvider {
  readonly id: string;
  readonly label: string;
  readonly endpoint: string;
  listModels(signal?: AbortSignal): Promise<ProviderModel[]>;
  getCapabilities(model: string, signal?: AbortSignal): Promise<string[]>;
  complete(request: ProviderChatRequest, signal?: AbortSignal): Promise<ProviderCompletion>;
  stream(request: ProviderChatRequest, signal?: AbortSignal): AsyncGenerator<ProviderStreamChunk>;
}

type OllamaModelList = {
  models?: {
    name: string;
    size?: number;
    details?: { family?: string; families?: string[]; parameter_size?: string; quantization_level?: string };
  }[];
};

function ollamaTools(tools: ProviderTool[] | undefined) {
  return tools?.map((tool) => ({ type: "function", function: tool }));
}

function ollamaMessages(messages: ProviderMessage[]) {
  return messages.map((message) => ({
    role: message.role,
    content: message.content,
    ...(message.images?.length ? { images: message.images } : {}),
    ...(message.toolCalls?.length ? { tool_calls: message.toolCalls } : {}),
    ...(message.toolName ? { name: message.toolName } : {}),
  }));
}

function requestBody(request: ProviderChatRequest, stream: boolean, enableTools = true) {
  return {
    model: request.model,
    messages: ollamaMessages(request.messages),
    ...(enableTools && request.tools?.length ? { tools: ollamaTools(request.tools) } : {}),
    ...(request.jsonMode ? { format: "json" } : {}),
    stream,
    keep_alive: request.keepAlive ?? "2m",
    options: { num_ctx: request.options.contextWindow, temperature: request.options.temperature },
  };
}

async function fetchResponse(endpoint: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  try {
    return await fetch(`${endpoint}/api/chat`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ModelProviderError(error instanceof Error ? error.message : "Local model connection failed.", 503);
  }
}

function normalizeCalls(value: unknown): ProviderToolCall[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is ProviderToolCall => !!item && typeof item === "object" && !Array.isArray(item))
    .map((item) => ({
      ...(typeof item.id === "string" ? { id: item.id } : {}),
      ...(typeof item.type === "string" ? { type: item.type } : {}),
      ...(typeof item.index === "number" ? { index: item.index } : {}),
      ...(item.function && typeof item.function === "object"
        ? { function: {
            ...(typeof item.function.name === "string" ? { name: item.function.name } : {}),
            ...(item.function.arguments === undefined ? {} : { arguments: item.function.arguments }),
          } }
        : {}),
    }));
}

function normalizeChunk(line: string): ProviderStreamChunk {
  let item: {
    message?: { content?: unknown; tool_calls?: unknown };
    error?: unknown;
    done?: unknown;
    prompt_eval_count?: unknown;
    eval_count?: unknown;
  };
  try { item = JSON.parse(line) as typeof item; }
  catch { throw new ModelProviderError("The model returned an invalid stream chunk."); }
  if (typeof item.error === "string" && item.error) throw new ModelProviderError(item.error);
  return {
    ...(typeof item.message?.content === "string" && item.message.content ? { content: item.message.content } : {}),
    ...(Array.isArray(item.message?.tool_calls) ? { toolCalls: normalizeCalls(item.message.tool_calls) } : {}),
    ...(item.done === true ? { done: true } : {}),
    ...(typeof item.prompt_eval_count === "number" && Number.isFinite(item.prompt_eval_count) ? { promptTokens: item.prompt_eval_count } : {}),
    ...(typeof item.eval_count === "number" && Number.isFinite(item.eval_count) ? { generatedTokens: item.eval_count } : {}),
  };
}

async function responseError(response: Response): Promise<string> {
  try { return (await response.text()).slice(0, 2000); }
  catch { return ""; }
}

export function createOllamaProvider(endpoint = localModelEndpoint()): ModelProvider {
  return {
    id: "ollama",
    label: "Ollama",
    endpoint,
    async listModels(signal) {
      let response: Response;
      try { response = await fetch(`${endpoint}/api/tags`, { signal: signal ?? AbortSignal.timeout(2000) }); }
      catch (error) { throw new ModelProviderError(error instanceof Error ? error.message : "Ollama is not reachable.", 503); }
      if (!response.ok) throw new ModelProviderError(`Ollama returned HTTP ${response.status}`, 503);
      const body = await response.json() as OllamaModelList;
      if (!Array.isArray(body.models)) throw new ModelProviderError("Ollama returned an invalid model list.", 502);
      return body.models.slice(0, 20).map((model) => ({
        name: model.name,
        size: model.size ?? 0,
        parameterSize: model.details?.parameter_size ?? "Unknown",
        family: model.details?.family ?? model.details?.families?.join(", "),
        quantization: model.details?.quantization_level,
      }));
    },
    async getCapabilities(model, signal) {
      try {
        const response = await fetch(`${endpoint}/api/show`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model }),
          signal: signal ?? AbortSignal.timeout(1200),
        });
        if (!response.ok) return [];
        const details = await response.json() as { capabilities?: unknown };
        return Array.isArray(details.capabilities) ? details.capabilities.filter((value): value is string => typeof value === "string") : [];
      } catch {
        return [];
      }
    },
    async complete(request, signal) {
      const response = await fetchResponse(endpoint, requestBody(request, false), signal);
      if (!response.ok) {
        const detail = await responseError(response);
        throw new ModelProviderError(detail || `Ollama returned HTTP ${response.status}`, response.status);
      }
      const body = await response.json() as {
        message?: { content?: unknown; tool_calls?: unknown };
        error?: unknown;
        prompt_eval_count?: unknown;
        eval_count?: unknown;
      };
      if (typeof body.error === "string" && body.error) throw new ModelProviderError(body.error);
      return {
        content: typeof body.message?.content === "string" ? body.message.content : "",
        toolCalls: normalizeCalls(body.message?.tool_calls),
        ...(typeof body.prompt_eval_count === "number" && Number.isFinite(body.prompt_eval_count) ? { promptTokens: body.prompt_eval_count } : {}),
        ...(typeof body.eval_count === "number" && Number.isFinite(body.eval_count) ? { generatedTokens: body.eval_count } : {}),
      };
    },
    async *stream(request, signal) {
      let response = await fetchResponse(endpoint, requestBody(request, true), signal);
      if (!response.ok) {
        const detail = await responseError(response);
        const unsupportedTools = response.status === 400 && request.tools?.length &&
          /tool|unsupported/i.test(detail);
        if (!unsupportedTools) throw new ModelProviderError(detail || `Ollama returned HTTP ${response.status}`, response.status);
        response = await fetchResponse(endpoint, requestBody({ ...request, jsonMode: true }, true, false), signal);
      }
      if (!response.ok) {
        const detail = await responseError(response);
        throw new ModelProviderError(detail || `Ollama returned HTTP ${response.status}`, response.status);
      }
      if (!response.body) throw new ModelProviderError("The local model did not provide a response stream.");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      let completed = false;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          pending += decoder.decode(value, { stream: true });
          const lines = pending.split("\n");
          pending = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.trim()) continue;
            const chunk = normalizeChunk(line);
            if (chunk.done) completed = true;
            yield chunk;
          }
        }
        pending += decoder.decode();
        if (pending.trim()) {
          const chunk = normalizeChunk(pending);
          if (chunk.done) completed = true;
          yield chunk;
        }
      } finally {
        reader.releaseLock();
      }
      if (!completed) throw new ModelProviderError("The local model ended the response before it completed.");
    },
  };
}

export const activeModelProvider = createOllamaProvider();
