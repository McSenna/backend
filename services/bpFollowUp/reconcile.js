"use strict";
const reconcileAccount=(residentId,options)=>require("./runner").runForAccount(residentId,options);
const reconcileUnlinked=async()=>({state:"clinical_episode_required"});
module.exports={reconcileAccount,reconcileUnlinked};
