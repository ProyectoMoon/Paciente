/* ==========================================================================
   MOON – Mail de alerta (función de Vercel + Brevo, plan gratis)

   Corre en Vercel, no en el navegador, así la API key de Brevo nunca queda
   expuesta en la página.

   La página manda un POST (formulario) con los mismos datos que usaba EmailJS:
     to_email, titulo, mensaje, paciente, bpm, spo2, caida, fecha

   Variables de entorno (Vercel > Settings > Environment Variables):
     BREVO_API_KEY       -> API key de Brevo (SMTP & API > API Keys)        (obligatoria)
     BREVO_SENDER_EMAIL  -> email remitente verificado en Brevo (Senders)  (obligatoria)
     BREVO_SENDER_NAME   -> nombre del remitente, ej: MOON Alertas          (opcional)
     ALLOWED_ORIGINS     -> la misma que usa la llamada, ej: https://proyectomoon.github.io
   ========================================================================== */

// Límite contra abusos: un mail por destinatario cada 15 segundos (best effort).
const MIN_GAP_MS = 15 * 1000;
const ultimos = new Map();

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function leerBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return Object.fromEntries(new URLSearchParams(req.body));
  return {};
}

module.exports = async function handler(req, res) {
  const origin = req.headers.origin || '';
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  const permitidos = String(process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  let mismoSitio = false;
  try { mismoSitio = !!origin && new URL(origin).host === host; } catch (e) { /* origin inválido */ }
  const origenOk = mismoSitio || permitidos.includes(origin);

  if (origenOk) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Usá POST.' });
  if (!origenOk) return res.status(403).json({ ok: false, error: 'Origen no permitido: ' + (origin || '(vacío)') + '. Agregalo en ALLOWED_ORIGINS.' });
  if (!process.env.BREVO_API_KEY || !process.env.BREVO_SENDER_EMAIL) {
    return res.status(500).json({ ok: false, error: 'Faltan variables de Brevo en Vercel (BREVO_API_KEY, BREVO_SENDER_EMAIL).' });
  }

  const b = leerBody(req);
  const to = String(b.to_email || '').trim().toLowerCase();
  if (!/^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(to)) {
    return res.status(400).json({ ok: false, error: 'Email de destino inválido.' });
  }
  const ahora = Date.now();
  if (ahora - (ultimos.get(to) || 0) < MIN_GAP_MS) {
    return res.status(429).json({ ok: false, error: 'Se mandó un mail a esa dirección hace menos de 15 segundos.' });
  }
  ultimos.set(to, ahora);

  const titulo = String(b.titulo || 'Alerta MOON').slice(0, 120);
  const conUnidad = (v, u) => { v = String(v == null ? '' : v).trim(); return !v || v === '--' ? '--' : (/^[\d.,]+$/.test(v) ? v + ' ' + u : v); };
  const datos = [
    ['Frecuencia cardíaca', conUnidad(b.bpm, 'bpm')],
    ['Oxígeno en sangre (SpO₂)', conUnidad(b.spo2, '%')],
    ['Caída detectada', b.caida || 'No'],
    ['Fecha y hora', b.fecha || '']
  ].filter(f => f[1]);

  // Mismo diseño que la plantilla de EmailJS (tarjeta oscura con encabezado rojo)
  const html =
    '<div style="background:#0f1420;padding:24px 12px;font-family:Arial,Helvetica,sans-serif">' +
    '<div style="max-width:560px;margin:auto;background:#1c2333;border:1px solid #2c3547;border-radius:14px;overflow:hidden">' +
      '<div style="background:#e24b4a;padding:18px 22px">' +
        '<div style="color:#fff;font-size:11px;font-weight:bold;letter-spacing:3px;text-transform:uppercase">MOON · Alerta de emergencia</div>' +
        '<div style="color:#fff;font-size:22px;font-weight:bold;margin-top:6px">' + esc(b.paciente || 'Paciente') + '</div>' +
      '</div>' +
      '<div style="padding:22px">' +
        '<p style="color:#e7ebf3;font-size:15px;margin:0 0 16px">El sistema MOON detectó una situación de riesgo.</p>' +
        '<div style="background:#3a2a35;border-left:4px solid #e24b4a;border-radius:6px;padding:14px 16px;color:#f18988;font-weight:bold;font-size:14px">' + esc(b.mensaje || titulo) + '</div>' +
        '<div style="color:#7f93b5;font-size:11px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;margin:22px 0 10px">Datos al momento de la alerta</div>' +
        '<table style="width:100%;border-collapse:collapse;background:#151b28;border:1px solid #2c3547;border-radius:8px;font-size:14px">' +
          datos.map((f, i) =>
            '<tr><td style="padding:11px 14px;color:#a9b4c8;' + (i ? 'border-top:1px solid #2c3547;' : '') + '">' + esc(f[0]) + '</td>' +
            '<td style="padding:11px 14px;color:#fff;font-weight:bold;text-align:right;' + (i ? 'border-top:1px solid #2c3547;' : '') + '">' + esc(f[1]) + '</td></tr>').join('') +
        '</table>' +
        '<p style="color:#6f7d96;font-size:12px;margin:20px 0 0">Comuníquese con el paciente de inmediato. Este es un aviso automático de la pulsera MOON.</p>' +
      '</div>' +
    '</div></div>';
  const texto = 'MOON · ALERTA DE EMERGENCIA — ' + (b.paciente || 'Paciente') + '\n\n' +
    'El sistema MOON detectó una situación de riesgo.\n' + (b.mensaje || titulo) + '\n\n' +
    datos.map(f => f[0] + ': ' + f[1]).join('\n');

  try {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sender: { email: process.env.BREVO_SENDER_EMAIL, name: process.env.BREVO_SENDER_NAME || 'MOON Alertas' },
        to: [{ email: to }],
        subject: titulo,
        htmlContent: html,
        textContent: texto
      })
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.message || ('Brevo respondió ' + r.status));
    return res.status(200).json({ ok: true, id: data.messageId || null });
  } catch (err) {
    ultimos.delete(to); // permitir reintento si falló
    console.error('MOON: error al mandar el mail', err.message);
    return res.status(502).json({ ok: false, error: err.message });
  }
};
