import assert from 'node:assert/strict';
import { open } from 'node:fs/promises';
import pg from 'pg';
import { loadConfig } from '../src/config.mjs';
import { privateVisitorService, protectedCredentialsPath } from '../src/private-demo-visitor.mjs';

const args=Object.fromEntries(process.argv.slice(2).reduce((pairs,value,index,all)=>index%2?pairs:[...pairs,[value,all[index+1]]],[]));
const allowed=new Set(['commerce','tontine','agriculture','education','ventureworks','fleet-guard','tourism','logistics','restaurant','morphoo']);
const platforms=(args['--platforms']??'').split(',').filter(Boolean);
if(args['--apply']!=='yes'||!platforms.length||new Set(platforms).size!==platforms.length||platforms.some(p=>!allowed.has(p))) throw Error('EXPLICIT_APPROVED_PLATFORMS_REQUIRED');
const config=loadConfig();
const path=await protectedCredentialsPath(args['--receipt-out']);
const receipt=await open(path,'wx',0o600);
const pool=new pg.Pool({connectionString:config.databaseUrl??process.env.DATABASE_URL});
try {
 const service=privateVisitorService(pool,config);
 const account=(await pool.query('SELECT id,password_hash FROM platform.users WHERE email=$1',[args['--email']])).rows[0];
 if(!account) throw Error('ACCOUNT_NOT_FOUND');
 const grants=(await pool.query('SELECT id,platform,tenants,personas,demo_set FROM platform.demo_access_grants WHERE user_id=$1 AND platform=ANY($2::text[])',[account.id,platforms])).rows;
 assert.equal(grants.length,platforms.length,'exactly one existing grant per approved product required');
 assert.deepEqual(grants.map(g=>g.platform).sort(),[...platforms].sort(),'each explicitly requested product must have exactly one existing grant');
 await receipt.writeFile(JSON.stringify({startedAt:new Date().toISOString(),platforms})+'\n'); await receipt.sync();
 for(const grant of grants) {
  const result=await service.renewPrivate({grantId:grant.id,email:args['--email'],operatorRef:args['--operator-ref'],apply:args['--apply']});
  const after=(await pool.query('SELECT id,platform,tenants,personas,demo_set FROM platform.demo_access_grants WHERE id=$1',[grant.id])).rows[0];
  assert.deepEqual(after,grant,'original grant and workspaces must be preserved');
  assert.equal((await pool.query('SELECT password_hash FROM platform.users WHERE id=$1',[account.id])).rows[0].password_hash,account.password_hash);
  await receipt.writeFile(JSON.stringify({...result,passwordPreserved:true,workspacesPreserved:true})+'\n'); await receipt.sync();
  console.log(JSON.stringify({platform:result.platform,expiresAt:result.expiresAt,alreadyActive:result.duplicate}));
 }
} finally {await pool.end();await receipt.close();}
