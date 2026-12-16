export const tdPortalOrigin = 'https://elicensingportal2.td.gov.hk';

// The phone approves this browser's login. The caller must keep the page in the
// same private browser context for the later vehicle read.
export async function openTdSignIn(page, origin = tdPortalOrigin) {
  const loginUrl = new URL('/elpweb/Login', origin);
  await page.goto(loginUrl.href, { waitUntil: 'domcontentloaded', timeout: 15000 });
  if (!onTdLogin(page, loginUrl)) throw new Error('Unexpected TD sign-in page');

  await page.getByRole('button', { name: 'Continue with iAM Smart', exact: true }).click({ timeout: 8000 });
  const qr = page.getByRole('img', { name: 'Scan this QR code with your iAM Smart mobile app to login', exact: true });
  await qr.waitFor({ state: 'visible', timeout: 8000 });
  if (!onTdLogin(page, loginUrl)) throw new Error('Unexpected TD QR page');

  const bounds = await qr.boundingBox();
  if (!bounds || bounds.width > 480 || bounds.height > 480) throw new Error('Unexpected TD QR size');
  return qr.screenshot({ type: 'png', timeout: 5000 });
}

function onTdLogin(page, loginUrl) {
  const current = new URL(page.url());
  return current.origin === loginUrl.origin && current.pathname.toLowerCase() === loginUrl.pathname.toLowerCase();
}

// Runs through a trusted browser driver after the holder signs in on the TD site.
export async function readTdVehicle(page, { origin = tdPortalOrigin, mark, today = hongKongDate() }) {
  const normalizedMark = mark.toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z0-9]{1,16}$/.test(normalizedMark)) throw new TypeError('Invalid registration mark');

  const result = await page.evaluate(({ origin, mark }) => {
    const { origin: currentOrigin, pathname } = window.location;
    if (currentOrigin !== origin || pathname.toLowerCase() !== '/elpweb/myvehicles'
      || !/\bMy Vehicles\s*$/.test(document.title)) return { state: 'waiting' };

    const visible = node => node?.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    const cards = [...document.querySelectorAll('.card')].filter(visible);
    const matchingCards = cards.filter(card => {
      const field = card.querySelector('.text-break.h4 .justify-content-between > span');
      return visible(field) && field.innerText.toUpperCase().replace(/\s+/g, '') === mark;
    });
    if (matchingCards.length !== 1) return { state: 'unconfirmed' };

    const headings = [...matchingCards[0].querySelectorAll('h5')].filter(visible);
    const validity = headings.map(heading => /^Licence valid up to (\d{2})\/(\d{2})\/(\d{4})$/.exec(heading.innerText.trim()))
      .filter(Boolean);
    const [, day, month, year] = validity.length === 1 ? validity[0] : [];
    return year ? { state: 'matched', validThrough: [year, month, day].join('-') } : { state: 'unconfirmed' };
  }, { origin, mark: normalizedMark });

  if (result.state !== 'matched') return result;
  const parsed = new Date(result.validThrough);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== result.validThrough
    || result.validThrough < today) return { state: 'unconfirmed' };
  return result;
}

function hongKongDate() {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts();
  return ['year', 'month', 'day'].map(field => parts.find(part => part.type === field).value).join('-');
}
