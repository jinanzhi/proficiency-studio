'use strict';
// One policy for the editor preview and the launch command. Never write limits back.
function launchPolicy({memorySaver=true,context,ubatchSize},largeDraft,freeMiB){
  const requested=Number(ubatchSize)||512;
  const long=Number(context)>65536;
  const cap=long&&freeMiB<4096?128:256;
  return {ubatch:memorySaver?Math.min(requested,cap):requested,
    skipDraft:Boolean(memorySaver&&long&&largeDraft)};
}
if(typeof module!=='undefined')module.exports=launchPolicy;
