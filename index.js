// Coordinates are zero-based, half-open Unicode code point offsets within a page.
const valid=x=>typeof x==='string' && x.trim().length>0 && x.isWellFormed()
function check(doc){
  if(![doc.scope,doc.id,doc.version].every(valid) || !Array.isArray(doc.pages) ||
    !doc.pages.length || !Array.from(doc.pages).every(p=>typeof p==='string' && p.isWellFormed()))
    throw Error('invalid document')
}
export function anchor(doc, {page,start,end}){
  check(doc)
  if(![page,start,end].every(Number.isSafeInteger)||page<1||page>doc.pages.length||start<0||end<=start)
    throw Error('invalid coordinates')
  const chars=Array.from(doc.pages[page-1])
  const quote=chars.slice(start,end).join('')
  if(end>chars.length||!valid(quote)) throw Error('invalid range')
  return {scope:doc.scope,id:doc.id,version:doc.version,page,start,end,quote}
}
export function resolve(ref,doc){
  check(doc)
  if(ref.scope!==doc.scope||ref.id!==doc.id) throw Error('wrong document')
  if(!valid(ref.quote)||!valid(ref.version)||![ref.page,ref.start,ref.end].every(Number.isSafeInteger)||
    ref.page<1||ref.start<0||ref.end-ref.start!==Array.from(ref.quote).length) throw Error('invalid anchor')
  if(ref.version===doc.version){
    const page=doc.pages[ref.page-1]
    return {status:page!==undefined && Array.from(page).slice(ref.start,ref.end).join('')===ref.quote
      ? 'verified':'conflict'}
  }
  // Exact matches in a different revision are suggestions, never verification.
  let candidate
  for(const [i,text] of doc.pages.entries()){
    const at=text.indexOf(ref.quote)
    if(at<0) continue
    if(candidate||text.indexOf(ref.quote,at+1)>=0) return {status:'ambiguous'}
    const start=Array.from(text.slice(0,at)).length
    candidate={page:i+1,start,end:start+ref.end-ref.start}
  }
  return candidate?{status:'candidate',candidate}:{status:'missing'}
}
