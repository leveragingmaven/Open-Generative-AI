import test from 'node:test';
import assert from 'node:assert/strict';
import {checkCreatorOsRateLimit,requireCreatorOsRateLimit} from '../src/lib/creatorOsRateLimit.js';
import {handleAgentExecutionFromConversationRoute} from '../app/api/agent-execution/from-conversation/route.js';

test('preparation uses the member bucket even when a client claims agency funding', async () => {
  const identity = {accountId:'a',identityKey:'member-a'};
  const res=await handleAgentExecutionFromConversationRoute({agencyFunded:true}, {
    authenticate:async()=>({identity}),
    rateLimit:(_req,who,config)=>{
      assert.equal(who,identity);
      assert.deepEqual(config,{agencyFunded:false});
      return new Response(null,{status:429});
    }
  });
  assert.equal(res.status,429);
});

test('per-identity funded and BYOK limits independently enforce burst, minute and reset', () => {
  for(const [agencyFunded,burst,limit] of [[true,12,60],[false,20,120]]) {
    const run=(now,id)=>checkCreatorOsRateLimit({identityKey:id,agencyFunded,now});
    const id='burst-'+agencyFunded;
    for(let i=0;i<burst;i++)assert.equal(run(100000,id).allowed,true);
    assert.equal(run(100000,id).allowed,false);
    assert.equal(run(100000,id+'-other').allowed,true);
    assert.equal(run(110001,id).allowed,true);
    for(let i=0;i<limit;i++)assert.equal(run(200000+i*(agencyFunded?900:500),'minute').allowed,true);
    assert.equal(run(259999,'minute').allowed,false);
    assert.equal(run(260001,'minute').allowed,true);
  }
  assert.equal(requireCreatorOsRateLimit({},null,{agencyFunded:true}).status,503);
});
