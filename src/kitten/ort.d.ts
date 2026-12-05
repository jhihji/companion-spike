declare module 'onnxruntime-web' {
  export const env: { wasm: { wasmPaths?: string; numThreads?: number } };
  export class Tensor { constructor(type: string, data: unknown, dims: number[]); data: unknown }
  export class InferenceSession {
    static create(model: Uint8Array, options?: unknown): Promise<InferenceSession>;
    run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>>;
  }
}
