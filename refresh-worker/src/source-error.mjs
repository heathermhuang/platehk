import {officialUrl} from './probe.mjs';

const KNOWN_SOURCE_ERROR = /^(?:index_http_\d{3}|index_not_html|result_index_empty|calendar_index_empty|production_events_unavailable)$/;

export function sourceErrorDetails(cause, sourceUrl) {
  if (typeof cause !== 'string' || !KNOWN_SOURCE_ERROR.test(cause)) return null;
  const source = typeof sourceUrl === 'string' && sourceUrl ? officialUrl(sourceUrl) : null;
  return source ? {cause, source_url: source} : {cause};
}
