import {parseOpenCodeReceipt,type OpenCodeReceipt} from './openCodeClient.ts';
export type OpenCodeResult={version:1;receipt:OpenCodeReceipt;summary:string;summarySha256:string};
const HEX=/^[a-f0-9]{64}$/;
const sensitive=/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[_ -]?key|access[_ -]?token|client[_ -]?secret|password|authorization)\s*[:=]\s*["']?[^\s"']{4,}|\bBearer\s+[A-Za-z0-9_.-]{16,}|\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,})\b)/i;
export function validateOpenCodeSummary(summary:unknown):string{
 if(typeof summary!=='string'||!summary.trim()||summary.length>4000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(summary)||sensitive.test(summary))
  throw Error('Invalid or potentially sensitive review summary');
 return summary;
}
export function makeOpenCodeResult(receipt:OpenCodeReceipt,summary:string,summarySha256:string):OpenCodeResult{
 const r=parseOpenCodeReceipt(receipt,receipt.id);
 if(r.status!=='exited'&&r.status!=='failed')throw Error('Terminal receipt required');
 if(!HEX.test(summarySha256))throw Error('Invalid summary digest');
 return {version:1,receipt:r,summary:validateOpenCodeSummary(summary),summarySha256};
}
export function parseOpenCodeResult(input:unknown,expected:OpenCodeReceipt):OpenCodeResult{
 const e=parseOpenCodeReceipt(expected,expected.id);
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid review result');
 const x=input as Record<string,unknown>;
 if(Object.keys(x).length!==4||x.version!==1||typeof x.summarySha256!=='string')throw Error('Invalid review result');
 const r=parseOpenCodeReceipt(x.receipt,e.id);
 if((Object.keys(e) as Array<keyof OpenCodeReceipt>).some(k=>e[k]!==r[k]))throw Error('Review receipt mismatch');
 return makeOpenCodeResult(r,validateOpenCodeSummary(x.summary),x.summarySha256);
}
