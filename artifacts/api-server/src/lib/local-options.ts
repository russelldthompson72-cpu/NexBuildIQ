export function localOption(name: string) {
  const positions = process.argv.map((value, index) => value === name ? index : -1).filter((index) => index >= 0);
  if (!positions.length) return undefined;
  if (!process.argv.includes("--local")) throw new Error(`${name} is supported only with the loopback --local installation.`);
  const value = process.argv[positions[0] + 1];
  if (positions.length !== 1 || !value || value.startsWith("--")) throw new Error(`${name} requires one value.`);
  return value;
}
export function localModelEndpoint() {
  const value = localOption("--ollama-endpoint") ?? "http://127.0.0.1:11434";
  let url;
  try { url = new URL(value); } catch { throw new Error("The local model endpoint must be a valid loopback HTTP URL."); }
  if (!["http:", "https:"].includes(url.protocol) || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("Only a loopback Ollama-compatible endpoint without credentials, paths or query parameters is supported. No paid provider fallback is enabled.");
  }
  return url.origin;
}
