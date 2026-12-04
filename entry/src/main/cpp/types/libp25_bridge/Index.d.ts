export interface NativeTextInfo { text: string; utf8Bytes: number; }
export const inspectText: (text: string) => NativeTextInfo;
