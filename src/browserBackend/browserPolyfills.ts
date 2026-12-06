export class BrowserBuffer extends Uint8Array {
  toString(encoding = 'utf8'): string {
    if (encoding === 'hex') {
      let hex = '';
      for (let i = 0; i < this.length; i++) {
        hex += this[i].toString(16).padStart(2, '0');
      }
      return hex;
    }
    return new TextDecoder().decode(this);
  }

  equals(other: Uint8Array): boolean {
    if (this.length !== other.length) return false;
    let diff = 0;
    for (let i = 0; i < this.length; i++) {
      diff |= this[i] ^ other[i];
    }
    return diff === 0;
  }
}

export function bufferFrom(input: string | ArrayLike<number> | ArrayBufferView, encoding?: string): BrowserBuffer {
  if (typeof input === 'string') {
    if (encoding === 'hex') {
      const clean = input.replace(/[^0-9a-fA-F]/g, '');
      const out = new BrowserBuffer(Math.floor(clean.length / 2));
      for (let i = 0; i < out.length; i++) {
        out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
      }
      return out;
    }
    const bytes = new TextEncoder().encode(input);
    const out = new BrowserBuffer(bytes.length);
    out.set(bytes);
    return out;
  }
  if (ArrayBuffer.isView(input)) {
    const bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    const out = new BrowserBuffer(bytes.length);
    out.set(bytes);
    return out;
  }
  const out = new BrowserBuffer(input.length);
  for (let i = 0; i < input.length; i++) out[i] = input[i];
  return out;
}

export function ensureBrowserPolyfills(): void {
  const g = globalThis as Record<string, unknown>;
  if (!g.Buffer) {
    g.Buffer = {
      from: bufferFrom,
      isBuffer: (v: unknown) => v instanceof Uint8Array,
    };
  }
}
