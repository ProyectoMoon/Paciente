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
  const filas = [
    ['Paciente', b.paciente], ['Motivo', b.mensaje], ['Caída', b.caida],
    ['Oxígeno en sangre', b.spo2], ['Frecuencia cardíaca', b.bpm], ['Fecha', b.fecha]
  ].filter(f => f[1]);
  const html =
    '<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;border:1px solid #e3e3e3;border-radius:10px;overflow:hidden">' +
    '<div style="background:#c0392b;color:#fff;padding:16px 20px;font-size:18px;font-weight:bold">' + esc(titulo) + '</div>' +
    '<table style="width:100%;border-collapse:collapse;font-size:14px">' +
    filas.map(f => '<tr><td style="padding:8px 20px;color:#666;width:45%">' + esc(f[0]) + '</td><td style="padding:8px 20px;font-weight:bold">' + esc(f[1]) + '</td></tr>').join('') +
    '</table><div style="padding:14px 20px;font-size:12px;color:#888">Alerta automática de la pulsera MOON.</div></div>';
  const texto = titulo + '\n\n' + filas.map(f => f[0] + ': ' + f[1]).join('\n');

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
