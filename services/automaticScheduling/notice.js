'use strict';
const Notification = require('../../models/Notification');
const { queueNumberText } = require('../../utils/queueNumberText');
const notice = async (row, type, session, discriminator, {previousSlotStart=null}={}) => {
  await Notification.updateOne({dedupeKey:`automatic:${row._id}:${type}:${discriminator}`}, {$setOnInsert:{
    recipient:row.resident,appointment:row._id,type,title:'Appointment update',
    body:['You have an appointment update. Open MaslogCare to view the details.',type!=='appointment_cancelled'&&row.queueNumber?`Queue number: ${queueNumberText(row.queueNumber)}.`:null].filter(Boolean).join(' '),tone:'info',sms:{previousSlotStart},
  }},{upsert:true,session});
};
module.exports = { notice };
