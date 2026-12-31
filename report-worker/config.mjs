// Generate a deployment config outside the tracked tree. The recipient is
// both the verified Google identity and the only allowed email destination.
import {mkdirSync,writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";

const out=fileURLToPath(new URL("../.tmp/search-reports/",import.meta.url));
const mode=process.argv[2];
const recipient=process.env.REPORT_RECIPIENT;
if(!["idle","verify","weekly"].includes(mode)||!recipient||!/^[^\s@,<>]+@[^\s@,<>]+$/.test(recipient)||recipient!==recipient.toLowerCase()){
  throw new Error("Supply REPORT_RECIPIENT and choose idle, verify or weekly");
}
const config={
  name:"platehk-search-reports",
  main:"../../report-worker/index.mjs",
  compatibility_date:"2026-12-31",
  workers_dev:false,
  preview_urls:false,
  observability:{enabled:true,head_sampling_rate:1},
  r2_buckets:[{binding:"REPORTS",bucket_name:"platehk-search-reports-private"}],
  send_email:[{name:"MAIL",allowed_destination_addresses:[recipient],allowed_sender_addresses:["reports@members.plate.hk"]}],
  vars:{RECIPIENT:recipient},
  triggers:{crons:mode==="weekly"?["0 1 * * MON"]:mode==="verify"?["*/3 * * * *"]:[]}
};
if(mode==="verify")config.vars.VERIFY_UNTIL=new Date(Date.now()+30*60*1000).toISOString();
mkdirSync(out,{recursive:true,mode:0o700});
writeFileSync(resolve(out,"wrangler.jsonc"),JSON.stringify(config,null,2)+"\n",{mode:0o600});
console.log("Configured "+mode+" reporting"+(config.vars.VERIFY_UNTIL?" until "+config.vars.VERIFY_UNTIL:""));
