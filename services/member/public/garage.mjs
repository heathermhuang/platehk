const query = new URLSearchParams(location.search);
const zh = query.get('lang') === 'zh';
const returnClaim = query.get('verificationClaim');
let returningFromVerification = /^[0-9a-f-]{36}$/.test(returnClaim ?? '') ? returnClaim : null;
const t = (en, traditional) => zh ? traditional : en;
const $ = id => document.getElementById(id);
const view = $('view');
const notice = message => { $('notice').textContent = message; };
document.documentElement.lang = t('en', 'zh-Hant');
$('title').textContent = t('My Garage', '我的車房');
$('pilot').textContent = t('Synthetic pilot. Use sample accounts and fictional evidence only.', '模擬測試。只可使用測試帳戶及虛構證明。');

function element(tag, text, parent = view) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  parent.append(node);
  return node;
}

function link(parent, label, href) {
  const node = element('a', label, parent);
  node.href = href;
  return node;
}

function section(title, parent = view) {
  const box = element('section', '', parent);
  element('h2', title, box);
  return box;
}

async function api(path, method = 'GET', body, headers = {}) {
  const raw = body instanceof Blob;
  const response = await fetch(path, {
    method,
    headers: {
      'X-PlateHK-Request': '1',
      ...(body === undefined ? {} : { 'Content-Type': raw ? body.type : 'application/json' }),
      ...headers,
    },
    body: body === undefined || raw ? body : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

const features = await api('/api/features');
if (!features.synthetic) $('pilot').hidden = true;

const errors = {
  invalid_link: ['This link is expired, used, or belongs to another browser. Request a fresh link.', '連結已過期、已使用或由另一個瀏覽器申請。請重新申請。'],
  sign_in_required: ['Your session ended. Reload and sign in again.', '登入已逾時。請重新載入並登入。'],
  try_later: ['Too many attempts. Try again later.', '嘗試次數過多，請稍後再試。'],
  invalid_input: ['Check the information and try again.', '請核對資料後重試。'],
  stale: ['This claim changed. Refresh it and try again.', '申請已更改。請重新載入後再試。'],
  expired: ['The deadline has passed.', '限期已過。'],
  incomplete: ['Save all required photos for this code before submitting.', '請儲存此驗證碼的所有必需相片後再提交。'],
  fresh_draft_required: ['Start a fresh draft for a full 24-hour code.', '請開啟新草稿，以取得有效期完整 24 小時的驗證碼。'],
  ambiguous_mark: ['This mark contains I, O or Q. Check the exact mark on your document. Ambiguous marks need staff intake.', '車牌包含 I、O 或 Q。請核對文件上的確實車牌。含有容易混淆的字元須由職員處理。'],
  reauthenticate: ['Request a fresh sign-in link to confirm this action.', '請重新申請登入連結以確認此操作。'],
  unavailable: ['This action is currently unavailable. Refresh and check the status.', '暫時無法執行此操作。請重新載入並查看狀態。'],
  fresh_evidence_required: ['Submit fresh registration evidence before requesting this check.', '請提交新的登記證明後再申請此核實。'],
  duplicate_photo: ['This photo is already saved for another item. Take a separate photo for each item.', '此相片已用於另一個項目。請為每個項目分開拍攝。'],
  missing_photo: ['A saved photo could not be retrieved. Check each photo and replace any that no longer opens.', '無法讀取一張已儲存的相片。請逐一檢查並更換無法開啟的相片。'],
  verification_session_expired: ['This verification session expired. Start a fresh check.', '此驗證工作階段已到期。請重新開始驗證。'],
  authority_not_verified: ['The verification result could not confirm current authority for this claim.', '驗證結果未能確認本次認領的現有授權。'],
  authority_verifier_unavailable: ['The verification service could not complete the check. Try again later.', '驗證服務未能完成核實，請稍後再試。'],
  invalid_image: ['Use a supported photo and try again.', '請選用支援的相片後重試。'],
};
function showError(error) {
  notice(t(...(errors[error.message] ?? ['Could not complete this action. Try again.', '未能完成操作，請重試。'])));
}

function button(parent, label, action, primary = false) {
  const control = element('button', label, parent);
  control.type = 'button';
  if (primary) control.className = 'primary';
  control.addEventListener('click', async () => {
    control.disabled = true;
    notice('');
    try { await action(); } catch (error) { showError(error); }
    finally { control.disabled = false; }
  });
  return control;
}

function input(parent, label, type = 'text', value = '') {
  const wrapper = element('label', label + ' ', parent);
  const control = element('input', '', wrapper);
  control.type = type;
  control.value = value;
  return control;
}

function localGet(key) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

function localSet(key, value) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {}
}

window.addEventListener('hashchange', () => {
  if (new URLSearchParams(location.hash.slice(1)).has('signIn')) location.reload();
});
const fragment = new URLSearchParams(location.hash.slice(1));
const signIn = fragment.get('signIn');
let pendingMarks = (fragment.get('shortlist') ?? localGet('garage-import') ?? '').split(',')
  .filter(mark => /^[A-Z0-9]{1,16}$/.test(mark)).slice(0, 50);
let pendingMark = query.get('claim') ?? localGet('garage-claim');
if (pendingMark && /^[A-Za-z0-9 /]{1,40}$/.test(pendingMark)) localSet('garage-claim', pendingMark);
else pendingMark = null;
if (pendingMarks.length) localSet('garage-import', pendingMarks.join(','));
if (location.hash) history.replaceState(null, '', location.pathname + location.search);

let selectedOffer = query.get('offer') ?? localGet('garage-offer');
if (!/^[0-9a-f-]{36}$/.test(selectedOffer ?? '')) selectedOffer = null;
if (selectedOffer) localSet('garage-offer', selectedOffer);
const nav = $('nav');
link(nav, t('Search plates', '搜尋車牌'), `https://plate.hk/?lang=${zh ? 'zh' : 'en'}`);
const language = new URL(location.href);
language.searchParams.set('lang', zh ? 'en' : 'zh');
if (signIn) language.hash = new URLSearchParams({ signIn }).toString();
const languageLink = link(nav, t('繁體中文', 'English'), language.href);
let signOutButton;
let activeMember = null;
if (features.marketplace) button(nav, t('Marketplace', '交易平台'), () => marketplace(activeMember));

function authPanel(title, focus = false) {
  view.replaceChildren();
  const box = section(title);
  box.className = 'auth-panel';
  if (focus) {
    const heading = box.querySelector('h2');
    heading.tabIndex = -1;
    heading.focus();
  }
  return box;
}

function signInView(emailAddress = '', focus = false) {
  if (!features.signIn) {
    const pending = authPanel(t('Membership is opening in stages', '會員服務分階段開放'), focus);
    element('p', t('Guest search and the public auction history are available on Plate.hk.',
      '你可繼續在 Plate.hk 使用訪客搜尋及查閱公開拍賣紀錄。'), pending);
    return;
  }
  const box = authPanel(t('Sign in by email', '以電郵登入'), focus);
  element('p', t('We’ll email you a link to sign in to My Garage.', '我們會發送電郵連結，讓你登入我的車房。'), box);
  const form = element('form', '', box);
  const email = input(form, t('Email address', '電郵地址'), 'email', emailAddress);
  email.required = true;
  email.autocomplete = 'email';
  const send = element('button', t('Send sign-in link', '發送登入連結'), form);
  send.className = 'primary';
  form.addEventListener('submit', async event => {
    event.preventDefault();
    send.disabled = true;
    notice('');
    const address = email.value.trim();
    try {
      await api('/api/auth/start', 'POST', { email: address, lang: zh ? 'zh' : 'en' });
      const inbox = authPanel(t('Check your inbox', '請查閱電郵'), true);
      element('p', address, inbox).className = 'sign-in-address';
      notice(features.synthetic ? t('Check your test inbox for a link. Open it in this browser within 15 minutes.',
        '請在測試信箱查閱連結，並於 15 分鐘內以此瀏覽器開啟。')
        : t('If this address can sign in, a link will arrive by email. Open it in this browser within 15 minutes.',
          '如這個電郵地址可登入，你將收到連結。請於 15 分鐘內以此瀏覽器開啟。'));
      button(inbox, t('Use a different address or request a fresh link', '使用其他電郵地址或重新申請連結'), () => signInView(address, true));
    } catch (error) { showError(error); }
    finally { send.disabled = false; }
  });
}

function requestNewLink() {
  language.hash = '';
  languageLink.href = language.href;
  signInView('', true);
}

function confirmSignInView() {
  const box = authPanel(t('Confirm sign-in', '確認登入'));
  element('p', t('Confirm to open My Garage on this browser.', '確認後即可在此瀏覽器開啟我的車房。'), box);
  button(box, t('Confirm sign-in', '確認登入'), async () => {
    try {
      await api('/api/auth/confirm', 'POST', { signIn });
    } catch (error) {
      if (error.message !== 'invalid_link') throw error;
      const recovery = authPanel(t('This link can’t sign you in', '此連結無法用於登入'), true);
      element('p', t(...errors.invalid_link), recovery);
      button(recovery, t('Request a fresh link', '重新申請連結'), requestNewLink, true);
      return;
    }
    location.replace('/?lang=' + (zh ? 'zh' : 'en'));
  }, true);
  button(box, t('Request a fresh link', '重新申請連結'), requestNewLink).className = 'link-button';
}

async function garage(member) {
  activeMember = member;
  const { marks } = await api('/api/favourites');
  view.replaceChildren();
  if (!signOutButton) {
    signOutButton = button(nav, t('Sign out', '登出'), async () => {
      await api('/api/auth/logout', 'POST');
      localSet('garage-import', null);
      localSet('garage-claim', null);
      location.replace('/?lang=' + (zh ? 'zh' : 'en'));
    });
  }
  if (pendingMarks.length) {
    const box = section(t('Import guest shortlist', '匯入訪客清單'));
    element('p', pendingMarks.join(' · '), box);
    button(box, t('Import into my favourites', '匯入我的收藏'), async () => {
      const { saved } = await api('/api/favourites/import', 'POST', { marks: pendingMarks, confirm: true });
      pendingMarks = pendingMarks.filter(mark => !saved.includes(mark));
      localSet('garage-import', pendingMarks.join(','));
      await garage(member);
      notice(t(`Saved ${saved.length} shortlist entries.`, `已儲存 ${saved.length} 個清單項目。`));
    }, true);
    button(box, t('Dismiss', '略過'), async () => {
      pendingMarks = [];
      localSet('garage-import', null);
      await garage(member);
    });
  }
  const dashboard = element('div');
  dashboard.className = features.claims ? 'dashboard dashboard--claims' : 'dashboard';
  await renderClaims(member, dashboard);

  const box = section(t('Favourites', '收藏'), dashboard);
  box.className = 'favourites-card';
  const mark = input(box, t('Registration mark', '車牌號碼'));
  mark.placeholder = 'AB 1234';
  mark.autocapitalize = 'characters';
  mark.spellcheck = false;
  mark.maxLength = 40;
  button(box, t('Save plate', '收藏車牌'), async () => {
    const { saved } = await api('/api/favourites', 'POST', { mark: mark.value });
    await garage(member);
    notice(saved.length ? t('Plate saved.', '已收藏車牌。') : t('Your favourites are full.', '收藏已滿。'));
  }, true);
  if (!marks.length) element('p', t('No favourites yet.', '尚未有收藏。'), box);
  const list = marks.length ? element('ul', '', box) : null;
  if (list) list.className = 'favourites-list';
  for (const mark of marks) {
    const row = element('li', '', list);
    row.className = 'row';
    link(row, mark, `https://plate.hk/plate.html?q=${encodeURIComponent(mark)}&lang=${zh ? 'zh' : 'en'}`);
    button(row, t('Remove', '移除'), async () => {
      await api('/api/favourites/' + encodeURIComponent(mark), 'DELETE');
      await garage(member);
    });
    if (features.claims) button(row, t('Claim this plate', '認領車牌'), async () => {
      pendingMark = mark;
      localSet('garage-claim', mark);
      await garage(member);
    });
  }
  await renderSeller(member);
}


const routeLabels = {
  vehicle: ['Assigned to a vehicle', '已編配予車輛'],
  retained: ['Retained registration mark', '保留車輛登記號碼'],
  auction: ['Auction purchase awaiting assignment', '拍賣購入並等候編配'],
};
const slotLabels = {
  registration: ['Vehicle Registration Document', '車輛登記文件（牌簿）'],
  vehicle: ['Parked vehicle with the plate visible', '安全停泊並顯示車牌的車輛'],
  retention: ['Certificate of Retention', '保留車輛登記號碼證明書'],
  receipt: ['Auction payment receipt', '拍賣款項收據'],
  memorandum: ['Memorandum of sale', '買賣備忘錄'],
  authorisation: ['Written authorisation', '書面授權'],
};
const statusLabels = {
  draft: ['Draft', '草稿'], submitted: ['Submitted for review', '已提交審核'],
  reviewed: ['Registration reviewed', '已審核登記證明'], rejected: ['Review declined', '審核未通過'],
  clarification: ['New evidence requested', '需要補交證明'], withdrawn: ['Withdrawn', '已撤回'],
  expired: ['Expired', '已逾期'],
};
const reasonLabels = {
  td_portal_confirmed: ['The registration mark matched your signed-in Transport Department record. Open My Garage to prepare a listing for the vehicle with its plate.',
    '車牌號碼與你登入後的運輸署紀錄相符。請到我的車房準備車輛連車牌放盤。'],
  issuer_authority_confirmed: ['Current registration and authority were verified. Open My Garage to prepare your vehicle listing.',
    '現時登記及授權已核實。請到我的車房準備車輛放盤。'],
  matching_evidence: ['The registration evidence passed document review.', '登記證明已通過文件審核。'],
  mismatched_mark: ['The visible mark differs from the claim.', '相片上的車牌與申請不符。'],
  invalid_document: ['The document type or validity could not be established.', '無法確認文件類別或有效期。'],
  illegible: ['Retake the photos with sharper focus and better lighting.', '請在光線充足的環境重新拍攝清晰相片。'],
  missing_detail: ['Keep the mark, holder and relevant dates visible.', '請保留車牌號碼、持有人及相關日期。'],
};
const time = seconds => new Intl.DateTimeFormat(t('en-HK', 'zh-HK'), {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Hong_Kong',
}).format(seconds * 1000) + t(' HKT', ' 香港時間');

function collectionNotice(box) {
  element('p', t(
    'Keep the registration mark, holder and relevant dates readable. Cover identity numbers, addresses, signatures and VINs before uploading. Do not upload identity cards.',
    '請保留可辨識的車牌號碼、持有人及相關日期。請在上傳前遮蓋身分證號碼、住址、簽署及車輛識別號碼。請勿上傳身分證。'), box);
  if (features.privacyUrl) link(box, t('Collection and retention notice', '收集及保留資料聲明'),
    features.privacyUrl === '/privacy.html' ? features.privacyUrl + (zh ? '#zh' : '#en') : features.privacyUrl);
}

function registrationPhotoGuide(guide, claim) {
  const specimen = element('div', '', guide);
  specimen.className = 'official-specimen';
  element('h4', t('Vehicle Registration Document (TD 26)', '車輛登記文件（TD 26）'), specimen);
  const official = link(specimen, t('Open the Transport Department sample (TD 26)', '開啟運輸署車輛登記文件樣本（TD 26）'),
    'https://www.td.gov.hk/filemanager/tc/content_4732/TNIS2%20VRD%20Sample.pdf#page=1');
  official.target = '_blank';
  official.rel = 'noopener noreferrer';

  const fields = element('div', '', specimen);
  fields.className = 'document-photo-fields';
  const groups = [
    [t('Cover', '遮蓋'), [
      t('Identity Document No. in the yellow owner section near the bottom left.', '左下方黃色車主資料欄的「身份證明文件號碼」。'),
      t('Chassis or vehicle identification number and Engine No. in the left column. Cover the owner’s signature at the bottom right and any address shown.',
        '左欄的底盤號碼或車輛識別號碼及引擎號碼。遮蓋右下方的車主簽署及任何顯示的地址。'),
    ]],
    [t('Leave visible', '保留可見'), [
      t('The document title and Registration Mark in the box near the upper right.', '文件標題及右上方方格内的「登記號碼」。'),
      t('The full name of the registered owner below the ID field, the date registered as owner in the right column, and the issue date near the bottom.',
        '身份證明文件號碼下方的「登記車主的全名」、右欄的「登記為車主日期」，以及近底部的「發出日期」。'),
    ]],
  ];
  for (const [title, items] of groups) {
    const group = element('div', '', fields);
    element('h5', title, group);
    const list = element('ul', '', group);
    for (const item of items) element('li', item, list);
  }

  const note = element('div', '', specimen);
  note.className = 'document-code-placement';
  const instruction = element('div', '', note);
  element('h5', t('Put the handwritten code beside the page', '將手寫驗證碼放在文件旁'), instruction);
  element('p', t('Write your code on a separate slip and place it just outside the right edge of the front page. Frame the full page and the slip in one photo.',
    '把驗證碼寫在另一張紙上，放在文件正面右側的邊緣外。把完整頁面及紙條攝入同一張相片。'), instruction);
  element('span', claim.code || t('Your code', '你的驗證碼'), note).className = 'document-code-note';
}

function claimPhotoGuide(box, claim) {
  const guide = element('div', '', box);
  guide.className = 'photo-guide';
  element('h3', t('How to take the photos', '如何拍攝相片'), guide);
  element('p', t(
    'Write your code on paper. Put it beside each item and take one separate photo per item. For a vehicle photo, park safely and keep the plate and code in the same shot.',
    '把你的驗證碼寫在紙上，放在每個項目旁邊，逐一分開拍攝。拍攝車輛時請安全停泊，並把車牌及驗證碼攝入同一張相片。'), guide);
  if (claim.slots.includes('registration')) registrationPhotoGuide(guide, claim);
  if (claim.slots.includes('vehicle')) {
    const example = element('figure', '', guide);
    const photo = element('img', '', example);
    photo.src = '/claim-vehicle-example.jpg';
    photo.alt = t('A handwritten code on white paper held beside a clearly visible plate on a parked car.',
      '停泊車輛的車牌旁有一張寫着手寫驗證碼的白紙，車牌清晰可見。');
    photo.decoding = 'async';
    photo.width = 1200;
    photo.height = 800;
    element('figcaption', t('Vehicle photo example. Use the code shown in your own claim.',
      '車輛相片示範。請使用本次申請顯示的驗證碼。'), example);
  }
  collectionNotice(guide);
}

function claimSteps(box, claim) {
  const active = !claim.code ? 0 : claim.ready.length < claim.slots.length ? 1 : 2;
  const steps = element('ol', '', box);
  steps.className = 'claim-steps';
  steps.setAttribute('aria-label', t('Claim progress', '認領進度'));
  [t('Get your code', '取得驗證碼'), t('Take and upload photos', '拍攝及上傳相片'),
    t('Submit for review', '提交審核')].forEach((title, index) => {
    const step = element('li', title, steps);
    if (index === active) step.setAttribute('aria-current', 'step');
  });
}

async function renderClaims(member, parent) {
  const { claims } = await api('/api/claims');
  if (features.claims || claims.length) {
    const box = section(t('My claims', '我的認領申請'), parent);
    box.className = 'claim-card';
    if (claims.length) {
      const cases = element('ul', '', box);
      cases.className = 'claim-list';
      for (const claim of claims) {
        const row = element('li', '', cases);
        button(row, claim.display + ' · ' + t(...statusLabels[claim.state]), () => renderClaim(member, claim.id));
      }
    }
    if (features.claims) {
      if (claims.length) element('h3', t('Start another claim', '開始新的認領申請'), box);
      element('p', t('Enter the exact mark on your document to start a private claim.',
        '輸入文件上顯示的確實車牌，開始私人認領申請。'), box);
      const form = element('form', '', box);
      form.className = 'claim-form';
      const mark = input(form, t('Plate number', '車牌號碼'), 'text', pendingMark ?? '');
      mark.required = true;
      mark.maxLength = 40;
      mark.placeholder = 'AB 1234';
      mark.autocapitalize = 'characters';
      mark.spellcheck = false;
      const routeLabel = element('label', t('Registration status ', '登記狀況 '), form);
      const select = element('select', '', routeLabel);
      for (const [route, label] of Object.entries(routeLabels)) element('option', t(...label), select).value = route;
      const representative = input(form, t('Acting for a company or someone else', '代表公司或他人申請'), 'checkbox');
      const open = button(form, t('Open claim draft', '開啟認領草稿'), async () => {
        if (!form.reportValidity()) return;
        const claim = await api('/api/claims', 'POST', { mark: mark.value, route: select.value,
          representative: representative.checked, confirm: true });
        pendingMark = null;
        localSet('garage-claim', null);
        history.replaceState(null, '', '/?lang=' + (zh ? 'zh' : 'en'));
        await renderClaim(member, claim.id);
      }, true);
      form.addEventListener('submit', event => {
        event.preventDefault();
        open.click();
      });
    }
  }
  if (member.reviewer) {
    const review = section(t('Assigned reviews', '已分配審核'));
    const [{ cases }, { cases: unassigned }] = await Promise.all([
      api('/api/review'), api('/api/review/unassigned'),
    ]);
    for (const item of unassigned) {
      button(review, t('Take case ', '接手申請 ') + item.id, async () => {
        await api('/api/review/' + item.id + '/assign', 'POST', {});
        await renderClaim(member, item.id, true);
      });
    }
    for (const item of cases) {
      button(review, item.id + ' · ' + t(...routeLabels[item.route]), () => renderClaim(member, item.id, true));
    }
  }
}

function photoEditor(panel, path, claim, refresh) {
  const file = input(panel, t('Choose a photo', '選擇相片'), 'file');
  file.accept = 'image/*';
  const editor = element('div', '', panel);
  let revision = 0;
  file.addEventListener('change', async () => {
    editor.replaceChildren();
    const current = ++revision;
    if (!file.files[0]) return;
    try {
      if (file.files[0].size > 20 * 1024 * 1024) throw new Error('invalid_image');
      const bitmap = await createImageBitmap(file.files[0]);
      if (current !== revision) { bitmap.close(); return; }
      const canvas = element('canvas', '', editor);
      canvas.className = 'preview';
      canvas.setAttribute('aria-label', t('Photo preview', '相片預覽'));
      const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      element('p', t('Set a rectangle in percentages to mask or crop. Repeat to cover every private field.',
        '以百分比設定遮蓋或裁剪範圍。可重複操作，直至遮蓋所有私隱資料。'), editor);
      const fields = element('div', '', editor);
      fields.className = 'row';
      const rectangles = [[t('Left %', '左側 %'), '0'], [t('Top %', '頂部 %'), '0'],
        [t('Width %', '寬度 %'), '25'], [t('Height %', '高度 %'), '25']]
        .map(([label, value]) => input(fields, label, 'number', value));
      const rectangle = () => {
        const [x, y, width, height] = rectangles.map(control => Number(control.value) / 100);
        if (!(x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 1 && y + height <= 1)) {
          throw new Error('invalid_input');
        }
        const left = Math.floor(x * canvas.width);
        const top = Math.floor(y * canvas.height);
        return [left, top, Math.ceil((x + width) * canvas.width) - left,
          Math.ceil((y + height) * canvas.height) - top];
      };
      button(editor, t('Mask rectangle', '遮蓋範圍'), () => {
        ctx.fillStyle = '#000';
        ctx.fillRect(...rectangle());
      });
      button(editor, t('Crop to rectangle', '裁剪至範圍'), () => {
        const pixels = ctx.getImageData(...rectangle());
        canvas.width = pixels.width;
        canvas.height = pixels.height;
        ctx.putImageData(pixels, 0, 0);
      });
      const checked = input(editor, t('I checked the preview and masked unnecessary details', '我已檢查預覽並遮蓋不必要的資料'), 'checkbox');
      button(editor, t('Upload this photo', '上傳此相片'), async () => {
        if (!checked.checked) throw new Error('invalid_input');
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('invalid_image');
        notice(t('Uploading photo…', '正在上傳相片…'));
        await api(path, 'PUT', blob, { 'X-Claim-Version': String(claim.version) });
        await refresh();
        notice(t('Photo saved.', '相片已儲存。'));
      }, true);
    } catch {
      notice(t('Could not open this image. Try a JPEG or PNG from your camera or library.',
        '無法開啟相片，請使用相機或相簿中的 JPEG 或 PNG 相片。'));
    }
  });
}

function renderAiDocumentCheck(box, claim, post, refresh) {
  const panel = element('div', '', box);
  panel.className = 'evidence';
  element('h3', t('AI document check', 'AI 文件檢查'), panel);
  element('p', t('AI reads the document type, exact mark and handwritten code. Seller approval requires separate verification.',
    'AI 會讀取文件類別、確實車牌及手寫驗證碼。賣家資格須另行核實。'), panel);
  const check = claim.aiCheck;
  if (check?.status === 'complete') {
    const result = {
      match: ['matches', '相符'], different: ['differs', '不符'], unclear: ['could not read', '未能辨識'],
    };
    const list = element('ul', '', panel);
    for (const item of check.findings) {
      element('li', [
        t(...slotLabels[item.slot]),
        t('Type ', '類別 ') + t(...result[item.kind]),
        t('Mark ', '車牌 ') + t(...result[item.mark]),
        t('Code ', '驗證碼 ') + t(...result[item.code]),
      ].join(' · '), list);
    }
    return;
  }
  if (check?.status === 'running') {
    element('p', t('The check is in progress.', '正在檢查。'), panel);
    button(panel, t('Refresh result', '更新結果'), refresh);
    return;
  }
  if (check?.status === 'unavailable') {
    element('p', t('AI could not complete the check.', 'AI 未能完成檢查。'), panel);
    if (!check.canRetry) return;
  }
  const consent = input(panel, t('Allow Plate.hk to send these redacted photos to Cloudflare Workers AI for this check.',
    '允許 Plate.hk 將這些已遮蓋資料的相片送至 Cloudflare Workers AI 進行本次檢查。'), 'checkbox');
  button(panel, t('Run AI document check', '開始 AI 文件檢查'), async () => {
    if (!consent.checked) throw new Error('invalid_input');
    notice(t('Checking your photos…', '正在檢查相片…'));
    await post('ai-document-check', { consent: true });
    await refresh();
    notice('');
  }, true);
}

async function renderClaim(member, id, reviewer = false) {
  const base = '/api/' + (reviewer ? 'review/' : 'claims/') + id;
  const claim = await api(base);
  const refresh = () => renderClaim(member, id, reviewer);
  const post = (action, data = {}, headers) => api(base + '/' + action, 'POST', { version: claim.version, ...data }, headers);
  view.replaceChildren();
  button(view, t('Back to My Garage', '返回我的車房'), () => garage(member));
  const box = section(claim.display + ' · ' + t(...statusLabels[claim.state]));
  box.className = 'claim-detail';
  box.querySelector('h2').className = 'claim-title';
  box.querySelector('h2').tabIndex = -1;
  box.querySelector('h2').focus();
  element('p', t(...routeLabels[claim.route]), box);
  if (claim.receipt) element('p', t('Private receipt ', '私人收據 ') + claim.receipt, box);
  if (claim.reason) element('p', t(...reasonLabels[claim.reason]), box);
  if (!reviewer && features.claims && claim.state === 'reviewed') {
    element('p', t('You can open a new draft for this plate and keep your existing claim.',
      '你可以為此車牌開啟新草稿，並保留現有的認領申請。'), box);
    button(box, t('Start a new draft for this plate', '為此車牌開啟新草稿'), async () => {
      const draft = await api('/api/claims', 'POST', {
        mark: claim.display, route: claim.route, representative: claim.representative, confirm: true,
      });
      await renderClaim(member, draft.id);
    }, true);
  }
  if (claim.state === 'reviewed' && !['issuer_authority_confirmed','td_portal_confirmed'].includes(claim.reason)) {
    element('p', t('Identity and seller eligibility require separate checks.', '身分及賣家資格須分別核實。'), box);
    if (features.market) button(box, t('Request identity and registration checks', '申請身分及登記核實'), async () => {
      if (!confirm(t('Consent to an independent appointment to verify identity and current registration? Do not upload identity documents.',
        '是否同意透過獨立預約核實身分及現時登記？請勿上傳身分證明文件。'))) return;
      await api('/api/market/request-identity/' + claim.id, 'POST', { consent: true });
      await garage(member);
      notice(t('Identity check requested.', '已申請身分核實。'));
    });
  }
  if (claim.state === 'rejected') appealControl(box, member, claim.id, 'document');
  if (claim.state === 'submitted') element('p', t('Review deadline ', '審核限期 ') + time(claim.reviewDeadline), box);
  if (!reviewer && claim.aiCheckAvailable) renderAiDocumentCheck(box, claim, post, refresh);
  const canVerifyAuthority = !reviewer && features.hostedAuthority
    && ['draft','submitted'].includes(claim.state) && claim.route === 'vehicle' && !claim.representative;
  if (canVerifyAuthority) {
    const panel = element('div', '', box);
    panel.className = 'evidence';
    element('h3', t('Verify authority to list', '核實放盤授權'), panel);
    element('p', t('Continue to the verification service to confirm the registered holder and mark for this claim.',
      '前往驗證服務，核實本次認領的登記持有人及車牌。'), panel);
    const check = async () => {
      const result = await api('/api/market/verify-authority/' + claim.id, 'POST', {});
      if (!panel.isConnected) return true;
      if (result.state === 'verified') {
        returningFromVerification = null;
        history.replaceState(null, '', '/?lang=' + (zh ? 'zh' : 'en'));
        await refresh();
        return true;
      }
      notice(t('Waiting for the verification result.', '等待驗證結果。'));
      return false;
    };
    const start = button(panel, t('Start registration verification', '開始登記驗證'), async () => {
      try {
        const next = await api('/api/market/start-authority/' + claim.id, 'POST', { consent: true, lang: zh ? 'zh' : 'en' });
        if (!panel.isConnected) return;
        if (!next.qrPng) {
          location.assign(next.url);
          return;
        }
        const qr = element('div', '', panel);
        element('p', t('Scan this code with iAM Smart and approve the sign-in on your phone.',
          '請用「智方便」掃描此二維碼，並在手機上確認登入。'), qr);
        const image = element('img', '', qr);
        image.alt = t('iAM Smart sign-in QR code', '「智方便」登入二維碼');
        const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(next.qrPng), byte => byte.charCodeAt(0))],
          { type: 'image/png' }));
        image.src = url;
        status.disabled = true;
        try {
          while (panel.isConnected && Date.now() < next.expires * 1000) {
            if (await check()) return;
            await new Promise(resolve => setTimeout(resolve, 3000));
          }
          if (panel.isConnected) notice(t('This code expired. Start verification again.', '二維碼已過期，請重新開始驗證。'));
        } finally {
          URL.revokeObjectURL(url);
          qr.remove();
          status.disabled = false;
        }
      } catch (error) {
        // A provider may have retained the attempt even when the browser missed its start response.
        try { if (await check()) return; } catch {}
        throw error;
      }
    }, true);
    const status = button(panel, t('Check verification status', '查閱驗證狀態'), check);
    if (returningFromVerification === claim.id) {
      start.disabled = status.disabled = true;
      try {
        for (let attempt = 0; attempt < 3 && panel.isConnected; attempt++) {
          if (await check()) break;
          if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 1600));
        }
      } catch (error) { showError(error); }
      finally { start.disabled = status.disabled = false; }
      if (!panel.isConnected) return;
    }
  }
  const optionalPhotos = canVerifyAuthority && claim.state === 'draft' && !claim.code;
  const evidenceBox = optionalPhotos ? element('details', '', box) : box;
  if (optionalPhotos) {
    evidenceBox.className = 'evidence';
    element('summary', t('Use photos for private review', '使用相片進行私人審核'), evidenceBox);
  }
  if (claim.state === 'draft') {
    if (!reviewer) claimSteps(evidenceBox, claim);
    element('p', t('Draft closes ', '草稿到期 ') + time(claim.deadline), evidenceBox).className = 'claim-deadline';
    if (features.claims && claim.canIssueFullCode) {
      button(evidenceBox, claim.generation ? t('Replace code', '更換驗證碼') : t('Generate code', '產生驗證碼'), async () => {
        if (claim.generation && !confirm(t('Discard previous photos? Each photo must show the new handwritten code.',
          '放棄先前的相片？每張相片都必須顯示新的手寫驗證碼。'))) return;
        await post('challenges', { replace: claim.generation > 0 });
        await refresh();
      }, !claim.generation);
    }
  }
  if (claim.code) {
    element('strong', claim.code, evidenceBox).className = 'code';
    if (!reviewer) {
      element('p', t('Code expires ', '驗證碼到期 ') + time(claim.expires), evidenceBox);
      if (claim.remindersAvailable && (claim.reminder || claim.expires * 1000 > Date.now() + 7200000)) {
        button(evidenceBox, claim.reminder ? t('Cancel reminder', '取消提醒') : t('Remind me two hours before expiry', '到期前兩小時提醒我'), async () => {
          await post('reminder', { enabled: !claim.reminder });
          await refresh();
        });
      }
    }
  }
  if (!reviewer && claim.state === 'draft') {
    claimPhotoGuide(evidenceBox, claim);
    element('h3', t('Photos to upload', '要上傳的相片'), evidenceBox).className = 'photo-list-title';
    if (!claim.code) element('p', t('Generate your code to unlock the photo uploads.', '產生驗證碼後即可上傳相片。'), evidenceBox);
  }
  if (['draft', 'submitted'].includes(claim.state)) {
    for (const slot of claim.slots) {
      const panel = element('div', '', evidenceBox);
      panel.className = 'evidence';
      element('h3', t(...slotLabels[slot]), panel);
      const path = base + '/evidence/' + slot;
      const saved = claim.ready.includes(slot);
      if (claim.state === 'draft') {
        element('p', saved ? t('Photo saved', '相片已儲存') : t('Separate photo needed', '須分開拍攝'), panel).className = 'photo-status';
      }
      if (saved) {
        link(panel, t('View saved photo', '查看已儲存相片'), path);
        if (claim.state === 'draft') button(panel, t('Remove photo', '移除相片'), async () => {
          await api(path, 'DELETE', undefined, { 'X-Claim-Version': String(claim.version) });
          await refresh();
        });
      }
      if (features.claims && claim.state === 'draft' && claim.code) photoEditor(panel, path, claim, refresh);
    }
  }
  if (claim.state === 'draft' && claim.code && claim.ready.length === claim.slots.length) {
    const consentText = features.synthetic
      ? t('I am authorised to submit this fictional evidence, confirm it is accurate for this test, and consent to private review.',
        '我獲授權提交此虛構證明、確認資料符合本次測試，並同意私人審核。')
      : t('I am authorised to submit this evidence, confirm it is accurate, and consent to the stated private review.',
        '我獲授權提交此證明、確認資料準確，並同意所述私人審核。');
    const consent = input(evidenceBox, consentText, 'checkbox');
    const requestKey = crypto.randomUUID();
    button(evidenceBox, t('Submit for review', '提交審核'), async () => {
      if (!consent.checked) throw new Error('invalid_input');
      await post('submit', { consent: true, notice: claim.notice }, { 'Idempotency-Key': requestKey });
      await refresh();
    }, true);
  }
  if (reviewer) {
    const label = element('label', t('Review finding ', '審核結果 '), box);
    const select = element('select', '', label);
    for (const [reason, labelText] of Object.entries(reasonLabels)) element('option', t(...labelText), select).value = reason;
    button(box, t('Record document review', '記錄文件審核'), async () => {
      const reason = select.value;
      const decision = reason === 'matching_evidence' ? 'reviewed'
        : ['mismatched_mark', 'invalid_document'].includes(reason) ? 'rejected' : 'clarification';
      await post('decision', { decision, reason });
      await garage(member);
    });
  } else {
    if (features.claims && (['expired', 'clarification', 'rejected'].includes(claim.state) || (claim.state === 'draft' && !claim.canIssueFullCode))) {
      button(box, t('Start a fresh seven-day draft', '開啟新七天草稿'), async () => {
        if (!confirm(t('Discard previous photos and start a new draft?', '放棄先前相片並開啟新草稿？'))) return;
        const fresh = await post('restart', { confirm: true });
        await renderClaim(member, fresh.id);
      });
    }
    if (claim.state !== 'withdrawn') button(box, t('Withdraw claim', '撤回申請'), async () => {
      const message = claim.state === 'reviewed'
        ? t('Withdraw this claim? This revokes any verification from this claim and stops any listings that rely on it.',
          '撤回此認領申請？這會撤銷此申請取得的核實，並停止依賴該核實的放盤。')
        : t('Withdraw this claim and revoke photo access?', '撤回申請並停止存取相片？');
      if (!confirm(message)) return;
      await post('withdraw');
      await refresh();
    });
  }
}

const marketPost = (action, id, data = {}) => api('/api/market/' + action + (id ? '/' + id : ''), 'POST', data);
const marketStates = {
  pending: ['Pending review', '待審核'], verified: ['Identity and registration verified', '身分及登記已核實'],
  declined: ['Declined', '未通過'], conflict: ['Requires further review', '需要進一步審核'],
  eligible: ['Eligible to publish', '可發布'], published: ['Published', '已發布'], stopped: ['Stopped', '已停止'],
  triage: ['Awaiting triage', '等待分流'], frozen: ['Frozen', '已凍結'], closed: ['Closed', '已結束'],
  new: ['Awaiting response', '等待回覆'], available: ['Available', '可供查詢'],
  arrange_viewing: ['Open to arranging a viewing', '可安排看車'],
};
const topics = {
  availability: ['Ask about availability', '查詢是否仍可洽談'],
  viewing: ['Ask about a viewing', '查詢看車安排'],
  more_details: ['Ask for more details', '查詢詳情'],
};

function marketSelect(parent, label, values) {
  const field = element('select', '', element('label', label + ' ', parent));
  for (const [value, text] of Object.entries(values)) element('option', t(...text), field).value = value;
  return field;
}

async function marketplace(member) {
  const { offers } = await api('/api/market/public' + (selectedOffer ? '?offer=' + selectedOffer : ''));
  view.replaceChildren();
  button(view, member ? t('Back to My Garage', '返回我的車房') : t('Sign in', '登入'),
    () => member ? garage(member) : signInView());
  const box = section(t('Marketplace', '交易平台'));
  if (selectedOffer) {
    button(box, t('All available listings', '所有可查詢放盤'), async () => {
      selectedOffer = null;
      localSet('garage-offer', null);
      await marketplace(member);
    });
  }
  if (!offers.length) element('p', t('No listings are currently available.', '目前未有可查詢的放盤。'), box);
  for (const offer of offers) {
    const panel = element('article', '', box);
    panel.className = 'evidence';
    element('h3', offer.mark_display, panel);
    element('p', offer.seller_role === 'holder'
      ? t('Holder · vehicle included', '持有人 · 包括車輛')
      : t('Authorised representative · vehicle included', '獲授權代表 · 包括車輛'), panel);
    if (offer.price_hkd) element('p', 'HK$' + offer.price_hkd.toLocaleString('en-HK'), panel);
    element('p', t('Available for enquiries until ', '可查詢至 ') + time(offer.expires), panel);
    if (!member) {
      button(panel, t('Sign in to enquire', '登入後查詢'), () => {
        selectedOffer = offer.id;
        localSet('garage-offer', selectedOffer);
        signInView();
      });
      continue;
    }
    const topic = marketSelect(panel, t('Enquiry', '查詢'), topics);
    button(panel, t('Submit private enquiry', '提交私人查詢'), async () => {
      await marketPost('enquire', offer.id, { topic: topic.value });
      await garage(member);
      notice(t('Your enquiry is in My Garage.', '查詢已存於我的車房。'));
    }, true);
  }
}

function appealControl(parent, member, claim, reason) {
  button(parent, t('Request independent appeal review', '申請獨立覆核'), async () => {
    await marketPost('appeal', claim, { reason });
    await garage(member);
    notice(t('Appeal submitted.', '已提交覆核申請。'));
  });
}

async function renderSeller(member) {
  const market = await api('/api/market');
  const refresh = () => garage(member);
  const hasSellingActivity = [market.checks, market.authority, market.listings, market.enquiries, market.mandates]
    .some(items => items.length);
  const seller = hasSellingActivity ? section(t('Selling and enquiries', '放盤及查詢')) : null;
  for (const check of market.checks) {
    element('p', check.display + ' · ' + t(...marketStates[check.state]), seller);
    if (check.state === 'declined') appealControl(seller, member, check.claim_id, 'identity');
  }
  for (const chance of market.authority) {
    const form = element('div', '', seller);
    element('h3', chance.mark, form);
    const price = input(form, t('Asking price in HKD, optional', '港元叫價（選填）'), 'number');
    button(form, chance.automated ? t('Prepare vehicle listing', '準備車輛放盤')
      : t('Request vehicle listing review', '申請車輛放盤審核'), async () => {
      await marketPost('request-listing', chance.claim_id, { offer: 'vehicle_included',
        price: price.value === '' ? null : Number(price.value) });
      await refresh();
    });
  }
  for (const listing of market.listings) {
    const row = element('div', '', seller);
    row.className = 'evidence';
    element('p', listing.display + ' · ' + t(...marketStates[listing.state]), row);
    if (features.marketplace && listing.state === 'eligible') button(row, t('Publish and accept enquiries', '發布並接受查詢'), async () => {
      if (!confirm(t('Confirm you have authority to list this vehicle with its plate. Publish the mark, seller role and any asking price for enquiries?',
        '請確認你有權將車輛連同車牌放盤。是否公開車牌、賣家身分及已填寫的叫價，以供查詢？'))) return;
      await marketPost('publish', listing.id, { consent: true });
      await refresh();
    }, true);
    if (listing.state !== 'stopped' && listing.state !== 'declined') button(row, t('Stop listing', '停止放盤'), async () => {
      await marketPost('stop', listing.id);
      await refresh();
    });
  }
  for (const enquiry of market.enquiries) {
    const row = element('div', '', seller);
    row.className = 'evidence';
    element('p', enquiry.mark + ' · ' + (enquiry.received ? t('Received', '已收到') : t('Sent', '已提交'))
      + ' · ' + t(...marketStates[enquiry.state]), row);
    element('p', t(...topics[enquiry.topic]), row);
    if (enquiry.received && enquiry.available && enquiry.state === 'new') {
      const response = marketSelect(row, t('Response', '回覆'), {
        available: marketStates.available, arrange_viewing: marketStates.arrange_viewing, closed: marketStates.closed,
      });
      button(row, t('Send private response', '發送私人回覆'), async () => {
        await marketPost('respond', enquiry.id, { state: response.value });
        await refresh();
      });
    }
  }
  for (const mandate of market.mandates.filter(item => !item.revoked)) {
    button(seller, t('Revoke representative authority for ', '撤銷代表授權 ') + mandate.mark, async () => {
      if (!confirm(t('Revoke authority now?', '現在撤銷授權？'))) return;
      await marketPost('revoke-mandate', mandate.id);
      await refresh();
    });
  }
  const account = element('details');
  account.className = 'account-settings';
  element('summary', t('Account settings', '帳戶設定'), account);
  const support = element('div', '', account);
  element('p', member.email, support);
  button(support, t('Request a fresh sign-in link', '申請新的登入連結'), () => signInView());
  const disputes = market.appeals.length || market.disputes.length
    ? section(t('Disputes and appeals', '爭議及覆核')) : null;
  for (const appeal of market.appeals) {
    const status = appeal.outcome === 'fresh_evidence' ? t('Fresh evidence requested','需要新證明')
      : appeal.outcome === 'decision_stands' ? t('Decision stands','維持原有決定')
      : t('Awaiting appeal review','等待覆核');
    element('p', appeal.display + ' · ' + status, disputes);
  }
  for (const dispute of market.disputes) element('p', dispute.mark + ' · ' + t(...marketStates[dispute.state]), disputes);
  if (features.market) {
    const report = disputes || element('div', '', support);
    const disputeMark = input(report, t('Mark to report', '要報告的車牌'));
    const reason = marketSelect(report, t('Reason', '原因'), {
      authority: ['Authority concern','授權疑慮'], registration_change: ['Registration changed','登記已變更'],
    });
    button(report, t('Report privately', '私下報告'), async () => {
      await marketPost('disputes', null, { mark: disputeMark.value, reason: reason.value });
      await refresh();
    });
  }
  button(support, t('Close account', '關閉帳戶'), async () => {
    if (!confirm(t('Close your account, withdraw claims and sign out all devices?', '關閉帳戶、撤回申請並登出所有裝置？'))) return;
    await marketPost('close-account', null, { confirm: true });
    localSet('garage-import', null);
    localSet('garage-claim', null);
    localSet('garage-offer', null);
    location.replace('/?lang=' + (zh ? 'zh' : 'en'));
  });
  for (const role of member.marketRoles) await renderMarketQueue(member, role);
}

async function renderMarketQueue(member, role) {
  const queues = {
    identity: ['Independent identity checks', '獨立身分核實'],
    listing: ['Listing reviews', '放盤審核'],
    dispute: ['Dispute triage and resolution', '爭議分流及處理'],
    appeal: ['Independent appeals', '獨立覆核'],
  };
  const { cases } = await api('/api/market/staff/' + role);
  const box = section(t(...queues[role]));
  for (const item of cases) {
    const row = element('div', '', box);
    row.className = 'evidence';
    element('h3', (item.display ?? item.mark) + ' · ' + item.id, row);
    const decide = async data => {
      await marketPost(role + '-decision', item.id, data);
      await garage(member);
    };
    if (role === 'identity') {
      const match = input(row, t('Verified identity match during independent appointment', '已於獨立預約核實身分相符'), 'checkbox');
      const current = input(row, t('Current registration confirmed', '已核實現時登記'), 'checkbox');
      const deadline = input(row, t('Document validity ends on', '文件有效期至'), 'date');
      const confirmed = item.representative && input(row, t('Holder separately confirmed enquiries mandate', '持有人已另行確認查詢授權'), 'checkbox');
      const mandate = item.representative && input(row, t('Mandate expires on', '授權有效期至'), 'date');
      const dayBoundary = value => Date.parse(value + 'T00:00:00+08:00') / 1000;
      button(row, t('Record independent check', '記錄獨立核實結果'), () => decide({
        decision: 'verified', identityMatch: match.checked, registrationCurrent: current.checked,
        documentExpires: dayBoundary(deadline.value), holderConfirmed: Boolean(confirmed?.checked),
        mandateExpires: mandate ? dayBoundary(mandate.value) : null,
      }));
      const reason = marketSelect(row, t('Decline reason', '拒絕原因'), {
        identity_mismatch: ['Identity mismatch','身分不符'], registration_stale: ['Registration stale','登記已失效'],
        authority_unconfirmed: ['Authority unconfirmed','未能確認授權'],
      });
      button(row, t('Decline identity check', '拒絕身分核實'), () => decide({ decision: 'declined', reason: reason.value }));
    } else if (role === 'listing') {
      const category = marketSelect(row, t('Verified registration class', '已核實的登記類別'), {
        '': ['Select category','選擇類別'], ordinary: ['Ordinary registration','普通登記號碼'],
        personalised: ['Personalised registration','自訂登記號碼'],
      });
      const checklist = [
        input(row, t('Vehicle is included', '包括車輛'), 'checkbox'),
        input(row, t('Seller authority is current', '賣家授權有效'), 'checkbox'),
        input(row, t('Approved transaction path confirmed', '已確認獲准交易途徑'), 'checkbox'),
      ];
      button(row, t('Mark eligible', '標記為符合資格'), () => decide({
        decision: 'eligible', registrationClass: category.value, vehicleIncluded: checklist[0].checked,
        currentAuthority: checklist[1].checked, transactionPathConfirmed: checklist[2].checked,
      }));
      button(row, t('Decline listing', '拒絕放盤'), () => decide({ decision: 'declined' }));
    } else if (role === 'appeal') {
      button(row, t('Request fresh evidence', '要求新證明'), () => decide({ outcome: 'fresh_evidence' }));
      button(row, t('Uphold the decision', '維持原有決定'), () => decide({ outcome: 'decision_stands' }));
    } else if (item.state === 'triage') {
      button(row, t('Freeze offers', '凍結放盤'), () => decide({ decision: 'freeze' }));
      button(row, t('Dismiss report', '駁回報告'), () => decide({ decision: 'dismiss' }));
    } else if (!item.own_triage) {
      const fresh = input(row, t('Fresh evidence reviewed independently', '已獨立覆核新證明'), 'checkbox');
      button(row, t('Retain existing authority', '保留現有授權'), () => decide({ decision: 'retain', freshEvidence: fresh.checked }));
      button(row, t('Revoke existing authority', '撤銷現有授權'), () => decide({ decision: 'revoke', freshEvidence: fresh.checked }));
    }
  }
}

try {
  const member = await api('/api/member');
  if (signIn) confirmSignInView();
  else if (returningFromVerification && features.hostedAuthority) await renderClaim(member, returningFromVerification);
  else if (selectedOffer && features.marketplace) {
    activeMember = member;
    await marketplace(member);
  } else await garage(member);
} catch (error) {
  if (error.message === 'sign_in_required') {
    if (signIn) confirmSignInView();
    else if (selectedOffer && features.marketplace) await marketplace(null);
    else signInView();
  }
  else showError(error);
}
