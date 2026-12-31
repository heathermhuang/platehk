const esc = s => String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const n = v => v.toLocaleString("en-US");
const pct = v => (v*100).toFixed(2)+"%";
const signed = v => (v>0 ? "+" : "") + n(v);
const growth = (a,b) => b ? ((a-b)*100/b).toFixed(1)+"%" : "prior zero";
const metric = row => row ? [n(row.clicks), n(row.impressions), pct(row.ctr)] : ["—","—","—"];

function label(address) {
  const u = new URL(address);
  // Omit individual search terms, fragments and tracking parameters from email.
  return u.pathname.slice(0,100) + (u.searchParams.get("lang")==="en" ? "?lang=en" : "");
}

function movements(current, previous) {
  const both = Object.keys(current).filter(k => Object.hasOwn(previous,k));
  const changes = both.map(url => ({url, delta:current[url].clicks-previous[url].clicks}));
  changes.sort((a,b)=>b.delta-a.delta);
  const leaders = [...changes.filter(x=>x.delta>0).slice(0,3),...changes.filter(x=>x.delta<0).slice(-3).reverse()];
  return leaders.map(({url,delta})=>[label(url),signed(delta),...metric(current[url])]);
}

export function message(data, test = false) {
  const {current:c, previous:p} = data;
  const subject = (test ? "[Verification] " : "") + "Plate.hk weekly search · " + c.start + " to " + c.end;
  const text = [], html = [];
  function heading(label) {
    text.push("",label);
    html.push('<h2 style="font-size:17px;margin-top:26px">'+esc(label)+'</h2>');
  }
  function paragraph(value) {
    text.push(value);
    html.push("<p>"+esc(value)+"</p>");
  }
  function table(columns,rows) {
    text.push(columns.join(" | "),...rows.map(r=>r.join(" | ")));
    const row = (cells,tag) => "<tr>"+cells.map((v,i)=>
      '<'+tag+' style="padding:7px 6px;border-bottom:1px solid #d7dfdc;text-align:'+(i?"right":"left")+';overflow-wrap:anywhere">'+esc(v)+'</'+tag+'>').join("")+"</tr>";
    html.push('<table style="font-size:13px;border-collapse:collapse;width:100%"><thead>'+row(columns,"th")+'</thead><tbody>'+rows.map(r=>row(r,"td")).join("")+'</tbody></table>');
  }
  const w=c.web.total, a=c.generativeAi.total;
  const share=w.clicks ? pct(a.clicks/w.clicks) : "unavailable";
  paragraph("Compared with "+p.start+" to "+p.end+" · finalized Google Search data.");
  paragraph("Web clicks: "+n(w.clicks)+" ("+growth(w.clicks,p.web.total.clicks)+"). Google AI clicks: "+n(a.clicks)+" ("+growth(a.clicks,p.generativeAi.total.clicks)+"). AI share of web clicks: "+share+".");
  for (const [key,name] of [["web","Web search including AI"],["generativeAi","Google AI Search"]]) {
    heading(name);
    const rows=[];
    for (const [segment,desc] of [["total","All"],["hk","Hong Kong"],["mobile","Mobile"]]) {
      rows.push([desc,...metric(c[key][segment])],["Previous",...metric(p[key][segment])]);
    }
    table(["Segment","Clicks","Impressions","CTR"],rows);
    const movers = movements(c[key].pages,p[key].pages);
    if (movers.length) {
      heading(name+" · largest click changes");
      table(["Page","Change","Clicks","Impressions","CTR"],movers);
    }
  }
  const pages=c.web.pages, prior=p.web.pages;
  const focus = Object.keys(pages).filter(k=>prior[k] && pages[k].impressions>=100 && prior[k].impressions>=100 &&
      pages[k].impressions>=prior[k].impressions && pages[k].ctr<prior[k].ctr && pages[k].clicks<prior[k].clicks)
    .sort((x,y)=>(prior[y].clicks-pages[y].clicks)-(prior[x].clicks-pages[x].clicks))[0];
  heading("What to review");
  if (focus) {
    paragraph(label(focus)+" lost "+n(prior[focus].clicks-pages[focus].clicks)+" clicks despite steady or higher impressions. CTR went from "+pct(prior[focus].ctr)+" to "+pct(pages[focus].ctr)+". Check query mix and the result title on mobile before changing copy.");
  } else {
    const top = Object.keys(c.generativeAi.pages).sort((x,y)=>c.generativeAi.pages[y].impressions-c.generativeAi.pages[x].impressions)[0];
    paragraph("Check the highest-visibility AI page, "+label(top)+", for current source links and an easy next step for visitors.");
  }
  paragraph("AI is part of web totals. Page changes compare URLs present in both windows. A dash means unavailable. Query-group share bands are available separately in Search Console Insights.");
  const url="https://search.google.com/search-console/performance/insights?resource_id=sc-domain%3Aplate.hk";
  text.push("Plate.hk Insights: "+url);
  html.push('<a href="'+url+'">Open Plate.hk Insights</a>');
  return {subject,text:[subject,...text].join("\n"),html:'<div style="font:15px/1.5 Arial,sans-serif;color:#162b28;max-width:700px"><h1 style="font-size:20px">'+esc(subject)+'</h1>'+html.join("")+'</div>'};
}
