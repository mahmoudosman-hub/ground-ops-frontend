/** Admin: captain requests (swaps, leave, sick leave with proof files, early leave). The admin's approval is what changes the schedule. */
import { h, mount, clear } from '../../core/dom.js';
import { t, getLang } from '../../core/i18n.js';
import { fmtDateTime, todayLocal, addDays } from '../../core/time.js';
import { badge, button, listPage, opt, openModal, spinner, toast, toastError, errorBox, emptyState } from '../../components/ui.js';
import { errorMessage } from '../../core/errors.js';
import { clean } from './lookups.js';
import { requestTypeLabel } from '../employee/requests.js';

// d106: افتراضي الفلتر بقى '' (الكل) بدل PENDING_ADMIN — طلبات PENDING_PARTNER (مستنية الكابتن التاني يوافق) كانت بتتخافى عن الأدمن مع الفلتر الافتراضي القديم
const STATUS = [['', 'All'], ['PENDING_ADMIN', 'Waiting for the admin'], ['PENDING_PARTNER', 'Waiting for the other captain'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected'], ['REJECTED_BY_PARTNER', 'Declined by the other captain'], ['CANCELLED', 'Cancelled'], ['EXPIRED', 'Expired'], ['DRAFT', 'Draft']];
const TYPES = [['', 'All types'], ['SHIFT_SWAP', 'Shift swap'], ['OFF_SWAP', 'Days-off swap'], ['LEAVE', 'Leave'], ['EARLY_LEAVE', 'Early leave'], ['LATE_PERMISSION', 'Late permission']]; // d95: LATE_PERMISSION كان ناقص من الفلتر (النوع جه مع ميزة إذن التأخير S25/delivery18 والسيرفر بيقبله أصلاً في getRequests)

export async function showProof(ctx, file) {
  const m = openModal({ title: file.name || t('Proof file'), body: spinner(), wide: true });
  try {
    const r = await ctx.api.call('getRequestFile', { file_id: file.file_id }), url = `data:${r.mime};base64,${r.data_base64}`;
    m.setBody(r.mime === 'application/pdf' ? h('p', {}, h('a', { href: url, download: r.name || 'proof.pdf', id: 'proof-download' }, t('Download the PDF')), ' ', h('small', { class: 'hint' }, t('(opening is recorded in the audit log)'))) : h('div', { class: 'proof-view' }, h('img', { src: url, alt: t('Proof file'), id: 'proof-image' })));
  } catch (e) { m.setBody(errorBox(e)); }
}

export function openReview(ctx, id, onDone) {
  const canFiles = ctx.user.permissions.includes('view_request_files'), canDecide = ctx.user.permissions.includes('manage_requests');
  const m = openModal({ title: t('Request'), body: spinner(), wide: true });
  (async () => {
    try {
      const { request: r } = await ctx.api.call('getRequest', { request_id: id }); const picked = {};
      const dates = r.type === 'LEAVE' ? r.dates : null; (dates || []).forEach((d) => { picked[d] = true; });
      const dateBox = dates ? h('fieldset', { class: 'field', id: 'approve-dates' }, h('legend', {}, t('Days to approve')), dates.map((d) => { const day = (r.schedule || []).find((x) => x.date === d), cb = h('input', { type: 'checkbox', checked: true, value: d, on: { change: (e) => { picked[d] = e.target.checked; } } });
        return h('label', { class: 'inline' }, cb, ' ', d, day && day.assignment ? ` (${day.assignment.start_time}-${day.assignment.end_time})` : day && day.leave && day.leave.leave_type !== 'OFF' ? ` (${day.leave.leave_type})` : ` (${t('day off')})`, ' '); })) : null;
      const note = h('textarea', { id: 'decision-note', rows: 2, maxlength: 300, placeholder: t('Note for the captain (optional)') });
      const act = async (decision) => {
        const body = { request_id: r.request_id, decision, note: note.value.trim() || undefined };
        if (decision === 'APPROVE' && dates) { const sel = dates.filter((d) => picked[d]); if (!sel.length) return toastError(new Error(t('Select at least one day.'))); if (sel.length !== dates.length) body.approved_dates = sel; }
        try { const res = await ctx.api.call('decideRequest', body); m.close(); toast(decision === 'APPROVE' ? (res.result || t('Approved')) : t('Request rejected'), 'ok', 8000); onDone(); } catch (e) { toastError(e); }
      };
      const open = r.status === 'PENDING_ADMIN', canReject = r.status === 'PENDING_PARTNER' || open;
      m.setBody(h('div', { id: 'review-body' }, h('h3', {}, requestTypeLabel(r), ' ', badge(r.status)), h('p', { id: 'review-summary' }, r.summary), r.note ? h('p', {}, t('Captain note: {n}', { n: r.note })) : null, r.partner_note ? h('p', { class: 'hint' }, t('Colleague note: {n}', { n: r.partner_note })) : null,
        r.check ? h('div', { class: `alert ${r.check.ok ? 'alert-ok' : 'alert-warn'}`, id: 'review-check' }, r.check.ok ? t('All rules are still satisfied.') : r.check.message) : null,
        r.balance ? h('p', { class: 'hint', id: 'review-balance' }, t('Balance {y}: {e} per year, used {u}, other pending {p}, left {r}.', { y: r.balance.year, e: r.balance.entitlement, u: r.balance.used, p: r.balance.pending, r: r.balance.remaining })) : null,
        r.leave_type === 'SICK' ? h('div', { id: 'review-files' }, h('h4', {}, t('Proof files ({n})', { n: r.files.length })), canFiles ? h('span', { class: 'btn-row' }, r.files.map((f, i) => button(`${t('View')} ${i + 1} · ${f.name}`, { small: true, class: 'view-proof', on: { click: () => showProof(ctx, f) } }))) : h('p', { class: 'hint' }, t('You do not have permission to open the files.'))) : null,
        r.status === 'APPROVED' ? h('p', { class: 'hint' }, r.result) : null, r.admin_note ? h('p', { class: 'hint' }, t('Admin note: {n}', { n: r.admin_note })) : null,
        canDecide && canReject ? h('div', {}, open ? dateBox : null, note, h('div', { class: 'form-actions' }, button(t('Close'), { on: { click: () => m.close() } }), button(t('Reject'), { id: 'btn-reject', on: { click: () => act('REJECT') } }),
          open ? button(t('Approve'), { kind: 'primary', id: 'btn-approve', on: { click: () => act('APPROVE') } }) : h('span', { class: 'hint' }, t('Approval is possible after the other captain agrees.')))) : h('div', { class: 'form-actions' }, button(t('Close'), { on: { click: () => m.close() } }))));
    } catch (e) { m.setBody(errorBox(e)); }
  })();
  return m;
}

/* ── S46/d104: إنشاء أي طلب لأي كابتن من طرف الأدمن + اعتماد فوري ──
   السيرفر (adminCreateRequest — باتش S46 بـ GAS v153) هو اللي بيحكم القواعد كلها؛
   هنا بنجمع المدخلات وبنبعت، ورسائل الأخطاء بتيجي من السيرفر زي ما هي.
   d110: فورم «تبديل أيام راحة» اتعاد تصميمه بالكامل (بموافقة الأدمن) على شكل أزواج
   «يوم مع يوم» بدل التواريخ الخام:
     1) الكابتن الأول + أيام أوافه الحالية (من getEmployeeSchedule — أسبوعين قدام)
     2) الكابتن التاني + أيام أوافه الحالية
     3) الأيام المراد تبديلها: زوج إجباري + زوج اختياري — كل اختيار بيتفحص فورًا
        (عشان الزوج يبقى صحيح لازم الكابتن الأول يكون شغال في يوم أواف التاني
        والعكس + مافيش إجازة على أي يوم)، الاختيارات الغلط بتتعطل بعلامة ✗ وسببه،
        والطرف التاني في الزوج بيتقترح أوتوماتيك (أقرب يوم صالح).
     4) معاينة «الأواف الجديد» قبل الإنشاء — نفس اللي السيرفر بيعمله عند الاعتماد.
   الزوج الاختياري لو اتملأ بيتولد كطلب OFF_SWAP تاني من نفس الضغطة (السيرفر بياخد
   زوج واحد في الطلب الواحد — بدون أي تعديل سيرفر). «Approve immediately» بقى زرين
   واضحين بدل checkbox + فقرة شرح، وباقي الأنواع أخدت تسمية أوضح + فحص حي بسيط.
   لو getEmployeeSchedule فشل (صلاحيات/شبكة) الفورم بيرجع للتواريخ اليدوية تلقائيًا. */
const NEWREQ_TYPES = [['LEAVE', 'Leave'], ['SHIFT_SWAP', 'Shift swap'], ['OFF_SWAP', 'Days-off swap'], ['EARLY_LEAVE', 'Early leave'], ['LATE_PERMISSION', 'Late permission']];
const NEWREQ_LEAVES = [['ANNUAL', 'Annual leave'], ['CASUAL', 'Casual leave (deducted from annual)'], ['SICK', 'Sick leave'], ['OTHER', 'Other leave']];

// d110: اسم اليوم بلغة التطبيق + تاريخ قصير «الخميس 31/12» (نفس أسلوب employee/requests.js d79)
const wd = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString(getLang() === 'ar' ? 'ar-EG' : 'en-US', { weekday: 'short', timeZone: 'UTC' });
const dayLbl = (d) => `${wd(d)} ${d.slice(8)}/${d.slice(5, 7)}`;
const schedDays = (sch) => (sch && sch.days) || [];
const rowOf = (sch, date) => schedDays(sch).find((x) => x.date === date) || null;
/* أيام الأواف بتيجي من الروستر كـ leave:{leave_type:'OFF'} و off:false — فاليوم أواف لو
   off أو إجازته نوعها OFF (ومفيش شيفت)، والإجازة الحقيقية أي نوع غير OFF. التعامل
   الدفاعي ده بيخلي الفورم شغال صح سواء السيرفر صلّح scheduleFor أو لسه. */
const isOffDay = (d) => !!d && !d.assignment && (!!d.off || !!(d.leave && d.leave.leave_type === 'OFF'));
const isLvDay = (d) => !!d && !!(d.leave && d.leave.leave_type !== 'OFF');
const workOf = (sch, date) => { const r = rowOf(sch, date); return r && r.assignment && !isLvDay(r) ? r.assignment : null; };
const offOf = (sch, date) => isOffDay(rowOf(sch, date));
const offsOf = (sch) => schedDays(sch).filter(isOffDay).map((d) => d.date);
const pendOf = (sch, date) => { const r = rowOf(sch, date); return r && r.pending ? r.pending.length : 0; };
const lvOn = (sch, date) => isLvDay(rowOf(sch, date));
const LV_SHORT = { ANNUAL: 'Annual leave', CASUAL: 'Casual leave', SICK: 'Sick leave', OTHER: 'Other leave' };
const shiftTxt = (a) => a ? `${a.start_time}→${a.end_time}${a.branch_name ? ' ' + a.branch_name : ''}` : '-';

export function openNewRequestModal(ctx, onDone) {
  if (!ctx.user.permissions.includes('manage_requests')) return toastError(new Error(t('You do not have permission to do this.')));
  const m = openModal({ title: t('New request for a captain'), body: spinner(), wide: true });
  (async () => {
    let caps = null;
    try { const r = await ctx.api.call('getEmployees', { status: 'ACTIVE', page_size: 300 }); caps = r.items; } catch (e) { caps = null; }
    const capList = caps || [];
    const datalist = capList.length ? h('datalist', { id: 'newreq-caps' }, capList.map((c) => h('option', { value: c.employee_id }, c.employee_name))) : null;
    const err = h('div', { class: 'form-error', id: 'newreq-error', hidden: true });
    const showErr = (msg) => { err.hidden = false; err.textContent = msg; };

    const empIn = h('input', { id: 'newreq-emp', list: 'newreq-caps', autocomplete: 'off', placeholder: capList.length ? t('Start typing to pick a captain') : t('Captain ID') });
    const partnerIn = h('input', { id: 'newreq-partner', list: 'newreq-caps', autocomplete: 'off', placeholder: capList.length ? t('Start typing to pick a captain') : t('Captain ID') });
    const partner2In = h('input', { id: 'newreq-partner2', list: 'newreq-caps', autocomplete: 'off', placeholder: capList.length ? t('Start typing to pick a captain') : t('Captain ID') });
    const typeSel = h('select', { id: 'newreq-type' }, NEWREQ_TYPES.map((o) => h('option', { value: o[0] }, t(o[1]))));
    const leaveSel = h('select', { id: 'newreq-leave' }, NEWREQ_LEAVES.map((o) => h('option', { value: o[0] }, t(o[1]))));
    const fromIn = h('input', { type: 'date', id: 'newreq-from', min: todayLocal() });
    const toIn = h('input', { type: 'date', id: 'newreq-to', min: todayLocal() });
    const mFromIn = h('input', { type: 'date', id: 'newreq-mfrom', min: todayLocal() });
    const mDateBIn = h('input', { type: 'date', id: 'newreq-mdateb', min: todayLocal() });
    const timeIn = h('input', { type: 'time', id: 'newreq-time' });
    const noteIn = h('textarea', { id: 'newreq-note', rows: 2, maxlength: 300, placeholder: t('Note (optional)') });

    /* ── حالة التبديل + جلب الجداول (بكاش — النتيجة الناجحة بس هي اللي تتكش) ── */
    /* d115: اختيار الفترة فوق الكروت — الأدمن اشتكى إن الأسبوع الحالي مش باين وسط
       أسبوعين مخلوطين. الاختيار اللي اتعمل في فترة بيفضل محفوظ لو بدّلت الفترة
       (الملخص تحت بيوريه) بدل ما يتمسح بصمت.
       الأسبوع بقى أسبوع تقويمي ثابت من الأحد للسبت (مش 7 أيام متحركة من النهاردة):
       الأسبوع الحالي يبدأ أحد الأسبوع ده حتى لو النهاردة في نصه، والأيام اللي عدت
       منه باينة في الكروت بس مقفولة (مفيش تبديل في الماضي). الجدول بيتحمّل مرة
       واحدة من أحد الأسبوع الحالي لسبت الأسبوع الرابع (28 يوم، جوه حد السيرفر 62)
       والتنقل بين الأسابيع عرض بس من غير طلبات جديدة. */
    const today0 = todayLocal();
    const sunday0 = addDays(today0, -new Date(today0 + 'T12:00:00Z').getUTCDay()); // أحد الأسبوع الحالي
    const PERIODS = [0, 1, 2, 3].map((i) => ({ from: addDays(sunday0, i * 7), to: addDays(sunday0, i * 7 + 6),
      label: ['Current week', 'Next week', 'In 2 weeks', 'In 3 weeks'][i] }));
    const inPeriod = (d) => d >= PERIODS[sw.period].from && d <= PERIODS[sw.period].to;
    const sw = { ea: '', eb: '', sa: null, sb: null, loadingA: false, loadingB: false, y1: '', x1: '', y2: '', x2: '', tried: false, pair2: false, hold: {}, period: 0 }; // d111: pair2 = الزوج التاني مفتوح؟ hold = مفاتيح اتلغت يدويًا فالاقتراح التلقائي مايرجعهاش
    const schedCache = new Map();
    const loadSched = async (id) => {
      if (!id) return null;
      if (schedCache.has(id)) return schedCache.get(id);
      let r = null;
      // البداية الأبكر بين أحد الأسبوع الحالي وامبارح: الأحد عشان أيام الأسبوع اللي عدت تبان
      // في الكروت (مقفولة)، وامبارح عشان فحص الانصراف المبكر (d116) يشوف شيفت امبارح الممتد
      // لبعد نص الليل لو النهاردة الأحد. النهاية سبت الأسبوع الرابع.
      const fetchFrom = addDays(today0, -1) < sunday0 ? addDays(today0, -1) : sunday0;
      try { r = await ctx.api.call('getEmployeeSchedule', { employee_id: id, date_from: fetchFrom, date_to: addDays(sunday0, 27) }); } catch (e) { r = null; }
      if (r) schedCache.set(id, r);
      return r;
    };
    const nameOf = (id) => { const c = capList.find((x) => x.employee_id === id); return c ? c.employee_name : (id || '-'); };
    const validId = (v) => !!v && (!capList.length || capList.some((c) => c.employee_id === v));
    const needManual = () => sw.tried && ((!!sw.ea && sw.sa === null) || (!!sw.eb && sw.sb === null));

    /* ── عناصر العرض ── */
    const periodBox = h('div', { id: 'newreq-periods' }); // d115: أزرار اختيار الأسبوع فوق الكروت
    const chipsA = h('div', { id: 'newreq-offs-a' }), chipsB = h('div', { id: 'newreq-offs-b' });
    const swapAlertBox = h('div', { id: 'newreq-swap-alert' }); // d115: تنبيه واضح تحت الكروت لو مفيش زوج صالح/الجدول ناقص — بدل tooltip ✗ بس
    const previewBox = h('div', { id: 'newreq-preview' });
    const ssBox = h('div', { id: 'newreq-sscheck', hidden: true });
    const elBox = h('div', { id: 'newreq-elcheck', hidden: true });
    const lvHint = h('small', { id: 'newreq-lvhint', hidden: true });
    const elHint = h('small', { class: 'hint', id: 'newreq-elhint', hidden: true }, t('For a shift that started yesterday and runs past midnight, pick yesterday.')); // d116
    const nameSpanA = h('span', {}, '-');
    // d111: مافيش قوائم منسدلة — أيام الأواف نفسها أزرار بتتداس (كارت لكل كابتن بلون مختلف)،
    // والدوسة على اليوم المختار بتلغيه. الزوج التاني مستخبي ورا زر «إضافة تبديلة تانية».
    const pair2Box = h('div', { id: 'newreq-pair2' });
    const pairRows = h('div', { id: 'newreq-pairrows' },
      h('p', { class: 'hint' }, t('Tap one day off from each captain - that is one swap. A second day is optional.')),
      pair2Box);
    const manualBox = h('div', { id: 'newreq-manual', hidden: true },
      h('p', { class: 'alert alert-warn' }, t('Could not load the schedule - fill the swap dates manually.')),
      h('div', { class: 'field', id: 'wrap-newreq-mfrom' }, h('label', { for: 'newreq-mfrom' }, t('A day captain 1 works now (he will be off - captain 2 covers it)'), h('span', { class: 'req', 'aria-hidden': 'true' }, ' *')), mFromIn),
      h('div', { class: 'field', id: 'wrap-newreq-mdateb' }, h('label', { for: 'newreq-mdateb' }, t('A day captain 1 is off now (he will work it - captain 2 will be off)'), h('span', { class: 'req', 'aria-hidden': 'true' }, ' *')), mDateBIn));
    const swapPanel = h('div', { id: 'newreq-swap', hidden: true },
      h('small', { class: 'hint' }, t('Which week are you editing the days off in?')), periodBox,
      h('div', { class: 'swap-cards' },
        h('div', { class: 'swap-card swap-card-a' },
          h('h3', { style: 'margin:0 0 6px' }, t('1. Current days off'), ' — ', nameSpanA),
          h('small', { class: 'hint' }, t('Pick the day he gives up')), chipsA),
        h('div', { class: 'swap-card swap-card-b' },
          h('h3', { style: 'margin:0 0 6px' }, t('2. Swap with captain 2')),
          h('div', { class: 'field' }, h('label', { for: 'newreq-partner2' }, t('The other captain'), h('span', { class: 'req', 'aria-hidden': 'true' }, ' *')), partner2In),
          h('small', { class: 'hint' }, t('Pick the day he gives up')), chipsB)),
      swapAlertBox,
      h('h3', { style: 'margin:14px 0 6px' }, t('3. Days to swap')), pairRows,
      h('h3', { style: 'margin:14px 0 6px' }, t('4. New days off (the schedule will be updated accordingly)')), previewBox,
      manualBox);

    const fld = (id, label, input, hint, req) => h('div', { class: 'field', id: `wrap-${id}` }, h('label', { for: id }, t(label), req ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null), input, hint ? h('small', {}, t(hint)) : null);
    const fromLabel = h('label', { for: 'newreq-from' });
    const fromFld = h('div', { class: 'field', id: 'wrap-newreq-from' }, fromLabel, fromIn, elHint);

    // d115: أزرار الفترات — الاسم + مدى التواريخ، والفترة المختارة مميزة
    function renderPeriods() {
      const rng = (p) => `${p.from.slice(8)}/${p.from.slice(5, 7)} – ${p.to.slice(8)}/${p.to.slice(5, 7)}`;
      mount(periodBox, [h('div', { class: 'tabs', role: 'tablist' }, PERIODS.map((p, i) =>
        h('button', { type: 'button', class: 'btn btn-small' + (sw.period === i ? ' active' : ''), dataset: { period: String(i) },
          'aria-pressed': sw.period === i ? 'true' : 'false',
          on: { click: () => { sw.period = i; renderSwap(); } } }, t(p.label), ' · ', rng(p))))]);
    }

    // d111: دوسة على يوم أوف: لو مختار يتلغي، لو الزوج الأول فاضي يملاه، لو الزوج التاني مفتوح وفاضي يملاه، غير كده يستبدل الزوج الأول
    function pickChip(side, d) {
      const k1 = side === 'y' ? 'y1' : 'x1', k2 = side === 'y' ? 'y2' : 'x2';
      if (sw[k1] === d) { sw[k1] = ''; sw.hold[k1] = true; }
      else if (sw[k2] === d) { sw[k2] = ''; sw.hold[k2] = true; }
      else if (!sw[k1]) { sw[k1] = d; sw.hold = {}; }
      else if (sw.pair2 && !sw[k2]) { sw[k2] = d; sw.hold = {}; }
      else { sw[k1] = d; sw.hold = {}; }
      renderSwap();
    }

    function chipsOf(sch, id, side) {
      if (!id) return h('p', { class: 'hint' }, t('Pick a captain first - his days off appear here automatically.'));
      if (id && (id === sw.ea ? sw.loadingA : sw.loadingB)) return h('div', { class: 'hint' }, spinner(t('Loading schedule...')));
      if (sch === null) return h('p', { class: 'hint' }, t('Could not load the schedule - the swap dates can be filled manually below.'));
      const offs = offsOf(sch).filter(inPeriod), lvs = schedDays(sch).filter((d) => isLvDay(d) && inPeriod(d.date)); // d115: أيام الفترة المختارة بس — والإجازة الحقيقية بس (OFF أواف قابل للدوس)
      const k1 = side === 'y' ? 'y1' : 'x1', k2 = side === 'y' ? 'y2' : 'x2';
      const other = side === 'y' ? sw.sb : sw.sa, otherName = nameOf(side === 'y' ? sw.eb : sw.ea);
      return h('div', { class: 'chips' },
        offs.map((d) => {
          const pairNo = sw[k1] === d ? 1 : sw[k2] === d ? 2 : 0;
          const past = d < today0; // يوم عدى من الأسبوع الحالي: باين بس مقفول — مفيش تبديل في الماضي
          // اليوم ماينفعش لو عدى، أو لو الكابتن التاني راحة فيه برضه (نفس فحص القوائم القديم)
          const bad = past || (!pairNo && other && !workOf(other, d));
          return h('button', { type: 'button', class: 'chip chip-btn' + (pairNo ? ' chip-sel-' + (side === 'y' ? 'a' : 'b') : '') + (bad ? ' chip-dim' : ''),
            dataset: { date: d, side }, disabled: !!bad, 'aria-pressed': pairNo ? 'true' : 'false',
            title: past ? t('Past day - swaps are only for today or later') + ' ✗'
              : bad ? t(lvOn(other, d) ? '{a} is on leave that day' : '{a} is off that day too', { a: otherName }) + ' ✗' : '',
            on: { click: () => pickChip(side, d) } },
            pairNo ? h('span', { class: 'chip-badge' }, String(pairNo)) : null,
            dayLbl(d), pendOf(sch, d) ? h('small', { style: 'opacity:.75' }, ' · ' + t('open request')) : null,
            past ? h('small', { style: 'opacity:.75' }, ' · ' + t('past')) : (bad ? h('small', { style: 'opacity:.75' }, ' ✗') : null));
        }),
        lvs.map((d) => h('span', { class: 'chip chip-dim chip-leave', dataset: { date: d.date } }, dayLbl(d.date), ' · ', t(LV_SHORT[d.leave.leave_type] || 'On leave'))),
        (!offs.length && !lvs.length) ? h('span', { class: 'chip' }, t('No days off this week')) : null);
    }

    // d111: أي اختيار بقى غير صالح (الكابتن اتغير/اليوم مش أوف/التاني راحة فيه/مكرر) يتلغي — نفس دور fillPair القديم
    function sanitizeSwap() {
      const check = (key, sch, other) => {
        const d = sw[key];
        if (d && (d < today0 || (sch && other && (!offOf(sch, d) || !workOf(other, d) || lvOn(sch, d) || lvOn(other, d))))) sw[key] = '';
      };
      if (sw.sa && sw.sb) { check('y1', sw.sa, sw.sb); check('y2', sw.sa, sw.sb); check('x1', sw.sb, sw.sa); check('x2', sw.sb, sw.sa); }
      if (sw.y2 && sw.y2 === sw.y1) sw.y2 = '';
      if (sw.x2 && sw.x2 === sw.x1) sw.x2 = '';
      if (sw.y2 || sw.x2) sw.pair2 = true;
    }

    function renderPair2() {
      mount(pair2Box, [sw.pair2
        ? h('div', { class: 'btn-row' }, h('span', { class: 'hint' }, t('Second day: tap one more day from each captain (badge 2).')),
            button(t('Remove second day'), { small: true, id: 'btn-pair2-off', on: { click: () => { sw.pair2 = false; sw.y2 = ''; sw.x2 = ''; renderSwap(); } } }))
        : button(t('Add another day (optional)'), { small: true, id: 'btn-pair2-on', on: { click: () => { sw.pair2 = true; renderSwap(); } } })]);
    }

    function pairStatus(x, y) {
      if (!x || !y) return { ok: false, msg: t('Pick the two days of the pair.') };
      if (!sw.ea || !sw.eb) return { ok: false, msg: t('Pick the two captains first.') };
      if (x === y) return { ok: false, msg: t('A days-off swap needs two different dates.') };
      if (x < today0 || y < today0) return { ok: false, msg: t('Past day - swaps are only for today or later') };
      if (sw.loadingA || sw.loadingB) return { ok: false, msg: t('Loading schedule...') };
      if (!sw.sa || !sw.sb) return { ok: false, msg: t('Could not load the schedule - fill the swap dates manually.') };
      if (lvOn(sw.sa, x) || lvOn(sw.sb, x) || lvOn(sw.sa, y) || lvOn(sw.sb, y)) return { ok: false, msg: t('Leave is already recorded on one of the pair days.') };
      if (!workOf(sw.sa, x) || !offOf(sw.sb, x)) return { ok: false, msg: t('On {d}: {a} must work and {b} must be off.', { d: dayLbl(x), a: nameOf(sw.ea), b: nameOf(sw.eb) }) };
      if (!workOf(sw.sb, y) || !offOf(sw.sa, y)) return { ok: false, msg: t('On {d}: {b} must work and {a} must be off.', { d: dayLbl(y), b: nameOf(sw.eb), a: nameOf(sw.ea) }) };
      return { ok: true, msg: t('Swap is valid - no conflicts.') };
    }

    function renderSwap() {
      nameSpanA.textContent = nameOf(sw.ea);
      sanitizeSwap();
      renderPeriods();
      renderPair2();
      mount(chipsA, [chipsOf(sw.sa, sw.ea, 'y')]);
      mount(chipsB, [chipsOf(sw.sb, sw.eb, 'x')]);
      // الاقتراح التلقائي: أول يوم صالح (الأقرب) للطرف الفاضي في كل زوج
      if (sw.ea && sw.eb && sw.sa && sw.sb) {
        // d115: الاقتراح التلقائي من الفترة المعروضة بس — اختيار يدوي من فترة تانية لسه ممكن بالتنقل
        const validX = (excl) => offsOf(sw.sb).find((d) => d >= today0 && inPeriod(d) && workOf(sw.sa, d) && !lvOn(sw.sa, d) && !lvOn(sw.sb, d) && excl.indexOf(d) < 0);
        const validY = (excl) => offsOf(sw.sa).find((d) => d >= today0 && inPeriod(d) && workOf(sw.sb, d) && !lvOn(sw.sa, d) && !lvOn(sw.sb, d) && excl.indexOf(d) < 0);
        if (sw.y1 && !sw.x1 && !sw.hold.x1) { const c = validX([sw.y1, sw.y2, sw.x1, sw.x2]); if (c) sw.x1 = c; }
        if (sw.x1 && !sw.y1 && !sw.hold.y1) { const c = validY([sw.x1, sw.x2, sw.y1, sw.y2]); if (c) sw.y1 = c; }
        if (sw.y2 && !sw.x2 && !sw.hold.x2) { const c = validX([sw.y2, sw.y1, sw.x1, sw.x2]); if (c) sw.x2 = c; }
        if (sw.x2 && !sw.y2 && !sw.hold.y2) { const c = validY([sw.x2, sw.x1, sw.y1, sw.y2]); if (c) sw.y2 = c; }
      }
      // d111: بعد الاقتراح التلقائي نعيد رسم الـchips عشان الاختيار المقترح يبان ملوّن
      mount(chipsA, [chipsOf(sw.sa, sw.ea, 'y')]);
      mount(chipsB, [chipsOf(sw.sb, sw.eb, 'x')]);
      /* لو مفيش ولا زوج صالح في الأسبوع المعروض: سطر واحد قصير بالسبب الحقيقي المحسوب
         من الجدول نفسه (مين مالوش أواف أصلًا / الأواف واقع على أواف أو إجازة التاني).
         بيختفي لو فيه زوج مختار فعلًا (ممكن يكون من أسبوع تاني والاختيار محفوظ). */
      mount(swapAlertBox, []);
      if (sw.ea && sw.eb && sw.sa && sw.sb && !sw.loadingA && !sw.loadingB && !(sw.x1 && sw.y1)) {
        const offsA = offsOf(sw.sa).filter((d) => d >= today0 && inPeriod(d)), offsB = offsOf(sw.sb).filter((d) => d >= today0 && inPeriod(d)); // الأيام اللي عدت مش محسوبة في سبب «مفيش تبديل»
        const okX = offsB.filter((d) => workOf(sw.sa, d));
        const okY = offsA.filter((d) => workOf(sw.sb, d));
        if (!okX.length || !okY.length) {
          const a = nameOf(sw.ea), b = nameOf(sw.eb);
          const sameDays = offsA.length && offsA.length === offsB.length && offsA.every((d) => offsB.indexOf(d) >= 0);
          const msg = !offsA.length && !offsB.length ? t('{a} and {b} have no day off this week - try another week.', { a, b })
            : !offsA.length ? t('{a} has no day off this week - try another week.', { a })
            : !offsB.length ? t('{a} has no day off this week - try another week.', { a: b })
            : sameDays ? t('{a} and {b} are off on the same days this week - nothing to swap. Try another week.', { a, b })
            : !okY.length ? t('All of {a}\'s days off this week fall on days {b} is not working (off or on leave) - nothing to swap. Try another week.', { a, b })
            : t('All of {a}\'s days off this week fall on days {b} is not working (off or on leave) - nothing to swap. Try another week.', { a: b, b: a });
          mount(swapAlertBox, [h('div', { class: 'alert alert-warn', id: 'newreq-noswap', style: 'margin-top:10px' }, msg)]);
        }
      }
      const nodes = [];
      if (needManual()) {
        nodes.push(h('p', { class: 'hint' }, t('The schedule is not loaded - the server will check the dates when creating.')));
      } else {
        const pairs = [[sw.x1, sw.y1], [sw.x2, sw.y2]].filter((p) => p[0] && p[1]);
        if (pairs.length && sw.ea && sw.eb && sw.sa && sw.sb) {
          const st1 = pairStatus(pairs[0][0], pairs[0][1]);
          const st2 = pairs[1] ? pairStatus(pairs[1][0], pairs[1][1]) : null;
          const allOk = st1.ok && (!st2 || st2.ok);
          nodes.push(h('div', { class: `alert ${allOk ? 'alert-ok' : 'alert-warn'}`, id: 'newreq-swap-check' }, allOk ? st1.msg : (st1.ok ? st2.msg : st1.msg)));
          pairs.forEach((p, i) => {
            if (!pairStatus(p[0], p[1]).ok) return;
            // d114: الشيفتات بتتبدل مع أيام الأواف — كل يوم ومين هيغطي شيفت مين، بشكل ما يتفوتش
            const ax = workOf(sw.sa, p[0]), by = workOf(sw.sb, p[1]);
            nodes.push(h('div', { class: 'swap-summary', id: 'newreq-summary-' + i },
              h('p', { style: 'margin:0 0 6px' },
                t('{a} will be off {x} instead of {y}', { a: nameOf(sw.ea), x: dayLbl(p[0]), y: dayLbl(p[1]) }) + ' ⇄ ' +
                t('{a} will be off {x} instead of {y}', { a: nameOf(sw.eb), x: dayLbl(p[1]), y: dayLbl(p[0]) })),
              h('p', { class: 'swap-shift-line', id: 'newreq-shiftline-a' + i, style: 'margin:0 0 4px' },
                '🔁 ' + t('{d}: {b} covers {a}\'s shift {s} · {a} off', { d: dayLbl(p[0]), a: nameOf(sw.ea), b: nameOf(sw.eb), s: shiftTxt(ax) })),
              h('p', { class: 'swap-shift-line', id: 'newreq-shiftline-b' + i, style: 'margin:0' },
                '🔁 ' + t('{d}: {b} covers {a}\'s shift {s} · {a} off', { d: dayLbl(p[1]), a: nameOf(sw.eb), b: nameOf(sw.ea), s: shiftTxt(by) }))));
          });
          // d115: المعاينة لأيام الأسبوع المعروض + أيام الأزواج المختارة لو من أسبوع تاني (الـ28 يوم كلهم قائمة طويلة ملخبطة)
          const pairDays = pairs.reduce((acc, p) => acc.concat(p), []);
          const offA = offsOf(sw.sa).filter((d) => inPeriod(d) || pairDays.indexOf(d) >= 0);
          const offB = offsOf(sw.sb).filter((d) => inPeriod(d) || pairDays.indexOf(d) >= 0);
          const given = pairs.map((p) => p[1]), taken = pairs.map((p) => p[0]);
          const newA = offA.filter((d) => given.indexOf(d) < 0).concat(taken).sort();
          const newB = offB.filter((d) => taken.indexOf(d) < 0).concat(given).sort();
          nodes.push(h('p', { id: 'newreq-prev-a' }, h('strong', {}, nameOf(sw.ea) + ': '), t('was') + ' [' + offA.map(dayLbl).join(' · ') + '] ' + t('becomes') + ' [' + newA.map(dayLbl).join(' · ') + ']'));
          nodes.push(h('p', { id: 'newreq-prev-b' }, h('strong', {}, nameOf(sw.eb) + ': '), t('was') + ' [' + offB.map(dayLbl).join(' · ') + '] ' + t('becomes') + ' [' + newB.map(dayLbl).join(' · ') + ']'));
          const pendDays = pairs.reduce((acc, p) => acc.concat(p), []).filter((d) => pendOf(sw.sa, d) || pendOf(sw.sb, d));
          if (pendDays.length) nodes.push(h('p', { class: 'hint' }, t('Note: an open request already touches {d}.', { d: pendDays.map(dayLbl).join(' · ') })));
        } else {
          nodes.push(h('p', { class: 'hint' }, t('Pick the swap days above - the new days off appear here before creating.')));
        }
      }
      mount(previewBox, nodes);
    }

    async function renderSS() {
      const d = fromIn.value, pid = partnerIn.value.trim().toUpperCase(), eid = empIn.value.trim().toUpperCase();
      if (typeSel.value !== 'SHIFT_SWAP' || !d || !pid || !eid || pid === eid || !validId(eid) || !validId(pid)) { clear(ssBox); return; }
      mount(ssBox, [h('div', { class: 'hint' }, spinner(t('Checking the day...')))]);
      const sa2 = await loadSched(eid), sb2 = await loadSched(pid);
      if (typeSel.value !== 'SHIFT_SWAP' || fromIn.value !== d) return;
      if (!sa2 || !sb2) { mount(ssBox, [h('p', { class: 'hint' }, t('The schedule is not loaded - the server will check the dates when creating.'))]); return; }
      const aw = workOf(sa2, d), bw = workOf(sb2, d);
      if (!aw || !bw) { mount(ssBox, [h('p', { class: 'alert alert-warn' }, t('Both captains need a shift on {d} to swap shifts.', { d: dayLbl(d) }))]); return; }
      if (aw.shift_name === bw.shift_name && aw.branch_name === bw.branch_name && aw.start_time === bw.start_time && aw.end_time === bw.end_time) { mount(ssBox, [h('p', { class: 'alert alert-warn' }, t('Both captains already have the same shift that day.'))]); return; }
      mount(ssBox, [h('p', { class: 'alert alert-ok' }, dayLbl(d) + ': ' + nameOf(eid) + ' ' + shiftTxt(aw) + ' ↔ ' + nameOf(pid) + ' ' + shiftTxt(bw) + ' ✓')]);
    }

    async function renderEL() {
      const d = fromIn.value, eid = empIn.value.trim().toUpperCase();
      const on = typeSel.value === 'EARLY_LEAVE' || typeSel.value === 'LATE_PERMISSION';
      if (!on || !d || !eid || !validId(eid)) { clear(elBox); return; }
      mount(elBox, [h('div', { class: 'hint' }, spinner(t('Loading schedule...')))]);
      const s2 = await loadSched(eid);
      if (!(typeSel.value === 'EARLY_LEAVE' || typeSel.value === 'LATE_PERMISSION') || fromIn.value !== d) return;
      if (!s2) { clear(elBox); return; }
      const w = workOf(s2, d);
      mount(elBox, [h('p', { class: 'hint' }, w ? t('{a} works {s} on {d}.', { a: nameOf(eid), s: shiftTxt(w), d: dayLbl(d) }) : t('{a} has no shift on {d}.', { a: nameOf(eid), d: dayLbl(d) }))]);
    }

    function renderLV() {
      if (typeSel.value !== 'LEAVE' || !fromIn.value) { lvHint.hidden = true; return; }
      const tail = toIn.value && toIn.value !== fromIn.value ? ' → ' + dayLbl(toIn.value) : '';
      lvHint.hidden = false;
      lvHint.textContent = dayLbl(fromIn.value) + tail;
    }

    const paint = () => {
      const ty = typeSel.value;
      const keys = { LEAVE: 'Leave from (first day)', SHIFT_SWAP: 'Shift swap day (both captains work that day)', EARLY_LEAVE: 'The day', LATE_PERMISSION: 'The day' };
      mount(fromLabel, [t(keys[ty] || 'From'), h('span', { class: 'req', 'aria-hidden': 'true' }, ' *')]);
      // d116: الانصراف المبكر ممكن يبقى على شيفت بدأ امبارح وممتد لبعد نص الليل، فامبارح لازم يبقى قابل للاختيار (زي فورم الكابتن) — باقي الأنواع من النهاردة، ولو تاريخ قديم اتختار وبعدين النوع اتغير يتمسح بدل ما يتبعت غلط
      fromIn.min = ty === 'EARLY_LEAVE' ? addDays(today0, -1) : today0;
      if (fromIn.value && fromIn.value < fromIn.min) fromIn.value = '';
      elHint.hidden = ty !== 'EARLY_LEAVE';
      const show = { 'wrap-newreq-leave': ty === 'LEAVE', 'wrap-newreq-from': ty !== 'OFF_SWAP', 'wrap-newreq-to': ty === 'LEAVE', 'wrap-newreq-time': ty === 'EARLY_LEAVE' || ty === 'LATE_PERMISSION', 'wrap-newreq-partner': ty === 'SHIFT_SWAP' };
      for (const id in show) { const el = body.querySelector('#' + id); if (el) el.hidden = !show[id]; }
      swapPanel.hidden = ty !== 'OFF_SWAP';
      ssBox.hidden = ty !== 'SHIFT_SWAP';
      elBox.hidden = !(ty === 'EARLY_LEAVE' || ty === 'LATE_PERMISSION');
      manualBox.hidden = ty !== 'OFF_SWAP' || !needManual();
      pairRows.hidden = ty === 'OFF_SWAP' && needManual();
      renderSwap(); renderLV();
      renderSS(); renderEL();
    };

    const body = h('div', { id: 'newreq-form' }, datalist,
      fld('newreq-emp', 'Captain (ID)', empIn, capList.length ? null : 'Captains list failed to load - type the captain ID exactly.', true),
      fld('newreq-type', 'Request type', typeSel, null, true),
      swapPanel,
      fld('newreq-leave', 'Leave type', leaveSel, null, true),
      fromFld,
      lvHint,
      fld('newreq-to', 'To', toIn, null, true),
      fld('newreq-time', 'Time', timeIn, null, true),
      fld('newreq-partner', 'The other captain', partnerIn, null, true),
      ssBox, elBox,
      fld('newreq-note', 'Note (optional)', noteIn),
      err,
      h('div', { class: 'form-actions' },
        button(t('Close'), { on: { click: () => m.close() } }),
        button(t('Create as pending'), { id: 'btn-newreq-pending', on: { click: () => submit('pending') } }),
        button(t('Create + approve now'), { kind: 'primary', id: 'btn-newreq-send', on: { click: () => submit('approve') } })));

    const onEmp = async () => {
      const v = empIn.value.trim().toUpperCase();
      sw.ea = validId(v) ? v : ''; sw.loadingA = !!sw.ea; sw.sa = null; sw.tried = false;
      paint();
      if (sw.ea) { sw.sa = await loadSched(sw.ea); sw.loadingA = false; sw.tried = true; paint(); }
    };
    const onPartner2 = async () => {
      const v = partner2In.value.trim().toUpperCase();
      sw.eb = validId(v) ? v : ''; sw.loadingB = !!sw.eb; sw.sb = null; sw.tried = false;
      paint();
      if (sw.eb) { sw.sb = await loadSched(sw.eb); sw.loadingB = false; sw.tried = true; paint(); }
    };
    const onPartner = () => { partner2In.value = partnerIn.value; renderSS(); };
    empIn.addEventListener('change', onEmp);
    partnerIn.addEventListener('change', onPartner);
    partner2In.addEventListener('change', onPartner2);
    fromIn.addEventListener('change', () => { renderSS(); renderEL(); renderLV(); });
    toIn.addEventListener('change', renderLV);
    typeSel.addEventListener('change', paint);
    paint();

    function offSwapPairs() {
      if (needManual()) {
        const x = mFromIn.value, y = mDateBIn.value;
        return x && y ? [{ x, y }] : [];
      }
      const out = [];
      if (sw.x1 && sw.y1) out.push({ x: sw.x1, y: sw.y1 });
      if (sw.x2 && sw.y2) out.push({ x: sw.x2, y: sw.y2 });
      return out;
    }

    async function submit(mode) {
      err.hidden = true;
      const ty = typeSel.value, empId = empIn.value.trim().toUpperCase();
      if (!empId) return showErr(t('Choose the captain'));
      if (capList.length && !capList.some((c) => c.employee_id === empId)) return showErr(t('Unknown captain ID.'));
      const payload = { employee_id: empId, type: ty, approve: mode === 'approve', note: noteIn.value.trim() || undefined };
      let payloads;
      if (ty === 'LEAVE') {
        payload.leave_type = leaveSel.value; payload.date_from = fromIn.value; payload.date_to = toIn.value || fromIn.value;
        if (!payload.date_from) return showErr(t('Leave from (first day)') + ' - ' + t('must be a date'));
        if (payload.date_to < payload.date_from) return showErr(t('The end date is before the start date.'));
        payloads = [payload];
      } else if (ty === 'SHIFT_SWAP' || ty === 'OFF_SWAP') {
        const pid = (ty === 'OFF_SWAP' ? partner2In : partnerIn).value.trim().toUpperCase();
        if (!pid) return showErr(t('Choose the other captain first.'));
        if (pid === empId) return showErr(t('The two captains must be different.'));
        payload.partner_id = pid;
        if (ty === 'SHIFT_SWAP') {
          if (!fromIn.value) return showErr(t('Shift swap day (both captains work that day)') + ' - ' + t('must be a date'));
          payload.date_from = fromIn.value;
          payloads = [payload];
        } else {
          const ps = offSwapPairs();
          if (!ps.length) return showErr(t('Pick the two days of the first pair.'));
          if (!needManual()) {
            const st1 = pairStatus(ps[0].x, ps[0].y); if (!st1.ok) return showErr(st1.msg);
            if (ps[1]) { const st2 = pairStatus(ps[1].x, ps[1].y); if (!st2.ok) return showErr(st2.msg); }
          }
          payloads = ps.map((p) => Object.assign({}, payload, { date_from: p.x, date_b: p.y }));
        }
      } else {
        payload.date_from = fromIn.value; payload.time_value = timeIn.value;
        if (!payload.date_from) return showErr(t('The day') + ' - ' + t('must be a date'));
        if (!payload.time_value) return showErr(t('Time') + ' - ' + t('must be a time'));
        payloads = [payload];
      }
      const bA = body.querySelector('#btn-newreq-send'), bP = body.querySelector('#btn-newreq-pending');
      if (bA) bA.disabled = true;
      if (bP) bP.disabled = true;
      let done = 0, last = null;
      for (const p of payloads) {
        try { last = await ctx.api.call('adminCreateRequest', p); done++; }
        catch (e) {
          showErr(done ? t('{n} of the swaps were created OK, then this one failed', { n: done }) + ': ' + errorMessage(e) : errorMessage(e));
          if (bA) bA.disabled = false;
          if (bP) bP.disabled = false;
          return;
        }
      }
      m.close();
      const swapish = ty === 'OFF_SWAP' || ty === 'SHIFT_SWAP';
      toast(mode === 'approve' ? ((last && last.result) || t('Request created and approved')) : (swapish ? t('Request created - waiting for the other captain') : t('Request created - waiting for the admin')), 'ok', 8000);
      if (onDone) onDone();
    }

    m.setBody(body);
  })();
  return m;
}

export async function requestsPage(ctx) {
  // ── d70: auto-refresh ذكي ─────────────────────────────────────────
  // d108: التردد الفعلي بقى 120 ثانية بدل 30 (توفير في الـ quota) — pendingCount
  // لسه بيتحدث مع كل reload عشان البادج البرتقالي وعدّاد «مستني قرارك»
  let pendingCount = 0;
  let autoMs = 300000; // 5 دقائق افتراضي
  // ─────────────────────────────────────────────────────────────────

  const lp = listPage({
    filters: [
      { name: 'status', label: 'Status', type: 'select', options: STATUS.map((s) => opt(s[0], t(s[1]))), value: '' }, // d106: الافتراضي بقى «الكل» — طلب السواب لسه PENDING_PARTNER (مستني الكابتن التاني يوافق) كان مبيظهرش للأدمن خالص والفلتر القديم كان بيخفيه فاعتقدوا إن الطلب ضاع — دلوقتي أحدث طلب يظهر فوق على طول بأي حالة
      { name: 'type', label: 'Type', type: 'select', options: TYPES.map((s) => opt(s[0], t(s[1]))) },
      { name: 'employee_id', label: 'Employee ID' }
    ],
    columns: [
      { key: 'created_at', label: 'Sent', render: (r) => fmtDateTime(r.created_at) },
      { key: 'type', label: 'Type', render: (r) => requestTypeLabel(r) },
      { key: 'summary', label: 'Request' },
      { key: 'status', label: 'Status', render: (r) => badge(r.status) },
      { key: 'file_count', label: 'Files', render: (r) => (r.file_count ? String(r.file_count) : '-') },
      { key: 'actions', label: 'Actions', render: (r) => button(t('Review'), { small: true, class: 'review', on: { click: () => openReview(ctx, r.request_id, () => lp.reload()) } }) }
    ],
    empty: t('No requests match.'),
    auto: 120000, // ← d108: 120 ثانية بدل 30 — الريكويست الجديد بيبان خلال دقيقتين وأي فلتر/Refresh بيجيب الأحدث فورًا

    async load(f, page) {
      const res = await ctx.api.call('getRequests', { ...clean(f), page, page_size: 50 });

      // لو فيه pending — اعرض badge تنبيه
      pendingCount = res.open_count || 0;
      const pendingBadge = pendingCount > 0
        ? h('span', { style: 'background:#FF5900;color:#fff;border-radius:999px;padding:2px 10px;font-size:.8rem;font-weight:700;margin-inline-start:8px' }, `${pendingCount} ${t('pending')}`)
        : null;

      return {
        items: res.items,
        total: res.total,
        page: res.page,
        page_size: res.page_size,
        before: h('p', { class: 'hint', id: 'open-count' },
          t('{n} request(s) waiting for your decision.', { n: res.open_count }),
          pendingBadge
        )
      };
    }
  });

  const canCreate = ctx.user.permissions.includes('manage_requests');
  return {
    el: h('div', {},
      h('h1', {}, t('Requests')),
      h('p', { class: 'hint' }, t('Swaps, leave, sick leave (with proof files) and early leave asked for by captains. Your approval is what changes the schedule; it overrides the Google roster for those days.')),
      canCreate ? h('div', { style: 'margin:10px 0' }, button(t('New request for a captain'), { kind: 'primary', id: 'btn-new-req', on: { click: () => openNewRequestModal(ctx, () => lp.reload()) } })) : null,
      h('p', { class: 'hint', style: 'color:var(--ok)' }, '🔄 ' + t('This page refreshes automatically every 120 seconds.')),
      lp.el
    ),
    destroy: lp.stop
  };
}
