/* Call picker for the contact form. Open times come from the calendar function, which checks the hub
   calendar and Google Calendar. Nothing shows until booking is turned on in the hub (Calendar page).
   Team test: open the page with ?preview=1 in a browser that is signed in to the hub. */
(async () => {
  const CFG = window.MAXANDU_CONFIG || {}, form = document.getElementById('f');
  if (!CFG.supabaseUrl || !form) return;
  const es = document.documentElement.lang === 'es', loc = es ? 'es-US' : 'en-US';
  const T = es ? {h:'Elija un día y una hora', sub:'Lo llamamos por teléfono. Hora del Este.', day:'Día', time:'Hora', other:'Ninguna hora me funciona', back:'Elegir una hora', book:'Reservar esta llamada', pick:'Elija una hora para la llamada.', need:'Escriba su nombre, un correo válido y un teléfono de 10 dígitos.', wait:'Reservando…', taken:'Alguien acaba de tomar esa hora. Elija otra.', limit:'No pudimos reservar más llamadas hoy. Escriba a info@elevensixfour.com.', fail:'No se pudo reservar. Escriba a info@elevensixfour.com.', done:(n, w, m) => `Listo, ${n}. Lo llamaremos el ${w}, hora del Este.` + (m ? ' Le enviamos la confirmación por correo.' : ''), test:'Prueba del equipo: esto reserva de verdad.'}
    : {h:'Pick a day and time', sub:'We call you by phone. Eastern time.', day:'Day', time:'Time', other:'None of these times work', back:'Pick a time', book:'Book this call', pick:'Pick a time for the call.', need:'Please add your name, a valid email and a 10-digit phone number.', wait:'Booking…', taken:'Someone just took that time. Please pick another.', limit:'We can’t take more bookings today. Please email info@elevensixfour.com.', fail:'That didn’t book. Please email info@elevensixfour.com.', done:(n, w, m) => `You’re booked, ${n}. We’ll call you ${w}, Eastern time.` + (m ? ' We sent a confirmation to your email.' : ''), test:'Team test: this makes a real booking.'};
  const $ = id => document.getElementById(id), send = $('f-send'), plain = send.textContent;

  let preview = new URLSearchParams(location.search).get('preview') === '1', jwt = '';
  if (preview) try { jwt = JSON.parse(localStorage.getItem('sb-' + new URL(CFG.supabaseUrl).hostname.split('.')[0] + '-auth-token')).access_token || ''; } catch { preview = false; }
  const call = async body => {
    const r = await fetch(CFG.supabaseUrl + '/functions/v1/calendar', {method:'POST', headers:{'Content-Type':'application/json', apikey:CFG.supabaseAnonKey, ...(jwt ? {Authorization:'Bearer ' + jwt} : {})}, body:JSON.stringify({...body, ...(preview ? {preview} : {})}), signal:AbortSignal.timeout?.(25000)});
    return {status:r.status, b:await r.json().catch(() => ({}))};
  };
  let days = [], day = null, slot = '', on = false, busy = false;
  const load = async () => { const {b} = await call({action:'slots'}); days = b.on && Array.isArray(b.days) ? b.days : []; day = days.find(d => d.day === day?.day) || days[0] || null; slot = ''; };
  try { await load(); } catch { return; }   // the plain form still works
  if (!day) return;
  on = true;

  const at = (d, t) => new Date(d + 'T' + (t || '00:00') + ':00Z').toLocaleString(loc, {timeZone:'UTC', ...(t ? {hour:'numeric', minute:'2-digit'} : {weekday:'short', month:'short', day:'numeric'})});
  const long = (d, t) => new Date(d + 'T' + t + ':00Z').toLocaleString(loc, {timeZone:'UTC', weekday:'long', month:'long', day:'numeric', hour:'numeric', minute:'2-digit'});
  const box = document.createElement('div'); box.className = 'full pick';
  document.head.insertAdjacentHTML('beforeend', `<style>
.pick h3{color:var(--ice)}.pick .fine{margin:4px 0 14px}.pick .row{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px}
.pick .times{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr))}
.pick button{min-height:44px;padding:0 12px;border-radius:12px;border:1px solid #1d5468;background:#06222e;color:var(--ice);font:500 15px Inter,sans-serif;cursor:pointer}
.pick button[aria-pressed=true]{background:var(--ice);color:var(--deep);border-color:var(--ice);font-weight:600}
.pick .times button{padding:0 4px;font-size:14px;white-space:nowrap}
.pick .lnk{background:none;border:0;padding:0;text-decoration:underline;color:#b6d3dd}</style>`);
  const draw = () => {
    box.innerHTML = !on ? (day ? `<button type="button" class="lnk" data-tog>${T.back}</button>` : '') : `<h3>${T.h}</h3><p class="fine">${preview ? T.test + ' ' : ''}${T.sub}</p>
      <div class="row" role="group" aria-label="${T.day}">${days.map((x, i) => `<button type="button" data-d="${i}" aria-pressed="${x === day}">${at(x.day)}</button>`).join('')}</div>
      <div class="row times" role="group" aria-label="${T.time}">${day.at.map((t, i) => `<button type="button" data-s="${i}" aria-pressed="${t === slot}">${at(day.day, t)}</button>`).join('')}</div>
      <button type="button" class="lnk" data-tog>${T.other}</button>`;
    send.textContent = on ? T.book : plain;
  };
  box.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || busy) return;
    let key = '[data-tog]';
    if ('tog' in b.dataset) { on = !on; slot = ''; } else if (b.dataset.d) { day = days[+b.dataset.d]; slot = ''; key = `[data-d="${b.dataset.d}"]`; } else { slot = day.at[+b.dataset.s]; key = `[data-s="${b.dataset.s}"]`; }
    $('ok').classList.remove('show'); draw(); box.querySelector(key)?.focus({preventScroll:true});
  });
  const say = (t, bad) => { const ok = $('ok'); ok.textContent = t; ok.style.color = bad ? '#ffb3cf' : ''; ok.classList.add('show'); };
  form.addEventListener('submit', async e => {
    if (!on) return;                       // the plain message form handles it
    e.preventDefault(); e.stopImmediatePropagation();
    if (busy) return;
    const v = id => $(id).value.trim(), name = v('f-name'), m = $('f-email');
    if (!slot) { box.scrollIntoView({block:'start'}); return say(T.pick, true); }
    if (!name || !m.value || !m.checkValidity() || v('f-phone').replace(/\D/g, '').replace(/^1/, '').length !== 10) return say(T.need, true);
    busy = send.disabled = true; say(T.wait);
    try {
      const {status, b} = await call({action:'book', day:day.day, at:slot, name, business:v('f-biz'), email:v('f-email'), phone:v('f-phone'), website:v('f-site'), message:v('f-msg'), hp:v('f-hp'), lang:es ? 'es' : 'en'});
      if (status === 200 && b.ok) { const w = long(day.day, slot); form.reset(); on = false; day = null; draw(); say(T.done(name.split(' ')[0], w, b.emailed)); }
      else if (status === 409) { await load(); on = !!day; draw(); say(T.taken, true); }
      else say(status === 429 ? T.limit : status === 400 ? T.need : T.fail, true);
    } catch { say(T.fail, true); } finally { busy = send.disabled = false; }
  }, true);
  form.prepend(box); draw();
})();
