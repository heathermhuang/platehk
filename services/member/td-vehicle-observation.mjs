// Runs through a trusted browser driver after the holder signs in on the TD site.
export async function readTdVehicle(page, { origin, mark, today = hongKongDate() }) {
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
