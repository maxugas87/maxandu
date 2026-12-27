/* XIVIIV Solutions: Website Design, Launch & Care Agreement.
   One file for the hub and the signing page, so both show the same terms.
   When a signing link is made, the hub saves the finished text with the contract,
   so later edits here never change an agreement that was already sent or signed.
   Change TERMS_VERSION whenever the wording changes. */
(function () {
const TERMS_VERSION = '2026-12-27.2';

// Edit these to match your registered business before sending real contracts.
const PROVIDER = {
  name: 'XIVIIV LLC',                // legal business name, exactly as registered with the State of Florida
  email: 'info@elevensixfour.com',
  phone: '',                         // optional
  web: 'elevensixfour.com',
  county: 'Broward',
  hourly: 85
};

// Prices here must match the packages section of index.html and es.html.
const SPANISH_FEE = 200;
const YEARLY_OFF = 0.2;   // discount for paying a monthly plan 12 months up front
const PACKAGES = {
  starter: {price: 600, plan: 'starter', en: 'Starter (3 pages)', es: 'Starter (3 páginas)', days: '5–7', pagesEn: 'up to 3 pages (home, services, contact)', pagesEs: 'hasta 3 páginas (inicio, servicios, contacto)'},
  growth: {price: 1000, plan: 'growth', en: 'Growth (5 pages)', es: 'Growth (5 páginas)', days: '5–7', pagesEn: 'up to 5 pages (home, services, gallery, about/team, contact)', pagesEs: 'hasta 5 páginas (inicio, servicios, galería, nosotros/equipo, contacto)'}
};
const PLANS = {
  starter: {price: 150, hours: 0.5, en: 'Starter monthly plan', es: 'Plan mensual Starter', replyEn: 'within 3 business days', replyEs: 'en un plazo de 3 días hábiles'},
  growth: {price: 200, hours: 1, health: true, en: 'Growth monthly plan', es: 'Plan mensual Growth', replyEn: 'within 2 business days', replyEs: 'en un plazo de 2 días hábiles'},
  custom: {en: 'Custom', es: 'Personalizado', replyEn: 'within 2 business days', replyEs: 'en un plazo de 2 días hábiles'},
  none: {en: 'No monthly plan', es: 'Sin plan mensual'}
};
const PLATFORMS = {
  custom: {en: 'a custom-coded website hosted by Provider', es: 'un sitio web programado a medida y alojado por el Proveedor'},
  wix: {en: 'Wix, on Client’s own Wix account', es: 'Wix, en la cuenta de Wix del Cliente'},
  squarespace: {en: 'Squarespace, on Client’s own Squarespace account', es: 'Squarespace, en la cuenta de Squarespace del Cliente'}
};

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const money = n => '$' + Number(n || 0).toLocaleString('en-US', {minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2});
const hrs = (h, lang) => h < 1 ? `${Math.round(h * 60)} ${lang === 'es' ? 'minutos' : 'minutes'}` : `${h} ${lang === 'es' ? (h === 1 ? 'hora' : 'horas') : (h === 1 ? 'hour' : 'hours')}`;
const day = (iso, lang) => { if (!iso) return '—'; const d = new Date(iso + (iso.length === 10 ? 'T12:00:00' : '')); return d.toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', {year: 'numeric', month: 'long', day: 'numeric'}); };

/* Works out the money from the choices. Used by the hub and saved with the contract. */
function totals(c) {
  const p = PACKAGES[c.package] || PACKAGES.starter;
  const base = c.price != null && c.price !== '' ? Number(c.price) : p.price;
  const spanish = c.spanish ? SPANISH_FEE : 0;
  const addons = Number(c.addons_amount || 0);
  const discount = Number(c.discount || 0);
  const total = Math.max(0, base + spanish + addons - discount);
  const deposit = Math.round(total / 2 * 100) / 100;
  const plan = PLANS[c.care_plan] || PLANS.none;
  const carePrice = c.care_plan === 'custom' ? Number(c.care_price || 0) : (plan.price || 0);
  const careHours = c.care_plan === 'custom' ? Number(c.care_hours || 0) : (plan.hours || 0);
  const careYearly = c.care_billing === 'yearly' && carePrice > 0;
  const careYear = Math.round(carePrice * 12 * (1 - YEARLY_OFF) * 100) / 100;
  return {careYearly, careYear, base, spanish, addons, discount, total, deposit, balance: Math.round((total - deposit) * 100) / 100, carePrice, careHours};
}

function render(c, lang) {
  const es = lang === 'es';
  const p = PACKAGES[c.package] || PACKAGES.starter;
  const t = totals(c);
  const plan = PLANS[c.care_plan] || PLANS.none;
  const hasPlan = c.care_plan && c.care_plan !== 'none';
  const plat = PLATFORMS[c.platform] || PLATFORMS.custom;
  const hosted = (c.platform || 'custom') === 'custom';
  const H = PROVIDER.hourly;
  const L = (en, sp) => es ? sp : en;
  const row = (k, v) => `<tr><th scope="row">${k}</th><td>${v}</td></tr>`;
  const n = {i: 0}; const sec = (en, sp) => `<h3>${++n.i}. ${L(en, sp)}</h3>`;

  const fees = [
    row(L(`${esc(p.en)} website`, `Sitio web ${esc(p.es)}`), money(t.base)),
    c.spanish ? row(L('Spanish version', 'Versión en español'), money(t.spanish)) : '',
    t.addons ? row(L('Add-ons', 'Adicionales') + (c.addons_text ? `: ${esc(c.addons_text)}` : ''), money(t.addons)) : '',
    t.discount ? row(L('Discount', 'Descuento') + (c.discount_text ? `: ${esc(c.discount_text)}` : ''), '−' + money(t.discount)) : '',
    `<tr class="tot"><th scope="row">${L('Total project fee', 'Tarifa total del proyecto')}</th><td>${money(t.total)}</td></tr>`,
    row(L('Deposit (50%), due when this agreement is signed', 'Depósito (50%), a pagar al firmar este acuerdo'), money(t.deposit)),
    row(L('Balance (50%), due when Client approves the site, before it goes live', 'Saldo (50%), a pagar cuando el Cliente apruebe el sitio, antes de publicarlo'), money(t.balance))
  ].join('');

  return `
<div class="k-doc" lang="${es ? 'es' : 'en'}">
${es ? '<p class="k-note"><strong>Traducción de cortesía.</strong> Esta versión en español es para facilitar la lectura. La versión en inglés es la que tiene validez legal; si hay alguna diferencia, prevalece la versión en inglés.</p>' : ''}
<h2>${L('Website Design, Launch & Care Agreement', 'Acuerdo de Diseño, Lanzamiento y Mantenimiento de Sitio Web')}</h2>
<p class="k-meta">${L('Agreement date', 'Fecha del acuerdo')}: <strong>${day(c.agreement_date, lang)}</strong> · ${L('Terms version', 'Versión de los términos')} ${TERMS_VERSION}</p>
<table class="k-parties"><tbody>
${row(L('Provider', 'Proveedor'), `${esc(PROVIDER.name)} · ${esc(PROVIDER.email)}${PROVIDER.phone ? ' · ' + esc(PROVIDER.phone) : ''} (“${L('Provider', 'Proveedor')}”)`)}
${row(L('Client', 'Cliente'), `${esc(c.business)}${c.contact ? ' · ' + L('Contact', 'Contacto') + ': ' + esc(c.contact) : ''}${c.email ? ' · ' + esc(c.email) : ''}${c.phone ? ' · ' + esc(c.phone) : ''} (“${L('Client', 'Cliente')}”)`)}
</tbody></table>

${sec('What Provider will build', 'Lo que construirá el Proveedor')}
<p>${L(`Provider will design, build and launch a mobile-first website for Client: the <strong>${esc(p.en)}</strong> package, ${p.pagesEn}, built as ${plat.en}.`,
`El Proveedor diseñará, construirá y publicará un sitio web optimizado para celulares para el Cliente: el paquete <strong>${esc(p.es)}</strong>, ${p.pagesEs}, construido como ${plat.es}.`)}</p>
<p>${L('The build includes:', 'La construcción incluye:')}</p>
<ul>
<li>${L('A design that works on phones, tablets and computers, with click-to-call and click-to-text buttons and directions.', 'Un diseño que funciona en celulares, tabletas y computadoras, con botones para llamar y enviar mensajes, y cómo llegar.')}</li>
<li>${L('A contact form or contact buttons, business hours, address and a map.', 'Un formulario o botones de contacto, horario, dirección y mapa.')}</li>
<li>${L('Basic search setup: page titles, descriptions, business details for Google, a sitemap, and a link to Client’s Google Business Profile.', 'Configuración básica para buscadores: títulos y descripciones de las páginas, datos del negocio para Google, un mapa del sitio y un enlace al Perfil de Negocio de Google del Cliente.')}</li>
<li>${L('Connecting Client’s domain and secure (https) access at launch.', 'La conexión del dominio del Cliente y el acceso seguro (https) al publicar.')}</li>
${c.package === 'growth' ? `<li>${L('Online booking integration with Client’s Square or StyleSeat account.', 'Integración de citas en línea con la cuenta de Square o StyleSeat del Cliente.')}</li>
<li>${L('Google Business Profile setup.', 'Configuración del Perfil de Negocio de Google.')}</li>
<li>${L('A reviews section.', 'Una sección de reseñas.')}</li>` : ''}
${c.spanish ? `<li>${L('A complete Spanish version of the site, with a language switch.', 'Una versión completa del sitio en español, con un botón para cambiar de idioma.')}</li>` : ''}
${c.addons_text ? `<li>${L('Add-ons', 'Adicionales')}: ${esc(c.addons_text)}</li>` : ''}
</ul>
<p>${L('Not included unless listed above or quoted in writing: logo design, photography, writing page text from scratch, online stores, extra pages, and changes after launch (see the care plan section).',
'No se incluye, salvo que aparezca arriba o se cotice por escrito: diseño de logotipo, fotografía, redacción de textos desde cero, tiendas en línea, páginas adicionales y cambios después del lanzamiento (vea la sección del plan de mantenimiento).')}</p>
${c.scope_notes ? `<p><strong>${L('Additional notes', 'Notas adicionales')}:</strong> ${esc(c.scope_notes)}</p>` : ''}

${sec('Timeline and Client materials', 'Plazos y materiales del Cliente')}
<p>${L(`Work begins on the <strong>Start Date</strong>: the day Provider has received both the deposit and Client’s materials (logo, photos, business hours, contact details, and the list of services and prices). Provider expects to send a preview link within ${p.days} business days of the Start Date.`,
`El trabajo comienza en la <strong>Fecha de Inicio</strong>: el día en que el Proveedor haya recibido tanto el depósito como los materiales del Cliente (logotipo, fotos, horario, datos de contacto y la lista de servicios y precios). El Proveedor prevé enviar un enlace de vista previa dentro de ${p.days} días hábiles a partir de la Fecha de Inicio.`)}</p>
<p>${L('Delays in sending materials or feedback move the timeline back by the same number of days. If Client does not respond for 14 days in a row, Provider may pause the project and resume it when its schedule allows.',
'Los retrasos en el envío de materiales o comentarios atrasan el plazo en la misma cantidad de días. Si el Cliente no responde durante 14 días seguidos, el Proveedor puede pausar el proyecto y retomarlo cuando su agenda lo permita.')}</p>

${sec('Revisions', 'Revisiones')}
<p>${L(`The fee includes two rounds of revisions. Each round is one list of changes sent within 5 business days of receiving a preview. More rounds, or a redesign after Client approves the design, are billed at $${H} per hour, only with Client’s approval in advance.`,
`La tarifa incluye dos rondas de revisiones. Cada ronda es una sola lista de cambios enviada dentro de 5 días hábiles después de recibir una vista previa. Las rondas adicionales, o un rediseño después de que el Cliente apruebe el diseño, se cobran a $${H} por hora, solo con la aprobación previa del Cliente.`)}</p>

${sec('Fees and payment', 'Tarifas y pagos')}
<table class="k-fees"><tbody>${fees}</tbody></table>
<p>${L('The deposit reserves Client’s place in Provider’s schedule. It can be refunded in full until the Start Date and cannot be refunded after it, because work has begun. The site goes live, and access is handed over, only after the balance is paid.',
'El depósito reserva el lugar del Cliente en la agenda del Proveedor. Se puede reembolsar por completo hasta la Fecha de Inicio y no es reembolsable después, porque el trabajo ya comenzó. El sitio se publica, y se entregan los accesos, solo después de pagar el saldo.')}</p>
<p>${hosted
? L('Client pays its own domain name registration directly. Hosting is free for the first 12 months after launch while Client has an active care plan, and stays included in the plan after that. Hosting is not included without a care plan. If Client has no plan, or when the plan ends, Provider hands over a copy of the site files, and Client arranges its own hosting within 30 days.',
'El Cliente paga directamente el registro de su nombre de dominio. El alojamiento es gratis durante los primeros 12 meses después del lanzamiento mientras el Cliente tenga un plan de mantenimiento activo, y después sigue incluido en el plan. Sin un plan de mantenimiento, el alojamiento no está incluido. Si el Cliente no tiene plan, o cuando el plan termine, el Proveedor entrega una copia de los archivos del sitio y el Cliente contrata su propio alojamiento en un plazo de 30 días.')
: L('Client pays directly for its own domain name and its website builder subscription. Those costs are not part of Provider’s fee.',
'El Cliente paga directamente su nombre de dominio y la suscripción de su plataforma de sitios web. Esos costos no forman parte de la tarifa del Proveedor.')}</p>

${sec('Care plan', 'Plan de mantenimiento')}
${hasPlan ? `
<table class="k-fees"><tbody>
${row(L('Plan', 'Plan'), esc(L(plan.en, plan.es)))}
${t.careYearly ? row(L('Yearly fee, paid up front (20% off)', 'Tarifa anual, por adelantado (20% de descuento)'), `${money(t.careYear)} ${L(`instead of ${money(t.carePrice * 12)}`, `en lugar de ${money(t.carePrice * 12)}`)}`) : row(L('Monthly fee', 'Tarifa mensual'), money(t.carePrice))}
${row(L('Changes included each month', 'Cambios incluidos cada mes'), hrs(t.careHours, lang))}
${row(L('Reply to requests', 'Respuesta a solicitudes'), esc(L(plan.replyEn, plan.replyEs)))}
${plan.health ? row(L('Monthly site health check', 'Revisión mensual del sitio'), L('Included', 'Incluida')) : ''}
</tbody></table>
<p>${L(`The care plan starts when the 14-day fix period after launch ends, and is billed ${t.careYearly ? 'once, in advance, for 12 months' : 'monthly in advance'}. It includes ${hosted ? 'hosting, SSL, ' : ''}security updates, weekly backups, and changes up to the time shown above. Unused time does not carry over to the next month. Work beyond the included time is billed at $${H} per hour, only with Client’s approval in advance.`,
`El plan de mantenimiento comienza cuando termina el período de arreglos de 14 días después del lanzamiento, y se cobra ${t.careYearly ? 'una sola vez, por adelantado, por 12 meses' : 'mensualmente por adelantado'}. Incluye ${hosted ? 'alojamiento, SSL, ' : ''}actualizaciones de seguridad, copias de seguridad semanales y cambios hasta el tiempo indicado arriba. El tiempo no usado no pasa al mes siguiente. El trabajo que exceda el tiempo incluido se cobra a $${H} por hora, solo con la aprobación previa del Cliente.`)}</p>
${t.careYearly ? `<p>${L(`The yearly fee covers 12 months and cannot be refunded if Client cancels early. If Provider ends the plan early without cause, Provider refunds the unused months. The price does not change during the 12 months. After that, the plan continues month to month at Provider’s monthly price, unless Client pays for another year or cancels. Provider will email a reminder with that price at least 30 days before the 12 months end. Either party can cancel the month-to-month plan with 30 days’ written notice; email counts.`,
`La tarifa anual cubre 12 meses y no es reembolsable si el Cliente cancela antes. Si el Proveedor termina el plan antes sin causa, reembolsa los meses no usados. El precio no cambia durante los 12 meses. Después, el plan continúa mes a mes al precio mensual del Proveedor, salvo que el Cliente pague otro año o cancele. El Proveedor enviará un recordatorio por correo electrónico con ese precio al menos 30 días antes de que terminen los 12 meses. Cualquiera de las partes puede cancelar el plan mes a mes con 30 días de aviso por escrito; el correo electrónico es válido.`)}</p>` : `<p>${L('The plan has a 3-month minimum. After that, either party can cancel with 30 days’ written notice; email counts. Provider may change the plan’s price with 30 days’ written notice. If a monthly payment is more than 15 days late, Provider may pause the plan until it is paid.',
'El plan tiene un mínimo de 3 meses. Después, cualquiera de las partes puede cancelarlo con 30 días de aviso por escrito; el correo electrónico es válido. El Proveedor puede cambiar el precio del plan con 30 días de aviso por escrito. Si un pago mensual se atrasa más de 15 días, el Proveedor puede pausar el plan hasta que se pague.')}</p>`}`
: `<p>${L(`Client has not chosen a care plan. Client can add one at any time. Without a plan, changes after the 14-day fix period are quoted or billed at $${H} per hour, with Client’s approval in advance.`,
`El Cliente no ha elegido un plan de mantenimiento. Puede agregar uno en cualquier momento. Sin plan, los cambios después del período de arreglos de 14 días se cotizan o se cobran a $${H} por hora, con la aprobación previa del Cliente.`)}</p>`}

${sec('Ownership', 'Propiedad')}
<p>${L('Client owns its domain name, logos, photos and business text at all times. Once the full project fee is paid, Client owns the finished website’s design and content made for Client.',
'El Cliente es dueño en todo momento de su nombre de dominio, logotipos, fotos y textos del negocio. Una vez pagada la tarifa total del proyecto, el Cliente es dueño del diseño y del contenido del sitio terminado hechos para el Cliente.')}</p>
<p>${L('Provider keeps ownership of its own templates, code, tools and methods, which it uses for many clients, and gives Client a permanent, non-exclusive right to use them as part of Client’s website. Provider may show the finished site, with a link, in its portfolio.',
'El Proveedor conserva la propiedad de sus propias plantillas, código, herramientas y métodos, que usa para muchos clientes, y le otorga al Cliente un derecho permanente y no exclusivo de usarlos como parte del sitio web del Cliente. El Proveedor puede mostrar el sitio terminado, con un enlace, en su portafolio.')}</p>
<p>${L('Client confirms it has the right to use all text, logos and images it supplies, and agrees to cover any claim that something Client supplied infringes someone else’s rights.',
'El Cliente confirma que tiene derecho a usar todos los textos, logotipos e imágenes que entrega, y acepta hacerse cargo de cualquier reclamo de que algo entregado por el Cliente infringe los derechos de otra persona.')}</p>

${sec('Fixes after launch, and what is not promised', 'Arreglos después del lanzamiento, y lo que no se promete')}
<p>${L('For 14 days after launch, Provider fixes for free anything that does not work as built, such as a broken link or layout problem. Provider does not promise a particular search ranking, number of visitors or amount of sales, and is not responsible for outages or changes at services it does not control, such as hosting providers, domain registrars, Google or website builders.',
'Durante 14 días después del lanzamiento, el Proveedor arregla gratis todo lo que no funcione como se construyó, como un enlace roto o un problema de diseño. El Proveedor no promete una posición específica en buscadores, una cantidad de visitas ni de ventas, y no es responsable de caídas o cambios en servicios que no controla, como proveedores de alojamiento, registradores de dominios, Google o plataformas de sitios web.')}</p>

${sec('Limit of liability', 'Límite de responsabilidad')}
<p>${L('Provider’s total responsibility under this agreement is limited to the amount Client paid Provider in the 12 months before the claim. Neither party is responsible to the other for lost profits or other indirect losses.',
'La responsabilidad total del Proveedor bajo este acuerdo se limita a la cantidad que el Cliente le pagó al Proveedor en los 12 meses anteriores al reclamo. Ninguna de las partes es responsable ante la otra por ganancias perdidas u otras pérdidas indirectas.')}</p>

${sec('Ending this agreement', 'Terminación de este acuerdo')}
<p>${L(`Either party can end this agreement with written notice; email counts. If Client ends it after the Start Date and before launch, Provider keeps the deposit and may bill for work done beyond it at $${H} per hour, up to the total project fee. If Provider ends it without cause before launch, Provider refunds any amount paid for work not done. If Client does not respond for 60 days in a row, Provider may close the project and keep the deposit; Client can restart with a new agreement.`,
`Cualquiera de las partes puede terminar este acuerdo con aviso por escrito; el correo electrónico es válido. Si el Cliente lo termina después de la Fecha de Inicio y antes del lanzamiento, el Proveedor conserva el depósito y puede cobrar el trabajo realizado que exceda el depósito a $${H} por hora, hasta la tarifa total del proyecto. Si el Proveedor lo termina sin causa antes del lanzamiento, reembolsará cualquier cantidad pagada por trabajo no realizado. Si el Cliente no responde durante 60 días seguidos, el Proveedor puede cerrar el proyecto y conservar el depósito; el Cliente puede reiniciarlo con un nuevo acuerdo.`)}</p>

${sec('Electronic signatures and notices', 'Firmas electrónicas y avisos')}
<p>${L('The parties agree to sign this agreement electronically. Typing a name and confirming online has the same effect as a handwritten signature. Notices under this agreement may be sent by email to the addresses above.',
'Las partes aceptan firmar este acuerdo electrónicamente. Escribir un nombre y confirmarlo en línea tiene el mismo efecto que una firma a mano. Los avisos bajo este acuerdo pueden enviarse por correo electrónico a las direcciones indicadas arriba.')}</p>

${sec('General', 'Disposiciones generales')}
<p>${L(`This agreement is governed by the laws of the State of Florida, with venue in ${PROVIDER.county} County, Florida. It is the whole agreement between the parties about this project. Changes must be agreed in writing; email counts. If any part is found unenforceable, the rest still applies. A Spanish translation may be provided for convenience; the English version controls.`,
`Este acuerdo se rige por las leyes del Estado de Florida, con jurisdicción en el Condado de ${PROVIDER.county}, Florida. Es el acuerdo completo entre las partes sobre este proyecto. Los cambios deben acordarse por escrito; el correo electrónico es válido. Si alguna parte se declara inaplicable, el resto sigue vigente. Puede entregarse una traducción al español por conveniencia; prevalece la versión en inglés.`)}</p>
</div>`;
}

window.XIVIIV_CONTRACT = {TERMS_VERSION, PROVIDER, SPANISH_FEE, YEARLY_OFF, PACKAGES, PLANS, PLATFORMS, totals, render, money, day, esc};
})();
