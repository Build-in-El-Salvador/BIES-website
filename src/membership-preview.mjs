// Node 22 local equivalent of the membership SQLite binding. Preview data is private.
import { DatabaseSync } from 'node:sqlite';
import { MembershipApplications } from './membership-store.js';

export function localMemberships(filename=':memory:', env={}) {
  const db = new DatabaseSync(filename);
  let alarm = null;
  const storage = {
    sql:{ exec(query,...values) {
      const rows = db.prepare(query).all(...values);
      return {toArray:() => rows};
    }},
    transactionSync(fn) {
      db.exec('BEGIN');
      try { const result = fn(); db.exec('COMMIT'); return result; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    getAlarm:async () => alarm,
    setAlarm:async time => { alarm=time; },
  };
  const object = new MembershipApplications({storage},env);
  const limits = new Map();
  return {
    cleanup:() => { alarm=null; return object.alarm(); },
    bindings:{
      MEMBERSHIP_APPLICATIONS:{
        idFromName:name => name,
        get:() => ({fetch:(url,options) => object.fetch(new Request(url,options))}),
      },
      MEMBERSHIP_LIMIT:{async limit({key}) {
        const now=Date.now(), bucket=limits.get(key);
        if (!bucket || now-bucket.start>=60000) {
          for(const [id,b] of limits) if(now-b.start>=60000) limits.delete(id);
          limits.set(key,{start:now,count:1});return {success:true};
        }
        return {success:++bucket.count<=12};
      }},
    },
  };
}
