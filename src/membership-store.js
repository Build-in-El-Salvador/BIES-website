// Private binding. The website supplies validated entries and verified Calendly deliveries.
import { provisionAccount } from './membership-provision.js';
const DAY = 86400000;
export class MembershipApplications {
  constructor(state, env={}) {
    this.env=env;
    this.state = state;
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS applications (
      seq INTEGER PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL,
      booking_ref TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'applied', interview_at INTEGER, entry TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY, previous TEXT, next TEXT, ref TEXT, created INTEGER NOT NULL, start INTEGER NOT NULL,
      canceled INTEGER NOT NULL, rescheduled INTEGER NOT NULL, observed INTEGER NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS intake_decisions (
      request_id TEXT PRIMARY KEY REFERENCES applications(request_id) ON DELETE CASCADE,
      decision TEXT NOT NULL CHECK(decision='declined'))`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS intake_provision (
      request_id TEXT PRIMARY KEY REFERENCES applications(request_id) ON DELETE CASCADE,
      email TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL)`);
    // "Keep me up to date with the latest BIES events and opportunities", ticked on any plan's form
    // (Explorer too, whose application itself lives in the app): read by the CRM sheet's sync.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS email_updates (
      seq INTEGER PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, email TEXT NOT NULL,
      plan TEXT NOT NULL, created_at INTEGER NOT NULL)`);
    for (const field of ['previous','next','ref']) this.sql.exec('CREATE INDEX IF NOT EXISTS booking_'+field+' ON bookings('+field+')');
  }
  async scheduleCleanup(time=Date.now()+DAY) {
    const current=await this.state.storage.getAlarm();
    if(current===null || current>time)await this.state.storage.setAlarm(time);
  }
  async alarm() {
    this.state.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM applications WHERE updated_at <= 1000*unixepoch('now','-12 months')");
      this.sql.exec("DELETE FROM email_updates WHERE created_at <= 1000*unixepoch('now','-12 months')");
      this.sql.exec('DELETE FROM intake_provision WHERE NOT EXISTS(SELECT 1 FROM applications WHERE request_id=intake_provision.request_id)');
      this.sql.exec('DELETE FROM intake_decisions WHERE NOT EXISTS(SELECT 1 FROM applications WHERE request_id=intake_decisions.request_id)');
      this.sql.exec('DELETE FROM bookings WHERE (ref IS NULL AND observed < ?) OR (ref IS NOT NULL AND NOT EXISTS(SELECT 1 FROM applications WHERE booking_ref=bookings.ref))', Date.now()-7*DAY);
    });
    const jobs=this.sql.exec('SELECT request_id,email,attempts FROM intake_provision WHERE due<=? ORDER BY due LIMIT 8',Date.now()).toArray();
    await Promise.all(jobs.map(async job=>{
      try {
        await provisionAccount(this.env,job.request_id,job.email);
        this.sql.exec('DELETE FROM intake_provision WHERE request_id=?',job.request_id);
      } catch {
        const delay=Math.min(DAY,30000*2**Math.min(job.attempts,12));
        this.sql.exec('UPDATE intake_provision SET attempts=attempts+1,due=? WHERE request_id=?',Date.now()+delay,job.request_id);
      }
    }));
    const due=this.sql.exec('SELECT MIN(due) AS due FROM intake_provision').toArray()[0].due;
    if (this.sql.exec('SELECT 1 FROM applications UNION ALL SELECT 1 FROM bookings UNION ALL SELECT 1 FROM email_updates LIMIT 1').toArray().length) await this.scheduleCleanup(Math.min(due??Infinity,Date.now()+DAY));
  }
  receipt(id, hash) {
    const row = this.sql.exec('SELECT fingerprint,booking_ref FROM applications WHERE request_id=?',id).toArray()[0];
    if (!row) return new Response(null,{status:404});
    return row.fingerprint === hash ? Response.json({ok:true,bookingRef:row.booking_ref}) : Response.json({error:'receipt_conflict'},{status:409});
  }
  recordBooking(b) {
    // Reschedules can arrive in either order. Calendly links the old and replacement invitees.
    const prior = this.sql.exec('SELECT ref FROM bookings WHERE id IN (?,?,?) OR previous=? OR next=?',b.id,b.previous,b.next,b.id,b.id).toArray();
    const direct = b.ref && this.sql.exec('SELECT booking_ref FROM applications WHERE booking_ref=?',b.ref).toArray()[0]?.booking_ref;
    const ref = prior.find(row => row.ref)?.ref || direct || null;
    if (!ref && !prior.length && !b.previous && !b.next && !b.rescheduled) return;
    this.sql.exec(`INSERT INTO bookings VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      previous=coalesce(bookings.previous,excluded.previous),next=coalesce(bookings.next,excluded.next),
      ref=coalesce(bookings.ref,excluded.ref),canceled=max(bookings.canceled,excluded.canceled),
      rescheduled=max(bookings.rescheduled,excluded.rescheduled)`,b.id,b.previous,b.next,ref,b.created,b.start,b.canceled,b.rescheduled,Date.now());
    if (!ref) return;
    this.sql.exec(`WITH RECURSIVE chain(id) AS (
      SELECT ? UNION SELECT b.id FROM chain c JOIN bookings parent ON parent.id=c.id
      JOIN bookings b ON b.previous=c.id OR b.next=c.id OR b.id=parent.previous OR b.id=parent.next
      WHERE b.ref IS NULL OR b.ref=?
    ) UPDATE bookings SET ref=? WHERE ref IS NULL AND id IN (SELECT id FROM chain)`,b.id,ref,ref);
    const leaf = this.sql.exec(`SELECT canceled,rescheduled,start FROM bookings AS b WHERE ref=?
      AND NOT EXISTS(SELECT 1 FROM bookings AS successor WHERE successor.ref=b.ref AND (successor.previous=b.id OR successor.id=b.next))
      ORDER BY canceled ASC, created DESC, id DESC LIMIT 1`,ref).toArray()[0];
    if (!leaf) return;
    const status = !leaf.canceled ? 'interview_booked' : leaf.rescheduled ? 'rescheduling' : 'interview_canceled';
    const start = leaf.canceled ? null : leaf.start;
    this.sql.exec('UPDATE applications SET status=?,interview_at=?,updated_at=? WHERE booking_ref=? AND (status<>? OR interview_at IS NOT ?)',status,start,Date.now(),ref,status,start);
  }
  optIn(id, optin, now) {
    this.sql.exec('INSERT INTO email_updates(request_id,name,email,plan,created_at) VALUES(?,?,?,?,?) ON CONFLICT(request_id) DO NOTHING',
      id, optin.name, optin.email, optin.plan, now);
  }
  async fetch(req) {
    const {op,...data} = await req.json();
    if (op === 'optins') {
      const rows=this.sql.exec('SELECT seq,name,email,plan,created_at FROM email_updates WHERE seq > ? ORDER BY seq LIMIT 101',data.after).toArray();
      const page=rows.slice(0,100);
      return Response.json({items:page.map(row=>({seq:row.seq,name:row.name,email:row.email,plan:row.plan,at:new Date(row.created_at).toISOString()})),
        next:rows.length>100?page.at(-1).seq:null});
    }
    if (op === 'optin') {
      await this.scheduleCleanup();
      this.optIn(data.id, data.optin, Date.now());
      return new Response(null,{status:204});
    }
    if(op==='decide'){
      const found=this.state.storage.transactionSync(()=>{
        if(!this.sql.exec('SELECT 1 FROM applications WHERE request_id=?',data.id).toArray().length)return false;
        if(data.decision==='declined')this.sql.exec("INSERT INTO intake_decisions VALUES(?,'declined') ON CONFLICT DO NOTHING",data.id);
        else this.sql.exec('DELETE FROM intake_decisions WHERE request_id=?',data.id);
        this.sql.exec('UPDATE applications SET updated_at=? WHERE request_id=?',Date.now(),data.id);
        return true;
      });
      return Response.json(found?{ok:true}:{error:'not_found'},{status:found?200:404});
    }
    if (op === 'list') {
      const filter=data.filter||'all';
      const rows=this.sql.exec(`SELECT a.seq,a.request_id,a.created_at,a.status,a.interview_at,a.entry,coalesce(d.decision,'open') AS decision
        FROM applications a LEFT JOIN intake_decisions d ON d.request_id=a.request_id
        WHERE a.seq < ? AND (?='all' OR coalesce(d.decision,'open')=?) ORDER BY a.seq DESC LIMIT 51`,data.before,filter,filter).toArray();
      const page = rows.slice(0,50);
      return Response.json({items:page.map(row => ({...JSON.parse(row.entry),seq:row.seq,decision:row.decision,applicationId:row.request_id,createdAt:row.created_at,status:row.status,interviewAt:row.interview_at})),next:rows.length>50?page.at(-1).seq:null});
    }
    if (op === 'book') {
      await this.scheduleCleanup();
      this.state.storage.transactionSync(() => this.recordBooking(data.booking));
      return new Response(null,{status:204});
    }
    if (op === 'known') return this.receipt(data.id,data.hash);
    if (op !== 'save') return new Response(null,{status:400});
    const now=Date.now();
    await this.scheduleCleanup(data.email?now+1000:now+DAY);
    this.state.storage.transactionSync(()=>{
      const inserted=this.sql.exec(`INSERT INTO applications(request_id,fingerprint,booking_ref,created_at,updated_at,entry)
      VALUES(?,?,?,?,?,?) ON CONFLICT(request_id) DO NOTHING RETURNING request_id`,data.id,data.hash,crypto.randomUUID(),now,now,JSON.stringify(data.entry)).toArray();
      if(inserted.length && data.email)this.sql.exec('INSERT INTO intake_provision(request_id,email,due) VALUES(?,?,?)',data.id,data.email,now);
      if(inserted.length && data.optin)this.optIn(data.id,data.optin,now);
    });
    return this.receipt(data.id,data.hash);
  }
}
