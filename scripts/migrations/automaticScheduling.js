'use strict';
require('dotenv').config();
process.env.TZ=process.env.APP_TIMEZONE || 'Asia/Manila';
const mongoose=require('mongoose');
const connectDB=require('../../config/db');
const {migrateAutomaticScheduling}=require('../../services/automaticScheduling/migration');
(async()=>{
 try{
  await connectDB();
  const apply=process.argv.includes('--apply');
  const counts=await migrateAutomaticScheduling({apply});
  console.log(JSON.stringify({mode:apply?'apply':'dry-run',...counts}));
 }catch(error){console.error('Automatic scheduling migration failed',error.name);process.exitCode=1;}
 finally{await mongoose.disconnect();}
})();
