declare function setTimeout(callback: () => void, milliseconds: number): unknown;
declare function clearTimeout(timeout: unknown): void;

declare module 'node:fs' {
  export const constants: { readonly O_RDONLY: number; readonly O_NOFOLLOW: number };
}

declare module 'node:url' {
  export function pathToFileURL(path: string): URL;
}

declare module 'node:fs/promises' {
  export interface FileHandle {
    stat(): Promise<{ size: number; dev: number; ino: number; isFile(): boolean }>;
    read(buffer: Uint8Array, offset: number, length: number, position: number): Promise<{ bytesRead: number }>;
    close(): Promise<void>;
  }
  export function readFile(path: string, encoding: 'utf8'): Promise<string>;
  export function stat(path: string): Promise<{ size: number; isFile(): boolean }>;
  export function lstat(path: string): Promise<{ size: number; dev: number; ino: number; isFile(): boolean; isSymbolicLink(): boolean }>;
  export function open(path: string, flags: number): Promise<FileHandle>;
  export function realpath(path: string): Promise<string>;
}

declare const __dirname: string;

declare const process: {
  cwd(): string;
  stdin: {
    setEncoding(encoding: string): void;
    on(event: 'data', listener: (chunk: string) => void): void;
    on(event: 'end', listener: () => void): void;
  };
  stdout: {
    write(chunk: string): void;
  };
  stderr: {
    write(chunk: string): void;
  };
};
