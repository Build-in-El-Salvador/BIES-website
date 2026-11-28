// Cloudflare entry point. The same request handlers and storage logic run in local preview.
import { DurableObject } from 'cloudflare:workers';
import { MembershipApplications as ApplicationStore } from './membership-store.js';
export { default } from './worker.js';

export class MembershipApplications extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.store = new ApplicationStore(ctx,env);
  }
  fetch(request) { return this.store.fetch(request); }
  alarm() { return this.store.alarm(); }
}
