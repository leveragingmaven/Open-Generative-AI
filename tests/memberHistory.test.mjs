import test from 'node:test';
import assert from 'node:assert/strict';
import { PersistentPublishingCenter } from '../packages/studio/src/lib/publishing/PersistentPublishingCenter.js';
import { savePublishingJob } from '../packages/studio/src/lib/publishing/publishingHistory.js';
import { PUBLISHING_HISTORY_KEY as key } from '../packages/studio/src/lib/publishing/publishingTypes.js';
test('shared browser keeps history with its signed-in account', async t => {
  const map = new Map([[key,'[]']]);
  const storage = {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
  const open = async accountId => {
    globalThis.fetch = async () => Response.json({accountId,drafts:[]});
    const center = new PersistentPublishingCenter({storage});
    await center.refreshDrafts();
    return center;
  };
  const original = globalThis.fetch;
  t.after(()=>{globalThis.fetch=original});
  const a = await open("member-a");
  for(let i=0;i<3;i++) savePublishingJob({id:"synthetic-"+i,status:"published"},a.storage);
  assert.equal(a.getHistory().length,3);
  assert.equal((await open("member-b")).getHistory().length,0);
  assert.equal((await open("member-a")).getHistory().length,3);
  assert.equal(map.get(key),'[]');
});
test('a text handoff imports once and stays a draft', async t => {
  const original = globalThis.fetch;
  t.after(()=>{globalThis.fetch=original});
  const drafts = [];
  globalThis.fetch = async (url,{method,body}) => {
    assert.match(String(url),/drafts/);
    if(method === 'GET') return Response.json({accountId:'a',drafts});
    assert.equal(method,'POST');
    const data = JSON.parse(body);
    assert.equal(data.accountId,'a');
    const results = data.drafts.map(draft=>{
      drafts.push({draft,revision:1});
      return {id:draft.id,revision:1};
    });
    return Response.json({results});
  };
  const center = new PersistentPublishingCenter({storage:{getItem:()=>null}});
  const input=[{proposalId:'a'.repeat(43),title:'Review',content:'Unpublished text'}];
  assert.equal((await center.importMcpDrafts(input,'a')).imported,1);
  assert.equal((await center.importMcpDrafts(input,'a')).skipped,1);
  assert.equal(drafts.length,1);
  assert.equal(drafts[0].draft.status,'draft');
  await assert.rejects(center.importMcpDrafts(input,'b'),/account changed/);
});
