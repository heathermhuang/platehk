function message(row) {
  const time = new Date((row.created + 8 * 3600) * 1000).toISOString().slice(0,16).replace('T',' ');
  const lines = [
    (row.entity.startsWith('qa-') ? '[QA] ' : '') + 'Plate.hk · ' + row.event,
    time + ' HKT · Member ' + row.member_ref + ' · #' + row.seq,
  ];
  if (row.mark) lines.push(row.mark + (row.event.startsWith('Listing')
    ? (row.price ? ' · HK$' + row.price.toLocaleString('en-US') : ' · Price on request') : ''));
  if (row.mark) lines.push('https://review.plate.hk/');
  return lines.join('\n');
}

// Scheduled only. A Telegram outage cannot delay an HTTP response or roll back a member write.
export async function deliverOps({DB, TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat}, send = fetch) {
  if (!token || !/^[1-9]\d+$/.test(chat)) return;
  await DB.prepare('DELETE FROM member_ops WHERE receipt IS NOT NULL AND created<unixepoch()-604800').run();
  for (let i=0; i<12; i++) {
    const row = await DB.prepare(`UPDATE member_ops SET due=unixepoch()+120,attempts=attempts+1
      WHERE seq=(SELECT seq FROM member_ops WHERE receipt IS NULL AND due<=unixepoch() ORDER BY seq LIMIT 1)
      RETURNING *`).first();
    if (!row) break;
    let receipt, delay = Math.min(3600, 60 * 2 ** Math.min(row.attempts,6));
    try {
      const response = await send('https://api.telegram.org/bot'+token+'/sendMessage', {
        method:'POST', redirect:'manual', signal:AbortSignal.timeout(5000),
        headers:{'content-type':'application/json'},
        body:JSON.stringify({chat_id:chat,text:message(row),link_preview_options:{is_disabled:true},protect_content:true}),
      });
      const data = await response.json();
      if (response.ok && data.ok && String(data.result?.chat?.id) === chat
          && Number.isSafeInteger(data.result.message_id) && data.result.message_id > 0) {
        receipt = data.result.message_id;
      }
      const retry = data.parameters?.retry_after;
      if (Number.isSafeInteger(retry)) delay = Math.max(delay,retry);
    } catch { /* never log Telegram URLs or bodies */ }
    await DB.prepare('UPDATE member_ops SET receipt=?,due=unixepoch()+? WHERE seq=? AND attempts=?')
      .bind(receipt ?? null,delay,row.seq,row.attempts).run();
    if (!receipt) {
      console.warn('Member ops delivery deferred',row.seq,row.attempts);
      break;
    }
    // Pace a single private chat.
    if (i<11) await new Promise(resolve => setTimeout(resolve,1050));
  }
}
