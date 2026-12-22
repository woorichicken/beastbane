import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
const {createSearch}=await import(pathToFileURL(resolve('lib.mjs')))
let cases=[]
for(const id of ['ordinary','independent','late','late-after-failure']){
 const effects=[], promises={}
 const fetchRows=q=>new Promise((resolve,reject)=>promises[q]={resolve,reject})
 const make=()=>createSearch(fetchRows,v=>effects.push(v))
 const request=make(), a=request('a'), output=[]
 let error=null
 if(id!=='ordinary'){
   const b=(id==='independent'?make():request)('b')
   if(id==='late-after-failure')promises.b.reject(Error('broken'))
   else promises.b.resolve('b')
   try{output.push(await b)}catch(e){error=e.message}
 }
 promises.a.resolve('a')
 output.push(await a)
 cases.push({id,observation:{output,error,effects}})
}
console.log(JSON.stringify({cases}))
