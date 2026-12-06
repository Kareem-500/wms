export function existsSync(_p: string): boolean {
  return true;
}

export function mkdirSync(_p: string, _opts?: unknown): void {
  // No-op in browser environment
}

export function statSync(_p: string): { size: number } {
  return { size: 0 };
}

export function resolve(...parts: string[]): string {
  return '/' + parts.filter(Boolean).join('/').replace(/^\/+/, '');
}

export function join(...parts: string[]): string {
  return parts.filter(Boolean).join('/');
}

export default {
  existsSync,
  mkdirSync,
  statSync,
  resolve,
  join,
};
