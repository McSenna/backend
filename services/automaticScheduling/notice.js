'use strict';
const Notification = require('../../models/Notification');
const notice = async (row, type, session, discriminator, {previousSlotStart=null}={}) => {
  await Notification.updateOne({dedupeKey:`automatic:${row._id}:${type}:${discriminator}`}, {$setOnInsert:{
    recipient:row.resident,appointment:row._id,type,title:'Appointment update',
    body:'You have an appointment update. Open MaslogCare to view the details.',tone:'info',sms:{previousSlotStart},
  }},{upsert:true,session});
};
module.exports = { notice };
