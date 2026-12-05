export function loadNpz(buf: ArrayBuffer): Promise<Record<string, { data: Float32Array; shape: number[] }>>;
