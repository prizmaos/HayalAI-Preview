/** Portable local task envelope. No credentials, URL, shell options or remote execution authority. */
export type OpenCodeDraft={id:string;project:string;model:string;mode:'review'|'edit';prompt:string};
export type OpenCodeTask=OpenCodeDraft & {version:1;engine:'opencode'};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const projectId=/^[a-z0-9][a-z0-9-]{0,62}$/;
const modelId=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\/[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const secrets=/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[_ -]?key|access[_ -]?token|client[_ -]?secret|password|authorization)\s*[:=]\s*["']?[^\s"']{4,}|\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,})\b)/i;
function exactKeys(value:unknown,keys:string[]):value is Record<string,unknown>{
 return typeof value==='object'&&value!==null&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
}
export function makeOpenCodeTask(draft:unknown):OpenCodeTask{
 if(!exactKeys(draft,['id','project','model','mode','prompt']))throw new Error('Invalid task fields');
 const {id,project,model,mode,prompt}=draft;
 if(typeof id!=='string'||!uuid.test(id)||typeof project!=='string'||!projectId.test(project)||
    typeof model!=='string'||!modelId.test(model)||(mode!=='review'&&mode!=='edit')||
    typeof prompt!=='string'||!prompt.trim()||prompt.length>20000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(prompt)||secrets.test(prompt))
  throw new Error('Invalid task or sensitive input');
 return {version:1,engine:'opencode',id,project,model,mode,prompt};
}
export function parseOpenCodeTask(raw:string):OpenCodeTask{
 if(typeof raw!=='string'||raw.length>90000)throw new Error('Invalid task size');
 const data:unknown=JSON.parse(raw);
 if(!exactKeys(data,['version','engine','id','project','model','mode','prompt'])||data.version!==1||data.engine!=='opencode')throw new Error('Invalid task envelope');
 return makeOpenCodeTask({id:data.id,project:data.project,model:data.model,mode:data.mode,prompt:data.prompt});
}
