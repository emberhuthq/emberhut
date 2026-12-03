export interface Tr46ToAsciiOptions {
  checkHyphens?: boolean;
  checkBidi?: boolean;
  checkJoiners?: boolean;
  useSTD3ASCIIRules?: boolean;
  verifyDNSLength?: boolean;
}

export function toAsciiHost(domain: string, options?: Tr46ToAsciiOptions): string | null;
