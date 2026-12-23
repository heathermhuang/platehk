import {WorkerEntrypoint} from 'cloudflare:workers';
import {lookupContact} from '../market-store.mjs';
import {json, readJsonBody} from '../http.mjs';

export {default} from '../index.mjs';

// Only the named service binding gets this handler. The public fetch
// handler has no route for reading numbers, including with a control token.
export class ContactLookup extends WorkerEntrypoint {
  async fetch(request) {
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/lookup') {
      return json({error:'not_found'}, 404);
    }
    try {
      const contact = await lookupContact(this.env.STORE, await readJsonBody(request, 1024));
      return contact ? json(contact) : json({error:'not_found'}, 404);
    } catch {
      return json({error:'unavailable'}, 503);
    }
  }
}
