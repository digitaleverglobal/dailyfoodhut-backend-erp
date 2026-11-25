// Dry run: node scripts/repriceMixerLatestPurchase.js
// Apply the reviewed plan: node scripts/repriceMixerLatestPurchase.js --apply
// Loads model definitions only: no application boot, schema sync or seed writes.
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { Sequelize, DataTypes } = require('sequelize');
const { buildItemUnitCostResolver } = require('../shared/itemUnitCostResolver');
const { calculateMixerPurchasePrice } = require('../shared/mixerPurchaseCost');
const sequelize = new Sequelize(process.env.DB_NAME,process.env.DB_USER,process.env.DB_PASSWORD,{
  host:process.env.DB_HOST,port:process.env.DB_PORT||3306,dialect:'mysql',logging:false,
  timezone:'+06:00',dialectOptions:{connectTimeout:10000},retry:{max:0},
});
const names=['manufacture','itemMaster','mixer','receivedProduct','inventoryMaster'];
const models=Object.fromEntries(names.map(name=>[name,require(`../app/modules/${name}/${name}.model`)(sequelize,DataTypes)]));
const quote=name=>sequelize.getQueryInterface().queryGenerator.quoteTable(models[name].getTableName());
const array=value=>{if(Array.isArray(value))return value;try{return JSON.parse(value||'[]')}catch{return []}};
const prefix='\n__MIXER_META__=';
const apply=process.argv.includes('--apply');

async function main(){
  await sequelize.transaction(async transaction=>{
    const rows={};
    for(const name of names){
      rows[name]=await sequelize.query(`SELECT * FROM ${quote(name)} WHERE deletedAt IS NULL${apply?' FOR UPDATE':''}`,{type:Sequelize.QueryTypes.SELECT,transaction});
    }
    const purchases=rows.manufacture.sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))||b.Id-a.Id);
    const byId=new Map(rows.itemMaster.map(row=>[Number(row.Id),row]));
    const db={manufacture:{findAll:async()=>purchases},itemMaster:{
      findAll:async()=>rows.itemMaster.filter(row=>!row.productId),
      findOne:async({where})=>byId.get(Number(where.Id)),
    }};
    const unitCostOf=await buildItemUnitCostResolver({db});
    const plan=[];const skipped=[];const priceByMixer=new Map();
    const add=(table,row,changes)=>{if(Object.entries(changes).some(([key,value])=>key==='purchase_price'?Number(row[key])!==Number(value):JSON.stringify(Array.isArray(value)?array(row[key]):row[key])!==JSON.stringify(value)))plan.push({table,id:row.Id,before:Object.fromEntries(Object.keys(changes).map(key=>[key,row[key]])),changes});};
    for(const mixer of rows.mixer){
      const at=String(mixer.note||'').lastIndexOf(prefix);
      if(at<0){skipped.push({id:mixer.Id,reason:'No stored recipe'});continue;}
      let meta;
      try{meta=JSON.parse(mixer.note.slice(at+prefix.length));}catch{skipped.push({id:mixer.Id,reason:'Invalid stored recipe'});continue;}
      if(!meta.mixItems?.length){skipped.push({id:mixer.Id,reason:'No stored raw materials; manual price may include unrecorded materials'});continue;}
      let price;
      try{price=await calculateMixerPurchasePrice({db,unitCostOf,mixItems:meta.mixItems,packagingItems:meta.packagingItems,combo:mixer.combo,unitWage:mixer.unitWage,othersCost:mixer.othersCost});}
      catch(error){skipped.push({id:mixer.Id,reason:error.message});continue;}
      priceByMixer.set(Number(mixer.Id),price);
      meta.purchase_price=price;
      meta.variants=array(meta.variants).map(v=>({...v,purchase_price:price}));
      add('mixer',mixer,{note:mixer.note.slice(0,at)+prefix+JSON.stringify(meta)});
      for(const receipt of rows.receivedProduct.filter(r=>r.source==='Mixer'&&r.batchId===`mixer-${mixer.Id}`)){
        add('receivedProduct',receipt,{purchase_price:price,variants:array(receipt.variants).map(v=>({...v,purchase_price:price}))});
      }
    }
    // Only the latest receipt determines the displayed product price. A later
    // supplier receipt must not be overwritten by an older Mixer batch.
    for(const stock of rows.inventoryMaster){
      const receipt=rows.receivedProduct.filter(r=>Number(r.productId)===Number(stock.productId)).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))||b.Id-a.Id)[0];
      if(receipt?.source!=='Mixer')continue;
      const price=priceByMixer.get(Number(String(receipt.batchId).replace(/^mixer-/,'')));
      if(price===undefined)continue;
      add('inventoryMaster',stock,{purchase_price:price,variants:array(stock.variants).map(v=>({...v,purchase_price:price}))});
    }
    const counts={};for(const change of plan)counts[change.table]=(counts[change.table]||0)+1;
    const output={mode:apply?'apply':'dry-run',counts,skipped,plan};
    const directory=path.join(__dirname,'backups');fs.mkdirSync(directory,{recursive:true});
    const filename=path.join(directory,`mixer-latest-cost-${Date.now()}.json`);
    fs.writeFileSync(filename,JSON.stringify(output,null,2),{mode:0o600});
    console.log(JSON.stringify({mode:output.mode,counts,skipped,reviewFile:filename},null,2));
    if(apply){
      for(const change of plan){
        const values=Object.fromEntries(Object.entries(change.changes).map(([key,value])=>[key,Array.isArray(value)?JSON.stringify(value):value]));
        await sequelize.getQueryInterface().bulkUpdate(models[change.table].getTableName(),values,{Id:change.id},{transaction});
      }
    }
  });
}
main().catch(error=>{console.error(`Repricing failed: ${error.name} (${error.original?.code||'see query validation'})`);process.exitCode=1}).finally(()=>sequelize.close());
