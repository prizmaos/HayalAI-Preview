import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildVideoConsent, resumeVideoState, videoFileName} from '../src/backend/ai/hayal/videoStudioPolicy.ts';
const req={taskId:'a',accountRef:'b',promptText:'A small paper boat',ratio:'1280:720',duration:5};
test('studio requires explicit provider budget and exact price acceptance',()=>{
 assert.throws(()=>buildVideoConsent(req,false,true,150));
 assert.throws(()=>buildVideoConsent(req,true,false,150));
 assert.throws(()=>buildVideoConsent(req,true,true,149));
 const c=buildVideoConsent(req,true,true,150);
 assert.equal(c.approvedPrompt,req.promptText);assert.equal(c.maxCredits,150);assert.equal(c.taskId,'a');
});
test('resume uncertain in-flight submission never offers resend',()=>{
 assert.equal(resumeVideoState('submitting'),'uncertain');
 assert.equal(resumeVideoState('accepted'),'accepted');
 assert.equal(resumeVideoState('completed'),'completed');
});
test('local file path derives strictly from opaque UUID',()=>{
 assert.equal(videoFileName('17f20503-6c24-4c16-946b-35dbbce2af2f'),'17f20503-6c24-4c16-946b-35dbbce2af2f.mp4');
 assert.throws(()=>videoFileName('../../secret'));
});
