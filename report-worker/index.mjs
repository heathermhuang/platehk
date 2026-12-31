import {collect} from "./google.mjs";
import {message} from "./message.mjs";

const WEEKLY = "0 1 * * MON";
const sender = "reports@members.plate.hk";
const json = {httpMetadata:{contentType:"application/json",cacheControl:"private, no-store"}};

async function once(store, key, data) {
  return store.put(key, JSON.stringify(data), {...json,onlyIf:new Headers({"If-None-Match":"*"})});
}

async function deliver(env, key, content) {
  // A crash after mail submission must not cause another send. Check the receipt
  // and mailbox manually before replaying a delivery with uncertain acceptance.
  const lock = await once(env.REPORTS, key, {state:"sending",at:new Date().toISOString()});
  if (!lock) return "already claimed";
  const sent = await env.MAIL.send({from:{email:sender,name:"Plate.hk Search Reports"},
    to:env.RECIPIENT,...content});
  if (!sent?.messageId) throw new Error("No mail receipt");
  const receipt = await env.REPORTS.put(key, JSON.stringify({state:"accepted",
    at:new Date().toISOString(),messageId:sent.messageId}), {...json,onlyIf:{etagMatches:lock.etag}});
  if (!receipt) throw new Error("Mail receipt changed");
  return "accepted";
}

export async function run(event, env, fetcher = fetch) {
  const test = event.cron === "*/3 * * * *" && Boolean(env.VERIFY_UNTIL);
  const now = event.scheduledTime;
  if (test) {
    const until = Date.parse(env.VERIFY_UNTIL);
    if (!Number.isFinite(until) || now > until || until-now > 3600000) return "expired";
  } else if (event.cron !== WEEKLY || env.VERIFY_UNTIL) {
    return "ignored";
  }
  const runId = test ? "verification/"+env.VERIFY_UNTIL : "weekly/"+new Date(now).toISOString().slice(0,10);
  if (await env.REPORTS.head(runId+"/complete.json")) return "complete";
  let stage = "collection";
  try {
    if (!env.RECIPIENT || !env.GOOGLE_OAUTH) throw new Error("Incomplete configuration");
    let data = await collect(env, now, fetcher);
    const end = data.current.end;
    stage = "storage";
    const prefix = test ? runId : "reports/"+end;
    const stored = await once(env.REPORTS,prefix+"/google-search.json",data);
    if (!stored) {
      const previous = await env.REPORTS.get(prefix+"/google-search.json");
      if (!previous || previous.size > 16 * 1024 * 1024) throw new Error("Missing snapshot");
      data = await previous.json();
      if (data.current.end !== end || data.property !== "sc-domain:plate.hk") throw new Error("Snapshot mismatch");
    }
    const report = message(data,test);
    await once(env.REPORTS,prefix+"/summary.json",report);
    stage = "delivery";
    const status = await deliver(env,prefix+"/delivery.json",report);
    if (status !== "accepted") {
      const existing = await env.REPORTS.get(prefix+"/delivery.json");
      if (!existing || existing.size>4096 || (await existing.json()).state!=="accepted") {
        throw new Error("Check delivery");
      }
    }
    await once(env.REPORTS,runId+"/complete.json",{end,prefix,status});
    console.log(JSON.stringify({event:"report_complete",end,status,test}));
    return status;
  } catch {
    // Never serialize OAuth credentials, upstream bodies or email errors into logs.
    console.error(JSON.stringify({event:"report_failed",stage,test}));
    if (!test && stage==="collection") {
      try {
        const note = "The weekly Plate.hk report could not retrieve complete Google data. Check read-only authorization and data availability. The prior report is unchanged.";
        await deliver(env,runId+"/alert.json",{subject:"Plate.hk report needs attention",text:note,html:"<p>"+note+"</p>"});
      } catch { console.error("Report failure notification unavailable"); }
    }
    throw new Error("Search report failed during "+stage);
  }
}

export default {
  async scheduled(event, env) {
    await run(event, env);
  }
};
