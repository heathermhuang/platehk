import { ApiError, jsonResponse } from './http.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DAILY_MICRO_USD = 5_000_000;
const LIMITS = new Map([
  ['session', [90, 1200]], ['browser', [45, 600]], ['auth', [180, 2400]],
  ['visionClient', [90, 1200]], ['tokenIp', [30, 300]], ['tokenClient', [60, 600]],
]);

// A full context plus the configured completion ceiling, rounded up.
// Integer hundredths of a microdollar per token, including cached inputs
// at the full price. Review the upstream prices before changing models.
const PRICES = new Map([
  ['workers_ai:@cf/qwen/qwen3.8-27b', {context:262144, output:384, inputRate:45, outputRate:320, hold:120000}],
  ['openai:gpt-4.1-mini', {context:1047576, output:190, inputRate:40, outputRate:160, hold:420000}],
]);

function denied(error, ms) {
  return jsonResponse({error}, 429, {'retry-after':String(Math.max(1, Math.ceil(ms/1000)))});
}

function cost(price, usage) {
  const {input, output, total} = usage || {};
  if (!Number.isSafeInteger(input) || input < 1 || input > price.context ||
      !Number.isSafeInteger(output) || output < 1 || output > price.output ||
      input + output !== total) return price.hold;
  return Math.ceil((input * price.inputRate + output * price.outputRate) / 100);
}

// A separate object per hashed rate identity, and one object for the site's
// paid inference ledger. No caller-supplied limits, IPs, images or secrets.
export class VisionGuard {
  constructor(state) { this.state = state; }

  async fetch(request) {
    const input = await request.json();
    return this.state.blockConcurrencyWhile(async () => {
      const now = Date.now();
      const storage = this.state.storage;
      if (input.action === 'rate') {
        const limits = LIMITS.get(input.bucket);
        if (!limits) return jsonResponse({error:'unknown_bucket'}, 400);
        const times = (await storage.get('times') || []).filter(t => t > now-HOUR);
        const first = times[times.length - limits[0]];
        const resume = Math.max(first > now-MINUTE ? first+MINUTE : 0, times.length >= limits[1] ? times[0]+HOUR : 0);
        if (resume > now) return denied('rate_limited',resume-now);
        times.push(now);
        await storage.put('times',times);
        if (times.length === 1) await storage.setAlarm(now+HOUR);
        return jsonResponse({ok:true});
      }
      const day = Math.floor(now / DAY);
      const record = await storage.get('ledger');
      const ledger = record?.day === day ? record : {day,spent:0,pending:{}};
      if (input.action === 'reserve') {
        const price = PRICES.get(input.model);
        if (!price) return jsonResponse({error:'unpriced_model'},503);
        if (ledger.spent + price.hold > DAILY_MICRO_USD) {
          return denied('vision_budget_exhausted',(day+1)*DAY-now);
        }
        const id = crypto.randomUUID();
        ledger.spent += price.hold;
        ledger.pending[id] = input.model;
        await storage.put('ledger',ledger);
        return jsonResponse({id});
      }
      if (input.action === 'settle') {
        const price = PRICES.get(ledger.pending[input.id]);
        if (price) {
          ledger.spent -= price.hold - cost(price,input.usage);
          delete ledger.pending[input.id];
          await storage.put('ledger',ledger);
        }
        return jsonResponse({ok:true});
      }
      return jsonResponse({error:'unknown_action'},400);
    });
  }

  async alarm() {
    await this.state.blockConcurrencyWhile(async () => {
      const storage = this.state.storage;
      const times = await storage.get('times');
      const expiry = times?.at(-1) + HOUR;
      if (expiry > Date.now()) await storage.setAlarm(expiry);
      else await storage.delete('times');
    });
  }
}

async function command(env, name, payload) {
  try {
    const ns = env.VISION_GUARD;
    const response = await ns.get(ns.idFromName(name)).fetch(new Request('https://vision-guard.internal/', {
      method:'POST', body:JSON.stringify(payload),
    }));
    if (response.status === 429) {
      await response.body?.cancel();
      throw new ApiError(payload.action==='reserve'?'vision_budget_exhausted':'rate_limited',429,null,
        Number(response.headers.get('retry-after')) || 60);
    }
    if (!response.ok) throw new Error('Admission failed');
    return await response.json();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError('vision_guard_unavailable',503);
  }
}

export async function enforceVisionRate(env, request, bucket, identity) {
  // The standalone Node launcher has no DO runtime. Inference still needs
  // a durable reservation and cannot use this development exception.
  if (env.APP_ENV === 'local' && !env.VISION_GUARD) return;
  const key = identity || request.headers.get('cf-connecting-ip') || 'unknown';
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(bucket+':'+key));
  const hash = Array.from(new Uint8Array(bytes), b=>b.toString(16).padStart(2,'0')).join('');
  const result = await command(env,'rate:'+hash,{action:'rate',bucket});
  if (result?.ok !== true) throw new ApiError('vision_guard_unavailable',503);
}

export async function reserveInference(env, provider, model) {
  const name = 'vision:daily';
  const result = await command(env,name,{action:'reserve', model:provider+':'+model});
  if (typeof result?.id !== 'string' || !result.id) throw new ApiError('vision_guard_unavailable',503);
  return async usage => {
    if (!usage) return;
    const counts = {
      input:usage.prompt_tokens ?? usage.input_tokens,
      output:usage.completion_tokens ?? usage.output_tokens,
      total:usage.total_tokens,
    };
    if (!Object.values(counts).every(Number.isSafeInteger)) return;
    try {
      await command(env,name,{action:'settle', id:result.id, usage:counts});
    } catch {
      // Keep the full debit. Never retry a paid call after a bookkeeping error.
      console.warn('[vision_guard] settlement unavailable');
    }
  };
}
