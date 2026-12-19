import assert from 'node:assert/strict';
import { it } from 'node:test';
import { startService } from './helpers.mjs';
import { hashPassword } from '../src/security.mjs';

it('renews all ten expired private product grants without changing accounts or workspaces; rejects revoked and disabled access', async () => {
 const platforms=['commerce','tontine','agriculture','education','ventureworks','fleet-guard','tourism','logistics','restaurant','morphoo'];
 const env={ADS_ENV:'demo',DEMO_MODE:'1',DEMO_ACCESS_ENABLED:'0',DEMO_ACCESS_PRIVATE_ENABLED:'1'};
 for(const p of platforms) env['DEMO_ACCESS_CHECK_SECRET_'+p.replace(/-/g,'_').toUpperCase()]='renewal-test-'+ 'x'.repeat(40);
 const svc=await startService({env});
 try {
  const service=svc.app.demoAccess;
  for(const key of platforms) {
   const registry=service.platformOf(key);
   await svc.pool.query("INSERT INTO platform.oauth_clients(client_id,display_name,redirect_uris,post_logout_redirect_uris,allow_personal_workspace,self_service_roles) VALUES ($1,$2,$3,$3,true,$4)",[registry.clientId,key,['https://'+key+'.demo.africadigitalsynergy.com/'],registry.personas.filter(p=>p.org==='personal').flatMap(p=>p.roles)]);
   const email='renewal-'+key+'@example.test';
   const original=await service.provisionPrivate({email,platform:key,passwordHash:await hashPassword('Renewal-fixture-password-2026'),operatorRef:'renewal-test'});
   const snapshot=async()=> (await svc.pool.query("SELECT u.password_hash,g.tenants,g.personas,g.demo_set,(SELECT count(*)::int FROM platform.organizations) AS organizations FROM platform.demo_access_grants g JOIN platform.users u ON u.id=g.user_id WHERE g.id=$1",[original.grantId])).rows[0];
   const before=await snapshot();
   await svc.pool.query("UPDATE platform.demo_access_grants SET expires_at=now()-interval '1 second' WHERE id=$1",[original.grantId]);
   await service.housekeeping();
   assert.equal((await svc.pool.query('SELECT status FROM platform.demo_access_grants WHERE id=$1',[original.grantId])).rows[0].status,'expired');
   const args={grantId:original.grantId,email,operatorRef:'renewal-test',apply:'yes'};
   await assert.rejects(service.renewPrivate({...args,apply:'no'}),/EXPLICIT_APPLY/);
   await assert.rejects(service.renewPrivate({...args,operatorRef:undefined}),/INPUT_INVALID/);
   await assert.rejects(service.renewPrivate({...args,operatorRef:{}}),/INPUT_INVALID/);
   await assert.rejects(service.renewPrivate({...args,email:'other@example.test'}),/NOT_FOUND/);
   const renewed=await service.renewPrivate(args);
   const remaining=new Date(renewed.expiresAt)-Date.now();
   assert.ok(remaining>29*86400000 && remaining<=30*86400000);
   assert.deepEqual(await snapshot(),before);
   assert.ok((await svc.pool.query('SELECT 1 FROM platform.product_roles WHERE user_id=$1 AND client_id=$2',[original.userId,registry.clientId])).rowCount>0);
   const again=await service.renewPrivate(args);
   assert.equal(again.duplicate,true);assert.equal(again.expiresAt,renewed.expiresAt);
   await svc.pool.query("UPDATE platform.users SET status='disabled' WHERE id=$1",[original.userId]);
   await assert.rejects(service.renewPrivate(args),/ACCOUNT_NOT_ELIGIBLE/);
   await svc.pool.query("UPDATE platform.users SET status='active' WHERE id=$1",[original.userId]);
   await service.revokePrivate({grantId:original.grantId,operatorRef:'renewal-test'});
   await assert.rejects(service.renewPrivate(args),/RENEWAL_NOT_ALLOWED/);
  }
  assert.equal((await svc.pool.query("SELECT count(*)::int n FROM platform.identity_audit WHERE event_type='demo_access_private_renewed'")).rows[0].n,platforms.length);
  assert.equal(svc.mailer.outbox.length,0);
 } finally { await svc.stop(); }
});
