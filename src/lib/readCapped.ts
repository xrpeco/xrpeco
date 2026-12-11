// A Worker holds a response body in memory; an upstream that answers with more than it should cannot exhaust it.
// `null` when the declared or the streamed size passes `maxBytes`.
export const readCapped = async (response: Response, maxBytes: number): Promise<string | null> => {
  if (Number(response.headers.get('content-length') ?? '0') > maxBytes) {
    void response.body?.cancel();

    return null;
  }

  // Two `Response` declarations meet here (DOM and Node), and their body readers merge to `any`.
  const reader: ReadableStreamDefaultReader<Uint8Array> | undefined = response.body?.getReader();

  if (!reader) {
    return '';
  }

  const chunks: Array<Uint8Array> = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    total += value.byteLength;

    if (total > maxBytes) {
      void reader.cancel();

      return null;
    }

    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder().decode(bytes);
};

// JSON the caller parses with its own schema; `null` when capped or not JSON.
export const readCappedJson = async (response: Response, maxBytes: number) => {
  const text = await readCapped(response, maxBytes);

  if (text === null) {
    return null;
  }

  try {
    const value: unknown = JSON.parse(text);

    return value;
  } catch {
    return null;
  }
};
