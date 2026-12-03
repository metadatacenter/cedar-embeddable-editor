// Canonical source: cedar-development/ops/testing/reporters/vitest.mjs.
// Vendored beside each runner so isolated builds and CI need no sibling checkout.
import {mkdirSync, appendFileSync} from 'node:fs';
import {resolve, relative} from 'node:path';
import {randomUUID} from 'node:crypto';
export default class MonitorReporter {
  constructor() { this.names=new WeakMap(); this.file=resolve('test-reports', `cedar-cases-vitest-${randomUUID()}.jsonl`); }
  onTestCaseResult(test) {
    mkdirSync(resolve('test-reports'),{recursive:true});
    if(!this.names.has(test.module)) {
      const groups=new Map(), names=new Map();
      for(const item of test.module.children.allTests()) {
        if(!groups.has(item.fullName))groups.set(item.fullName,[]);
        groups.get(item.fullName).push(item.id);
      }
      for(const [title,ids] of groups)ids.forEach((id,index)=>names.set(id,title+(ids.length>1?` [case ${index+1}]`:'')));
      this.names.set(test.module,names);
    }
    const result=test.result();
    const attempts=test.attempts();
    for(const a of attempts.length?attempts:[{state:result.state,errors:result.errors,duration:0,retryIndex:0,repeatIndex:0}]) {
      const project=test.project.name || 'default';
      const name=relative(test.project.config.root,test.module.moduleId).split('\\').join('/')+' · '+this.names.get(test.module).get(test.id);
      appendFileSync(this.file,JSON.stringify({suite:'Vitest ['+project+']',name,status:a.state==='pending'?'not run':a.state,seconds:a.duration/1000,retry:a.retryIndex,repeat:a.repeatIndex,message:(a.errors||[]).map(e=>e.message).join('\n')})+'\n');
    }
  }
}
