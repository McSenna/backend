"use strict";
// Compatibility entry points. Numeric classifications never create appointments.
const Episode=require("../../models/CareEpisode");
const {reconcileEpisode}=require("../automaticScheduling/transitions");
const {runAutomaticScheduling}=require("../automaticScheduling/worker");
const runForAccount=async(residentId,options)=>{
 for(const episode of await Episode.find({resident:residentId,kind:"bp"}).select("_id").lean())await reconcileEpisode(episode._id,options);
 return {state:"clinical_episode_required"};
};
const runForAccounts=async(ids,options)=>{for(const id of ids)await runForAccount(id,options);};
const runForRecords=async()=>{};
module.exports={runForAccount,runForAccounts,runForRecords,runBpFollowUpSweep:runAutomaticScheduling};
