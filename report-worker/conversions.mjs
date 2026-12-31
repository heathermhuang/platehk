// A separate, optional GA4 Viewer. Never reuse or broaden the Search Console grant.
const tokenUrl = "https://oauth2.googleapis.com/token";
const scope = "https://www.googleapis.com/auth/analytics.readonly";
const events = ["session_start","lookup_complete","lookup_success","shortlist_save","contact_open","contact_revealed","checkout_start","payment_verified","enquiry_member_click","enquiry_whatsapp_click"];
const assistants = new Set(["chatgpt.com","chat.openai.com","claude.ai","perplexity.ai","www.perplexity.ai","gemini.google.com","copilot.microsoft.com"]);
const base64url = bytes => btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const encode = object => base64url(new TextEncoder().encode(JSON.stringify(object)));

async function authorize(secret, google, fetcher) {
  const {client_email, private_key} = JSON.parse(secret);
  if (!/^platehk-analytics@[a-z0-9-]+\.iam\.gserviceaccount\.com$/.test(client_email)) throw Error("Wrong viewer");
  const der = atob(private_key.replace(/-----[^-]+-----|\s/g, ""));
  const alg = "RSASSA-PKCS1-v1_5";
  const key = await crypto.subtle.importKey("pkcs8", Uint8Array.from(der,c=>c.charCodeAt(0)), {name:alg,hash:"SHA-256"},false,["sign"]);
  const now = Math.floor(Date.now()/1000);
  const input = encode({alg:"RS256",typ:"JWT"})+"."+encode({iss:client_email,scope,aud:tokenUrl,iat:now,exp:now+600});
  const signature = await crypto.subtle.sign(alg,key,new TextEncoder().encode(input));
  const token = await google(fetcher,tokenUrl,{method:"POST",body:new URLSearchParams({
    grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion:input+"."+base64url(new Uint8Array(signature))
  })});
  if (!token.access_token || (token.scope && token.scope !== scope)) throw Error("Viewer unavailable");
  return {Authorization:"Bearer "+token.access_token,"Content-Type":"application/json"};
}

export function summarize(rows) {
  const result = {organic:{},assistants:{}};
  for (const row of rows) {
    const [source,medium,event] = row.dimensionValues.map(x=>x.value);
    const count = Number(row.metricValues[0].value);
    if (!events.includes(event) || !Number.isSafeInteger(count) || count<0) throw Error("Invalid event aggregate");
    const channel = assistants.has(source) || medium==="ai-assistant" ? result.assistants :
      medium==="organic" ? result.organic : null;
    if (channel) channel[event]=(channel[event]??0)+count;
  }
  return result;
}

export async function conversions(env,data,google,fetcher) {
  if (!env.GA4_VIEWER) return;
  const headers = await authorize(env.GA4_VIEWER,google,fetcher);
  const url="https://analyticsdata.googleapis.com/v1beta/properties/524225496:runReport";
  const result = {};
  for (const period of ["current","previous"]) {
    const days=data[period];
    const report = await google(fetcher,url,{method:"POST",headers,body:JSON.stringify({
      dateRanges:[{startDate:days.start,endDate:days.end}],
      dimensions:["sessionSource","sessionMedium","eventName"].map(name=>({name})),
      metrics:[{name:"eventCount"}],
      dimensionFilter:{filter:{fieldName:"eventName",inListFilter:{values:events}}},
      limit:"3000"
    })},1024*1024);
    const rows=report.rows??[];
    if (!rows.length || report.rowCount!==rows.length || report.metadata?.timeZone!=="Asia/Hong_Kong" ||
        report.metadata?.dataLossFromOtherRow || report.metadata?.samplingMetadatas?.length) {
      throw Error("Incomplete event report");
    }
    result[period] = summarize(rows);
  }
  return result;
}

export function conversionSection(data,heading,paragraph,table) {
  if (data.conversions===undefined) return;
  heading("Search and referral outcomes");
  if (!data.conversions) return paragraph("GA4 outcomes were unavailable. Check access and report completeness.");
  const {current,previous}=data.conversions;
  const names=["Session starts","Lookups","Results found","Saves","Contact opens","Contacts shown","Checkout starts","Verified payments","Private enquiry taps","WhatsApp taps"];
  const count=n=>n==null?"—":n.toLocaleString("en-US");
  table(["Event","Organic","Prior","AI refs","Prior"],events.map((key,i)=>[
    names[i],count(current.organic[key]),count(previous.organic[key]),count(current.assistants[key]),count(previous.assistants[key])
  ]));
  paragraph("GA4 event counts use Hong Kong dates. Dashes mean no reported row. Organic includes Google AI search. AI refs are separate assistant referrals. Enquiry taps measure intent only. We cannot see whether a message was sent.");
}
