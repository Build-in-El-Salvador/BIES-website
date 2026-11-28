// Private binding. The website supplies validated entries and verified Calendly deliveries.
const DAY = 86400000;
export class MembershipApplications {
  constructor(state) {
    this.state = state;
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS applications (
      seq INTEGER PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL,
      booking_ref TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'applied', interview_at INTEGER, entry TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY, previous TEXT, next TEXT, ref TEXT, created INTEGER NOT NULL, start INTEGER NOT NULL,
      canceled INTEGER NOT NULL, rescheduled INTEGER NOT NULL, observed INTEGER NOT NULL)`);
    for (const field of ['previous','next','ref']) this.sql.exec('CREATE INDEX IF NOT EXISTS booking_'+field+' ON bookings('+field+')');
  }
  async scheduleCleanup() {
    if (await this.state.storage.getAlarm() === null) await this.state.storage.setAlarm(Date.now() + DAY);
  }
  async alarm() {
    this.state.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM applications WHERE updated_at <= 1000*unixepoch('now','-12 months')");
      this.sql.exec('DELETE FROM bookings WHERE (ref IS NULL AND observed < ?) OR (ref IS NOT NULL AND NOT EXISTS(SELECT 1 FROM applications WHERE booking_ref=bookings.ref))', Date.now()-7*DAY);
    });
    if (this.sql.exec('SELECT 1 FROM applications UNION ALL SELECT 1 FROM bookings LIMIT 1').toArray().length) await this.state.storage.setAlarm(Date.now()+DAY);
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
  async fetch(req) {
    const {op,...data} = await req.json();
    if (op === 'list') {
      const rows = this.sql.exec('SELECT seq,request_id,created_at,status,interview_at,entry FROM applications WHERE seq < ? ORDER BY seq DESC LIMIT 51',data.before).toArray();
      const page = rows.slice(0,50);
      return Response.json({items:page.map(row => ({...JSON.parse(row.entry),seq:row.seq,applicationId:row.request_id,createdAt:row.created_at,status:row.status,interviewAt:row.interview_at})),next:rows.length>50?page.at(-1).seq:null});
    }
    if (op === 'book') {
      await this.scheduleCleanup();
      this.state.storage.transactionSync(() => this.recordBooking(data.booking));
      return new Response(null,{status:204});
    }
    if (op === 'known') return this.receipt(data.id,data.hash);
    if (op !== 'save') return new Response(null,{status:400});
    await this.scheduleCleanup();
    const now = Date.now();
    this.sql.exec(`INSERT INTO applications(request_id,fingerprint,booking_ref,created_at,updated_at,entry)
      VALUES(?,?,?,?,?,?) ON CONFLICT(request_id) DO NOTHING`,data.id,data.hash,crypto.randomUUID(),now,now,JSON.stringify(data.entry));
    return this.receipt(data.id,data.hash);
  }
}
