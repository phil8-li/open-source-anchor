import {anchor,resolve} from './index.js'
const doc={scope:'demo',id:'report',version:'1',pages:['A 🌍 result']}
const ref=anchor(doc,{page:1,start:2,end:3})
console.log(resolve(ref,{...doc,version:'2',pages:['cover',...doc.pages]}))
