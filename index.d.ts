export type Source={scope:string; id:string; version:string; pages:readonly string[]}
export type Range={page:number;start:number;end:number}
export type Anchor=Range & Omit<Source,'pages'> & {quote:string}
export function anchor(doc:Source,range:Range):Anchor
export function resolve(ref:Anchor,doc:Source):{status:'verified'|'conflict'|'missing'|'ambiguous'}|{status:'candidate';candidate:Range}
